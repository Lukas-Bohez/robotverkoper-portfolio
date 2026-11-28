import 'dart:async';

import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';

/// Where the app stands with the ESP32 node over Bluetooth. Nobody picks a device here: the app looks for the node by
/// itself (hardware_node.dart), connects to it, and starts over when it drops. This is how a phone reaches the node.
class BluetoothSection extends StatefulWidget {
  const BluetoothSection({super.key, required this.node});

  final HardwareNode node;

  @override
  State<BluetoothSection> createState() => _BluetoothSectionState();
}

class _BluetoothSectionState extends State<BluetoothSection> {
  HardwareNode get node => widget.node;

  @override
  void initState() {
    super.initState();
    // The sheet was opened to connect: no waiting for the next round of the search. Not inside this build: the search
    // tells its listeners (this sheet among them) as soon as it starts.
    scheduleMicrotask(() => unawaited(node.searchIfNeeded()));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final phase = node.bluetoothPhase;
    final busy =
        phase == BluetoothPhase.searching || phase == BluetoothPhase.connecting;
    final message = switch (phase) {
      BluetoothPhase.searching => l10n.bluetoothSearching,
      BluetoothPhase.connecting => l10n.bluetoothConnecting(
        node.bluetoothTarget ?? '',
      ),
      BluetoothPhase.connected => l10n.bluetoothConnected(
        node.bluetoothName ?? '',
      ),
      BluetoothPhase.notFound => l10n.bluetoothNone,
      BluetoothPhase.failed => l10n.bluetoothFailed(
        node.bluetoothProblem ?? '',
      ),
      BluetoothPhase.radioOff => l10n.bluetoothOff,
      BluetoothPhase.radioUnauthorized => l10n.bluetoothUnauthorized,
      BluetoothPhase.radioUnavailable => l10n.bluetoothUnavailable,
      BluetoothPhase.idle => l10n.bluetoothIdle,
    };
    final isProblem =
        phase == BluetoothPhase.failed ||
        phase == BluetoothPhase.radioUnauthorized ||
        phase == BluetoothPhase.radioUnavailable;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(
              node.onBluetooth
                  ? LucideIcons.bluetoothConnected
                  : LucideIcons.bluetooth,
              size: 18,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                l10n.bluetoothTitle,
                style: theme.textTheme.titleSmall,
              ),
            ),
            if (!node.onBluetooth &&
                phase != BluetoothPhase.radioUnavailable)
              TextButton.icon(
                key: const Key('bt-scan'),
                onPressed: busy ? null : () => node.findNode(again: true),
                icon: busy
                    ? const SizedBox.square(
                        dimension: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(LucideIcons.refreshCw, size: 16),
                label: Text(l10n.bluetoothSearch),
              ),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          message,
          key: Key('bt-${phase.name}'),
          style: theme.textTheme.bodySmall?.copyWith(
            color: isProblem ? theme.colorScheme.error : null,
          ),
        ),
        if (node.onBluetooth)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: OutlinedButton.icon(
              key: const Key('bt-disconnect'),
              onPressed: node.disconnectBluetooth,
              icon: const Icon(LucideIcons.unplug),
              label: Text(l10n.bluetoothDisconnect),
            ),
          ),
      ],
    );
  }
}
