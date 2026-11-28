import 'package:flutter/material.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';
import 'bluetooth_section.dart';
import 'hardware_colour.dart';
import 'imu_panel.dart';

/// Everything about the ESP32 node in one sheet: how the app reaches it, what its motion sensor reads, and Bluetooth
Future<void> showHardwareSheet(BuildContext context, HardwareNode node) =>
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (_) => HardwareSheet(node: node),
    );

/// How the app reaches the node, in the language of the app (the bridge answers in Dutch, and that is not shown)
String hardwareRoad(AppLocalizations l10n, HardwareNode node) =>
    node.onBluetooth
    ? l10n.hardwareRoadBluetooth(node.bluetoothName ?? '')
    : !node.nodeConnected
    ? l10n.hardwareRoadNone
    : node.virtual
    ? l10n.hardwareRoadVirtual
    : l10n.hardwareRoadBridge;

class HardwareSheet extends StatelessWidget {
  const HardwareSheet({super.key, required this.node});

  final HardwareNode node;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    return ListenableBuilder(
      listenable: node,
      builder: (context, _) {
        final road = hardwareRoad(l10n, node);
        final lost = node.bluetoothLost;
        return SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    key: const Key('sheet-led'),
                    width: 14,
                    height: 14,
                    decoration: BoxDecoration(
                      color: hardwareColour(node.state),
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(
                    l10n.hardwareSheetTitle,
                    style: theme.textTheme.titleMedium,
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(road, key: const Key('sheet-road')),
              if (lost != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    l10n.bluetoothLost(lost),
                    key: const Key('sheet-lost'),
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.error,
                    ),
                  ),
                ),
              if (node.nodeConnected) ...[
                const Divider(height: 28),
                ImuPanel(node: node),
              ],
              if (node.canBluetooth) ...[
                const Divider(height: 28),
                BluetoothSection(node: node),
              ],
            ],
          ),
        );
      },
    );
  }
}
