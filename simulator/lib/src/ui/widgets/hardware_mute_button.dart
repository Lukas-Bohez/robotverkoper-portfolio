import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';

/// Silences the buzzer of the ESP32 node, and lets it speak again. It stays silent, also for a new defect, until it is
/// switched on again. Only there while a node is connected.
class HardwareMuteButton extends StatelessWidget {
  const HardwareMuteButton({super.key, required this.node});

  final HardwareNode node;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: node,
    builder: (context, _) {
      if (!node.nodeConnected) return const SizedBox.shrink();
      final l10n = AppLocalizations.of(context);
      final muted = node.muted;
      return IconButton(
        key: const Key('hardware-mute'),
        tooltip: muted ? l10n.hardwareUnmute : l10n.hardwareMute,
        isSelected: muted,
        icon: const Icon(LucideIcons.volume2),
        selectedIcon: const Icon(LucideIcons.volumeX),
        onPressed: () => node.setMuted(!muted),
      );
    },
  );
}
