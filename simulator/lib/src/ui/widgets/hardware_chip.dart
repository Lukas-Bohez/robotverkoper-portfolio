import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';
import 'hardware_colour.dart';
import 'hardware_sheet.dart';

export 'hardware_colour.dart';

/// Shows that the ESP32 node follows the robot: a dot in the colour of its LED, and whether it is connected. A tap opens
/// the sheet with its motion sensor and Bluetooth. It only shows up when the bridge of the node (hardware/bridge) runs
/// on this computer, or, when the build can use Bluetooth, as a button to connect a node.
class HardwareChip extends StatelessWidget {
  const HardwareChip({super.key, required this.node});

  final HardwareNode node;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: node,
      builder: (context, _) {
        final l10n = AppLocalizations.of(context);
        if (!node.bridgeReachable) {
          // No bridge: a phone reaches the node over Bluetooth
          if (!node.canBluetooth) return const SizedBox.shrink();
          // The app connects by itself; the chip says so while it looks, and opens the sheet to see how it goes
          final looking =
              node.bluetoothPhase == BluetoothPhase.searching ||
              node.bluetoothPhase == BluetoothPhase.connecting;
          return ActionChip(
            key: const Key('hardware-pair'),
            avatar: const Icon(LucideIcons.bluetooth, size: 16),
            label: Text(looking ? l10n.hardwareSearching : l10n.hardwarePair),
            onPressed: () => showHardwareSheet(context, node),
          );
        }
        final label = !node.nodeConnected
            ? l10n.hardwareSearching
            : node.onBluetooth
            ? l10n.hardwareBluetooth
            : node.virtual
            ? l10n.hardwareVirtual
            : l10n.hardwareConnected;
        return Tooltip(
          message: '${l10n.hardwareHint}\n${hardwareRoad(l10n, node)}',
          child: ActionChip(
            key: const Key('hardware-chip'),
            avatar: Container(
              key: const Key('hardware-led'),
              width: 14,
              height: 14,
              decoration: BoxDecoration(
                color: hardwareColour(node.state),
                shape: BoxShape.circle,
              ),
            ),
            label: Text(label),
            onPressed: () => showHardwareSheet(context, node),
          ),
        );
      },
    );
  }
}
