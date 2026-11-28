import 'package:bot/l10n/app_localizations.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/node_protocol.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/sensors/motion_detector.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/ui/widgets/hardware_colour.dart';
import 'package:bot/src/ui/widgets/hardware_mute_button.dart';
import 'package:bot/src/ui/widgets/imu_strip.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_hardware.dart';

/// A reading of a node that lies flat and still, with the gyro and the temperature given
ImuSample sample({
  double tilt = 0,
  double gx = 0,
  double gy = 0,
  double gz = 0,
  double temperature = 21,
  double ax = 0,
  double az = 1,
}) => ImuSample(
  ax: ax,
  ay: 0,
  az: az,
  gx: gx,
  gy: gy,
  gz: gz,
  temperature: temperature,
  tilt: tilt,
);

RobotSimulator robot() => RobotSimulator(api: MockRobotApi(), name: 'R');

Widget app(Widget child, {String language = 'nl'}) => MaterialApp(
  locale: Locale(language),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

void main() {
  group('what the sensor does to the robot, without anyone switching it on', () {
    DateTime now = DateTime(2026, 10, 23, 12);
    late FakeLink link;
    late HardwareNode node;
    late RobotSimulator sim;

    setUp(() {
      now = DateTime(2026, 10, 23, 12);
      link = FakeLink()
        ..mode = 'serial'
        ..capabilities = const ['imu']
        ..imu = sample();
      // The defaults: the sensor controls the robot, and the first reading is the flat position
      node = HardwareNode(link: link, clock: () => now);
      sim = robot();
      node.attach(sim, notify: false);
    });
    tearDown(() => node.dispose());

    Future<void> pass(Duration time) async {
      now = now.add(time);
      await node.tick();
    }

    test('the sensor controls the robot from the start', () {
      expect(node.imuControlsRobot, isTrue);
    });

    test('tells the node that it lies flat when its sensor reads for the first time, and not again', () async {
      await node.tick();
      expect(link.zeroed, 1);
      await pass(const Duration(seconds: 1));
      await pass(const Duration(seconds: 1));
      expect(link.zeroed, 1);
    });

    test('does it again when the node was gone and comes back', () async {
      await node.tick();
      link.nodeThere = false;
      await pass(const Duration(seconds: 1));
      link.nodeThere = true;
      await pass(const Duration(seconds: 1));
      expect(link.zeroed, 2);
    });

    test('does not do it when it is told not to', () async {
      final own = FakeLink()
        ..capabilities = const ['imu']
        ..imu = sample();
      final plain = HardwareNode(link: own, autoZero: false);
      await plain.tick();
      expect(own.zeroed, 0);
      plain.dispose();
    });

    test('a node that is tilted over gets the robot stuck', () async {
      link.imu = sample(tilt: 80);
      await node.tick();
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.stuck);
      expect(node.lastMotion, MotionCause.tilt);
      expect(node.lastMotionAt, now);
    });

    test('a node that is turned round fast sets off the alarm', () async {
      link.imu = sample(gx: 60, gy: 150, gz: 90);
      await node.tick();
      expect(sim.status, RobotStatus.alarm);
      expect(node.lastMotion, MotionCause.spin);
    });

    test('a slow turn is not a shake', () async {
      link.imu = sample(gz: 90);
      await node.tick();
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.available);
      expect(node.lastMotion, isNull);
    });

    test('a hand on the chip, that warms it, sets off the alarm', () async {
      link.imu = sample(temperature: 21);
      await node.tick();
      for (var i = 0; i < 6; i++) {
        link.imu = sample(temperature: 21 + i * 0.4);
        await pass(const Duration(seconds: 1));
      }
      expect(sim.status, RobotStatus.alarm);
      expect(node.lastMotion, MotionCause.heat);
    });

    test('a node that is only a little warmer is left alone', () async {
      for (var i = 0; i < 20; i++) {
        link.imu = sample(temperature: 21 + i * 0.03);
        await pass(const Duration(seconds: 2));
      }
      expect(sim.status, RobotStatus.available);
    });

    test('a jolt is a shake', () async {
      await node.tick();
      link.jolt = 1.7;
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.alarm);
      expect(node.lastMotion, MotionCause.shake);
    });

    test('tells its listeners what happened', () async {
      var heard = 0;
      node.addListener(() => heard++);
      await node.tick();
      final before = heard;
      link.imu = sample(gx: 400);
      await node.tick();
      expect(heard, greaterThan(before));
    });

    test('switching the sensor off stops all of it, and switching it on makes this position the flat one', () async {
      await node.tick();
      node.setImuControlsRobot(false);
      link.imu = sample(gx: 400, tilt: 90);
      await pass(const Duration(seconds: 1));
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.available);

      final zeroed = link.zeroed;
      node.setImuControlsRobot(true);
      await Future<void>.delayed(Duration.zero);
      expect(link.zeroed, zeroed + 1);
    });
  });

  group('the detector for turning and touching', () {
    final t0 = DateTime(2026, 10, 23, 12);
    DateTime at(int seconds) => t0.add(Duration(seconds: seconds));

    test('turning faster than 150 degrees a second is a shake, once in a while', () {
      final detector = MotionDetector();
      expect(detector.addSpin(100, at(0)), isNull);
      expect(detector.addSpin(160, at(1)), MotionEvent.shaken);
      expect(detector.addSpin(300, at(2)), isNull); // cooldown
      expect(detector.addSpin(300, at(5)), MotionEvent.shaken);
    });

    test('a rise of 1.5 degrees within half a minute is a touch', () {
      final detector = MotionDetector();
      expect(detector.addHeat(21.0, at(0)), isNull);
      expect(detector.addHeat(21.6, at(5)), isNull);
      expect(detector.addHeat(22.3, at(10)), isNull);
      expect(detector.addHeat(22.6, at(15)), MotionEvent.shaken);
    });

    test('staying warm is not a second touch, a new rise is', () {
      final detector = MotionDetector();
      detector.addHeat(21, at(0));
      expect(detector.addHeat(23, at(2)), MotionEvent.shaken);
      expect(detector.addHeat(23.2, at(10)), isNull);
      expect(detector.addHeat(23.1, at(20)), isNull);
      expect(detector.addHeat(24.8, at(30)), MotionEvent.shaken);
    });

    test('a slow warming over minutes is the room, not a hand', () {
      final detector = MotionDetector();
      for (var second = 0; second < 600; second += 5) {
        expect(detector.addHeat(21 + second * 0.002, at(second)), isNull);
      }
    });

    test('a cooling chip is nothing', () {
      final detector = MotionDetector();
      detector.addHeat(25, at(0));
      expect(detector.addHeat(22, at(10)), isNull);
      expect(detector.addHeat(21, at(20)), isNull);
    });

    test('the sensor tells how fast it turns whatever the axis', () {
      expect(sample(gx: 3, gy: 4).spin, 5);
      expect(sample().spin, 0);
    });
  });

  group('the buzzer of the node', () {
    test('is silenced and let go again over the link', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      expect(node.muted, isFalse);
      await node.setMuted(true);
      expect(node.muted, isTrue);
      await node.setMuted(false);
      expect(link.mutes, [true, false]);
      node.dispose();
    });

    test('is not asked twice for the same thing', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      await node.setMuted(true);
      await node.setMuted(true);
      expect(link.mutes, [true]);
      node.dispose();
    });

    test('stays silent when the node cannot be reached, and the screen still says so', () async {
      final link = _MuteFails();
      final node = HardwareNode(link: link);
      await node.setMuted(true);
      expect(node.muted, isTrue);
      node.dispose();
    });

    test('is silenced on the node that takes over, over Bluetooth', () async {
      final bridge = FakeLink();
      final scanner = FakeScanner();
      final node = HardwareNode(
        link: bridge,
        scanner: scanner,
        bluetoothTimeout: const Duration(milliseconds: 100),
      );
      await node.setMuted(true);
      await node.connectBluetooth(scanner.nodes.first);
      await Future<void>.delayed(Duration.zero);
      expect(scanner.channels['AA:BB']!.lines, contains('MUTE 1'));
      node.dispose();
    });

    test('the words of the line', () {
      expect(muteLine(true), 'MUTE 1');
      expect(muteLine(false), 'MUTE 0');
    });
  });

  group('the LED colours on the screen', () {
    test('are green for every state where the robot is fine, red for a problem', () {
      const green = Color(0xFF22C55E);
      for (final state in [
        HardwareState.ok,
        HardwareState.charging,
        HardwareState.busy,
        HardwareState.waiting,
      ]) {
        expect(hardwareColour(state), green, reason: state.name);
      }
      expect(hardwareColour(HardwareState.defect), const Color(0xFFEF4444));
      expect(hardwareColour(HardwareState.alarm), const Color(0xFFEF4444));
    });
  });

  group('on the screen', () {
    testWidgets('the mute button is there with a node, silences it and says what a tap does next', (tester) async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareMuteButton(node: node)));

      expect(find.byKey(const Key('hardware-mute')), findsOneWidget);
      expect(find.byTooltip('Buzzer dempen'), findsOneWidget);
      await tester.tap(find.byKey(const Key('hardware-mute')));
      await tester.pump();
      expect(node.muted, isTrue);
      expect(link.mutes, [true]);
      expect(find.byTooltip('Buzzer weer aanzetten'), findsOneWidget);

      await tester.tap(find.byKey(const Key('hardware-mute')));
      await tester.pump();
      expect(node.muted, isFalse);
      expect(link.mutes, [true, false]);
      node.dispose();
    });

    testWidgets('the mute button is not there without a node', (tester) async {
      final node = HardwareNode(link: FakeLink()..nodeThere = false);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareMuteButton(node: node)));
      expect(find.byKey(const Key('hardware-mute')), findsNothing);
      node.dispose();
    });

    testWidgets('the mute button speaks the four languages', (tester) async {
      final node = HardwareNode(link: FakeLink());
      await tester.runAsync(node.tick);
      const tooltips = {
        'nl': 'Buzzer dempen',
        'en': 'Mute the buzzer',
        'fr': 'Couper le buzzer',
        'de': 'Buzzer stummschalten',
      };
      for (final MapEntry(key: language, value: tooltip) in tooltips.entries) {
        await tester.pumpWidget(
          app(HardwareMuteButton(node: node), language: language),
        );
        expect(find.byTooltip(tooltip), findsOneWidget, reason: language);
      }
      node.dispose();
    });

    testWidgets('the strip says what the sensor did to the robot, in the four languages', (tester) async {
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = sample(gx: 400);
      final node = HardwareNode(link: link);
      node.attach(robot(), notify: false);
      await tester.runAsync(node.tick);
      expect(node.lastMotion, MotionCause.spin);

      const texts = {
        'nl': 'Laatste melding: snel gedraaid (alarm)',
        'en': 'Last alert: turned fast (alarm)',
        'fr': 'Dernière alerte : tourné vite (alarme)',
        'de': 'Letzte Meldung: schnell gedreht (Alarm)',
      };
      for (final MapEntry(key: language, value: text) in texts.entries) {
        await tester.pumpWidget(app(ImuStrip(node: node), language: language));
        expect(
          tester.widget<Text>(find.byKey(const Key('strip-last'))).data,
          text,
          reason: language,
        );
      }
      node.dispose();
    });

    testWidgets('the strip says nothing about it while nothing happened', (tester) async {
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = sample();
      final node = HardwareNode(link: link);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      expect(find.byKey(const Key('strip-last')), findsNothing);
      node.dispose();
    });
  });
}

class _MuteFails extends FakeLink {
  @override
  Future<void> mute(bool on) async => throw const HardwareException('gone');
}
