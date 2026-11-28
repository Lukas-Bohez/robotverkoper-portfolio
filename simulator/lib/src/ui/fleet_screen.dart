import 'dart:async';

import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';

import '../../l10n/app_localizations.dart';
import '../api/foot_router.dart';
import '../api/pairing_client.dart';
import '../api/pairing_watcher.dart';
import '../api/graphql_robot_api.dart';
import '../hardware/hardware_node.dart';
import '../hardware/hardware_scope.dart';
import '../api/mock_robot_api.dart';
import '../models/geo.dart';
import '../models/robot.dart';
import '../simulation/robot_simulator.dart';
import 'robot_screen.dart';
import 'widgets/hardware_chip.dart';
import 'widgets/hardware_mute_button.dart';
import 'widgets/imu_strip.dart';
import 'widgets/robot_picker.dart';

/// The kinds of robots that demo mode can play
enum DemoKind {
  food(RobotKind.food, 350, 250, 300),
  parcelSmall(RobotKind.parcel, 300, 200, 300),
  parcelLarge(RobotKind.parcel, 500, 400, 500);

  const DemoKind(this.kind, this.widthMm, this.heightMm, this.depthMm);
  final RobotKind kind;
  final int widthMm;
  final int heightMm;
  final int depthMm;

  /// A demo robot of this kind (a food robot carries warm food)
  RobotProfile profile(String name, {bool unlockOnDevice = false}) =>
      RobotProfile(
        name: name,
        kind: kind,
        widthMm: widthMm,
        heightMm: heightMm,
        depthMm: depthMm,
        temperatureType: kind == RobotKind.food ? TemperatureType.warm : null,
        unlockOnDevice: unlockOnDevice,
      );
}

/// One robot with the API it talks to
class FleetEntry {
  FleetEntry(
    this.simulator,
    this.demoApi, {
    this.companyId,
    this.companyName,
    this.apiKey,
  });

  final RobotSimulator simulator;

  /// The key of a platform robot: the seller API finds out from it that the robot was replaced
  final String? apiKey;
  final MockRobotApi? demoApi;

  /// The company this robot belongs to (platform mode); demo robots have none
  final String? companyId;
  final String? companyName;

  /// The group this robot is shown under: its company, or the demo robots together
  String get group => companyId ?? '';

  /// A robot of demo mode: the app plays the platform itself
  factory FleetEntry.demo(
    String name,
    DemoKind kind, {
    bool unlockOnDevice = false,
  }) {
    final api = MockRobotApi(
      profile: kind.profile(name, unlockOnDevice: unlockOnDevice),
      router: footRouter(),
    );
    return FleetEntry(RobotSimulator(api: api, name: name), api);
  }

  /// A robot of the platform: its API key says who it is. The fleet list of the seller API (or the key that
  /// the app handed over) tells what the app shows about it, so the simulator starts exactly like the app:
  /// defective if the app says so, and at the place where the robot stands.
  factory FleetEntry.platform(
    String name,
    Uri endpoint,
    String apiKey, {
    String? companyId,
    String? companyName,
    FleetRobot? fleet,
    String? robotStatus,
    String? defect,
    String? defectCode,
    double? lat,
    double? lng,
  }) {
    final status = (fleet?.status ?? robotStatus)?.toLowerCase();
    final broken = status == 'defect';
    final fleetLat = fleet?.lat;
    final fleetLng = fleet?.lng;
    final where = fleetLat != null && fleetLng != null
        ? LatLng(fleetLat, fleetLng)
        : (lat != null && lng != null ? LatLng(lat, lng) : null);
    return FleetEntry(
      RobotSimulator(
        api: GraphqlRobotApi(endpoint: endpoint, apiKey: apiKey),
        name: name,
        at: where,
        startBattery: (fleet?.battery ?? 100).toDouble(),
        startStatus: broken ? RobotStatus.defect : RobotStatus.available,
        problem: broken ? (fleet?.defect ?? defect) : null,
        problemCode: broken ? (fleet?.defectCode ?? defectCode) : null,
      ),
      null,
      companyId: companyId,
      companyName: companyName,
      apiKey: apiKey,
    );
  }
}

/// Whether this is an http(s) address with a host
bool isHttpAddress(Uri uri) =>
    (uri.scheme == 'http' || uri.scheme == 'https') && uri.host.isNotEmpty;

/// Several virtual robots in one app: they all keep driving, you look at one at a time.
class FleetScreen extends StatefulWidget {
  const FleetScreen({
    super.key,
    required this.first,
    this.extra = const [],
    this.endpoint,
    this.unlockOnDevice = false,
    this.sellerApi,
    this.pairingClientFactory = defaultPairingClient,
  });

