import 'dart:async';

import 'package:flutter/foundation.dart';

import '../models/robot.dart';
import '../sensors/motion_detector.dart';
import '../simulation/robot_simulator.dart';
import 'bluetooth_link.dart';
import 'hardware_link.dart';
import 'node_protocol.dart';

export 'hardware_link.dart';

/// Where the search for the node over Bluetooth stands, for the screen to tell (the app searches and connects by itself)
enum BluetoothPhase {
  /// Nothing going on: connected over the cable, or waiting for the next search
  idle,
  searching,
  connecting,
  connected,

  /// The last search heard no node
  notFound,

  /// A node was found, but connecting to it did not work
  failed,

  /// The radio of this device cannot be used right now
  radioOff,
  radioUnauthorized,
  radioUnavailable,
}

/// What the motion sensor of the node did to the robot (the last time), for the screen to tell
enum MotionCause {
  /// the node was tilted over (more than 50° for 0.6 s)
  tilt,

  /// a jolt, a kick, a fall
  shake,

  /// it was turned round fast
  spin,

  /// a hand on it: touching warms the chip
  heat,
}

/// The ESP32 node next to the computer: it shows the robot that is open in the app (green is good, red is defect, the
/// buzzer beeps for a defect) and its button solves that defect. The robot simulator does not need it: without a
/// bridge on this computer, and without a node over Bluetooth, nothing happens and nothing is shown.
///
/// Every second the state of the active robot is pushed to the node (through the bridge, or straight over Bluetooth);
/// a change goes at once. The presses of the button come back in the answer, and so do the readings of its motion
/// sensor: when the node has one and [imuControlsRobot] is on, tilting the node tips the robot over and shaking it
/// sets off the alarm, like the sensors of a phone do.
///
/// Over Bluetooth nobody picks a device from a list: the app looks for the node itself (the only device that advertises
/// as `RobotNode-XXXX`), connects to the one with the strongest signal, and starts over when the connection drops.
class HardwareNode extends ChangeNotifier {
  HardwareNode({
    required HardwareLink link,
    this.scanner,
    this.every = const Duration(seconds: 1),
    this.imuEvery = const Duration(milliseconds: 250),
    this.retryAfter = const Duration(seconds: 5),
    this.bluetoothTimeout = const Duration(seconds: 5),
    this.searchEvery = const Duration(seconds: 20),
    this.searchTimeout = const Duration(seconds: 8),
    this.pickAfter = const Duration(seconds: 1),
    this.autoZero = true,
    bool imuControlsRobot = true,
    DateTime Function()? clock,
    MotionDetector Function()? motion,
  }) : _bridge = link,
       _link = link,
       _clock = clock ?? DateTime.now,
       _newMotion = motion ?? MotionDetector.new {
    _motion = _newMotion();
    _imuControlsRobot = imuControlsRobot;
  }

  /// The node the app finds by itself: the bridge on this computer. The address can be changed at build time with
  /// `--dart-define=HARDWARE_BRIDGE=http://192.168.0.12:4310` (a phone) or switched off with `HARDWARE_BRIDGE=off`.
  /// With a [scanner] the node can also be reached over Bluetooth, which is how a phone talks to it.
  static HardwareNode? local({NodeScanner? scanner}) {
    const address = String.fromEnvironment(
      'HARDWARE_BRIDGE',
      defaultValue: 'http://127.0.0.1:4310/',
    );
    if (address == 'off' || address.isEmpty) return null;
    final base = Uri.tryParse(address.endsWith('/') ? address : '$address/');
    if (base == null || !base.hasScheme) return null;
    return HardwareNode(link: HttpHardwareLink(base), scanner: scanner)
      ..start();
  }

  /// Finds and connects to nodes over Bluetooth; null: this build has no Bluetooth
  final NodeScanner? scanner;
  final Duration every;

  /// How often to ask while the node has a motion sensor: the readings on the screen then follow the node as it moves
  final Duration imuEvery;

  /// How long to wait before asking a bridge that did not answer
  final Duration retryAfter;

  /// How long a node over Bluetooth may take to answer HELLO
  final Duration bluetoothTimeout;

  /// How long to wait before looking for the node over Bluetooth again, when it is needed and was not found
  final Duration searchEvery;

  /// How long one search for the node lasts
  final Duration searchTimeout;

  /// After the first node was heard, how long to keep listening for one with a stronger signal
  final Duration pickAfter;

