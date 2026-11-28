import 'dart:math' as math;

enum MotionEvent { tilted, shaken }

/// Turns accelerometer readings (m/s², gravity included) into robot events.
///
/// The phone lies flat, screen up, like the body of the robot:
/// - tilted: the phone leans more than [tiltDegrees] for [tiltHold] (fallen over)
/// - shaken: a jolt of more than [shakeThreshold] above gravity (lifted, kicked)
///
/// The motion sensor of the ESP32 node also counts as shaken: [spinDegrees] a second (it is turned round) and a rise of
/// [heatRise] degrees within [heatWindow] (a hand on it: touching warms the chip).
class MotionDetector {
  MotionDetector({
    this.tiltDegrees = 50,
    this.recoverDegrees = 30,
    this.tiltHold = const Duration(milliseconds: 600),
    this.shakeThreshold = 12,
    this.shakeCooldown = const Duration(seconds: 3),
    this.spinDegrees = 150,
    this.heatRise = 1.5,
    this.heatWindow = const Duration(seconds: 30),
  });

  final double tiltDegrees;
  final double recoverDegrees;
  final Duration tiltHold;
  final double shakeThreshold;
  final Duration shakeCooldown;

  /// Turning faster than this, in degrees a second, is a shake
  final double spinDegrees;

  /// A temperature that rises by this much (°C) within [heatWindow] is a touch
  final double heatRise;
  final Duration heatWindow;

  static const double gravity = 9.81;

  DateTime? _tiltSince;
  bool _tilted = false;
  DateTime? _lastShake;
  final List<(DateTime, double)> _temperatures = [];

  /// The angle between the screen normal and gravity, in degrees (0 = flat)
  static double tiltAngle(double x, double y, double z) {
    final magnitude = math.sqrt(x * x + y * y + z * z);
    if (magnitude == 0) return 0;
    return math.acos((z / magnitude).clamp(-1.0, 1.0)) * 180 / math.pi;
  }

  /// Feed one reading; returns an event at most once per tilt or shake.
  MotionEvent? add(double x, double y, double z, DateTime at) {
    final magnitude = math.sqrt(x * x + y * y + z * z);
    return addTilt(tiltAngle(x, y, z), magnitude - gravity, at);
  }

  /// Feed a sensor that tells the tilt itself: [angle] is the lean in degrees (0 = flat) and [deviation] how far the
  /// acceleration is from gravity, in m/s² (the MPU-6050 on the ESP32 node measures its tilt from its zero point).
  MotionEvent? addTilt(double angle, double deviation, DateTime at) {
    if (deviation.abs() > shakeThreshold) return _shaken(at);

    if (_tilted) {
      if (angle < recoverDegrees) {
        _tilted = false;
        _tiltSince = null;
      }
      return null;
    }
    if (angle < tiltDegrees) {
      _tiltSince = null;
      return null;
    }
    final since = _tiltSince ??= at;
    if (at.difference(since) >= tiltHold) {
      _tilted = true;
      return MotionEvent.tilted;
    }
    return null;
  }

  /// A jolt that was seen between two readings (the hardest one, in m/s² away from gravity): only a shake counts.
  MotionEvent? addJolt(double deviation, DateTime at) =>
      deviation.abs() > shakeThreshold ? _shaken(at) : null;

  /// A sensor that is turned round: [dps] is how fast it turns, in degrees a second, whatever the axis
  MotionEvent? addSpin(double dps, DateTime at) =>
      dps >= spinDegrees ? _shaken(at) : null;

  /// The temperature of the sensor chip: a hand on it warms it, so a rise of [heatRise] within [heatWindow] (counted from
  /// the coolest reading in that time) is a touch. Afterwards it must rise by that much again.
  MotionEvent? addHeat(double celsius, DateTime at) {
    _temperatures
      ..removeWhere((entry) => at.difference(entry.$1) > heatWindow)
      ..add((at, celsius));
    final coolest = _temperatures.map((entry) => entry.$2).reduce(math.min);
    if (celsius - coolest < heatRise) return null;
    // Counted from here on: staying warm is not a second touch
    _temperatures
      ..clear()
      ..add((at, celsius));
    return _shaken(at);
  }

  MotionEvent? _shaken(DateTime at) {
    final last = _lastShake;
    if (last == null || at.difference(last) >= shakeCooldown) {
      _lastShake = at;
      return MotionEvent.shaken;
    }
    return null; // during a shake the angle means nothing
  }
}