  final FleetEntry first;

  /// Robots that start together with the first one: demo mode opens with the whole demonstration fleet
  final List<FleetEntry> extra;

  /// Platform mode with a seller API: the robots that the seller makes join by themselves
  final Uri? sellerApi;
  final PairingClientFactory pairingClientFactory;

  /// Set for platform mode: more robots join with their own API key
  final Uri? endpoint;

  /// Demo mode: do more robots also open with a PIN?
  final bool unlockOnDevice;

  @override
  State<FleetScreen> createState() => _FleetScreenState();
}

class _FleetScreenState extends State<FleetScreen> {
  late final List<FleetEntry> _entries = [widget.first, ...widget.extra];
  int _selected = 0;

  /// The company whose robots are in the robot dropdown (demo robots form one group without a company)
  late String _group = _entries.first.group;
  PairingWatcher? _pairing;

  /// Asks the seller API now and then whether a robot of this fleet was replaced
  Timer? _replacements;
  bool _checkingReplacements = false;

  /// The ESP32 node next to the computer (null: none). It shows the robot that is open here.
  HardwareNode? _hardware;

  /// The companies of the fleet (or the one demo group), in the order they came in
  List<String> get _groups {
    final seen = <String>[];
    for (final entry in _entries) {
      if (!seen.contains(entry.group)) seen.add(entry.group);
    }
    return seen;
  }

  List<FleetEntry> get _inGroup => [
    for (final entry in _entries)
      if (entry.group == _group) entry,
  ];

  String _groupLabel(String group) {
    if (group.isEmpty) return AppLocalizations.of(context).modeDemo;
    for (final entry in _entries) {
      if (entry.group == group) return entry.companyName ?? group;
    }
    return group;
  }

  void _pickCompany(String? group) {
    if (group == null) return;
    setState(() {
      _group = group;
      _selected = _entries.indexOf(_inGroup.first);
    });
  }

  /// [index] is the place in the fleet: two robots can have the same name, so the name cannot tell them apart
  void _pickRobot(int? index) {
    if (index == null || index < 0 || index >= _entries.length) return;
    setState(() => _selected = index);
  }

  @override
  void initState() {
    super.initState();
    final sellerApi = widget.sellerApi;
    if (widget.endpoint != null && sellerApi != null) {
      _pairing = PairingWatcher(
        clientFactory: widget.pairingClientFactory,
        onDelivery: _joined,
      )..start(sellerApi, keepWaiting: true);
      _replacements = Timer.periodic(
        const Duration(seconds: 3),
        (_) => unawaited(_checkReplacements(sellerApi)),
      );
    }
  }

  /// A technician replaced a robot in the seller's panel: the old key is dead, so whoever looks at that robot now
  /// looks at its replacement (same place in the list, same company), instead of a robot that can no longer report.
  Future<void> _checkReplacements(Uri sellerApi) async {
    if (_checkingReplacements || !mounted) return;
    _checkingReplacements = true;
    try {
      final client = widget.pairingClientFactory(sellerApi);
      for (final old in List<FleetEntry>.of(_entries)) {
        final key = old.apiKey;
        if (key == null) continue;
        PairingDelivery? next;
        try {
          next = await client.replacement(key);
        } on Object {
          continue; // the seller API is not there right now: ask again next time
        }
        final index = _entries.indexOf(old);
        if (next == null || index < 0 || !mounted) continue;
        final endpoint = Uri.tryParse(next.platformUrl);
        final name = next.robotName.isEmpty
            ? old.simulator.name
            : next.robotName;
        setState(() {
          _entries[index] = FleetEntry.platform(
            name,
            endpoint != null && isHttpAddress(endpoint)
                ? endpoint
                : widget.endpoint!,
            next!.apiKey,
            companyId: old.companyId,
            companyName: old.companyName,
          );
        });
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          SnackBar(
            content: Text(
              AppLocalizations.of(context)
                  .pairReplaced(old.simulator.name, name),
            ),
          ),
        );
      }
    } finally {
      _checkingReplacements = false;
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _hardware = HardwareScope.maybeOf(context);
  }

  @override
  void dispose() {
    _replacements?.cancel();
    _pairing?.dispose();
    // No notify: the screen is going away, and so are the listeners of the node that would hear it
    _hardware?.attach(null, notify: false);
    super.dispose();
  }

