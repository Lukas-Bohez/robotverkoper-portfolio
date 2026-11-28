// Tries the Bluetooth road to the ESP32 node with the real radio of this computer, and prints what happens:
//
//   flutter run -d windows -t tool/ble_probe.dart
//
// It lists every device that the scanner hands over (only our nodes: a RobotNode-XXXX or the serial service), connects
// to the closest one the way the app does, asks it for its state a few times, and quits. Use it when the app says
// "Geen node gevonden" and you want to know why.
import 'dart:async';
import 'dart:io';

import 'package:bot/src/hardware/flutter_blue_scanner.dart';
import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:flutter/widgets.dart';

void say(String text) => debugPrint('[probe] $text');

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final scanner = FlutterBlueScanner();
  try {
    say('radio: ${await scanner.state()}');
    final heard = <String>{};
    say('scanning for 8 s…');
    await for (final adverts in scanner.scan()) {
      for (final advert in adverts) {
        if (heard.add(advert.id)) {
          say('heard ${advert.name} (${advert.id}) at ${advert.rssi} dBm');
        }
      }
    }
    say(heard.isEmpty ? 'no node heard' : '${heard.length} node(s) heard');

    // The same way as the app: a node that finds and connects by itself, and answers the rounds
    final node = HardwareNode(
      link: _NoBridge(),
      scanner: scanner,
      pickAfter: const Duration(seconds: 1),
    );
    final robot = RobotSimulator(
      api: MockRobotApi(),
      name: 'Probe',
      startStatus: RobotStatus.available,
    );
    node.attach(robot, notify: false);
    node.addListener(
      () => say(
        'phase ${node.bluetoothPhase.name}'
        '${node.bluetoothTarget == null ? '' : ' (${node.bluetoothTarget})'}'
        '${node.bluetoothProblem == null ? '' : ': ${node.bluetoothProblem}'}',
      ),
    );
    await node.findNode(again: true);
    say(
      'on Bluetooth: ${node.onBluetooth}'
      '${node.bluetoothName == null ? '' : ' as ${node.bluetoothName}'}',
    );
    if (node.onBluetooth) {
      for (var i = 0; i < 4; i++) {
        await node.tick();
        say(
          'round $i: node connected ${node.nodeConnected}, '
          'abilities ${node.capabilities}, sensor ${node.imu == null ? 'none' : 'tilt ${node.imu!.tilt}°'}',
        );
        await Future<void>.delayed(const Duration(seconds: 1));
      }
      await node.disconnectBluetooth();
    }
    node.dispose();
  } on Object catch (error, trace) {
    say('FAILED: $error\n$trace');
  }
  say('done');
  exit(0);
}

/// There is no bridge on this computer in the probe: only Bluetooth counts
class _NoBridge implements HardwareLink {
  @override
  Future<HardwareReply> push(String robot, HardwareState state) async =>
      throw const HardwareException('no bridge in the probe');

  @override
  Future<void> beep(int count) async {}

  @override
  Future<void> mute(bool on) async {}

  @override
  Future<void> zero() async {}

  @override
  void close() {}
}
