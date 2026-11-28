import 'package:bot/l10n/app_localizations.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/hardware_scope.dart';
import 'package:bot/src/hardware/node_protocol.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/ui/fleet_screen.dart';
import 'package:bot/src/ui/widgets/hardware_sheet.dart';
import 'package:bot/src/ui/widgets/imu_strip.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_hardware.dart';

Widget app(Widget child, {String language = 'nl'}) => MaterialApp(
  locale: Locale(language),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

void bigScreen(WidgetTester tester) {
  tester.view.physicalSize = const Size(900, 3000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

/// A node that was asked once: with or without a motion sensor, and with the reading the sensor gave
Future<HardwareNode> asked(
  WidgetTester tester, {
  bool sensor = true,
  ImuSample? sample,
  bool there = true,
  bool read = true,
}) async {
  final link = FakeLink()
    ..nodeThere = there
    ..capabilities = sensor ? const ['imu'] : const []
    ..imu = sensor && read ? (sample ?? reading(tilt: 12.4)) : null;
  final node = HardwareNode(link: link);
  await tester.runAsync(node.tick);
  return node;
}

String textOf(WidgetTester tester, String key) =>
    tester.widget<Text>(find.byKey(Key(key))).data!;

void main() {
  group('the readings of the motion sensor, in view above the robot', () {
    testWidgets('show what the sensor reads', (tester) async {
      final node = await asked(
        tester,
        sample: const ImuSample(
          ax: 0.01,
          ay: -0.02,
          az: 0.98,
          gx: 1.5,
          gy: -0.5,
          gz: 0,
          temperature: 24.8,
          tilt: 12.4,
        ),
      );
      await tester.pumpWidget(app(ImuStrip(node: node)));

      expect(find.byKey(const Key('imu-strip')), findsOneWidget);
      expect(find.text('Bewegingssensor (MPU-6050)'), findsOneWidget);
      expect(textOf(tester, 'strip-acceleration'), '0.01  -0.02  0.98');
      expect(textOf(tester, 'strip-rotation'), '2  -1  0');
      expect(textOf(tester, 'strip-temperature'), '24.8 °C');
      expect(textOf(tester, 'strip-tilt'), 'Kanteling: 12° van vlak');
      node.dispose();
    });

    testWidgets('follow the sensor when it reads something new', (tester) async {
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = reading(tilt: 5);
      final node = HardwareNode(link: link);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      expect(textOf(tester, 'strip-tilt'), contains('5°'));

      link.imu = reading(tilt: 60, ax: 0.8, az: 0.5);
      await tester.runAsync(node.tick);
      await tester.pump();
      expect(textOf(tester, 'strip-tilt'), contains('60°'));
      expect(textOf(tester, 'strip-acceleration'), '0.80  0.00  0.50');
      node.dispose();
    });

    testWidgets('the bar turns red where the robot tips over', (tester) async {
      final node = await asked(tester, sample: reading(tilt: 20));
      await tester.pumpWidget(app(ImuStrip(node: node)));
      final calm = tester
          .widget<LinearProgressIndicator>(find.byKey(const Key('strip-tilt-bar')))
          .color;

      final link = node.link as FakeLink;
      link.imu = reading(tilt: 70);
      await tester.runAsync(node.tick);
      await tester.pump();
      final bar = tester.widget<LinearProgressIndicator>(
        find.byKey(const Key('strip-tilt-bar')),
      );
      expect(bar.color, isNot(calm));
      expect(bar.value, closeTo(70 / 90, 1e-9));
      node.dispose();
    });

    testWidgets('say that they are on their way while the sensor has not read yet', (tester) async {
      final node = await asked(tester, read: false);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      expect(find.byKey(const Key('strip-waiting')), findsOneWidget);
      node.dispose();
    });

    testWidgets('say so when the node has no sensor, and what to do about it', (tester) async {
      final node = await asked(tester, sensor: false);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      expect(find.byKey(const Key('strip-none')), findsOneWidget);
      expect(find.textContaining('MPU-6050'), findsWidgets);
      node.dispose();
    });

    testWidgets('are not there while no node is connected', (tester) async {
      final node = await asked(tester, there: false);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      expect(find.byKey(const Key('imu-strip')), findsNothing);
      node.dispose();
    });

    testWidgets('open the sheet with the switch and the zero point when they are tapped', (tester) async {
      bigScreen(tester);
      final node = await asked(tester);
      await tester.pumpWidget(app(ImuStrip(node: node)));
      await tester.tap(find.byKey(const Key('imu-strip')));
      await tester.pumpAndSettle();
      expect(find.byType(HardwareSheet), findsOneWidget);
      expect(find.byKey(const Key('imu-controls')), findsOneWidget);
      node.dispose();
    });

    testWidgets('speak the four languages', (tester) async {
      final node = await asked(tester);
      const titles = {
        'nl': 'Bewegingssensor (MPU-6050)',
        'en': 'Motion sensor (MPU-6050)',
        'fr': 'Capteur de mouvement (MPU-6050)',
        'de': 'Bewegungssensor (MPU-6050)',
      };
      for (final MapEntry(key: language, value: title) in titles.entries) {
        await tester.pumpWidget(app(ImuStrip(node: node), language: language));
        expect(find.text(title), findsOneWidget, reason: language);
      }
      node.dispose();
    });

    testWidgets('are on the screen of the fleet, next to the robot', (tester) async {
      bigScreen(tester);
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = reading(tilt: 31);
      final node = HardwareNode(link: link);
      final api = MockRobotApi();
      final entry = FleetEntry(RobotSimulator(api: api, name: 'R'), api);
      await tester.pumpWidget(
        HardwareScope(
          node: node,
          child: MaterialApp(
            locale: const Locale('en'),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: FleetScreen(first: entry),
          ),
        ),
      );
      await tester.pump();
      await tester.runAsync(node.tick);
      await tester.pump();

      expect(find.byKey(const Key('imu-strip')), findsOneWidget);
      expect(find.text('Motion sensor (MPU-6050)'), findsOneWidget);
      expect(textOf(tester, 'strip-tilt'), contains('31°'));

      await tester.pumpWidget(const SizedBox());
      node.dispose();
    });

    testWidgets('are not on the screen of an app without hardware', (tester) async {
      bigScreen(tester);
      final api = MockRobotApi();
      final entry = FleetEntry(RobotSimulator(api: api, name: 'R'), api);
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: FleetScreen(first: entry),
        ),
      );
      await tester.pump();
      expect(find.byKey(const Key('imu-strip')), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });

  group('the node asks faster while it has a motion sensor', () {
    test('four times a second instead of once, so the readings follow the node', () async {
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = reading();
      final node = HardwareNode(
        link: link,
        every: const Duration(seconds: 5),
        imuEvery: const Duration(milliseconds: 20),
      )..start();
      await Future<void>.delayed(const Duration(milliseconds: 250));
      expect(link.pushed.length, greaterThan(5));
      node.dispose();
    });

    test('and at the normal pace without one', () async {
      final link = FakeLink();
      final node = HardwareNode(
        link: link,
        every: const Duration(milliseconds: 120),
        imuEvery: const Duration(milliseconds: 10),
      )..start();
      await Future<void>.delayed(const Duration(milliseconds: 250));
      expect(link.pushed.length, lessThan(6));
      node.dispose();
    });

    test('and slows down again when the sensor is gone', () async {
      final link = FakeLink()
        ..capabilities = const ['imu']
        ..imu = reading();
      final node = HardwareNode(
        link: link,
        every: const Duration(milliseconds: 200),
        imuEvery: const Duration(milliseconds: 10),
      )..start();
      await Future<void>.delayed(const Duration(milliseconds: 100));
      final fast = link.pushed.length;
      expect(fast, greaterThan(4));

      link
        ..capabilities = const []
        ..imu = null;
      await Future<void>.delayed(const Duration(milliseconds: 100));
      final before = link.pushed.length;
      await Future<void>.delayed(const Duration(milliseconds: 150));
      expect(link.pushed.length - before, lessThan(4));
      node.dispose();
    });
  });
}
