import 'dart:async';

import 'package:flutter/material.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../l10n/app_localizations.dart';
import '../api/pairing_client.dart';
import '../api/pairing_watcher.dart';
import '../sensors/device.dart';
import 'fleet_screen.dart';
import 'widgets/language_menu.dart';
import 'widgets/robot_picker.dart';

enum ConnectMode { demo, platform }

/// A full http(s) address with a host, e.g. http://localhost:3000/graphql
bool isHttpUrl(String value) {
  final uri = Uri.tryParse(value.trim());
  return uri != null &&
      (uri.scheme == 'http' || uri.scheme == 'https') &&
      uri.host.isNotEmpty;
}

/// The address of the seller API that hands this simulator the key of a new robot
// 127.0.0.1, not localhost: the seller API listens on IPv4 only, while localhost may resolve to ::1
const defaultSellerApi = 'http://127.0.0.1:4200';
const _sellerApiKey = 'sellerApi';

/// Choose demo mode or connect to the platform with the API key of a robot.
/// In platform mode the key of a robot that the seller makes arrives by itself ([pairingEnabled]).
class ConnectScreen extends StatefulWidget {
  const ConnectScreen({
    super.key,
    this.pairingEnabled = true,
    this.pairingClientFactory = defaultPairingClient,
  });

