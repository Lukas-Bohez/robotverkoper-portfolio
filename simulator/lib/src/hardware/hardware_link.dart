import 'dart:convert';

import 'package:http/http.dart' as http;

import '../models/robot.dart';
import 'node_protocol.dart';

/// The states of the ESP32 node (hardware/README.md): the same words as the firmware and the bridge use
enum HardwareState {
  /// green: the robot is fine
  ok,

  /// green, blinking slowly
  charging,

  /// green with a short dark flash every second: on its way with an order, everything fine
  busy,

  /// green, blinking slowly: standing at the shop or the customer
  waiting,

  /// red and the buzzer: a technician has to come
  defect,

  /// red, blinking fast, quick beeps
  alarm,

  /// magenta: stopped by hand
  override,

  /// cyan, blinking slowly: not connected to the platform
  offline,

  /// everything off: no robot to show
  none,
}

/// What the node shows for a robot in this status
HardwareState hardwareStateFor(RobotStatus status) => switch (status) {
  RobotStatus.available => HardwareState.ok,
  RobotStatus.charging => HardwareState.charging,
  RobotStatus.toPickup ||
  RobotStatus.onRoute ||
  RobotStatus.returning => HardwareState.busy,
  RobotStatus.loading || RobotStatus.atDropoff => HardwareState.waiting,
  RobotStatus.stuck || RobotStatus.defect => HardwareState.defect,
  RobotStatus.alarm => HardwareState.alarm,
  RobotStatus.manualOverride => HardwareState.override,
  RobotStatus.offline => HardwareState.offline,
};

/// A press of the button on the node, as the bridge hands it over
class ButtonPress {
  const ButtonPress({required this.id, required this.long});
  final int id;

  /// Held for 1.5 seconds; else a short press
  final bool long;
}

/// What the way to the node answers when the state is pushed
class HardwareReply {
  const HardwareReply({
    required this.connected,
    required this.mode,
    required this.detail,
    this.buttons = const [],
    this.capabilities = const [],
    this.imu,
    this.jolt = 0,
  });

  factory HardwareReply.fromJson(Map<String, dynamic> json) => HardwareReply(
    connected: json['connected'] == true,
    mode: json['mode'] as String? ?? 'searching',
    detail: json['detail'] as String? ?? '',
    buttons: [
      for (final item in json['buttons'] as List<dynamic>? ?? const [])
        if (item is Map<String, dynamic>)
          ButtonPress(
            id: (item['id'] as num?)?.toInt() ?? 0,
            long: item['kind'] == 'long',
          ),
    ],
    capabilities: [
      for (final item in json['capabilities'] as List<dynamic>? ?? const [])
        if (item is String) item,
    ],
    imu: ImuSample.fromJson(json['imu']),
    jolt: (json['jolt'] as num?)?.toDouble() ?? 0,
  );

  /// The node answered READY
  final bool connected;

  /// serial (a real ESP32 on the bridge), virtual (the node in software), bluetooth or searching
  final String mode;
  final String detail;
  final List<ButtonPress> buttons;

  /// What the node can do besides the LED, buzzer and button: `imu` (motion sensor), `ble` (Bluetooth)
  final List<String> capabilities;

  /// The latest reading of the motion sensor; null when there is none, or it is old
  final ImuSample? imu;

  /// The hardest jolt of the sensor since the last reply, in g away from 1 g. The sensor reads ten times a second,
  /// the state goes out once a second: without this a shake between two replies would never be seen.
  final double jolt;
}

class HardwareException implements Exception {
  const HardwareException(this.message);
  final String message;

  @override
  String toString() => 'HardwareException: $message';
}

/// The way to the node: HTTP to the bridge on this computer (hardware/bridge), or Bluetooth straight to the node
abstract class HardwareLink {
  /// Show this robot in this state, and collect the presses of the button since the last time
  Future<HardwareReply> push(String robot, HardwareState state);

  /// Beep the buzzer of the node
  Future<void> beep(int count);

  /// Silence the buzzer of the node (and keep it silent) or let it speak again
  Future<void> mute(bool on);

  /// The node lies flat now: it remembers that as the zero point of its motion sensor
  Future<void> zero();

  void close() {}
}

class HttpHardwareLink implements HardwareLink {
  HttpHardwareLink(
    this.base, {
    http.Client? client,
    this.timeout = const Duration(seconds: 2),
  }) : _client = client ?? http.Client();

  final Uri base;
  final Duration timeout;
  final http.Client _client;

  Future<Map<String, dynamic>> _post(String path, Object body) async {
    try {
      final response = await _client
          .post(
            base.resolve(path),
            headers: {'content-type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(timeout);
      final decoded = jsonDecode(response.body);
      if (response.statusCode >= 400 || decoded is! Map<String, dynamic>) {
        throw HardwareException('The bridge answered ${response.statusCode}');
      }
      return decoded;
    } on HardwareException {
      rethrow;
    } on Object catch (error) {
      throw HardwareException('$error');
    }
  }

  @override
  Future<HardwareReply> push(String robot, HardwareState state) async =>
      HardwareReply.fromJson(
        await _post('state', {'robot': robot, 'state': state.name}),
      );

  @override
  Future<void> beep(int count) async {
    await _post('beep', {'count': count});
  }

  @override
  Future<void> mute(bool on) async {
    await _post('mute', {'on': on});
  }

  @override
  Future<void> zero() async {
    await _post('zero', const <String, Object>{});
  }

  @override
  void close() => _client.close();
}
