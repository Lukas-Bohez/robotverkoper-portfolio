import 'dart:async';

import 'package:flutter_blue_plus/flutter_blue_plus.dart';

import 'bluetooth_link.dart';
import 'hardware_link.dart';

/// Finds the ESP32 node over Bluetooth Low Energy and connects to it (flutter_blue_plus). The firmware
/// (hardware/esp32-node, `BT_MODE 1`) offers the Nordic UART service: the app writes its lines to one characteristic and
/// the node notifies its lines on the other.
///
/// This is the only file that touches the Bluetooth package, and the only one that cannot be tested without a radio.
class FlutterBlueScanner implements NodeScanner {
  static final Guid service = Guid('6E400001-B5A3-F393-E0A9-E50E24DCCA9E');

  /// The app writes here
  static final Guid rx = Guid('6E400002-B5A3-F393-E0A9-E50E24DCCA9E');

  /// The node notifies here
  static final Guid tx = Guid('6E400003-B5A3-F393-E0A9-E50E24DCCA9E');

  @override
  Future<RadioState> state() async {
    try {
      if (!await FlutterBluePlus.isSupported) return RadioState.unavailable;
      final adapter = await FlutterBluePlus.adapterState
          .firstWhere((state) => state != BluetoothAdapterState.unknown)
          .timeout(
            const Duration(seconds: 3),
            onTimeout: () => BluetoothAdapterState.unknown,
          );
      return switch (adapter) {
        BluetoothAdapterState.on ||
        // Nothing known yet: try, the scan says if it is wrong
        BluetoothAdapterState.unknown => RadioState.ready,
        BluetoothAdapterState.unauthorized => RadioState.unauthorized,
        BluetoothAdapterState.unavailable => RadioState.unavailable,
        BluetoothAdapterState.off ||
        BluetoothAdapterState.turningOn ||
        BluetoothAdapterState.turningOff => RadioState.off,
      };
    } on Object {
      return RadioState.unavailable;
    }
  }

  /// Whether this result is one of our nodes. The filter of the scan (`withServices`) is not honoured on every platform
  /// (Windows hands over everything it hears), so every result is checked here too.
  static bool _isNode(ScanResult result) => NodeAdvert.looksLikeNode(
    name: _nameOf(result),
    serviceUuids: result.advertisementData.serviceUuids.map((uuid) => uuid.str),
  );

  static String _nameOf(ScanResult result) {
    final advertised = result.advertisementData.advName;
    if (advertised.isNotEmpty) return advertised;
    final platform = result.device.platformName;
    return platform.isNotEmpty ? platform : result.device.remoteId.str;
  }

  @override
  Stream<List<NodeAdvert>> scan({
    Duration timeout = const Duration(seconds: 8),
  }) {
    final subscriptions = <StreamSubscription<Object?>>[];
    late final StreamController<List<NodeAdvert>> controller;
    controller = StreamController<List<NodeAdvert>>(
      onListen: () async {
        try {
          subscriptions.add(
            FlutterBluePlus.scanResults.listen(
              (results) => controller.add([
                for (final result in results.where(_isNode))
                  NodeAdvert(
                    id: result.device.remoteId.str,
                    name: _nameOf(result),
                    rssi: result.rssi,
                  ),
              ]),
              onError: (Object error) =>
                  controller.addError(HardwareException('$error')),
            ),
          );
          await FlutterBluePlus.startScan(
            withServices: [service],
            timeout: timeout,
          );
          // The scan ends by itself after the timeout: then this stream ends too
          subscriptions.add(
            FlutterBluePlus.isScanning
                .where((scanning) => !scanning)
                .listen((_) => unawaited(controller.close())),
          );
        } on Object catch (error) {
          controller.addError(HardwareException('$error'));
          await controller.close();
        }
      },
      onCancel: () async {
        for (final subscription in subscriptions) {
          await subscription.cancel();
        }
        await stopScan();
      },
    );
    return controller.stream;
  }

  @override
  Future<void> stopScan() async {
    try {
      // The search stops its scan several times per round; the package logs every stop of a scan that is not running
      if (FlutterBluePlus.isScanningNow) await FlutterBluePlus.stopScan();
    } on Object {
      // Not scanning, or the radio went away: nothing to stop
    }
  }

  @override
  Future<NodeChannel> connect(NodeAdvert advert) async {
    final device = BluetoothDevice.fromId(advert.id);
    try {
      await stopScan();
      await device.connect(
        license: License.nonprofit,
        timeout: const Duration(seconds: 15),
      );
      final services = await device.discoverServices();
      BluetoothCharacteristic? write;
      BluetoothCharacteristic? notify;
      for (final found in services.where((item) => item.uuid == service)) {
        for (final characteristic in found.characteristics) {
          if (characteristic.uuid == rx) write = characteristic;
          if (characteristic.uuid == tx) notify = characteristic;
        }
      }
      if (write == null || notify == null) {
        throw HardwareException(
          '${advert.name} does not offer the serial service of the node. Is the Bluetooth firmware on it (BT_MODE 1)?',
        );
      }
      await notify.setNotifyValue(true);
      return _FlutterBlueChannel(device, write, notify, advert.name);
    } on HardwareException {
      await _leave(device);
      rethrow;
    } on Object catch (error) {
      await _leave(device);
      throw HardwareException('$error');
    }
  }

  static Future<void> _leave(BluetoothDevice device) async {
    try {
      await device.disconnect();
    } on Object {
      // It was not connected after all
    }
  }
}

class _FlutterBlueChannel implements NodeChannel {
  _FlutterBlueChannel(this._device, this._write, this._notify, this.name);

  final BluetoothDevice _device;
  final BluetoothCharacteristic _write;
  final BluetoothCharacteristic _notify;

  @override
  final String name;

  /// A packet holds the negotiated size minus three bytes of header; never less than the 20 every node can take
  @override
  int get chunkSize => (_device.mtuNow - 3).clamp(20, 244);

  @override
  Stream<List<int>> get incoming => _notify.onValueReceived;

  @override
  late final Future<void> closed = _device.connectionState
      .firstWhere((state) => state == BluetoothConnectionState.disconnected)
      .then<void>((_) {}, onError: (Object _) {});

  @override
  Future<void> write(List<int> chunk) => _write.write(chunk);

  @override
  Future<void> close() => _device.disconnect();
}