  /// The first time the sensor reads after the node connects, that position is flat: the node tells its sensor so (`ZERO`),
  /// otherwise a node that lies on its side would tip the robot over at once
  final bool autoZero;
  final DateTime Function() _clock;
  final MotionDetector Function() _newMotion;

  /// The way to the node that the app starts with: the bridge
  final HardwareLink _bridge;
  HardwareLink _link;
  late MotionDetector _motion;

  RobotSimulator? _active;
  Timer? _timer;
  Duration? _timerEvery;

  /// The round with the node that is running now (null: none)
  Future<void>? _running;

  /// Something changed while a round was running: go once more right after it
  bool _again = false;
  bool _disposed = false;
  DateTime? _nextTry;
  HardwareState _pushed = HardwareState.none;

  /// The way to the node answers: the bridge on this computer, or the node itself over Bluetooth
  bool bridgeReachable = false;

  /// The node (real or virtual) answered READY
  bool nodeConnected = false;

  /// No ESP32: the node in software on the web page of the bridge
  bool virtual = false;
  String detail = '';

  /// What the node was last told to show
  HardwareState state = HardwareState.none;

  /// What the node can do besides the LED, buzzer and button (`imu`, `ble`)
  List<String> capabilities = const [];

  /// The latest reading of the motion sensor on the node (null: none, or the node has no sensor)
  ImuSample? imu;

  /// The name of the node we are connected to over Bluetooth; null when the way to the node is the bridge
  String? bluetoothName;

  /// Why the Bluetooth connection ended by itself, for the screen to tell (null: it did not)
  String? bluetoothLost;

  /// Where the search for the node stands
  BluetoothPhase bluetoothPhase = BluetoothPhase.idle;

  /// The name of the node that is being connected to (while [bluetoothPhase] is `connecting`)
  String? bluetoothTarget;

  /// Why the last connection attempt failed (while [bluetoothPhase] is `failed`)
  String? bluetoothProblem;

  /// The user let go of Bluetooth: the app does not connect by itself again until they ask for it
  bool _stayOff = false;
  Future<void>? _finding;
  Timer? _searchTimer;

  /// The node we were connected to last: the first one to connect to again
  String? _lastNodeId;
  bool _imuControlsRobot = true;

  /// The sensor was told that it lies flat since the node connected
  bool _zeroed = false;

  /// What the sensor did to the robot last, and when (null: nothing yet)
  MotionCause? lastMotion;
  DateTime? lastMotionAt;

  /// The buzzer of the node is silenced (it stays so, also after a new state, until it is allowed again)
  bool muted = false;

  RobotSimulator? get active => _active;
  HardwareLink get link => _link;
  bool get onBluetooth => bluetoothName != null;
  bool get canBluetooth => scanner != null;
  bool get hasImu => capabilities.contains('imu');

  /// Tilting, shaking, turning round and touching the sensor of the node tips the robot over or sets off its alarm
  bool get imuControlsRobot => _imuControlsRobot;

  void start() {
    _setTimer(hasImu ? imuEvery : every);
    unawaited(_firstRound());
    if (canBluetooth) {
      _searchTimer?.cancel();
      _searchTimer = Timer.periodic(
        searchEvery,
        (_) => unawaited(searchIfNeeded()),
      );
    }
  }

  void _setTimer(Duration period) {
    _timer?.cancel();
    _timerEvery = period;
    _timer = Timer.periodic(period, (_) => unawaited(tick()));
  }

  /// Faster while the node has a motion sensor (its readings are on the screen), else once a second
  void _retime() {
    if (_timer == null || _disposed) return;
    final wanted = hasImu ? imuEvery : every;
    if (wanted != _timerEvery) _setTimer(wanted);
  }

  /// The first round says whether the bridge has a node; only when it has none, the search over Bluetooth starts
  Future<void> _firstRound() async {
    await tick();
    await searchIfNeeded();
  }

  /// Show this robot (null: none). A robot that changes status is shown at once.
  void attach(RobotSimulator? robot, {bool notify = true}) {
    if (identical(robot, _active)) return;
    _detach();
    _active = robot;
    robot
      ?..addListener(_robotChanged)
      ..onNodeBeep = _beep;
    state = robot == null ? HardwareState.none : hardwareStateFor(robot.status);
    if (notify) notifyListeners();
    unawaited(tick());
  }

