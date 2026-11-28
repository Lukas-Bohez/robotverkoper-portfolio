import 'dart:convert';
import 'dart:math' as math;

// The conversation with the ESP32 node, as lines of text. One line is one message, ended by "\n". The firmware
// (hardware/esp32-node), the bridge (hardware/bridge/src/protocol.ts) and this file use the same words, and they are
// written out for people in hardware/README.md. The app speaks it itself over Bluetooth; over USB the bridge does.
//
//   app → node    HELLO, STATE <state>, BEEP [n], MUTE 0|1, ZERO, IMU 0|1 [hz]
//   node → app    READY <name> <version> [imu] [ble], IMU ax ay az gx gy gz t tilt, BUTTON short|long, PONG, LOG <text>

/// One reading of the motion sensor (MPU-6050) on the node. It lies flat: z is up, about +1 g.
class ImuSample {
  const ImuSample({
    required this.ax,
    required this.ay,
    required this.az,
    required this.gx,
    required this.gy,
    required this.gz,
    required this.temperature,
    required this.tilt,
  });

  /// The JSON of the bridge: `{ax, ay, az, gx, gy, gz, temperature, tilt}`; null when it is not a reading
  static ImuSample? fromJson(Object? json) {
    if (json is! Map<String, dynamic>) return null;
    final values = [
      for (final key in _keys) (json[key] as num?)?.toDouble(),
    ];
    if (values.any((value) => value == null || !value.isFinite)) return null;
    return ImuSample(
      ax: values[0]!,
      ay: values[1]!,
      az: values[2]!,
      gx: values[3]!,
      gy: values[4]!,
      gz: values[5]!,
      temperature: values[6]!,
      tilt: values[7]!,
    );
  }

  static const _keys = ['ax', 'ay', 'az', 'gx', 'gy', 'gz', 'temperature', 'tilt'];

  /// Acceleration in g, gravity included
  final double ax;
  final double ay;
  final double az;

  /// Rotation in degrees a second
  final double gx;
  final double gy;
  final double gz;

  /// Chip temperature in °C
  final double temperature;

  /// The angle between the sensor and where it was zeroed, in degrees (0 = lying flat)
  final double tilt;

  /// How far the total acceleration is from 1 g, in g: a sensor at rest reads 1 g, a jolt or a fall reads more or less
  double get deviation => math.sqrt(ax * ax + ay * ay + az * az) - 1;

  /// How fast the sensor turns, in degrees a second, whatever the axis
  double get spin => math.sqrt(gx * gx + gy * gy + gz * gz);

  @override
  bool operator ==(Object other) =>
      other is ImuSample &&
      other.ax == ax &&
      other.ay == ay &&
      other.az == az &&
      other.gx == gx &&
      other.gy == gy &&
      other.gz == gz &&
      other.temperature == temperature &&
      other.tilt == tilt;

  @override
  int get hashCode => Object.hash(ax, ay, az, gx, gy, gz, temperature, tilt);
}

/// What the node says
sealed class NodeEvent {
  const NodeEvent();
}

/// The node started, or answered HELLO. [capabilities] says what it can do besides the LED, buzzer and button:
/// `imu` (motion sensor) and `ble` (Bluetooth).
final class NodeReady extends NodeEvent {
  const NodeReady(this.name, this.version, this.capabilities);
  final String name;
  final String version;
  final List<String> capabilities;
}

final class NodeImu extends NodeEvent {
  const NodeImu(this.sample);
  final ImuSample sample;
}

/// The button: pressed shortly, or held for 1.5 seconds
final class NodeButton extends NodeEvent {
  const NodeButton({required this.long});
  final bool long;
}

final class NodePong extends NodeEvent {
  const NodePong();
}

/// Anything else the node wants to tell: shown, never acted on. Text that is not ours (boot messages) ends up here too.
final class NodeLog extends NodeEvent {
  const NodeLog(this.text);
  final String text;
}

/// One line of the node as an event; an empty line is nothing
NodeEvent? parseNodeLine(String line) {
  final text = line.trim();
  if (text.isEmpty) return null;
  final parts = text.split(RegExp(r'\s+'));
  final rest = parts.skip(1).toList();
  switch (parts.first) {
    case 'READY':
      return NodeReady(
        rest.isNotEmpty ? rest[0] : 'esp32-node',
        rest.length > 1 ? rest[1] : '?',
        rest.skip(2).toList(),
      );
    case 'IMU':
      // Eight finite numbers, or it is not a reading (a half line from a link that was cut)
      final numbers = [for (final word in rest) double.tryParse(word)];
      if (numbers.length != 8 || numbers.any((n) => n == null || !n.isFinite)) {
        return NodeLog(text);
      }
      return NodeImu(
        ImuSample(
          ax: numbers[0]!,
          ay: numbers[1]!,
          az: numbers[2]!,
          gx: numbers[3]!,
          gy: numbers[4]!,
          gz: numbers[5]!,
          temperature: numbers[6]!,
          tilt: numbers[7]!,
        ),
      );
    case 'BUTTON':
      return rest.isNotEmpty && (rest[0] == 'short' || rest[0] == 'long')
          ? NodeButton(long: rest[0] == 'long')
          : NodeLog(text);
    case 'PONG':
      return const NodePong();
    case 'LOG':
      return NodeLog(rest.join(' '));
    default:
      return NodeLog(text);
  }
}

const helloLine = 'HELLO';
const zeroLine = 'ZERO';
String stateLine(String state) => 'STATE $state';
String beepLine([int count = 1]) => 'BEEP ${count.clamp(1, 9)}';
String muteLine(bool on) => 'MUTE ${on ? 1 : 0}';
String imuStreamLine({required bool on, int hz = 10}) =>
    'IMU ${on ? 1 : 0} ${hz.clamp(1, 50)}';

/// Cuts a stream of bytes into lines, also when a line arrives in pieces (a Bluetooth notification holds 20 bytes)
/// or the lines end with "\r\n"
class LineAssembler {
  String _rest = '';

  /// A node that spams without a newline must not fill the memory
  static const int maxLine = 512;

  List<String> push(List<int> bytes) {
    final parts = (_rest + utf8.decode(bytes, allowMalformed: true)).split('\n');
    _rest = parts.removeLast();
    if (_rest.length > maxLine) _rest = '';
    return [for (final part in parts) part.replaceFirst(RegExp(r'\r$'), '')];
  }
}

/// A line as the pieces to write over Bluetooth: it ends with "\n" and no piece is longer than [size] bytes (what fits
/// in one write when no bigger packet size was agreed)
List<List<int>> bluetoothChunks(String line, {int size = 20}) {
  final bytes = utf8.encode('$line\n');
  return [
    for (var at = 0; at < bytes.length; at += size)
      bytes.sublist(at, math.min(at + size, bytes.length)),
  ];
}
