import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../../l10n/app_localizations.dart';
import '../../api/pairing_client.dart';
import '../../api/pairing_watcher.dart';
import '../defect_text.dart';

/// Choose a company, then one of its robots. The companies and robots come from the seller API,
/// which only answers a simulator on its own computer; a phone pairs automatically instead.
class RobotPicker extends StatefulWidget {
  const RobotPicker({
    super.key,
    required this.sellerApi,
    required this.onSelected,
    this.clientFactory = defaultPairingClient,
  });

  final Uri sellerApi;
  final PairingClientFactory clientFactory;

  /// The robot that was chosen, or null when the choice is gone (another company, or a reload)
  final ValueChanged<FleetRobot?> onSelected;

  @override
  State<RobotPicker> createState() => _RobotPickerState();
}

class _RobotPickerState extends State<RobotPicker> {
  List<FleetCompany>? _companies;
  bool _failed = false;
  FleetCompany? _company;
  FleetRobot? _robot;
  int _loadId = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void didUpdateWidget(RobotPicker old) {
    super.didUpdateWidget(old);
    if (old.sellerApi != widget.sellerApi) _load();
  }

  Future<void> _load() async {
    final request = ++_loadId;
    final hadChoice = _robot != null;
    setState(() {
      _companies = null;
      _failed = false;
      _company = null;
      _robot = null;
    });
    if (hadChoice) {
      // Not while building: the parent may be building this very widget
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && request == _loadId) widget.onSelected(null);
      });
    }
    try {
      final companies = await widget.clientFactory(widget.sellerApi).fleet();
      if (!mounted || request != _loadId) return;
      setState(() {
        _companies = companies;
        // One company with robots: no need to choose it
        final withRobots = companies.where((c) => c.robots.isNotEmpty);
        if (withRobots.length == 1) _company = withRobots.first;
      });
    } on Object {
      if (mounted && request == _loadId) setState(() => _failed = true);
    }
  }

  /// What the picker says after the serial: a defect first (the app shows that too), then online or not
  String _label(AppLocalizations l10n, FleetRobot robot) {
    final state = switch (robot.status?.toLowerCase()) {
      'defect' => l10n.pickDefect,
      'offline' => l10n.pickOffline,
      'online' => l10n.pickOnline,
      _ =>
        robot.online == null
            ? null
            : (robot.online! ? l10n.pickOnline : l10n.pickOffline),
    };
    return '${robot.name} · ${robot.serial}${state == null ? '' : ' · $state'}';
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final text = Theme.of(context).textTheme;
    final colors = Theme.of(context).colorScheme;
    final companies = _companies;
    return Column(
      key: const Key('robot-picker'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(child: Text(l10n.pickTitle, style: text.titleSmall)),
            IconButton(
              key: const Key('picker-reload'),
              tooltip: l10n.pickRetry,
              onPressed: _load,
              icon: const Icon(LucideIcons.refreshCw, size: 18),
            ),
          ],
        ),
        if (_failed)
          Row(
            children: [
              Icon(LucideIcons.unplug, color: colors.error, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  l10n.pairUnreachable,
                  key: const Key('picker-failed'),
                ),
              ),
            ],
          )
        else if (companies == null)
          const LinearProgressIndicator()
        else if (companies.isEmpty)
          Text(l10n.pickNoCompanies, key: const Key('picker-empty'))
        else ...[
          DropdownMenu<FleetCompany>(
            key: const Key('picker-company'),
            expandedInsets: EdgeInsets.zero,
            label: Text(l10n.pickCompany),
            initialSelection: _company,
            dropdownMenuEntries: [
              for (final company in companies)
                DropdownMenuEntry(value: company, label: company.name),
            ],
            onSelected: (company) {
              setState(() {
                _company = company;
                _robot = null;
              });
              widget.onSelected(null);
            },
          ),
          const SizedBox(height: 12),
          if (_company != null && _company!.robots.isEmpty)
            Text(l10n.pickNoRobots, key: const Key('picker-no-robots'))
          else ...[
            DropdownMenu<FleetRobot>(
              // A new company is a new list: the old choice must not stay in the box
              key: Key('picker-robot-${_company?.id}'),
              expandedInsets: EdgeInsets.zero,
              enabled: _company != null,
              label: Text(l10n.pickRobot),
              initialSelection: _robot,
              dropdownMenuEntries: [
                for (final robot in _company?.robots ?? const <FleetRobot>[])
                  DropdownMenuEntry(value: robot, label: _label(l10n, robot)),
              ],
              onSelected: (robot) {
                setState(() => _robot = robot);
                widget.onSelected(robot);
              },
            ),
            // The app shows this robot as defective: say why, so the simulator does not look healthy
            if (_robot != null && _robot!.isDefective) ...[
              const SizedBox(height: 8),
              Row(
                children: [
                  Icon(
                    LucideIcons.triangleAlert,
                    size: 18,
                    color: colors.error,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _robot!.defect == null
                          ? l10n.pickDefect
                          : l10n.defectFromApp(
                              defectText(
                                l10n,
                                _robot!.defect!,
                                _robot!.defectCode,
                              ),
                            ),
                      key: const Key('picker-defect'),
                      style: text.bodySmall?.copyWith(color: colors.error),
                    ),
                  ),
                ],
              ),
            ],
          ],
        ],
      ],
    );
  }
}