  void _detach() {
    final robot = _active;
    if (robot == null) return;
    try {
      robot.removeListener(_robotChanged);
    } on Object {
      // The robot was disposed with its screen: nothing left to remove
    }
    if (robot.onNodeBeep == _beep) robot.onNodeBeep = null;
  }

  void _robotChanged() {
    final robot = _active;
    if (robot == null) return;
    // The robot notifies every few hundred milliseconds while it drives: only a new look goes out at once
    if (hardwareStateFor(robot.status) != _pushed) unawaited(tick());
  }

  void _beep() {
    if (bridgeReachable) unawaited(_link.beep(2).catchError((Object _) {}));
  }

  // ── the motion sensor ───────────────────────────────────────────

  /// Let the sensor of the node tip the robot over (tilt) and set off its alarm (shake, turn, touch), or not. Switching it
  /// on makes the position of the node, right now, the flat one.
  void setImuControlsRobot(bool on) {
    if (on == _imuControlsRobot) return;
    _imuControlsRobot = on;
    // A new start: what was tilted before is forgotten
    _motion = _newMotion();
    if (on && autoZero && hasImu) unawaited(zero());
    notifyListeners();
  }

  /// Silence the buzzer of the node, or let it speak again. The bridge says it again to a board that restarts.
  Future<void> setMuted(bool on) async {
    if (on == muted) return;
    muted = on;
    notifyListeners();
    try {
      await _link.mute(on);
    } on HardwareException {
      // The way to the node is gone: the way that takes over is told when it starts (see _switchTo)
    }
  }

  /// The node lies flat now: it remembers that as the zero point of its sensor (tilt is measured from there)
  Future<void> zero() async {
    try {
      await _link.zero();
    } on HardwareException {
      // The way to the node is gone: the round that follows says so
    }
    _motion = _newMotion();
  }

  /// A tilt or a shake of the node happens to the robot that is shown, as it does to a phone
  void _useMotion(HardwareReply reply) {
    final robot = _active;
    final sample = reply.imu;
    // The thermometer of the node is the temperature of the robot, whether or not the node steers it
    if (robot != null && sample != null) robot.sensorTemperature = sample.temperature;
    if (!_imuControlsRobot || robot == null) return;
    final now = _clock();
    MotionCause? cause;
    // A jolt between two replies first (the hardest one), then the reading of this moment
    var event = reply.jolt > 0
        ? _motion.addJolt(reply.jolt * MotionDetector.gravity, now)
        : null;
    if (event != null) cause = MotionCause.shake;
    if (event == null && sample != null) {
      event = _motion.addTilt(
        sample.tilt,
        sample.deviation * MotionDetector.gravity,
        now,
      );
      cause = event == MotionEvent.tilted ? MotionCause.tilt : MotionCause.shake;
    }
    if (sample != null) {
      // Turned round fast, or a hand on it (the chip gets warm): both are someone handling the robot. The temperature is
      // fed every time, so that its rise is counted from the coolest reading of the last 30 seconds.
      final touched = _motion.addHeat(sample.temperature, now);
      if (event == null) {
        final spun = _motion.addSpin(sample.spin, now);
        event = spun ?? touched;
        if (event != null) {
          cause = spun != null ? MotionCause.spin : MotionCause.heat;
        }
      }
    }
    switch (event) {
      case MotionEvent.tilted:
        robot.report(TelemetryEvent.tilted);
      case MotionEvent.shaken:
        robot.report(TelemetryEvent.shaken);
      case null:
        return;
    }
    lastMotion = cause;
    lastMotionAt = now;
    notifyListeners();
  }

  // ── Bluetooth ───────────────────────────────────────────────────

  /// From now on talk to the node over Bluetooth instead of through the bridge. Throws a [HardwareException] when that
  /// does not work; the way to the node stays what it was then.
  Future<void> connectBluetooth(NodeAdvert advert) async {
    final scanner = this.scanner;
    if (scanner == null) {
      throw const HardwareException('Bluetooth is not available here');
    }
    final NodeChannel channel;
    try {
      channel = await scanner.connect(advert);
    } on HardwareException {
      rethrow;
    } on Object catch (error) {
      throw HardwareException('$error');
    }
    final link = BluetoothHardwareLink(
      channel,
      readyTimeout: bluetoothTimeout,
      clock: _clock,
    );
    try {
      await link.open();
    } on Object catch (error) {
      link.close();
      throw error is HardwareException ? error : HardwareException('$error');
    }
    // A round with the old way may still be running: let it finish first
    await _running;
    if (_disposed) {
      link.close();
      return;
    }
    bluetoothLost = null;
    _lastNodeId = advert.id;
    _switchTo(link, advert.name);
  }

