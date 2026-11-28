import 'dart:convert';

import 'package:bot/l10n/app_localizations.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/hardware_scope.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/ui/fleet_screen.dart';
import 'package:bot/src/ui/widgets/hardware_chip.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'support/fake_hardware.dart';

RobotSimulator robot({
  RobotStatus status = RobotStatus.available,
  String name = 'Food Robot 1',
}) => RobotSimulator(
  api: MockRobotApi(),
  name: name,
  startStatus: status,
  clock: () => DateTime(2026, 10, 22),
);

void main() {
  group('what the node shows for a robot', () {
    test('green is good and red is defect', () {
      expect(hardwareStateFor(RobotStatus.available), HardwareState.ok);
      expect(hardwareStateFor(RobotStatus.defect), HardwareState.defect);
      expect(hardwareStateFor(RobotStatus.stuck), HardwareState.defect);
      expect(hardwareStateFor(RobotStatus.alarm), HardwareState.alarm);
    });

    test('every status of a robot has a look', () {
      for (final status in RobotStatus.values) {
        expect(hardwareStateFor(status), isNot(HardwareState.none), reason: '$status');
      }
    });

    test('a robot on its way and one that waits at a stop are both fine, so green', () {
      for (final status in [
        RobotStatus.toPickup,
        RobotStatus.onRoute,
        RobotStatus.returning,
      ]) {
        expect(hardwareStateFor(status), HardwareState.busy);
      }
      expect(hardwareStateFor(RobotStatus.loading), HardwareState.waiting);
      expect(hardwareStateFor(RobotStatus.atDropoff), HardwareState.waiting);
    });

    test('the words are the ones of the firmware and the bridge', () {
      // hardware/bridge/src/protocol.ts: NODE_STATES
      expect(HardwareState.values.map((state) => state.name), [
        'ok',
        'charging',
        'busy',
        'waiting',
        'defect',
        'alarm',
        'override',
        'offline',
        'none',
      ]);
    });
  });

  group('the node follows the robot', () {
    test('pushes the state of the robot that is shown, with its name', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      node.attach(robot(status: RobotStatus.defect), notify: false);
      await node.tick();

      expect(link.pushed.last, ('Food Robot 1', HardwareState.defect));
      expect(node.state, HardwareState.defect);
      expect(node.bridgeReachable, isTrue);
      expect(node.nodeConnected, isTrue);
      node.dispose();
    });

    test('the temperature of the node is the temperature of the robot that is shown', () async {
      final link = FakeLink()..imu = reading();
      final node = HardwareNode(link: link);
      final shown = robot();
      node.attach(shown, notify: false);
      expect(shown.sensorTemperature, isNull);
      await node.tick();
      expect(shown.sensorTemperature, 24.5);
      node.dispose();
    });

    test('shows nothing when there is no robot', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      await node.tick();
      expect(link.pushed.last, ('', HardwareState.none));
      node.dispose();
    });

    test('a robot that gets stuck goes red at once, without waiting for the beat', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot();
      node.attach(sim);
      await Future<void>.delayed(Duration.zero);
      link.pushed.clear();

      sim.report(TelemetryEvent.stuck);
      await Future<void>.delayed(Duration.zero);
      expect(link.pushed.map((item) => item.$2), contains(HardwareState.defect));
      node.dispose();
    });

    test('does not push again for a robot that only moves (same look)', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot();
      node.attach(sim);
      await Future<void>.delayed(Duration.zero);
      link.pushed.clear();

      for (var i = 0; i < 20; i++) {
        sim.setWeather(Weather.cold); // a notification without another look
      }
      await Future<void>.delayed(Duration.zero);
      expect(link.pushed, isEmpty);
      node.dispose();
    });

    test('switches to another robot', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final first = robot(name: 'A');
      final second = robot(name: 'B', status: RobotStatus.defect);
      node.attach(first);
      await Future<void>.delayed(Duration.zero);
      node.attach(second);
      await Future<void>.delayed(Duration.zero);
      expect(link.pushed.last, ('B', HardwareState.defect));
      node.dispose();
    });

    test('forgets the robot when its screen is gone', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot();
      node.attach(sim);
      sim.dispose();
      node.attach(null, notify: false); // the robot was disposed first: no error
      await Future<void>.delayed(Duration.zero);
      expect(link.pushed.last.$2, HardwareState.none);
      node.dispose();
    });
  });

  group('the button of the node', () {
    test('a short press solves the defect: the robot goes on and the node goes green', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot(status: RobotStatus.defect);
      node.attach(sim);
      await node.tick();
      expect(link.pushed.last.$2, HardwareState.defect);

      link.presses = [const ButtonPress(id: 1, long: false)];
      await node.tick();
      expect(sim.status, RobotStatus.available);
      expect(
        sim.log.map((entry) => entry.kind),
        containsAll([LogKind.hardwareShort, LogKind.recovered]),
      );

      await node.tick();
      expect(link.pushed.last.$2, HardwareState.ok);
      node.dispose();
    });

    test('a short press when nothing is wrong changes nothing', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot();
      node.attach(sim);
      link.presses = [const ButtonPress(id: 1, long: false)];
      await node.tick();
      expect(sim.status, RobotStatus.available);
      node.dispose();
    });

    test('a long press reports a problem, like kicking the robot', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot();
      node.attach(sim);
      await node.tick();

      link.presses = [const ButtonPress(id: 2, long: true)];
      await node.tick();
      expect(sim.status, RobotStatus.stuck);
      expect(sim.log.map((entry) => entry.kind), contains(LogKind.hardwareLong));
      node.dispose();
    });

    test('a long press on a robot that is already defect does not make it worse', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      final sim = robot(status: RobotStatus.defect);
      node.attach(sim);
      link.presses = [const ButtonPress(id: 3, long: true)];
      await node.tick();
      expect(sim.status, RobotStatus.defect);
      node.dispose();
    });

    test('a press with no robot shown is ignored', () async {
      final link = FakeLink();
      final node = HardwareNode(link: link);
      link.presses = [const ButtonPress(id: 1, long: false)];
      await node.tick();
      expect(link.presses, isEmpty);
      node.dispose();
    });

    test('the robot beeps on the node when the platform sends BEEP', () async {
      final link = FakeLink();
      final api = MockRobotApi();
      final sim = RobotSimulator(api: api, name: 'R');
      final node = HardwareNode(link: link);
      node.attach(sim);
      await node.tick(); // the bridge is known to be there
      api.send(CommandType.beep);
      await sim.sync();
      expect(link.beeps, [2]);
      node.dispose();
    });
  });

  group('without a bridge or without an ESP32', () {
    test('a bridge that is not there is tried again later, not every second', () async {
      var now = DateTime(2026, 10, 22, 12);
      final link = FakeLink()..reachable = false;
      final node = HardwareNode(link: link, clock: () => now);
      node.attach(robot());
      await node.tick();
      expect(node.bridgeReachable, isFalse);

      link.reachable = true;
      now = now.add(const Duration(seconds: 2));
      await node.tick(); // too soon
      expect(node.bridgeReachable, isFalse);

      now = now.add(const Duration(seconds: 4));
      await node.tick();
      expect(node.bridgeReachable, isTrue);
      node.dispose();
    });

    test('says that the bridge is there but the ESP32 is not', () async {
      final link = FakeLink()..nodeThere = false;
      final node = HardwareNode(link: link);
      await node.tick();
      expect(node.bridgeReachable, isTrue);
      expect(node.nodeConnected, isFalse);
      node.dispose();
    });

    test('knows the virtual node', () async {
      final link = FakeLink()..mode = 'virtual';
      final node = HardwareNode(link: link);
      await node.tick();
      expect(node.virtual, isTrue);
      node.dispose();
    });
  });

  group('the bridge over HTTP', () {
    test('posts the state as JSON and reads the presses from the answer', () async {
      late http.Request seen;
      final client = MockClient((request) async {
        seen = request;
        return http.Response(
          jsonEncode({
            'ok': true,
            'connected': true,
            'mode': 'serial',
            'detail': 'Verbonden met de ESP32 (COM3)',
            'buttons': [
              {'id': 4, 'kind': 'short', 'at': '2026-10-22T10:00:00Z'},
              {'id': 5, 'kind': 'long', 'at': '2026-10-22T10:00:02Z'},
            ],
          }),
          200,
        );
      });
      final link = HttpHardwareLink(
        Uri.parse('http://127.0.0.1:4310/'),
        client: client,
      );

      final reply = await link.push('Food Robot 1', HardwareState.defect);
      expect(seen.url.toString(), 'http://127.0.0.1:4310/state');
      expect(jsonDecode(seen.body), {'robot': 'Food Robot 1', 'state': 'defect'});
      expect(reply.connected, isTrue);
      expect(reply.buttons.map((press) => press.long), [false, true]);
      expect(reply.buttons.map((press) => press.id), [4, 5]);
    });

    test('says so when the bridge is not running or answers an error', () async {
      final down = HttpHardwareLink(
        Uri.parse('http://127.0.0.1:4310/'),
        client: MockClient((_) async => throw http.ClientException('refused')),
      );
      await expectLater(
        down.push('R', HardwareState.ok),
        throwsA(isA<HardwareException>()),
      );

      final broken = HttpHardwareLink(
        Uri.parse('http://127.0.0.1:4310/'),
        client: MockClient((_) async => http.Response('{"ok":false}', 400)),
      );
      await expectLater(
        broken.push('R', HardwareState.ok),
        throwsA(isA<HardwareException>()),
      );
    });

    test('asks the node to silence its buzzer, and to speak again', () async {
      final seen = <http.Request>[];
      final link = HttpHardwareLink(
        Uri.parse('http://127.0.0.1:4310/'),
        client: MockClient((request) async {
          seen.add(request);
          return http.Response('{"ok":true}', 200);
        }),
      );
      await link.mute(true);
      await link.mute(false);
      expect(seen.map((request) => request.url.path), ['/mute', '/mute']);
      expect(seen.map((request) => jsonDecode(request.body)), [
        {'on': true},
        {'on': false},
      ]);
    });

    test('asks the node to beep', () async {
      late http.Request seen;
      final link = HttpHardwareLink(
        Uri.parse('http://127.0.0.1:4310/'),
        client: MockClient((request) async {
          seen = request;
          return http.Response('{"ok":true}', 200);
        }),
      );
      await link.beep(2);
      expect(seen.url.path, '/beep');
      expect(jsonDecode(seen.body), {'count': 2});
    });

    test('a reply without presses is fine', () {
      final reply = HardwareReply.fromJson({'connected': false});
      expect(reply.buttons, isEmpty);
      expect(reply.mode, 'searching');
    });
  });

  group('on the screen', () {
    Widget app(HardwareNode? node, Widget child) => HardwareScope(
      node: node,
      child: MaterialApp(
        locale: const Locale('nl'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: child,
      ),
    );

    testWidgets('the chip is not there without a bridge', (tester) async {
      final node = HardwareNode(link: FakeLink()..reachable = false);
      await node.tick();
      await tester.pumpWidget(app(node, Scaffold(body: HardwareChip(node: node))));
      expect(find.byKey(const Key('hardware-chip')), findsNothing);
      node.dispose();
    });

    testWidgets('the chip shows that the ESP32 is connected, in the colour of its LED', (tester) async {
      final node = HardwareNode(link: FakeLink());
      node.attach(robot(status: RobotStatus.defect), notify: false);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(node, Scaffold(body: HardwareChip(node: node))));

      expect(find.text('ESP32 verbonden'), findsOneWidget);
      final dot = tester.widget<Container>(find.byKey(const Key('hardware-led')));
      expect((dot.decoration as BoxDecoration).color, hardwareColour(HardwareState.defect));
      expect(hardwareColour(HardwareState.ok), isNot(hardwareColour(HardwareState.defect)));
      node.dispose();
    });

    testWidgets('the chip says virtual when there is no ESP32, and searching when the node does not answer', (tester) async {
      final link = FakeLink()..mode = 'virtual';
      final node = HardwareNode(link: link);
      await tester.runAsync(node.tick);
      await tester.pumpWidget(app(node, Scaffold(body: HardwareChip(node: node))));
      expect(find.text('Virtuele ESP32'), findsOneWidget);

      link
        ..mode = 'serial'
        ..nodeThere = false;
      await tester.runAsync(node.tick);
      await tester.pump();
      expect(find.text('ESP32 zoeken…'), findsOneWidget);
      node.dispose();
    });

    testWidgets('the fleet screen shows its robot on the node, and the button solves the defect', (tester) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      final link = FakeLink();
      final node = HardwareNode(link: link);
      final api = MockRobotApi(profile: DemoKind.food.profile('Food Robot 2'));
      final sim = RobotSimulator(
        api: api,
        name: 'Food Robot 2',
        startStatus: RobotStatus.defect,
      );
      final entry = FleetEntry(sim, api);
      await tester.pumpWidget(app(node, FleetScreen(first: entry)));
      await tester.pump();
      await tester.runAsync(node.tick);
      await tester.pump();

      expect(link.pushed.last, ('Food Robot 2', HardwareState.defect));
      expect(find.byKey(const Key('hardware-chip')), findsOneWidget);

      link.presses = [const ButtonPress(id: 1, long: false)];
      await tester.runAsync(node.tick);
      await tester.pump();
      expect(sim.status, RobotStatus.available);

      // leaving the screen lets go of the robot
      await tester.pumpWidget(app(node, const SizedBox()));
      expect(node.active, isNull);
      node.dispose();
    });
  });
}