  /// The seller made another robot: it joins the fleet with its own key
  void _joined(PairingDelivery delivery) {
    if (!mounted) return;
    // A robot that is in the fleet already (the pairing delivers the same key again) is not added a second time
    if (_entries.any((entry) => entry.apiKey == delivery.apiKey)) return;
    final endpoint = Uri.tryParse(delivery.platformUrl);
    final name = delivery.robotName.isEmpty
        ? 'Robot #${_entries.length + 1}'
        : delivery.robotName;
    final current = _entries.firstWhere(
      (entry) => entry.group == _group,
      orElse: () => _entries.first,
    );
    setState(() {
      _entries.add(
        FleetEntry.platform(
          name,
          endpoint != null && isHttpAddress(endpoint)
              ? endpoint
              : widget.endpoint!,
          delivery.apiKey,
          companyId: current.companyId,
          companyName: current.companyName,
          // The key comes with the state of the robot: a broken robot must not look healthy here
          robotStatus: delivery.robotStatus,
          defect: delivery.defect,
          defectCode: delivery.defectCode,
          lat: delivery.lat,
          lng: delivery.lng,
        ),
      );
      _selected = _entries.length - 1;
    });
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(
      SnackBar(content: Text(AppLocalizations.of(context).pairAdded(name))),
    );
  }

  Future<void> _add() async {
    final entry = await showDialog<FleetEntry>(
      context: context,
      builder: (_) => _AddRobotDialog(
        number: _entries.length + 1,
        endpoint: widget.endpoint,
        unlockOnDevice: widget.unlockOnDevice,
        sellerApi: widget.sellerApi,
        pairingClientFactory: widget.pairingClientFactory,
      ),
    );
    if (entry == null || !mounted) return;
    setState(() {
      _entries.add(entry);
      _selected = _entries.length - 1;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final selected = _entries[_selected];
    final hardware = _hardware;
    // After this frame: the node tells its listeners (the chip below) that it shows another robot
    if (hardware != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) hardware.attach(selected.simulator);
      });
    }
    final narrow = MediaQuery.sizeOf(context).width < 600;
    final manyCompanies = _groups.length > 1;

    final companyPicker = DropdownButtonFormField<String>(
      key: const Key('fleet-company'),
      initialValue: _group,
      isExpanded: true,
      decoration: InputDecoration(labelText: l10n.fleetCompany),
      items: [
        for (final group in _groups)
          DropdownMenuItem<String>(
            value: group,
            child: Text(_groupLabel(group), overflow: TextOverflow.ellipsis),
          ),
      ],
      onChanged: _pickCompany,
    );

