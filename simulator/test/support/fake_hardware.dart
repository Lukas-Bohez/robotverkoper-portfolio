import 'dart:async';
import 'dart:convert';

import 'package:bot/src/hardware/bluetooth_link.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/node_protocol.dart';

/// The bridge in memory: remembers what it was told, and hands over the presses of the button once
class FakeLink implements HardwareLink {
  final List<(String, HardwareState)> pushed = [];
  final List<int> beeps = [];
  int zeroed = 0;
  bool closed = false;
  List<ButtonPress> presses = [];
  bool reachable = true;
  bool nodeThere = true;
  String mode = 'serial';

  /// What the motion sensor says in the next answers
  List<String> capabilities = const [];
  ImuSample? imu;
  double jolt = 0;

  @override
  Future<HardwareReply> push(String robot, HardwareState state) async {
    if (!reachable) throw const HardwareException('connection refused');
    pushed.add((robot, state));
    final buttons = presses;
    presses = [];
    final hardest = jolt;
    jolt = 0;
    return HardwareReply(
      connected: nodeThere,
      mode: mode,
      detail: 'ok',
      buttons: buttons,
      capabilities: capabilities,
      imu: imu,
      jolt: hardest,
    );
  }

  @override
  Future<void> beep(int count) async => beeps.add(count);

  final List<bool> mutes = [];

  @override
  Future<void> mute(bool on) async => mutes.add(on);

  @override
  Future<void> zero() async => zeroed++;

  @override
  void close() => closed = true;
}

/// A reading of the sensor lying flat (or leaning: [tilt] degrees from flat, the way the node reports it)
ImuSample reading({double tilt = 0, double az = 1, double ax = 0}) => ImuSample(
  ax: ax,
  ay: 0,
  az: az,
  gx: 0,
  gy: 0,
  gz: 0,
  temperature: 24.5,
  tilt: tilt,
);

/// A node on Bluetooth that we control: it records what the app writes (as lines) and can say things
class FakeChannel implements NodeChannel {
  FakeChannel({this.name = 'RobotNode-AB12', this.chunkSize = 20, this.answers = true});

  @override
  final String name;
  @override
  final int chunkSize;

  /// Whether the node answers HELLO with READY (false: a Bluetooth device that is no node)
  bool answers;

  /// Every write, as it was cut up
  final List<List<int>> writes = [];
  final List<String> lines = [];
  final StreamController<List<int>> _incoming = StreamController<List<int>>();
  final Completer<void> _closed = Completer<void>();
  final LineAssembler _assembler = LineAssembler();
  bool disconnected = false;
  bool failWrites = false;

  @override
  Stream<List<int>> get incoming => _incoming.stream;

  @override
  Future<void> get closed => _closed.future;

  @override
  Future<void> write(List<int> chunk) async {
    if (failWrites || disconnected) throw StateError('device is disconnected');
    writes.add(chunk);
    for (final line in _assembler.push(chunk)) {
      lines.add(line);
      if (line == helloLine && answers) say('READY esp32-node 1.1 imu ble');
    }
  }

  /// The node says a line (in one piece), or the bytes of it as they come
  void say(String line) => _incoming.add(utf8.encode('$line\n'));
  void sayBytes(List<int> bytes) => _incoming.add(bytes);

  /// The node walks away or loses power
  void drop() {
    disconnected = true;
    if (!_closed.isCompleted) _closed.complete();
    unawaited(_incoming.close());
  }

  @override
  Future<void> close() async {
    disconnected = true;
    if (!_closed.isCompleted) _closed.complete();
  }
}

/// Finds nodes that we hand it, and connects to them
class FakeScanner implements NodeScanner {
  FakeScanner({this.radio = RadioState.ready, List<NodeAdvert>? nodes})
    : nodes = nodes ?? [const NodeAdvert(id: 'AA:BB', name: 'RobotNode-AB12', rssi: -61)];

  RadioState radio;
  List<NodeAdvert> nodes;
  final Map<String, FakeChannel> channels = {};
  Object? connectError;

  /// The scan itself fails (the radio went away)
  Object? scanError;

  /// Holds back the answer of [state] until it completes (a search that is still going on)
  Completer<void>? gate;
  int scans = 0;
  int stops = 0;

  @override
  Future<RadioState> state() async {
    await gate?.future;
    return radio;
  }

  @override
  Stream<List<NodeAdvert>> scan({
    Duration timeout = const Duration(seconds: 8),
  }) async* {
    scans++;
    final error = scanError;
    if (error != null) throw error;
    if (nodes.isNotEmpty) yield nodes;
  }

  @override
  Future<void> stopScan() async => stops++;

  @override
  Future<NodeChannel> connect(NodeAdvert advert) async {
    final error = connectError;
    if (error != null) throw error;
    // A connection that was ended is a new one the next time
    final known = channels[advert.id];
    if (known != null && !known.disconnected) return known;
    return channels[advert.id] = FakeChannel(name: advert.name);
  }
}