  /// Back to the bridge on this computer. The app then stays off Bluetooth until [findNode] is asked for.
  Future<void> disconnectBluetooth() async {
    if (!onBluetooth) return;
    _stayOff = true;
    await _running;
    if (_disposed) return;
    bluetoothLost = null;
    _switchTo(_bridge, null);
  }

  /// Look for the node by itself when it is needed: the bridge has no real node (no cable), the app is not on Bluetooth
  /// yet, and the user did not let go of it. Called when the app starts, every [searchEvery], and when the sheet opens.
  Future<void> searchIfNeeded() async {
    if (_disposed || !canBluetooth || onBluetooth || _stayOff) return;
    // A real node on the cable is the better way: only the software node of the bridge (or none) gives way
    if (nodeConnected && !virtual) return;
    // A phone that cannot use Bluetooth will not be able to in a few seconds either
    if (bluetoothPhase == BluetoothPhase.radioUnavailable) return;
    await findNode();
  }

  /// Search for the node, connect to the one with the strongest signal, and tell where it stands in [bluetoothPhase].
  /// Never throws. [again] is the user asking for it (the retry button): that also ends a stay-off.
  Future<void> findNode({bool again = false}) {
    final scanner = this.scanner;
    if (_disposed || scanner == null || onBluetooth) return Future.value();
    if (again) _stayOff = false;
    return _finding ??= _find(scanner).whenComplete(() => _finding = null);
  }

  Future<void> _find(NodeScanner scanner) async {
    _setPhase(BluetoothPhase.searching);
    try {
      final radio = await scanner.state();
      if (_disposed) return;
      if (radio != RadioState.ready) {
        _setPhase(switch (radio) {
          RadioState.off => BluetoothPhase.radioOff,
          RadioState.unauthorized => BluetoothPhase.radioUnauthorized,
          _ => BluetoothPhase.radioUnavailable,
        });
        return;
      }
      final advert = await _bestNode(scanner);
      if (_disposed) return;
      if (advert == null) {
        _setPhase(BluetoothPhase.notFound);
        return;
      }
      _setPhase(BluetoothPhase.connecting, target: advert.name);
      await connectBluetooth(advert);
    } on HardwareException catch (error) {
      _setPhase(BluetoothPhase.failed, problem: error.message);
    } on Object catch (error) {
      _setPhase(BluetoothPhase.failed, problem: '$error');
    }
  }

  /// Listen for our nodes until the scan is over, or until [pickAfter] after the first one was heard; take the one we
  /// had before, or else the closest (null: none heard)
  Future<NodeAdvert?> _bestNode(NodeScanner scanner) async {
    final done = Completer<NodeAdvert?>();
    var heard = const <NodeAdvert>[];
    Timer? grace;
    Timer? safety;
    StreamSubscription<List<NodeAdvert>>? subscription;
    void finish() {
      if (done.isCompleted) return;
      NodeAdvert? best;
      for (final advert in heard) {
        if (advert.id == _lastNodeId) {
          best = advert;
          break;
        }
        if (best == null || (advert.rssi ?? -999) > (best.rssi ?? -999)) {
          best = advert;
        }
      }
      done.complete(best);
    }

    try {
      subscription = scanner
          .scan(timeout: searchTimeout)
          .listen(
            (found) {
              heard = found;
              if (found.isNotEmpty) grace ??= Timer(pickAfter, finish);
            },
            onError: (Object error) {
              if (done.isCompleted) return;
              done.completeError(
                error is HardwareException
                    ? error
                    : HardwareException('$error'),
              );
            },
            onDone: finish,
          );
      // A scan that never ends must not keep the app searching for ever
      safety = Timer(searchTimeout + const Duration(seconds: 2), finish);
      return await done.future;
    } finally {
      grace?.cancel();
      safety?.cancel();
      unawaited(subscription?.cancel());
      await scanner.stopScan();
    }
  }

  void _setPhase(BluetoothPhase phase, {String? target, String? problem}) {
    if (_disposed) return;
    if (phase == bluetoothPhase &&
        target == bluetoothTarget &&
        problem == bluetoothProblem) {
      return;
    }
    bluetoothPhase = phase;
    bluetoothTarget = target;
    bluetoothProblem = problem;
    notifyListeners();
  }