    final robotPicker = DropdownButtonFormField<int>(
      key: const Key('fleet-robot'),
      initialValue: _inGroup.contains(selected) ? _selected : null,
      isExpanded: true,
      decoration: InputDecoration(labelText: l10n.fleetRobot),
      items: [
        for (final entry in _inGroup)
          DropdownMenuItem<int>(
            value: _entries.indexOf(entry),
            child: Text(entry.simulator.name, overflow: TextOverflow.ellipsis),
          ),
      ],
      onChanged: _pickRobot,
    );

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            // The company and the robot next to each other, and under each other on a telephone
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
              child: narrow
                  ? Column(
                      children: [
                        if (manyCompanies) companyPicker,
                        if (manyCompanies) const SizedBox(height: 8),
                        robotPicker,
                        if (hardware != null)
                          Align(
                            alignment: Alignment.centerLeft,
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                HardwareChip(node: hardware),
                                HardwareMuteButton(node: hardware),
                              ],
                            ),
                          ),
                      ],
                    )
                  : Row(
                      children: [
                        if (manyCompanies) Expanded(child: companyPicker),
                        if (manyCompanies) const SizedBox(width: 12),
                        Expanded(child: robotPicker),
                        if (hardware != null) ...[
                          const SizedBox(width: 12),
                          HardwareChip(node: hardware),
                          HardwareMuteButton(node: hardware),
                        ],
                      ],
                    ),
            ),
            // What the motion sensor of the node reads, in view at once (nothing while no node is connected)
            if (hardware != null) ImuStrip(node: hardware),
            Expanded(
              child: IndexedStack(
                index: _selected,
                children: [
                  for (final entry in _entries)
                    RobotScreen(
                      key: ObjectKey(entry),
                      simulator: entry.simulator,
                      demoApi: entry.demoApi,
                      onAddRobot: _add,
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _AddRobotDialog extends StatefulWidget {
  const _AddRobotDialog({
    required this.number,
    required this.endpoint,
    required this.unlockOnDevice,
    required this.sellerApi,
    required this.pairingClientFactory,
  });

  final int number;
  final Uri? endpoint;
  final bool unlockOnDevice;
  final Uri? sellerApi;
  final PairingClientFactory pairingClientFactory;

  @override
  State<_AddRobotDialog> createState() => _AddRobotDialogState();
}

class _AddRobotDialogState extends State<_AddRobotDialog> {
  late final _name = TextEditingController(text: 'Robot #${widget.number}');
  final _key = TextEditingController();
  DemoKind _kind = DemoKind.parcelSmall;
  bool _keyMissing = false;
  FleetRobot? _picked;
  bool _connecting = false;

  bool get _platform => widget.endpoint != null;

  @override
  void dispose() {
    _name.dispose();
    _key.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_connecting) return;
    final name = _name.text.trim().isEmpty ? 'Robot' : _name.text.trim();
    final picked = _picked;
    if (_platform && picked != null && widget.sellerApi != null) {
      // The seller API gives the chosen robot a new key: the old one was shown only once
      setState(() => _connecting = true);
      try {
        final delivery = await widget
            .pairingClientFactory(widget.sellerApi!)
            .connect(picked);
        final given = Uri.tryParse(delivery.platformUrl);
        if (!mounted) return;
        Navigator.pop(
          context,
          FleetEntry.platform(
            delivery.robotName.isEmpty ? picked.name : delivery.robotName,
            given != null && isHttpAddress(given) ? given : widget.endpoint!,
            delivery.apiKey,
            fleet: picked,
          ),
        );
      } on Object {
        if (!mounted) return;
        setState(() => _connecting = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(AppLocalizations.of(context).pairUnreachable)),
        );
      }
      return;
    }
    if (_platform) {
      if (_key.text.trim().isEmpty) {
        setState(() => _keyMissing = true);
        return;
      }
      Navigator.pop(
        context,
        FleetEntry.platform(name, widget.endpoint!, _key.text.trim()),
      );
    } else {
      Navigator.pop(
        context,
        FleetEntry.demo(name, _kind, unlockOnDevice: widget.unlockOnDevice),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.addRobotTitle),
      content: SingleChildScrollView(
        child: SizedBox(
          width: 420,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_platform && widget.sellerApi != null) ...[
                RobotPicker(
                  sellerApi: widget.sellerApi!,
                  clientFactory: widget.pairingClientFactory,
                  onSelected: (robot) {
                    if (!_connecting) setState(() => _picked = robot);
                  },
                ),
                const SizedBox(height: 16),
              ],
              if (_platform)
                TextField(
                  key: const Key('add-robot-key'),
                  controller: _key,
                  obscureText: true,
                  autocorrect: false,
                  enableSuggestions: false,
                  enabled: !_connecting,
                  decoration: InputDecoration(
                    labelText: l10n.apiKey,
                    errorText: _keyMissing ? l10n.apiKeyRequired : null,
                  ),
                  onChanged: (_) {
                    if (_keyMissing) setState(() => _keyMissing = false);
                  },
                )
              else ...[
                TextField(
                  key: const Key('add-robot-name'),
                  controller: _name,
                  decoration: InputDecoration(labelText: l10n.robotName),
                ),
                const SizedBox(height: 12),
                DemoKindPicker(
                  value: _kind,
                  onChanged: (kind) => setState(() => _kind = kind),
                ),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.cancel),
        ),
        FilledButton(
          key: const Key('add-robot-submit'),
          onPressed: _connecting ? null : _submit,
          child: Text(l10n.add),
        ),
      ],
    );
  }
}

/// Food, a small parcel robot or a large one (never both food and parcels)
class DemoKindPicker extends StatelessWidget {
  const DemoKindPicker({
    super.key,
    required this.value,
    required this.onChanged,
  });

  final DemoKind value;
  final ValueChanged<DemoKind> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(l10n.demoKind, style: Theme.of(context).textTheme.labelLarge),
        const SizedBox(height: 4),
        LayoutBuilder(
          builder: (context, constraints) {
            final compact =
                constraints.maxWidth <
                MediaQuery.textScalerOf(context).scale(380);
            return SegmentedButton<DemoKind>(
              key: const Key('demo-kind'),
              direction: compact ? Axis.vertical : Axis.horizontal,
              segments: [
                ButtonSegment(
                  value: DemoKind.food,
                  label: Text(l10n.demoKindFood),
                  icon: const Icon(LucideIcons.utensils),
                ),
                ButtonSegment(
                  value: DemoKind.parcelSmall,
                  label: Text(l10n.demoKindParcelSmall),
                ),
                ButtonSegment(
                  value: DemoKind.parcelLarge,
                  label: Text(l10n.demoKindParcelLarge),
                ),
              ],
              selected: {value},
              onSelectionChanged: (s) => onChanged(s.first),
            );
          },
        ),
      ],
    );
  }
}
