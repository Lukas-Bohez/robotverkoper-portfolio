import 'dart:convert';
import 'dart:io';

import 'package:bot/src/hardware/hardware_node.dart';
import 'package:bot/src/hardware/node_protocol.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/fake_hardware.dart';

/// The words of the node, as the bridge writes them down (hardware/bridge/src/protocol.ts)
String bridgeProtocol() =>
    File('../hardware/bridge/src/protocol.ts').readAsStringSync();

void main() {
  group('a line of the node', () {
    test('READY says what the node can do', () {
      final ready = parseNodeLine('READY esp32-node 1.1 imu ble') as NodeReady;
      expect(ready.name, 'esp32-node');
      expect(ready.version, '1.1');
      expect(ready.capabilities, ['imu', 'ble']);

      final plain = parseNodeLine('READY esp32-node 1.0') as NodeReady;
      expect(plain.capabilities, isEmpty);
      final bare = parseNodeLine('READY') as NodeReady;
      expect((bare.name, bare.version), ('esp32-node', '?'));
    });

    test('IMU is a reading of eight numbers', () {
      final event =
          parseNodeLine('IMU 0.01 -0.02 0.98 1.5 -0.5 0.25 24.8 1.4') as NodeImu;
      expect(event.sample.ax, 0.01);
      expect(event.sample.ay, -0.02);
      expect(event.sample.az, 0.98);
      expect(event.sample.gx, 1.5);
      expect(event.sample.temperature, 24.8);
      expect(event.sample.tilt, 1.4);
    });

    test('a damaged IMU line is no reading', () {
      for (final line in [
        'IMU 0.01 -0.02',
        'IMU a b c d e f g h',
        'IMU 1 2 3 4 5 6 7 8 9',
        'IMU 1 2 3 4 5 6 7 NaN',
        'IMU 1 2 3 4 5 6 7 Infinity',
      ]) {
        expect(parseNodeLine(line), isA<NodeLog>(), reason: line);
      }
    });

    test('BUTTON is short or long', () {
      expect((parseNodeLine('BUTTON short') as NodeButton).long, isFalse);
      expect((parseNodeLine('BUTTON long') as NodeButton).long, isTrue);
      expect(parseNodeLine('BUTTON double'), isA<NodeLog>());
    });

    test('PONG, LOG, boot noise and nothing', () {
      expect(parseNodeLine('PONG'), isA<NodePong>());
      expect((parseNodeLine('LOG zero point set') as NodeLog).text, 'zero point set');
      expect((parseNodeLine('ets Jun  8 2016 00:22:57') as NodeLog).text, contains('ets'));
      expect(parseNodeLine(''), isNull);
      expect(parseNodeLine('   \r'), isNull);
    });
  });

  group('lines to the node', () {
    test('are the commands of the firmware', () {
      expect(helloLine, 'HELLO');
      expect(zeroLine, 'ZERO');
      expect(stateLine('defect'), 'STATE defect');
      expect(beepLine(2), 'BEEP 2');
      expect(muteLine(true), 'MUTE 1');
      expect(muteLine(false), 'MUTE 0');
      expect(imuStreamLine(on: true, hz: 20), 'IMU 1 20');
      expect(imuStreamLine(on: false), 'IMU 0 10');
    });

    test('keep a count and a rate within what the node takes', () {
      expect(beepLine(0), 'BEEP 1');
      expect(beepLine(40), 'BEEP 9');
      expect(imuStreamLine(on: true, hz: 500), 'IMU 1 50');
      expect(imuStreamLine(on: true, hz: 0), 'IMU 1 1');
    });

    test('use the words of the bridge and the states of the firmware', () {
      final bridge = bridgeProtocol();
      final states = RegExp(r'NODE_STATES = \[(.*?)\] as const')
          .firstMatch(bridge)!
          .group(1)!
          .split(',')
          .map((state) => state.trim().replaceAll("'", ''))
          .toList();
      expect(HardwareState.values.map((state) => state.name), states);

      // The commands as the bridge writes them
      for (final word in ["'HELLO'", "'ZERO'", r'`STATE ${state}`', r'`BEEP ${', r'`MUTE ${', r'`IMU ${on ? 1 : 0}']) {
        expect(bridge, contains(word), reason: word);
      }
    });
  });

  group('the bytes of a link', () {
    test('make lines, also when a line comes in pieces or ends with CRLF', () {
      final assembler = LineAssembler();
      expect(assembler.push(utf8.encode('BUTTON sh')), isEmpty);
      expect(assembler.push(utf8.encode('ort\r\nPON')), ['BUTTON short']);
      expect(assembler.push(utf8.encode('G\nREADY a 1\n')), ['PONG', 'READY a 1']);
    });

    test('forget a line that never ends, instead of filling the memory', () {
      final assembler = LineAssembler();
      expect(assembler.push(utf8.encode('x' * 600)), isEmpty);
      expect(assembler.push(utf8.encode('\n')), ['']);
      expect(assembler.push(utf8.encode('PONG\n')), ['PONG']);
    });

    test('survive bytes that are no text', () {
      final assembler = LineAssembler();
      expect(assembler.push([0xFF, 0xFE, 10]), hasLength(1));
    });

    test('are written in chunks of at most a packet, ending with a newline', () {
      final chunks = bluetoothChunks('STATE override', size: 8);
      expect(chunks.every((chunk) => chunk.length <= 8), isTrue);
      expect(utf8.decode([for (final chunk in chunks) ...chunk]), 'STATE override\n');
      expect(chunks, hasLength(2));
      expect(bluetoothChunks('PING'), [utf8.encode('PING\n')]);
    });

    test('take the 20 bytes that every node can take by default', () {
      for (final state in HardwareState.values) {
        final chunks = bluetoothChunks(stateLine(state.name));
        expect(chunks.length, 1, reason: state.name);
      }
    });
  });

  group('a reading of the sensor', () {
    test('comes from the JSON of the bridge', () {
      final sample = ImuSample.fromJson({
        'ax': 0.0,
        'ay': 0.5,
        'az': 0.87,
        'gx': 1,
        'gy': 2,
        'gz': 3,
        'temperature': 24.5,
        'tilt': 30,
      })!;
      expect(sample.tilt, 30.0);
      expect(sample.gz, 3.0);
    });

    test('is nothing when a number is missing or the bridge has none', () {
      expect(ImuSample.fromJson(null), isNull);
      expect(ImuSample.fromJson({'ax': 1}), isNull);
      expect(ImuSample.fromJson('x'), isNull);
    });

    test('knows how far it is from rest', () {
      expect(reading().deviation, closeTo(0, 1e-9));
      expect(reading(ax: 2.5).deviation, closeTo(1.69, 0.01)); // a kick
      expect(reading(az: 0.1).deviation, closeTo(-0.9, 1e-9)); // a fall
    });

    test('compares by value', () {
      expect(reading(tilt: 3), reading(tilt: 3));
      expect(reading(tilt: 3), isNot(reading(tilt: 4)));
      expect(reading(tilt: 3).hashCode, reading(tilt: 3).hashCode);
    });
  });

  group('the reply of the bridge', () {
    test('holds the sensor, what the node can do and the hardest jolt', () {
      final reply = HardwareReply.fromJson({
        'connected': true,
        'mode': 'serial',
        'detail': 'ok',
        'capabilities': ['imu', 'ble'],
        'imu': {
          'ax': 0,
          'ay': 0,
          'az': 1,
          'gx': 0,
          'gy': 0,
          'gz': 0,
          'temperature': 25,
          'tilt': 0,
        },
        'jolt': 1.69,
      });
      expect(reply.capabilities, ['imu', 'ble']);
      expect(reply.imu?.az, 1.0);
      expect(reply.jolt, 1.69);
    });

    test('is still fine for a bridge that knows no sensor', () {
      final reply = HardwareReply.fromJson({'connected': true});
      expect(reply.capabilities, isEmpty);
      expect(reply.imu, isNull);
      expect(reply.jolt, 0);
    });
  });
}