  void _switchTo(HardwareLink link, String? bluetooth) {
    final old = _link;
    _link = link;
    if (!identical(old, _bridge)) old.close();
    bluetoothName = bluetooth;
    bluetoothPhase = bluetooth == null
        ? BluetoothPhase.idle
        : BluetoothPhase.connected;
    bluetoothTarget = null;
    bluetoothProblem = null;
    _nextTry = null;
    _zeroed = false;
    if (muted) unawaited(link.mute(true).catchError((Object _) {}));
    // What the other way to the node said does not hold for this one
    nodeConnected = false;
    capabilities = const [];
    imu = null;
    detail = '';
    _motion = _newMotion();
    _retime();
    notifyListeners();
    unawaited(tick());
  }

  // ── rounds ──────────────────────────────────────────────────────

  /// One round with the node: push the state, handle the presses. Never throws. When a round is already running, the
  /// caller waits for it, and one more round follows right after it (what changed meanwhile goes out too).
  Future<void> tick() {
    if (_disposed) return Future.value();
    final running = _running;
    if (running != null) {
      _again = true;
      return running;
    }
    return _running = _rounds();
  }

  Future<void> _rounds() async {
    try {
      do {
        _again = false;
        await _round();
      } while (_again && !_disposed);
    } finally {
      _running = null;
    }
  }

  Future<void> _round() async {
    final waitUntil = _nextTry;
    if (waitUntil != null && _clock().isBefore(waitUntil)) return;
    final link = _link;
    try {
      final robot = _active;
      final wanted = robot == null
          ? HardwareState.none
          : hardwareStateFor(robot.status);
      final reply = await link.push(
        robot == null ? '' : (robot.profile?.name ?? robot.name),
        wanted,
      );
      // The app closed, or the way to the node was changed, while it was answering
      if (_disposed || !identical(link, _link)) return;
      _pushed = wanted;
      _nextTry = null;
      _update(
        reachable: true,
        connected: reply.connected,
        isVirtual: reply.mode == 'virtual',
        text: reply.detail,
        shown: wanted,
        abilities: reply.capabilities,
        reading: reply.imu,
      );
      for (final press in reply.buttons) {
        // The robot that is shown now answers the button; the press may belong to an older moment, never mind
        _active?.hardwareButton(long: press.long);
      }
      // The first reading of the sensor after the node connected: lying here is lying flat
      if (!connected(reply) || reply.imu == null) {
        if (!connected(reply)) _zeroed = false;
      } else if (autoZero && !_zeroed) {
        _zeroed = true;
        unawaited(zero());
      }
      _useMotion(reply);
    } on HardwareException catch (error) {
      if (_disposed || !identical(link, _link)) return;
      if (!identical(link, _bridge)) {
        // Bluetooth dropped (out of range, the node lost power): back to the bridge, and say why
        bluetoothLost = error.message;
        _switchTo(_bridge, null);
        // Started for real: look for the node again at once, it may only have been a moment out of range
        if (_searchTimer != null) unawaited(searchIfNeeded());
        return;
      }
      _nextTry = _clock().add(retryAfter);
      _update(
        reachable: false,
        connected: false,
        isVirtual: false,
        text: error.message,
        shown: state,
        abilities: const [],
        reading: null,
      );
    }
  }

  /// The node answered and has a motion sensor
  bool connected(HardwareReply reply) =>
      reply.connected && reply.capabilities.contains('imu');

  void _update({
    required bool reachable,
    required bool connected,
    required bool isVirtual,
    required String text,
    required HardwareState shown,
    required List<String> abilities,
    required ImuSample? reading,
  }) {
    final changed =
        reachable != bridgeReachable ||
        connected != nodeConnected ||
        isVirtual != virtual ||
        text != detail ||
        shown != state ||
        reading != imu ||
        !listEquals(abilities, capabilities);
    bridgeReachable = reachable;
    nodeConnected = connected;
    virtual = isVirtual;
    detail = text;
    state = shown;
    capabilities = abilities;
    imu = reading;
    _retime();
    if (changed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _timer?.cancel();
    _searchTimer?.cancel();
    _detach();
    if (!identical(_link, _bridge)) _link.close();
    _bridge.close();
    super.dispose();
  }
}
