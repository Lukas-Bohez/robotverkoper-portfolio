import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';
import 'hardware_sheet.dart';

/// The readings of the motion sensor (MPU-6050) on the ESP32 node, always in view above the robot, so nobody has to find
/// them in the sheet of the label: acceleration, rotation, temperature and how far the node is tilted. A tap opens the
/// sheet with the switch and the zero point. Nothing shows while no node is connected.
class ImuStrip extends StatelessWidget {
  const ImuStrip({super.key, required this.node});

  final HardwareNode node;

  static String _number(double value, int digits) =>
      value.toStringAsFixed(digits);

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: node,
    builder: (context, _) {
      if (!node.nodeConnected) return const SizedBox.shrink();
      final l10n = AppLocalizations.of(context);
      final theme = Theme.of(context);
      final sample = node.imu;
      final cause = switch (node.lastMotion) {
        MotionCause.tilt => l10n.imuCauseTilt,
        MotionCause.shake => l10n.imuCauseShake,
        MotionCause.spin => l10n.imuCauseSpin,
        MotionCause.heat => l10n.imuCauseHeat,
        null => null,
      };
      final Widget content;
      if (!node.hasImu) {
        content = Text(
          l10n.imuNone,
          key: const Key('strip-none'),
          style: theme.textTheme.bodySmall,
        );
      } else if (sample == null) {
        content = Text(
          l10n.imuWaiting,
          key: const Key('strip-waiting'),
          style: theme.textTheme.bodySmall,
        );
      } else {
        final tipped = sample.tilt >= 50;
        content = Wrap(
          spacing: 20,
          runSpacing: 6,
          crossAxisAlignment: WrapCrossAlignment.end,
          children: [
            _Value(
              label: l10n.imuAcceleration,
              valueKey: const Key('strip-acceleration'),
              value: [
                for (final v in [sample.ax, sample.ay, sample.az]) _number(v, 2),
              ].join('  '),
            ),
            _Value(
              label: l10n.imuRotation,
              valueKey: const Key('strip-rotation'),
              value: [
                for (final v in [sample.gx, sample.gy, sample.gz]) _number(v, 0),
              ].join('  '),
            ),
            _Value(
              label: l10n.imuTemperature,
              valueKey: const Key('strip-temperature'),
              value: '${_number(sample.temperature, 1)} °C',
            ),
            SizedBox(
              width: 190,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '${l10n.imuTilt}: ${l10n.imuTiltValue(_number(sample.tilt, 0))}',
                    key: const Key('strip-tilt'),
                    style: theme.textTheme.bodySmall,
                  ),
                  const SizedBox(height: 4),
                  LinearProgressIndicator(
                    key: const Key('strip-tilt-bar'),
                    // Flat is empty, on its side (90°) or upside down is full: the robot tips over from 50°
                    value: (sample.tilt / 90).clamp(0.0, 1.0),
                    minHeight: 8,
                    borderRadius: BorderRadius.circular(4),
                    color: tipped
                        ? theme.colorScheme.error
                        : theme.colorScheme.primary,
                  ),
                ],
              ),
            ),
          ],
        );
      }
      return Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
        child: Card(
          key: const Key('imu-strip'),
          margin: EdgeInsets.zero,
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => showHardwareSheet(context, node),
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Icon(LucideIcons.activity, size: 18),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          l10n.imuTitle,
                          style: theme.textTheme.titleSmall,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  content,
                  if (cause != null && node.hasImu) ...[
                    const SizedBox(height: 8),
                    Text(
                      l10n.imuLast(cause),
                      key: const Key('strip-last'),
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.error,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ),
      );
    },
  );
}

class _Value extends StatelessWidget {
  const _Value({
    required this.label,
    required this.valueKey,
    required this.value,
  });

  final String label;
  final Key valueKey;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(label, style: theme.textTheme.bodySmall),
        Text(
          value,
          key: valueKey,
          style: theme.textTheme.bodyLarge?.copyWith(
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
