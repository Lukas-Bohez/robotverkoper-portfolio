import 'dart:async';
import 'dart:convert';

import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/hardware/bluetooth_link.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/sensors/motion_detector.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_hardware.dart';

RobotSimulator robot({RobotStatus status = RobotStatus.available}) =>
    RobotSimulator(
      api: MockRobotApi(),
      name: 'Food Robot 1',
      startStatus: status,
      clock: () => DateTime(2026, 10, 22),
    );

/// Lets what the node said reach the link (the streams deliver in a later turn)
Future<void> settle() => Future<void>.delayed(Duration.zero);

Future<BluetoothHardwareLink> opened(
  FakeChannel channel, {
  DateTime Function()? clock,
}) async {
  final link = BluetoothHardwareLink(
    channel,
    readyTimeout: const Duration(milliseconds: 100),
    clock: clock,
  );
  await link.open();
  return link;
}

void main() {
  group('the link over Bluetooth', () {
    test('says HELLO and is ready when the node answers READY', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      expect(channel.lines, ['HELLO']);
      link.close();
    });

    test('says so when the device is no node, and does not wait for ever', () async {
      final channel = FakeChannel(answers: false);
      await expectLater(opened(channel), throwsA(isA<HardwareException>()));
    });

    test('pushes the state as the heartbeat and tells that the node is there', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      final reply = await link.push('Food Robot 1', HardwareState.defect);

      expect(channel.lines.last, 'STATE defect');
      expect(reply.connected, isTrue);
      expect(reply.mode, 'bluetooth');
      expect(reply.detail, contains('RobotNode-AB12'));
      expect(reply.capabilities, ['imu', 'ble']);
      link.close();
    });

    test('cuts a line in the pieces the link can take, and the node puts it together', () async {
      final channel = FakeChannel(chunkSize: 8);
      final link = await opened(channel);
      await link.push('R', HardwareState.override);
      expect(channel.writes.every((chunk) => chunk.length <= 8), isTrue);
      expect(channel.lines.last, 'STATE override');
      link.close();
    });

    test('hands over a press of the button once', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel
        ..say('BUTTON short')
        ..say('BUTTON long');
      await settle();

      final first = await link.push('R', HardwareState.ok);
      expect(first.buttons.map((press) => press.long), [false, true]);
      expect(first.buttons.map((press) => press.id), [1, 2]);
      expect((await link.push('R', HardwareState.ok)).buttons, isEmpty);
      link.close();
    });

    test('understands a line that comes in pieces', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      final bytes = utf8.encode('BUTTON short\n');
      channel
        ..sayBytes(bytes.sublist(0, 5))
        ..sayBytes(bytes.sublist(5));
      await settle();
      expect((await link.push('R', HardwareState.ok)).buttons, hasLength(1));
      link.close();
    });

    test('does not pile up presses nobody collects', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      for (var i = 0; i < 30; i++) {
        channel.say('BUTTON short');
      }
      await settle();
      final reply = await link.push('R', HardwareState.ok);
      expect(reply.buttons, hasLength(BluetoothHardwareLink.maxPresses));
      expect(reply.buttons.last.id, 30);
      link.close();
    });

    test('gives the latest reading and the hardest jolt since the last time, once', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel
        ..say('IMU 0 0 1 0 0 0 24 0')
        ..say('IMU 2.5 0 1 0 0 0 24 0') // a kick
        ..say('IMU 0 0 1 0 0 0 24.5 3.5');
      await settle();

      final reply = await link.push('R', HardwareState.ok);
      expect(reply.imu?.tilt, 3.5);
      expect(reply.imu?.temperature, 24.5);
      expect(reply.jolt, 1.69);
      expect((await link.push('R', HardwareState.ok)).jolt, 0);
      link.close();
    });

    test('counts a drop as a jolt too', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel.say('IMU 0 0 0.1 0 0 0 24 0');
      await settle();
      expect((await link.push('R', HardwareState.ok)).jolt, 0.9);
      link.close();
    });

    test('forgets a reading that is old, as the bridge does', () async {
      var now = DateTime(2026, 10, 22, 12);
      final channel = FakeChannel();
      final link = await opened(channel, clock: () => now);
      channel.say('IMU 0 0 1 0 0 0 24 0');
      await settle();
      expect((await link.push('R', HardwareState.ok)).imu, isNotNull);

      now = now.add(BluetoothHardwareLink.imuStale + const Duration(seconds: 1));
      expect((await link.push('R', HardwareState.ok)).imu, isNull);
      link.close();
    });

    test('does not take a damaged line for a reading', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel.say('IMU 0.1 0.2');
      await settle();
      expect((await link.push('R', HardwareState.ok)).imu, isNull);
      link.close();
    });

    test('beeps, mutes and zeroes with the words of the node', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      await link.beep(2);
      await link.mute(true);
      await link.mute(false);
      await link.zero();
      expect(channel.lines, ['HELLO', 'BEEP 2', 'MUTE 1', 'MUTE 0', 'ZERO']);
      link.close();
    });

    test('says so when the connection is gone', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel.drop();
      await settle();
      await expectLater(
        link.push('R', HardwareState.ok),
        throwsA(isA<HardwareException>()),
      );
    });

    test('turns a failing write into a HardwareException', () async {
      final channel = FakeChannel();
      final link = await opened(channel);
      channel.failWrites = true;
      await expectLater(
        link.push('R', HardwareState.ok),
        throwsA(isA<HardwareException>()),
      );
      link.close();
    });
  });

  group('the node over Bluetooth', () {
    HardwareNode nodeWith(FakeLink bridge, FakeScanner scanner) => HardwareNode(
      link: bridge,
      scanner: scanner,
      bluetoothTimeout: const Duration(milliseconds: 100),
    );
    const advert = NodeAdvert(id: 'AA:BB', name: 'RobotNode-AB12', rssi: -61);

    test('starts on the bridge and can connect when it has a scanner', () {
      final bridge = FakeLink();
      expect(HardwareNode(link: bridge).canBluetooth, isFalse);
      final node = nodeWith(bridge, FakeScanner());
      expect(node.canBluetooth, isTrue);
      expect(node.onBluetooth, isFalse);
      node.dispose();
    });

    test('does not connect without a scanner', () async {
      final node = HardwareNode(link: FakeLink());
      await expectLater(
        node.connectBluetooth(advert),
        throwsA(isA<HardwareException>()),
      );
      node.dispose();
    });

    test('talks to the node itself from then on, and the bridge is left alone', () async {
      final bridge = FakeLink();
      final scanner = FakeScanner();
      final node = nodeWith(bridge, scanner);
      node.attach(robot(status: RobotStatus.defect), notify: false);
      await node.tick();
      expect(bridge.pushed, isNotEmpty);
      bridge.pushed.clear();

      await node.connectBluetooth(advert);
      await node.tick();

      final channel = scanner.channels['AA:BB']!;
      expect(node.onBluetooth, isTrue);
      expect(node.bluetoothName, 'RobotNode-AB12');
      expect(node.nodeConnected, isTrue);
      expect(node.bridgeReachable, isTrue);
      expect(node.hasImu, isTrue);
      expect(channel.lines, containsAll(['HELLO', 'STATE defect']));
      expect(bridge.pushed, isEmpty);
      node.dispose();
    });

    test('lets a press of the button on the node solve the defect', () async {
      final scanner = FakeScanner();
      final node = nodeWith(FakeLink(), scanner);
      final sim = robot(status: RobotStatus.defect);
      node.attach(sim, notify: false);
      await node.connectBluetooth(advert);

      scanner.channels['AA:BB']!.say('BUTTON short');
      await settle();
      await node.tick();
      expect(sim.status, RobotStatus.available);
      node.dispose();
    });

    test('beeps on the node when the platform sends BEEP', () async {
      final scanner = FakeScanner();
      final node = nodeWith(FakeLink(), scanner);
      final api = MockRobotApi();
      final sim = RobotSimulator(api: api, name: 'R');
      node.attach(sim, notify: false);
      await node.connectBluetooth(advert);
      await node.tick();

      api.send(CommandType.beep);
      await sim.sync();
      await settle();
      expect(scanner.channels['AA:BB']!.lines, contains('BEEP 2'));
      node.dispose();
    });

    test('stays on the bridge when connecting fails, and says why', () async {
      final bridge = FakeLink();
      final scanner = FakeScanner()..connectError = const HardwareException('refused');
      final node = nodeWith(bridge, scanner);
      await expectLater(
        node.connectBluetooth(advert),
        throwsA(isA<HardwareException>()),
      );
      expect(node.onBluetooth, isFalse);
      await node.tick();
      expect(bridge.pushed, isNotEmpty);
      node.dispose();
    });

    test('turns any other error of the radio into a HardwareException', () async {
      final scanner = FakeScanner()..connectError = StateError('adapter gone');
      final node = nodeWith(FakeLink(), scanner);
      await expectLater(
        node.connectBluetooth(advert),
        throwsA(isA<HardwareException>()),
      );
      expect(node.onBluetooth, isFalse);
      node.dispose();
    });

    test('lets go of a device that is no node', () async {
      final scanner = FakeScanner();
      scanner.channels['AA:BB'] = FakeChannel(answers: false);
      final node = nodeWith(FakeLink(), scanner);
      await expectLater(
        node.connectBluetooth(advert),
        throwsA(isA<HardwareException>()),
      );
      expect(node.onBluetooth, isFalse);
      expect(scanner.channels['AA:BB']!.disconnected, isTrue);
      node.dispose();
    });

    test('goes back to the bridge when the node walks away, and says so', () async {
      final bridge = FakeLink();
      final scanner = FakeScanner();
      final node = nodeWith(bridge, scanner);
      node.attach(robot(), notify: false);
      await node.connectBluetooth(advert);
      await node.tick();

      scanner.channels['AA:BB']!.drop();
      await settle();
      await node.tick();

      expect(node.onBluetooth, isFalse);
      expect(node.bluetoothLost, isNotNull);
      bridge.pushed.clear();
      await node.tick();
      expect(bridge.pushed, isNotEmpty);
      node.dispose();
    });

    test('goes back to the bridge on request, and lets go of the node', () async {
      final bridge = FakeLink();
      final scanner = FakeScanner();
      final node = nodeWith(bridge, scanner);
      await node.connectBluetooth(advert);
      await node.disconnectBluetooth();

      expect(node.onBluetooth, isFalse);
      expect(node.bluetoothLost, isNull);
      expect(scanner.channels['AA:BB']!.disconnected, isTrue);
      expect(node.link, same(bridge));
      node.dispose();
    });

    test('forgets what the old way said about the node', () async {
      final bridge = FakeLink()
        ..capabilities = const ['imu']
        ..imu = reading(tilt: 4);
      final node = nodeWith(bridge, FakeScanner());
      await node.tick();
      expect(node.imu?.tilt, 4);

      await node.connectBluetooth(advert);
      expect(node.imu, isNull);
      expect(node.capabilities, isEmpty);
      node.dispose();
    });
  });

  group('finding the node by itself', () {
    HardwareNode nodeWith(
      FakeLink bridge,
      FakeScanner scanner, {
      Duration searchEvery = const Duration(seconds: 20),
    }) => HardwareNode(
      link: bridge,
      scanner: scanner,
      bluetoothTimeout: const Duration(milliseconds: 100),
      pickAfter: Duration.zero,
      searchEvery: searchEvery,
    );
    const near = NodeAdvert(id: 'NEAR', name: 'RobotNode-0001', rssi: -45);
    const middle = NodeAdvert(id: 'MID', name: 'RobotNode-0002', rssi: -60);
    const far = NodeAdvert(id: 'FAR', name: 'RobotNode-0003', rssi: -85);

    test('connects to the node that it hears, without anyone choosing', () async {
      final scanner = FakeScanner();
      final node = nodeWith(FakeLink()..reachable = false, scanner);
      expect(node.bluetoothPhase, BluetoothPhase.idle);

      await node.findNode();
      await node.tick(); // the node answers the first round

      expect(node.onBluetooth, isTrue);
      expect(node.bluetoothPhase, BluetoothPhase.connected);
      expect(node.bluetoothName, 'RobotNode-AB12');
      expect(node.nodeConnected, isTrue);
      expect(scanner.scans, 1);
      node.dispose();
    });

    test('takes the node with the strongest signal when it hears more', () async {
      final scanner = FakeScanner(nodes: const [far, near, middle]);
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      expect(node.bluetoothName, 'RobotNode-0001');
      expect(scanner.channels.keys, ['NEAR']);
      node.dispose();
    });

    test('goes back to the node it had, even when another one is closer', () async {
      final scanner = FakeScanner(nodes: const [far]);
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      expect(node.bluetoothName, 'RobotNode-0003');
      await node.disconnectBluetooth();

      scanner.nodes = const [near, far];
      await node.findNode(again: true);
      expect(node.bluetoothName, 'RobotNode-0003');
      node.dispose();
    });

    test('tells that it is searching and then connecting, on the way', () async {
      final phases = <BluetoothPhase>[];
      final targets = <String?>[];
      final node = nodeWith(FakeLink(), FakeScanner());
      node.addListener(() {
        phases.add(node.bluetoothPhase);
        targets.add(node.bluetoothTarget);
      });
      await node.findNode();
      expect(phases.take(3), [
        BluetoothPhase.searching,
        BluetoothPhase.connecting,
        BluetoothPhase.connected,
      ]);
      expect(targets[1], 'RobotNode-AB12');
      node.dispose();
    });

    test('says so when there is no node, and stays on the bridge', () async {
      final bridge = FakeLink();
      final node = nodeWith(bridge, FakeScanner(nodes: const []));
      node.attach(robot(), notify: false);
      await node.findNode();
      expect(node.bluetoothPhase, BluetoothPhase.notFound);
      expect(node.onBluetooth, isFalse);
      await node.tick();
      expect(bridge.pushed, isNotEmpty);
      node.dispose();
    });

    test('says what is wrong with the radio, and does not scan then', () async {
      final cases = {
        RadioState.off: BluetoothPhase.radioOff,
        RadioState.unauthorized: BluetoothPhase.radioUnauthorized,
        RadioState.unavailable: BluetoothPhase.radioUnavailable,
      };
      for (final MapEntry(key: radio, value: phase) in cases.entries) {
        final scanner = FakeScanner(radio: radio);
        final node = nodeWith(FakeLink(), scanner);
        await node.findNode();
        expect(node.bluetoothPhase, phase, reason: '$radio');
        expect(scanner.scans, 0, reason: '$radio');
        node.dispose();
      }
    });

    test('says why connecting failed, and connects at the next try', () async {
      final scanner = FakeScanner()..connectError = const HardwareException('refused');
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      expect(node.bluetoothPhase, BluetoothPhase.failed);
      expect(node.bluetoothProblem, 'refused');
      expect(node.onBluetooth, isFalse);

      scanner.connectError = null;
      await node.findNode(again: true);
      expect(node.bluetoothPhase, BluetoothPhase.connected);
      expect(node.bluetoothProblem, isNull);
      node.dispose();
    });

    test('says why the scan failed, and does not throw', () async {
      final scanner = FakeScanner()..scanError = const HardwareException('adapter gone');
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      expect(node.bluetoothPhase, BluetoothPhase.failed);
      expect(node.bluetoothProblem, 'adapter gone');
      expect(scanner.stops, greaterThan(0));
      node.dispose();
    });

    test('lets go of a device that is no node and says so', () async {
      final scanner = FakeScanner();
      scanner.channels['AA:BB'] = FakeChannel(answers: false);
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      expect(node.bluetoothPhase, BluetoothPhase.failed);
      expect(scanner.channels['AA:BB']!.disconnected, isTrue);
      node.dispose();
    });

    test('does not search twice at the same time', () async {
      final scanner = FakeScanner();
      final node = nodeWith(FakeLink(), scanner);
      await Future.wait([node.findNode(), node.findNode(), node.searchIfNeeded()]);
      expect(scanner.scans, 1);
      node.dispose();
    });

    test('does not search once it is connected', () async {
      final scanner = FakeScanner();
      final node = nodeWith(FakeLink(), scanner);
      await node.findNode();
      await node.findNode(again: true);
      await node.searchIfNeeded();
      expect(scanner.scans, 1);
      node.dispose();
    });

    test('does not search without a scanner', () async {
      final node = HardwareNode(link: FakeLink());
      await node.findNode();
      await node.searchIfNeeded();
      expect(node.bluetoothPhase, BluetoothPhase.idle);
      node.dispose();
    });

    group('only when it is needed', () {
      test('not when a real node sits on the cable', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..mode = 'serial', scanner);
        await node.tick();
        await node.searchIfNeeded();
        expect(scanner.scans, 0);
        node.dispose();
      });

      test('yes when the bridge only has its software node', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..mode = 'virtual', scanner);
        await node.tick();
        await node.searchIfNeeded();
        expect(node.onBluetooth, isTrue);
        node.dispose();
      });

      test('yes when the bridge has no node, or is not there', () async {
        for (final link in [FakeLink()..nodeThere = false, FakeLink()..reachable = false]) {
          final scanner = FakeScanner();
          final node = nodeWith(link, scanner);
          await node.tick();
          await node.searchIfNeeded();
          expect(node.onBluetooth, isTrue);
          node.dispose();
        }
      });

      test('not after the user let go of Bluetooth, until they ask for it', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..reachable = false, scanner);
        await node.findNode();
        await node.disconnectBluetooth();
        expect(scanner.scans, 1);

        await node.searchIfNeeded();
        expect(scanner.scans, 1);
        expect(node.onBluetooth, isFalse);

        await node.findNode(again: true);
        expect(node.onBluetooth, isTrue);
        node.dispose();
      });

      test('not on a device without Bluetooth', () async {
        final scanner = FakeScanner(radio: RadioState.unavailable);
        final node = nodeWith(FakeLink()..reachable = false, scanner);
        await node.searchIfNeeded();
        await node.searchIfNeeded();
        expect(node.bluetoothPhase, BluetoothPhase.radioUnavailable);
        expect(scanner.scans, 0);
        node.dispose();
      });
    });

    group('when the app is running', () {
      test('connects from the first round on, nobody does anything', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..reachable = false, scanner)..start();
        await pumpEventQueue();
        expect(node.onBluetooth, isTrue);
        expect(node.bluetoothName, 'RobotNode-AB12');
        node.dispose();
      });

      test('does not touch Bluetooth when the cable has the node', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..mode = 'serial', scanner)..start();
        await pumpEventQueue();
        expect(node.onBluetooth, isFalse);
        expect(scanner.scans, 0);
        node.dispose();
      });

      test('looks again at the next round when it found nothing', () async {
        final scanner = FakeScanner(nodes: const []);
        final node = nodeWith(
          FakeLink()..reachable = false,
          scanner,
          searchEvery: const Duration(milliseconds: 30),
        )..start();
        await pumpEventQueue();
        expect(node.bluetoothPhase, BluetoothPhase.notFound);

        // The node is switched on
        scanner.nodes = const [near];
        await Future<void>.delayed(const Duration(milliseconds: 120));
        expect(node.onBluetooth, isTrue);
        expect(node.bluetoothName, 'RobotNode-0001');
        node.dispose();
      });

      test('connects again at once when the node walked away and came back', () async {
        final scanner = FakeScanner();
        final node = nodeWith(FakeLink()..reachable = false, scanner)..start();
        await pumpEventQueue();
        expect(node.onBluetooth, isTrue);

        // Out of range: the connection is gone
        scanner.channels['AA:BB']!.drop();
        await node.tick();
        await pumpEventQueue();

        expect(node.bluetoothLost, isNull); // it came back before anyone saw it was gone
        expect(node.onBluetooth, isTrue);
        expect(scanner.scans, 2);
        node.dispose();
      });
    });

    test('a search that is still going on when the app closes does no harm', () async {
      final gate = Completer<void>();
      final scanner = FakeScanner()..gate = gate;
      final node = nodeWith(FakeLink(), scanner);
      final search = node.findNode();
      expect(node.bluetoothPhase, BluetoothPhase.searching);
      node.dispose();
      gate.complete();
      await search;
      expect(scanner.scans, 0);
    });
  });

  group('recognising our node among everything that advertises', () {
    test('by its name', () {
      expect(NodeAdvert.looksLikeNode(name: 'RobotNode-AB12'), isTrue);
      expect(NodeAdvert.looksLikeNode(name: 'robotnode-ab12'), isTrue);
    });

    test('by the serial service it advertises, whatever its name', () {
      expect(
        NodeAdvert.looksLikeNode(
          name: 'AA:BB:CC',
          serviceUuids: const ['180f', '6E400001-B5A3-F393-E0A9-E50E24DCCA9E'],
        ),
        isTrue,
      );
    });

    test('and nothing else: not the headphones, the watch or the TV', () {
      for (final name in ['JBL Flip 5', 'Galaxy Watch', '[TV] Samsung', '', 'AA:BB:CC:DD']) {
        expect(NodeAdvert.looksLikeNode(name: name), isFalse, reason: name);
      }
      expect(
        NodeAdvert.looksLikeNode(name: 'Mi Band', serviceUuids: const ['180d', 'fe95']),
        isFalse,
      );
    });
  });

  group('the sensor of the node controls the robot', () {
    DateTime now = DateTime(2026, 10, 22, 12);
    late FakeLink link;
    late HardwareNode node;
    late RobotSimulator sim;

    setUp(() {
      now = DateTime(2026, 10, 22, 12);
      link = FakeLink()
        ..mode = 'serial'
        ..capabilities = const ['imu'];
      // The tests switch it on themselves; the defaults (on, zeroed by itself) have their own group below
      node = HardwareNode(
        link: link,
        clock: () => now,
        autoZero: false,
        imuControlsRobot: false,
      );
      sim = robot();
      node.attach(sim, notify: false);
    });
    tearDown(() => node.dispose());

    Future<void> pass(Duration time) async {
      now = now.add(time);
      await node.tick();
    }

    test('is off until it is switched on: tilting does nothing yet', () async {
      link.imu = reading(tilt: 80);
      await node.tick();
      await pass(const Duration(seconds: 1));
      await pass(const Duration(seconds: 1));
      expect(node.imuControlsRobot, isFalse);
      expect(sim.status, RobotStatus.available);
      expect(node.imu?.tilt, 80); // it is still shown
    });

    test('a node that stays tilted tips the robot over, once', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(tilt: 80);
      await node.tick();
      expect(sim.status, RobotStatus.available); // not long enough yet

      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.stuck);
      expect(
        sim.log.where((entry) => entry.kind == LogKind.event).length,
        1,
      );

      // A technician solves it; the node is still tilted, so nothing new happens
      sim.recover();
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.available);
    });

    test('a short wobble is not a tilt', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(tilt: 80);
      await node.tick();
      link.imu = reading();
      await pass(const Duration(seconds: 1));
      link.imu = reading(tilt: 80);
      await pass(const Duration(seconds: 1));
      expect(sim.status, RobotStatus.available);
    });

    test('a node lying flat does nothing', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(tilt: 2);
      for (var i = 0; i < 5; i++) {
        await pass(const Duration(seconds: 1));
      }
      expect(sim.status, RobotStatus.available);
    });

    test('a shake between two questions sets off the alarm', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(); // by now the node lies still again
      link.jolt = 1.7; // but the bridge saw this jolt
      await node.tick();
      expect(sim.status, RobotStatus.alarm);
    });

    test('a bump that is not hard enough is not a shake', () async {
      node.setImuControlsRobot(true);
      link.imu = reading();
      link.jolt = 0.5;
      await node.tick();
      expect(sim.status, RobotStatus.available);
    });

    test('a shake is only reported once in a while', () async {
      int shakes() => sim.log
          .where((entry) => entry.kind == LogKind.event && entry.detail == 'SHAKEN')
          .length;
      node.setImuControlsRobot(true);
      link.jolt = 2;
      await node.tick();
      expect(shakes(), 1);

      link.jolt = 2;
      await pass(const Duration(seconds: 1));
      expect(shakes(), 1); // inside the cooldown

      link.jolt = 2;
      await pass(const Duration(seconds: 4));
      expect(shakes(), 2);
    });

    test('a reading that is itself a shake counts as one', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(ax: 2.5);
      await node.tick();
      expect(sim.status, RobotStatus.alarm);
    });

    test('does nothing when no robot is shown', () async {
      node.attach(null, notify: false);
      node.setImuControlsRobot(true);
      link.jolt = 2;
      await node.tick();
      expect(sim.status, RobotStatus.available);
    });

    test('a node without a sensor reports nothing to react to', () async {
      link
        ..capabilities = const []
        ..imu = null;
      node.setImuControlsRobot(true);
      await pass(const Duration(seconds: 1));
      expect(node.hasImu, isFalse);
      expect(sim.status, RobotStatus.available);
    });

    test('zeroing tells the node, and a tilt before it is forgotten', () async {
      node.setImuControlsRobot(true);
      link.imu = reading(tilt: 80);
      await node.tick();
      await node.zero();
      expect(link.zeroed, 1);
      link.imu = reading(tilt: 80);
      await pass(const Duration(milliseconds: 700));
      expect(sim.status, RobotStatus.available); // the hold starts again

      await pass(const Duration(milliseconds: 700));
      expect(sim.status, RobotStatus.stuck);
    });

    test('zeroing a node that cannot be reached is no error', () async {
      final failing = HardwareNode(link: _ZeroFails());
      await failing.zero();
      failing.dispose();
    });

    test('tells its listeners when the sensor, or the switch, changes', () async {
      var heard = 0;
      node.addListener(() => heard++);
      link.imu = reading(tilt: 1);
      await node.tick();
      final afterReading = heard;
      expect(afterReading, greaterThan(0));

      await node.tick(); // the same reading again: nothing new to tell
      expect(heard, afterReading);

      node.setImuControlsRobot(true);
      node.setImuControlsRobot(true);
      expect(heard, afterReading + 1);
    });

    test('uses the detector it is given', () async {
      final strict = HardwareNode(
        link: link,
        clock: () => now,
        motion: () => MotionDetector(tiltDegrees: 85, tiltHold: Duration.zero),
      );
      final other = robot();
      strict.attach(other, notify: false);
      strict.setImuControlsRobot(true);
      link.imu = reading(tilt: 80);
      await strict.tick();
      expect(other.status, RobotStatus.available); // under its 85°
      link.imu = reading(tilt: 88);
      await strict.tick();
      expect(other.status, RobotStatus.stuck);
      strict.dispose();
    });
  });

  group('the detector for a sensor that tells its tilt itself', () {
    final t0 = DateTime(2026, 10, 22, 12);
    DateTime at(int ms) => t0.add(Duration(milliseconds: ms));

    test('tilts like a phone, from the angle it is given', () {
      final detector = MotionDetector();
      expect(detector.addTilt(80, 0, at(0)), isNull);
      expect(detector.addTilt(80, 0, at(700)), MotionEvent.tilted);
      expect(detector.addTilt(80, 0, at(1500)), isNull);
      expect(detector.addTilt(10, 0, at(2000)), isNull); // recovered
      expect(detector.addTilt(80, 0, at(2100)), isNull);
      expect(detector.addTilt(80, 0, at(2800)), MotionEvent.tilted);
    });

    test('a hard jolt is a shake, in either direction, and the angle then means nothing', () {
      final detector = MotionDetector();
      expect(detector.addTilt(80, 15, at(0)), MotionEvent.shaken);
      expect(detector.addTilt(80, -15, at(100)), isNull); // cooldown
      expect(detector.addTilt(80, 0, at(200)), isNull); // the hold starts here
    });

    test('a jolt that was seen between two readings shakes, once in a while', () {
      final detector = MotionDetector();
      expect(detector.addJolt(5, at(0)), isNull);
      expect(detector.addJolt(15, at(0)), MotionEvent.shaken);
      expect(detector.addJolt(15, at(1000)), isNull);
      expect(detector.addJolt(-15, at(4000)), MotionEvent.shaken);
    });

    test('still does what it did for a phone', () {
      final detector = MotionDetector();
      expect(detector.add(9.81, 0, 0, at(0)), isNull);
      expect(detector.add(9.81, 0, 0, at(700)), MotionEvent.tilted);
      expect(detector.add(0, 0, 25, at(5000)), MotionEvent.shaken);
    });
  });
}

class _ZeroFails extends FakeLink {
  @override
  Future<void> zero() async => throw const HardwareException('gone');
}
