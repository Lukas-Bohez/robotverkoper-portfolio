import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../hardware/hardware_node.dart';

/// The motion sensor (MPU-6050) on the ESP32 node: what it reads right now, a switch to let it tilt and shake the robot,
/// and a button to tell it where flat is
class ImuPanel extends StatelessWidget {
  const ImuPanel({super.key, required this.node});

  final HardwareNode node;

  static String _number(double value, [int digits = 2]) =>
      value.toStringAsFixed(digits);

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: node,
    builder: _build,
  );

  Widget _build(BuildContext context, Widget? _) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final sample = node.imu;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Icon(LucideIcons.activity, size: 18),
            const SizedBox(width: 8),
            Text(l10n.imuTitle, style: theme.textTheme.titleSmall),
          ],
        ),
        const SizedBox(height: 8),
        if (!node.hasImu)
          Text(
            l10n.imuNone,
            key: const Key('imu-none'),
            style: theme.textTheme.bodySmall,
          )
        else if (sample == null)
          Text(
            l10n.imuWaiting,
            key: const Key('imu-waiting'),
            style: theme.textTheme.bodySmall,
          )
        else ...[
          _Reading(
            label: l10n.imuAcceleration,
            valueKey: const Key('imu-acceleration'),
            values: [sample.ax, sample.ay, sample.az],
          ),
          _Reading(
            label: l10n.imuRotation,
            valueKey: const Key('imu-rotation'),
            values: [sample.gx, sample.gy, sample.gz],
            digits: 0,
          ),
          _Reading(
            label: l10n.imuTemperature,
            valueKey: const Key('imu-temperature'),
            values: [sample.temperature],
            digits: 1,
            unit: ' °C',
          ),
          const SizedBox(height: 4),
          Row(
            children: [
              Text(l10n.imuTilt, style: theme.textTheme.bodySmall),
              const SizedBox(width: 12),
              Expanded(
                child: LinearProgressIndicator(
                  key: const Key('imu-tilt-bar'),
                  // Flat is empty, on its side (90°) or upside down is full: the robot tips over from 50°
                  value: (sample.tilt / 90).clamp(0.0, 1.0),
                  minHeight: 8,
                  borderRadius: BorderRadius.circular(4),
                  color: sample.tilt >= 50
                      ? theme.colorScheme.error
                      : theme.colorScheme.primary,
                ),
              ),
              const SizedBox(width: 12),
              Text(
                l10n.imuTiltValue(_number(sample.tilt, 0)),
                key: const Key('imu-tilt'),
                style: theme.textTheme.bodySmall,
              ),
            ],
          ),
        ],
        if (node.hasImu) ...[
          const SizedBox(height: 8),
          SwitchListTile(
            key: const Key('imu-controls'),
            contentPadding: EdgeInsets.zero,
            dense: true,
            value: node.imuControlsRobot,
            onChanged: node.setImuControlsRobot,
            title: Text(l10n.imuControls),
            subtitle: Text(l10n.imuControlsHint),
          ),
          ListTile(
            key: const Key('imu-zero'),
            contentPadding: EdgeInsets.zero,
            dense: true,
            leading: const Icon(LucideIcons.crosshair),
            title: Text(l10n.imuZero),
            subtitle: Text(l10n.imuZeroHint),
            onTap: () async {
              final messenger = ScaffoldMessenger.maybeOf(context);
              await node.zero();
              messenger?.showSnackBar(
                SnackBar(content: Text(l10n.imuZeroDone)),
              );
            },
          ),
        ],
      ],
    );
  }
}

class _Reading extends StatelessWidget {
  const _Reading({
    required this.label,
    required this.valueKey,
    required this.values,
    this.digits = 2,
    this.unit = '',
  });

  final String label;
  final Key valueKey;
  final List<double> values;
  final int digits;
  final String unit;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        children: [
          Expanded(child: Text(label, style: theme.textTheme.bodySmall)),
          Text(
            [for (final value in values) ImuPanel._number(value, digits)]
                    .join('   ') +
                unit,
            key: valueKey,
            style: theme.textTheme.bodyMedium?.copyWith(
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}
