import 'dart:async';

import 'package:bot/l10n/app_localizations.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/hardware/bluetooth_link.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/node_protocol.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/ui/widgets/bluetooth_section.dart';
import 'package:bot/src/ui/widgets/hardware_chip.dart';
import 'package:bot/src/ui/widgets/hardware_sheet.dart';
import 'package:bot/src/ui/widgets/imu_panel.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_hardware.dart';

Widget app(Widget child, {String language = 'nl'}) => MaterialApp(
  locale: Locale(language),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: SingleChildScrollView(child: child)),
);

RobotSimulator robot() => RobotSimulator(api: MockRobotApi(), name: 'R');

/// A node whose bridge answers with a motion sensor, after one round
Future<(HardwareNode, FakeLink)> nodeWithSensor(
  WidgetTester tester, {
  FakeScanner? scanner,
  bool withSensor = true,
  ImuSample? sample,
}) async {
  final link = FakeLink()
    ..capabilities = withSensor ? const ['imu'] : const []
    ..imu = withSensor ? (sample ?? reading(tilt: 12.4)) : null;
  final node = HardwareNode(
    link: link,
    scanner: scanner,
    bluetoothTimeout: const Duration(milliseconds: 100),
    // The tests switch the sensor on and zero it themselves
    autoZero: false,
    imuControlsRobot: false,
  );
  node.attach(robot(), notify: false);
  await tester.runAsync(node.tick);
  return (node, link);
}

