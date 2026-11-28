import 'dart:async';

import 'hardware_link.dart';
import 'node_protocol.dart';

/// A node that was found while scanning: the ESP32 advertises the Nordic UART service (hardware/esp32-node) under the
/// name `RobotNode-XXXX`
class NodeAdvert {
  const NodeAdvert({required this.id, required this.name, this.rssi});

  /// The address the platform knows it by (a MAC address, a UUID on Apple devices)
  final String id;
  final String name;

  /// Signal strength in dBm: closer is higher (-50 is near, -90 is far)
  final int? rssi;

  /// The start of the name the firmware advertises under (`RobotNode-AB12`)
  static const namePrefix = 'RobotNode';

  /// The Nordic UART service the firmware advertises, in lower case
  static const serviceUuid = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';

  /// Whether a device that was heard is one of our nodes: it advertises the serial service of the node, or carries its
  /// name. Everything else in range (headphones, watches, TVs, other boards) is not shown and not tried.
  static bool looksLikeNode({
    required String name,
    Iterable<String> serviceUuids = const [],
  }) =>
      name.toLowerCase().startsWith(namePrefix.toLowerCase()) ||
      serviceUuids.any((uuid) => uuid.toLowerCase() == serviceUuid);
}

/// Whether this device can talk Bluetooth right now
enum RadioState { ready, off, unauthorized, unavailable }

/// A Bluetooth connection to one node, as the bytes of a serial line (the Nordic UART service)
abstract class NodeChannel {
  String get name;

  /// How many bytes one write may hold (the packet size minus its header; 20 when nothing bigger was agreed)
  int get chunkSize;

  /// What the node sends (notifications), in pieces of at most a packet
  Stream<List<int>> get incoming;

  /// Completes when the connection is gone, whoever ended it
  Future<void> get closed;
  Future<void> write(List<int> chunk);
  Future<void> close();
}

/// Finds nodes and connects to one. The real one is in flutter_blue_scanner.dart; the tests use a fake.
abstract class NodeScanner {
  Future<RadioState> state();

  /// Our nodes in range (see [NodeAdvert.looksLikeNode]; no other device), each time a new one shows up; the stream ends
  /// when the scan is over or cancelled
  Stream<List<NodeAdvert>> scan({
    Duration timeout = const Duration(seconds: 8),
  });
  Future<void> stopScan();

  /// Throws a [HardwareException] when it does not work
  Future<NodeChannel> connect(NodeAdvert advert);
}

/// Talks to the node over Bluetooth, with the same lines as the USB cable, but without the bridge: what the bridge
/// does on the computer (say HELLO, repeat the state as the heartbeat, collect the buttons and the readings of the
/// motion sensor) this link does itself.
class BluetoothHardwareLink implements HardwareLink {
  BluetoothHardwareLink(
    this.channel, {
    this.readyTimeout = const Duration(seconds: 5),
    DateTime Function()? clock,
  }) : _clock = clock ?? DateTime.now;

  final NodeChannel channel;

  /// How long the node may take to answer HELLO
  final Duration readyTimeout;
  final DateTime Function() _clock;

  /// A reading of the motion sensor older than this is not given on any more (as on the bridge)
  static const Duration imuStale = Duration(seconds: 3);

  /// The node counts at most this many presses nobody collected
  static const int maxPresses = 20;

  final LineAssembler _lines = LineAssembler();
  final Completer<void> _ready = Completer<void>();
  StreamSubscription<List<int>>? _subscription;
  String? _lost;
  List<String> _capabilities = const [];
  ImuSample? _imu;
  DateTime? _imuAt;
  double _jolt = 0;
  final List<ButtonPress> _buttons = [];
  int _pressed = 0;

  /// Starts listening and says HELLO; completes when the node answered READY. Throws a [HardwareException] when it does
  /// not (a Bluetooth device that is no node, or a firmware without Bluetooth).
  Future<void> open() async {
    _subscription = channel.incoming.listen(
      _onBytes,
      onError: (Object error) => _lost ??= '$error',
      onDone: () => _lost ??= 'The Bluetooth connection was closed',
    );
    unawaited(
      channel.closed.then<void>(
        (_) => _lost ??= 'The Bluetooth connection was closed',
        onError: (Object error) => _lost ??= '$error',
      ),
    );
    await _write(helloLine);
    try {
      await _ready.future.timeout(readyTimeout);
    } on TimeoutException {
      throw const HardwareException(
        'The node does not answer over Bluetooth. Is this an ESP32 node with the firmware of hardware/esp32-node?',
      );
    }
  }

  void _onBytes(List<int> bytes) {
    for (final line in _lines.push(bytes)) {
      switch (parseNodeLine(line)) {
        case NodeReady(:final capabilities):
          _capabilities = capabilities;
          if (!_ready.isCompleted) _ready.complete();
        case NodeImu(:final sample):
          _imu = sample;
          _imuAt = _clock();
          // How hard the sensor was jolted, in either direction (a drop reads less than 1 g)
          final jolt = sample.deviation.abs();
          if (jolt > _jolt) _jolt = jolt;
        case NodeButton(:final long):
          _buttons.add(ButtonPress(id: ++_pressed, long: long));
          // The app might not be asking: do not pile up presses for ever
          if (_buttons.length > maxPresses) _buttons.removeAt(0);
        case NodePong() || NodeLog() || null:
          break;
      }
    }
  }

  Future<void> _write(String line) async {
    final lost = _lost;
    if (lost != null) throw HardwareException(lost);
    try {
      for (final chunk in bluetoothChunks(line, size: channel.chunkSize)) {
        await channel.write(chunk);
      }
    } on HardwareException {
      rethrow;
    } on Object catch (error) {
      throw HardwareException('$error');
    }
  }

  @override
  Future<HardwareReply> push(String robot, HardwareState state) async {
    // Every second: that is also the heartbeat the firmware waits for (after 6 seconds it blinks white)
    await _write(stateLine(state.name));
    final imu = _imu;
    final at = _imuAt;
    final fresh = imu != null && at != null && _clock().difference(at) <= imuStale
        ? imu
        : null;
    final reply = HardwareReply(
      connected: true,
      mode: 'bluetooth',
      detail: 'Bluetooth: ${channel.name}',
      buttons: List.of(_buttons),
      capabilities: _capabilities,
      imu: fresh,
      jolt: (_jolt * 100).roundToDouble() / 100,
    );
    _buttons.clear();
    _jolt = 0;
    return reply;
  }

  @override
  Future<void> beep(int count) => _write(beepLine(count));

  @override
  Future<void> mute(bool on) => _write(muteLine(on));

  @override
  Future<void> zero() => _write(zeroLine);

  @override
  void close() {
    unawaited(_subscription?.cancel());
    unawaited(channel.close().catchError((Object _) {}));
  }
}