  final bool pairingEnabled;
  final PairingClientFactory pairingClientFactory;

  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen> {
  /// The app starts in demo mode: it works without the platform, without a key and without the internet
  ConnectMode _mode = ConnectMode.demo;
  DemoKind _demoKind = DemoKind.food;
  bool _demoPin = false;
  final _name = TextEditingController(text: 'Robot #1');
  final _url = TextEditingController(text: 'http://127.0.0.1:4100/graphql');
  // The API key of the demo robot that the seed creates (see the Robots page of the platform)
  final _key = TextEditingController(text: 'demo-robot-key-0001');
  final _sellerApi = TextEditingController(text: defaultSellerApi);
  final _form = GlobalKey<FormState>();

  late final PairingWatcher _pairing = PairingWatcher(
    clientFactory: widget.pairingClientFactory,
    onDelivery: _received,
  );
  Timer? _restart;

  /// The robot of the last key that arrived by itself
  String? _receivedFrom;

  /// The robot chosen by company in the list, and whether its key is being fetched
  FleetRobot? _picked;
  bool _connecting = false;

  @override
  void initState() {
    super.initState();
    if (widget.pairingEnabled) unawaited(_loadSellerApi());
  }

  @override
  void dispose() {
    _restart?.cancel();
    _pairing.dispose();
    _name.dispose();
    _url.dispose();
    _key.dispose();
    _sellerApi.dispose();
    super.dispose();
  }

  Future<void> _loadSellerApi() async {
    try {
      final saved = (await SharedPreferences.getInstance()).getString(
        _sellerApiKey,
      );
      if (saved != null && isHttpUrl(saved) && mounted) {
        _sellerApi.text = saved;
      }
    } on Object {
      // No storage: the default address
    }
    _startPairing();
  }

  void _startPairing() {
    if (!mounted || !widget.pairingEnabled) return;
    if (_mode != ConnectMode.platform || !isHttpUrl(_sellerApi.text)) {
      _pairing.stop();
      return;
    }
    _pairing.start(Uri.parse(_sellerApi.text.trim()));
  }

  /// The seller gave this simulator a robot: fill in what the platform tab asks for
  void _received(PairingDelivery delivery) {
    if (!mounted) return;
    setState(() {
      if (delivery.platformUrl.isNotEmpty && isHttpUrl(delivery.platformUrl)) {
        _url.text = delivery.platformUrl;
      }
      _key.text = delivery.apiKey;
      if (delivery.robotName.isNotEmpty) _name.text = delivery.robotName;
      _receivedFrom = delivery.robotName.isEmpty ? '?' : delivery.robotName;
    });
  }

  void _sellerApiChanged(String value) {
    _restart?.cancel();
    _pairing.stop();
    if (_picked != null || _receivedFrom != null) {
      setState(() {
        _picked = null;
        _receivedFrom = null;
      });
    }
    _restart = Timer(const Duration(milliseconds: 700), () async {
      if (isHttpUrl(value)) {
        try {
          await (await SharedPreferences.getInstance()).setString(
            _sellerApiKey,
            value.trim(),
          );
        } on Object {
          // Not kept: it applies until the app closes
        }
      }
      if (mounted) setState(() {}); // the list of robots follows the address
      _startPairing();
    });
  }

  void _showConnectionMessage(String message) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _openFleet(
    List<FleetEntry> entries, {
    Uri? endpoint,
    Uri? sellerApi,
  }) async {
    _pairing.stop();
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => FleetScreen(
          first: entries.first,
          extra: entries.skip(1).toList(),
          endpoint: endpoint,
          unlockOnDevice: _demoPin,
          sellerApi: sellerApi,
          pairingClientFactory: widget.pairingClientFactory,
        ),
      ),
    );
    if (!mounted) return;
    setState(() => _receivedFrom = null);
    _startPairing();
  }

  FleetEntry _pairedEntry(
    FleetRobot robot,
    PairingDelivery delivery,
    Uri fallback, {
    FleetCompany? company,
  }) {
    final given = Uri.tryParse(delivery.platformUrl);
    return FleetEntry.platform(
      delivery.robotName.isEmpty ? robot.name : delivery.robotName,
      given != null && isHttpAddress(given) ? given : fallback,
      delivery.apiKey,
      companyId: company?.id,
      companyName: company?.name,
      fleet: robot,
    );
  }

  Future<void> _startFleet() async {
    if (_connecting || !isHttpUrl(_sellerApi.text) || !isHttpUrl(_url.text)) {
      return;
    }
    final l10n = AppLocalizations.of(context);
    final sellerApi = Uri.parse(_sellerApi.text.trim());
    final fallback = Uri.parse(_url.text.trim());
    setState(() => _connecting = true);
    final entries = <FleetEntry>[];
    var failed = 0;
    try {
      final client = widget.pairingClientFactory(sellerApi);
      for (final company in await client.fleet()) {
        for (final robot in company.robots) {
          if (!mounted) return;
          try {
            final delivery = await client.connect(robot);
            entries.add(
              _pairedEntry(robot, delivery, fallback, company: company),
            );
          } on Object {
            failed++;
          }
        }
      }
    } on Object {
      if (mounted) _showConnectionMessage(l10n.pairUnreachable);
      return;
    } finally {
      if (mounted) setState(() => _connecting = false);
    }

    if (!mounted) return;
    if (entries.isEmpty) {
      _showConnectionMessage(
        failed == 0 ? l10n.fleetEmpty : l10n.pairUnreachable,
      );
      return;
    }
    if (failed > 0) _showConnectionMessage(l10n.fleetPartial);
    await _openFleet(entries, endpoint: fallback, sellerApi: sellerApi);
  }

  Future<void> _start() async {
    if (_connecting || !_form.currentState!.validate()) return;
    final name = _name.text.trim();
    if (_mode == ConnectMode.demo) {
      final entries = [
        FleetEntry.demo(name, _demoKind, unlockOnDevice: _demoPin),
        for (final (index, kind)
            in DemoKind.values.where((kind) => kind != _demoKind).indexed)
          FleetEntry.demo(
            'Robot #${index + 2}',
            kind,
            unlockOnDevice: _demoPin,
          ),
      ];
      await _openFleet(entries);
      return;
    }

    final endpoint = Uri.parse(_url.text.trim());
    final sellerApi = widget.pairingEnabled && isHttpUrl(_sellerApi.text)
        ? Uri.parse(_sellerApi.text.trim())
        : null;
    final picked = sellerApi == null ? null : _picked;
    FleetEntry entry;
    if (picked == null) {
      entry = FleetEntry.platform(name, endpoint, _key.text.trim());
    } else {
      setState(() => _connecting = true);
      try {
        final delivery = await widget
            .pairingClientFactory(sellerApi!)
            .connect(picked);
        if (!mounted) return;
        entry = _pairedEntry(picked, delivery, endpoint);
      } on Object {
        if (mounted) {
          _showConnectionMessage(AppLocalizations.of(context).pairUnreachable);
        }
        return;
      } finally {
        if (mounted) setState(() => _connecting = false);
      }
    }
    await _openFleet([entry], endpoint: endpoint, sellerApi: sellerApi);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final text = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.appTitle),
        actions: const [LanguageMenu(), SizedBox(width: 8)],
      ),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: Form(
            key: _form,
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(
                  hasMotionSensors
                      ? l10n.connectTitle
                      : l10n.connectTitleDesktop,
                  style: text.headlineSmall,
                ),
                const SizedBox(height: 8),
                Text(
                  hasMotionSensors
                      ? l10n.connectIntro
                      : l10n.connectIntroDesktop,
                ),
                const SizedBox(height: 24),
                SegmentedButton<ConnectMode>(
                  segments: [
                    ButtonSegment(
                      value: ConnectMode.demo,
                      label: Text(l10n.modeDemo),
                      icon: const Icon(LucideIcons.flaskConical),
                    ),
                    ButtonSegment(
                      value: ConnectMode.platform,
                      label: Text(l10n.modeApi),
                      icon: const Icon(LucideIcons.cloud),
                    ),
                  ],
                  selected: {_mode},
                  onSelectionChanged: _connecting
                      ? null
                      : (selection) {
                          setState(() => _mode = selection.first);
                          _startPairing();
                        },
                ),
                const SizedBox(height: 16),
                TextFormField(
                  key: const Key('robot-name'),
                  controller: _name,
                  decoration: InputDecoration(labelText: l10n.robotName),
                  validator: (value) => (value ?? '').trim().isEmpty
                      ? l10n.robotNameRequired
                      : null,
                ),
                if (_mode == ConnectMode.demo)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(l10n.modeDemoHint, style: text.bodySmall),
                        const SizedBox(height: 12),
                        DemoKindPicker(
                          value: _demoKind,
                          onChanged: (kind) => setState(() => _demoKind = kind),
                        ),
                        SwitchListTile(
                          key: const Key('demo-pin'),
                          contentPadding: EdgeInsets.zero,
                          title: Text(l10n.demoPin),
                          value: _demoPin,
                          onChanged: (on) => setState(() => _demoPin = on),
                        ),
                      ],
                    ),
                  )
                else ...[
                  if (widget.pairingEnabled && isHttpUrl(_sellerApi.text)) ...[
                    const SizedBox(height: 16),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: RobotPicker(
                          sellerApi: Uri.parse(_sellerApi.text.trim()),
                          clientFactory: widget.pairingClientFactory,
                          onSelected: (robot) => setState(() {
                            _picked = robot;
                            if (robot != null) _name.text = robot.name;
                          }),
                        ),
                      ),
                    ),
                  ],
                  if (widget.pairingEnabled) ...[
                    const SizedBox(height: 16),
                    _PairingCard(
                      watcher: _pairing,
                      controller: _sellerApi,
                      receivedFrom: _receivedFrom,
                      onChanged: _sellerApiChanged,
                    ),
                  ],
                  const SizedBox(height: 12),
                  TextFormField(
                    key: const Key('platform-url'),
                    controller: _url,
                    decoration: InputDecoration(labelText: l10n.apiUrl),
                    keyboardType: TextInputType.url,
                    onChanged: (_) => setState(() {}),
                    validator: (value) =>
                        isHttpUrl(value ?? '') ? null : l10n.apiUrlInvalid,
                  ),
                  const SizedBox(height: 12),
                  TextFormField(
                    key: const Key('platform-key'),
                    controller: _key,
                    decoration: InputDecoration(
                      labelText: l10n.apiKey,
                      helperText: l10n.apiKeyHint,
                    ),
                    enabled: _picked == null && !_connecting,
                    obscureText: true,
                    validator: (value) =>
                        _picked == null && (value ?? '').trim().isEmpty
                        ? l10n.apiKeyRequired
                        : null,
                  ),
                ],
                const SizedBox(height: 24),
                FilledButton.icon(
                  key: const Key('start'),
                  onPressed: _connecting ? null : _start,
                  icon: const Icon(LucideIcons.play),
                  label: Text(l10n.start),
                ),
                if (_mode == ConnectMode.platform && widget.pairingEnabled) ...[
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                    key: const Key('start-fleet'),
                    onPressed:
                        _connecting ||
                            !isHttpUrl(_sellerApi.text) ||
                            !isHttpUrl(_url.text)
                        ? null
                        : _startFleet,
                    icon: const Icon(LucideIcons.layers),
                    label: Text(l10n.startFleet),
                  ),
                ],
                if (_connecting) ...[
                  const SizedBox(height: 12),
                  LinearProgressIndicator(semanticsLabel: l10n.connecting),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// "Pair automatically": shows that this simulator waits for the PWA of the seller, with its code,
/// and the address of the seller API that can be changed (a phone needs the address of the laptop).
class _PairingCard extends StatelessWidget {
  const _PairingCard({
    required this.watcher,
    required this.controller,
    required this.receivedFrom,
    required this.onChanged,
  });

  final PairingWatcher watcher;
  final TextEditingController controller;
  final String? receivedFrom;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final text = Theme.of(context).textTheme;
    final colors = Theme.of(context).colorScheme;
    return Card(
      key: const Key('pairing'),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: ListenableBuilder(
          listenable: watcher,
          builder: (context, _) {
            final received = receivedFrom != null;
            final (IconData icon, Color color, String status) = received
                ? (
                    LucideIcons.circleCheck,
                    colors.primary,
                    l10n.pairReceived(receivedFrom!),
                  )
                : switch (watcher.state) {
                    PairingState.unreachable => (
                      LucideIcons.unplug,
                      colors.error,
                      l10n.pairUnreachable,
                    ),
                    PairingState.waiting => (
                      LucideIcons.link,
                      colors.primary,
                      l10n.pairWaiting,
                    ),
                    PairingState.idle => (
                      LucideIcons.link,
                      colors.outline,
                      l10n.pairWaiting,
                    ),
                  };
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(l10n.pairTitle, style: text.titleSmall),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Icon(icon, color: color, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(status, key: const Key('pairing-status')),
                    ),
                  ],
                ),
                if (!received && watcher.code != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    l10n.pairCode(watcher.code!),
                    key: const Key('pairing-code'),
                    style: text.bodySmall,
                  ),
                ],
                const SizedBox(height: 12),
                TextFormField(
                  key: const Key('seller-api'),
                  controller: controller,
                  decoration: InputDecoration(
                    labelText: l10n.pairSellerApi,
                    helperText: l10n.pairSellerApiHint,
                    helperMaxLines: 2,
                  ),
                  keyboardType: TextInputType.url,
                  onChanged: onChanged,
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}