void main() {
  group('the motion sensor panel', () {
    testWidgets('shows what the sensor reads', (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final (node, _) = await nodeWithSensor(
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
      await tester.pumpWidget(app(ImuPanel(node: node)));

      expect(find.text('Bewegingssensor (MPU-6050)'), findsOneWidget);
      expect(
        tester.widget<Text>(find.byKey(const Key('imu-acceleration'))).data,
        '0.01   -0.02   0.98',
      );
      expect(
        tester.widget<Text>(find.byKey(const Key('imu-rotation'))).data,
        '2   -1   0',
      );
      expect(
        tester.widget<Text>(find.byKey(const Key('imu-temperature'))).data,
        '24.8 °C',
      );
      expect(find.text('12° van vlak'), findsOneWidget);
      node.dispose();
    });

    testWidgets('the bar fills as the node leans over, and turns red where the robot tips over', (tester) async {
      final (node, link) = await nodeWithSensor(tester, sample: reading(tilt: 45));
      await tester.pumpWidget(app(ImuPanel(node: node)));
      final bar = tester.widget<LinearProgressIndicator>(
        find.byKey(const Key('imu-tilt-bar')),
      );
      expect(bar.value, closeTo(0.5, 1e-9));
      final calm = bar.color;

      link.imu = reading(tilt: 120);
      await tester.runAsync(node.tick);
      await tester.pump();
      final over = tester.widget<LinearProgressIndicator>(
        find.byKey(const Key('imu-tilt-bar')),
      );
      expect(over.value, 1.0);
      expect(over.color, isNot(calm));
      node.dispose();
    });

    testWidgets('says so when the node has no sensor', (tester) async {
      final (node, _) = await nodeWithSensor(tester, withSensor: false);
      await tester.pumpWidget(app(ImuPanel(node: node)));
      expect(find.byKey(const Key('imu-none')), findsOneWidget);
      expect(find.byKey(const Key('imu-controls')), findsNothing);
      node.dispose();
    });

    testWidgets('waits for the first reading', (tester) async {
      final link = FakeLink()..capabilities = const ['imu'];
      final node = HardwareNode(link: link);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(ImuPanel(node: node)));
      expect(find.byKey(const Key('imu-waiting')), findsOneWidget);
      node.dispose();
    });

    testWidgets('the switch lets the sensor control the robot', (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final (node, _) = await nodeWithSensor(tester);
      await tester.pumpWidget(
        app(ListenableBuilder(listenable: node, builder: (_, _) => ImuPanel(node: node))),
      );
      expect(node.imuControlsRobot, isFalse);

      await tester.tap(find.byKey(const Key('imu-controls')));
      await tester.pump();
      expect(node.imuControlsRobot, isTrue);
      expect(
        tester.widget<SwitchListTile>(find.byKey(const Key('imu-controls'))).value,
        isTrue,
      );
      node.dispose();
    });

    testWidgets('the zero button tells the node that it lies flat, and says so', (tester) async {
      tester.view.physicalSize = const Size(800, 1600);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final (node, link) = await nodeWithSensor(tester);
      await tester.pumpWidget(app(ImuPanel(node: node)));

      await tester.tap(find.byKey(const Key('imu-zero')));
      await tester.pump();
      await tester.pump();
      expect(link.zeroed, 1);
      expect(find.text('Nulpunt ingesteld'), findsOneWidget);
      node.dispose();
    });

    testWidgets('speaks the four languages', (tester) async {
      final (node, _) = await nodeWithSensor(tester);
      final titles = {
        'nl': 'Bewegingssensor (MPU-6050)',
        'en': 'Motion sensor (MPU-6050)',
        'fr': 'Capteur de mouvement (MPU-6050)',
        'de': 'Bewegungssensor (MPU-6050)',
      };
      for (final MapEntry(key: code, value: title) in titles.entries) {
        await tester.pumpWidget(app(ImuPanel(node: node), language: code));
        await tester.pump();
        expect(find.text(title), findsOneWidget, reason: code);
      }
      node.dispose();
    });
  });

  group('the chip', () {
    testWidgets('is a button to connect a node when there is no bridge but there is Bluetooth', (tester) async {
      final link = FakeLink()..reachable = false;
      final node = HardwareNode(link: link, scanner: FakeScanner());
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareChip(node: node)));

      expect(find.byKey(const Key('hardware-chip')), findsNothing);
      expect(find.byKey(const Key('hardware-pair')), findsOneWidget);
      expect(find.text('ESP32 koppelen'), findsOneWidget);
      node.dispose();
    });

    testWidgets('says in its tooltip how the node is reached, in the language of the app', (tester) async {
      for (final (language, road) in [
        ('nl', 'USB, via de brug op deze computer'),
        ('en', 'USB, through the bridge on this computer'),
        ('fr', 'USB, via le pont sur cet ordinateur'),
        ('de', 'USB, über die Brücke auf diesem Computer'),
      ]) {
        final (node, _) = await nodeWithSensor(tester);
        await tester.pumpWidget(app(HardwareChip(node: node), language: language));
        final message = tester.widget<Tooltip>(find.byType(Tooltip)).message!;
        // What the bridge itself wrote about it ("ok" here, Dutch in real life) is not shown
        expect(message.split('\n').last, road, reason: language);
        node.dispose();
      }
    });

    testWidgets('is not there without a bridge and without Bluetooth', (tester) async {
      final node = HardwareNode(link: FakeLink()..reachable = false);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareChip(node: node)));
      expect(find.byKey(const Key('hardware-pair')), findsNothing);
      expect(find.byKey(const Key('hardware-chip')), findsNothing);
      node.dispose();
    });

    testWidgets('opens the sheet with the sensor and Bluetooth when it is tapped', (tester) async {
      tester.view.physicalSize = const Size(800, 2000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final (node, _) = await nodeWithSensor(tester, scanner: FakeScanner());
      await tester.pumpWidget(app(HardwareChip(node: node)));
      expect(find.text('ESP32 verbonden'), findsOneWidget);

      await tester.tap(find.byKey(const Key('hardware-chip')));
      await tester.pumpAndSettle();
      expect(find.byType(HardwareSheet), findsOneWidget);
      expect(find.byKey(const Key('sheet-road')), findsOneWidget);
      expect(find.byType(ImuPanel), findsOneWidget);
      expect(find.byType(BluetoothSection), findsOneWidget);
      node.dispose();
    });

    testWidgets('says Bluetooth when the node is reached that way', (tester) async {
      final scanner = FakeScanner();
      final (node, _) = await nodeWithSensor(tester, scanner: scanner);
      await tester.pumpWidget(app(HardwareChip(node: node)));
      await tester.runAsync(
        () => node.connectBluetooth(scanner.nodes.first),
      );
      await tester.pump();
      expect(find.text('ESP32 verbonden (Bluetooth)'), findsOneWidget);
      node.dispose();
    });
  });

  group('connecting over Bluetooth', () {
    /// The search runs on the fake time of the test: let it get as far as it goes
    Future<void> searched(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
    }

    Future<(HardwareNode, FakeScanner)> sheet(
      WidgetTester tester, {
      FakeScanner? scanner,
    }) async {
      tester.view.physicalSize = const Size(800, 2400);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final found = scanner ?? FakeScanner();
      final link = FakeLink()..reachable = false;
      final node = HardwareNode(
        link: link,
        scanner: found,
        bluetoothTimeout: const Duration(milliseconds: 100),
        pickAfter: Duration.zero,
      );
      node.attach(robot(), notify: false);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareSheet(node: node)));
      await searched(tester);
      return (node, found);
    }

    testWidgets('connects by itself when the sheet opens: there is no list to choose from', (tester) async {
      final (node, scanner) = await sheet(tester);

      expect(scanner.scans, 1);
      expect(node.onBluetooth, isTrue);
      expect(find.text('Bluetooth: RobotNode-AB12'), findsOneWidget);
      expect(find.byKey(const Key('bt-connected')), findsOneWidget);
      expect(find.text('Verbonden met RobotNode-AB12'), findsOneWidget);
      expect(find.byKey(const Key('bt-disconnect')), findsOneWidget);
      expect(find.byKey(const Key('bt-scan')), findsNothing);
      expect(find.byKey(const Key('bt-connect-AA:BB')), findsNothing);
      expect(find.textContaining('dBm'), findsNothing);
      // And the sensor of the node shows up in the sheet
      expect(find.byType(ImuPanel), findsOneWidget);
      node.dispose();
    });

    testWidgets('shows what it is doing while it looks, and the retry button waits', (tester) async {
      final gate = Completer<void>();
      final (node, _) = await sheet(tester, scanner: FakeScanner()..gate = gate);
      // The first question to the radio is still open
      expect(find.byKey(const Key('bt-searching')), findsOneWidget);
      expect(
        find.text('De app zoekt de ESP32-node in de buurt…'),
        findsOneWidget,
      );
      expect(
        tester.widget<TextButton>(find.byKey(const Key('bt-scan'))).onPressed,
        isNull,
      );

      gate.complete();
      await searched(tester);
      expect(node.onBluetooth, isTrue);
      node.dispose();
    });

    testWidgets('says when no node is found, and that it looks again', (tester) async {
      final (node, _) = await sheet(tester, scanner: FakeScanner(nodes: const []));
      expect(find.byKey(const Key('bt-notFound')), findsOneWidget);
      expect(find.textContaining('Geen node gevonden'), findsOneWidget);
      expect(find.textContaining('zoekt vanzelf opnieuw'), findsOneWidget);
      expect(
        tester.widget<TextButton>(find.byKey(const Key('bt-scan'))).onPressed,
        isNotNull,
      );
      node.dispose();
    });

    testWidgets('says what is wrong with Bluetooth instead of scanning', (tester) async {
      final cases = {
        RadioState.off: 'Bluetooth staat uit. Zet het aan, dan verbindt de app vanzelf.',
        RadioState.unauthorized:
            'De app mag Bluetooth niet gebruiken. Geef toestemming in de instellingen van dit toestel.',
        RadioState.unavailable: 'Dit toestel kan hier geen Bluetooth gebruiken.',
      };
      for (final MapEntry(key: radio, value: text) in cases.entries) {
        final scanner = FakeScanner(radio: radio);
        final (node, _) = await sheet(tester, scanner: scanner);
        expect(find.text(text), findsOneWidget, reason: '$radio');
        expect(scanner.scans, 0);
        await tester.pumpWidget(const SizedBox());
        node.dispose();
      }
    });

    testWidgets('shows why connecting failed, and Opnieuw zoeken tries again', (tester) async {
      final scanner = FakeScanner()..connectError = const HardwareException('refused');
      final (node, _) = await sheet(tester, scanner: scanner);

      expect(find.byKey(const Key('bt-failed')), findsOneWidget);
      expect(find.textContaining('Verbinden mislukt: refused'), findsOneWidget);
      expect(node.onBluetooth, isFalse);

      scanner.connectError = null;
      await tester.tap(find.byKey(const Key('bt-scan')));
      await searched(tester);
      expect(node.onBluetooth, isTrue);
      expect(scanner.scans, 2);
      node.dispose();
    });

    testWidgets('lets go on request, and does not connect again by itself until it is asked to', (tester) async {
      final (node, scanner) = await sheet(tester);
      expect(node.onBluetooth, isTrue);

      await tester.tap(find.byKey(const Key('bt-disconnect')));
      await searched(tester);
      expect(node.onBluetooth, isFalse);
      expect(find.byKey(const Key('bt-idle')), findsOneWidget);

      unawaited(node.searchIfNeeded());
      await searched(tester);
      expect(node.onBluetooth, isFalse);
      expect(scanner.scans, 1);

      await tester.tap(find.byKey(const Key('bt-scan')));
      await searched(tester);
      expect(node.onBluetooth, isTrue);
      expect(scanner.scans, 2);
      node.dispose();
    });

    testWidgets('tells the user that Bluetooth dropped, and that the bridge took over', (tester) async {
      final scanner = FakeScanner(nodes: const []);
      final (node, _) = await sheet(tester, scanner: scanner);
      await tester.runAsync(() async {
        await node.connectBluetooth(
          const NodeAdvert(id: 'AA:BB', name: 'RobotNode-AB12'),
        );
        scanner.channels['AA:BB']!.drop();
        await Future<void>.delayed(Duration.zero);
        await node.tick();
      });
      await tester.pump();
      expect(node.bluetoothLost, isNotNull);
      expect(find.byKey(const Key('sheet-lost')), findsOneWidget);
      node.dispose();
    });

    testWidgets('the chip says that it is looking while the search goes on, and that it is connected after', (tester) async {
      final gate = Completer<void>();
      final node = HardwareNode(
        link: FakeLink()..reachable = false,
        scanner: FakeScanner()..gate = gate,
        bluetoothTimeout: const Duration(milliseconds: 100),
        pickAfter: Duration.zero,
      );
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(HardwareChip(node: node)));
      expect(find.text('ESP32 koppelen'), findsOneWidget);

      unawaited(node.findNode());
      await tester.pump();
      expect(find.text('ESP32 zoeken…'), findsOneWidget);

      gate.complete();
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(find.text('ESP32 verbonden (Bluetooth)'), findsOneWidget);
      node.dispose();
    });
  });
}
