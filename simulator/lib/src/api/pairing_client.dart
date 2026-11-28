import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// A simulator that announced itself at the seller API and waits for the key of a robot
class PairingTicket {
  const PairingTicket({
    required this.id,
    required this.secret,
    required this.code,
  });

  final String id;

  /// Proves that we are the one who asked: only we may collect the key
  final String secret;

  /// Short code that the seller sees next to the name of this device
  final String code;
}

/// The robot the seller gave to this simulator: its key and where it connects
class PairingDelivery {
  const PairingDelivery({
    required this.apiKey,
    required this.robotName,
    required this.platformUrl,
    this.robotStatus,
    this.defect,
    this.defectCode,
    this.lat,
    this.lng,
  });

  final String apiKey;
  final String robotName;
  final String platformUrl;

  /// What the app shows about this robot when the key is handed over (`DEFECT` while it is broken)
  final String? robotStatus;

  /// Why the robot does not work, in the words of the company
  final String? defect;

  /// The problem behind it as a code (`E-STUCK`...) when the robot reported it itself: the app says it in its own language
  final String? defectCode;
  final double? lat;
  final double? lng;

  /// The app says this robot is broken: the simulator must start it broken too
  bool get isDefective => robotStatus?.toLowerCase() == 'defect';
}

/// A robot of a company that this simulator can become
class FleetRobot {
  const FleetRobot({
    required this.id,
    required this.name,
    required this.serial,
    required this.kind,
    this.online,
    this.battery,
    this.status,
    this.openDefectId,
    this.defect,
    this.defectCode,
    this.address,
    this.lat,
    this.lng,
  });

  final String id;
  final String name;
  final String serial;
  final String kind;
  final bool? online;
  final int? battery;

  /// What the app shows: `defect`, `online`, `offline`, `unknown` or `stock`
  final String? status;

  /// The open defect of this robot, if it has one
  final String? openDefectId;

  /// Why the robot does not work, in the words of the company
  final String? defect;

  /// The problem behind it as a code (`E-STUCK`...) when the robot reported it itself
  final String? defectCode;

  /// Where the robot was last seen (the company's words for the place)
  final String? address;
  final double? lat;
  final double? lng;

  /// A robot with an open defect does not work: the simulator starts it defective.
  /// The API answers `DEFECT` (the name of the GraphQL enum), so the case does not matter here.
  bool get isDefective => status?.toLowerCase() == 'defect';
}

/// A company with its robots
class FleetCompany {
  const FleetCompany({
    required this.id,
    required this.name,
    required this.subdomain,
    required this.robots,
  });

  final String id;
  final String name;
  final String subdomain;
  final List<FleetRobot> robots;
}

class PairingException implements Exception {
  const PairingException(this.message);
  final String message;

  @override
  String toString() => 'PairingException: $message';
}

/// The pairing is gone at the seller API (too old): ask for a new one
class PairingExpired extends PairingException {
  const PairingExpired() : super('The pairing expired');
}

/// What this device calls itself in the seller's panel
String defaultDeviceName() {
  if (kIsWeb) return 'Browser-simulator';
  return switch (defaultTargetPlatform) {
    TargetPlatform.windows => 'Windows-simulator',
    TargetPlatform.android => 'Android-simulator',
    TargetPlatform.macOS => 'Mac-simulator',
    TargetPlatform.iOS => 'iPhone-simulator',
    _ => 'Simulator',
  };
}

/// Talks to the seller API (seller-api) so that the API key of a new robot arrives
/// by itself, instead of being copied by hand. The key is handed over once.
class PairingClient {
  PairingClient({required this.sellerApi, String? device, http.Client? client})
    : device = device ?? defaultDeviceName(),
      _client = client ?? http.Client();

  final Uri sellerApi;
  final String device;
  final http.Client _client;

  Uri get _endpoint => Uri(
    scheme: sellerApi.scheme,
    host: sellerApi.host,
    port: sellerApi.hasPort ? sellerApi.port : null,
    path: '/graphql',
  );

  /// One GraphQL call to the seller API. Returns `data`; an error from the API becomes a
  /// [PairingException] (or [PairingExpired] when the pairing is gone).
  Future<Map<String, dynamic>> _call(
    String query,
    Map<String, Object?> variables,
  ) async {
    final http.Response response;
    try {
      response = await _client.post(
        _endpoint,
        headers: {'content-type': 'application/json'},
        body: jsonEncode({'query': query, 'variables': variables}),
      );
    } catch (error) {
      throw PairingException('The seller API is unreachable: $error');
    }
    final Object? body;
    try {
      body = jsonDecode(response.body);
    } on FormatException {
      throw PairingException('Unexpected answer (HTTP ${response.statusCode})');
    }
    if (body is! Map<String, dynamic>) {
      throw PairingException('Unexpected answer (HTTP ${response.statusCode})');
    }
    final errors = body['errors'];
    if (errors is List && errors.isNotEmpty) {
      final first = errors.first;
      final extensions = first is Map ? first['extensions'] : null;
      final code = extensions is Map ? extensions['domainCode'] : null;
      if (code == 'pairing_not_found') throw const PairingExpired();
      throw PairingException(
        'The seller API said ${first is Map ? first['message'] : errors}',
      );
    }
    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw PairingException('Unexpected answer (HTTP ${response.statusCode})');
    }
    return data;
  }

  /// The robot with this key was replaced: the key of the replacement (a new one), or null while nothing replaced it.
  /// Only the first characters of the key go over: that is how the seller API knows the robot, and enough to ask.
  Future<PairingDelivery?> replacement(String apiKey) async {
    final prefix = apiKey.length > 11 ? apiKey.substring(0, 11) : apiKey;
    final data = await _call(
      r'query($keyPrefix: String!) { simulatorReplacement(keyPrefix: $keyPrefix) { apiKey robotName platformUrl } }',
      {'keyPrefix': prefix},
    );
    final json = data['simulatorReplacement'];
    if (json is! Map<String, dynamic>) return null;
    return PairingDelivery(
      apiKey: json['apiKey'] as String,
      robotName: (json['robotName'] as String?) ?? '',
      platformUrl: (json['platformUrl'] as String?) ?? '',
    );
  }

  /// Announce this simulator and wait for a robot
  Future<PairingTicket> start() async {
    final data = await _call(
      r'mutation($input: CreatePairingInput) { createPairing(input: $input) { id secret code } }',
      {
        'input': {'device': device},
      },
    );
    final json = data['createPairing'] as Map<String, dynamic>;
    return PairingTicket(
      id: json['id'] as String,
      secret: json['secret'] as String,
      code: json['code'] as String,
    );
  }

  /// The key that the seller gave us, or null while nobody did
  Future<PairingDelivery?> check(PairingTicket ticket) async {
    final data = await _call(
      r'mutation($id: ID!, $secret: String!) { collectPairing(id: $id, secret: $secret) { status apiKey robotName platformUrl robotStatus defect defectCode lat lng } }',
      {'id': ticket.id, 'secret': ticket.secret},
    );
    final json = data['collectPairing'] as Map<String, dynamic>;
    if (json['status'] != 'delivered') return null;
    return PairingDelivery(
      apiKey: json['apiKey'] as String,
      robotName: json['robotName'] as String? ?? '',
      platformUrl: json['platformUrl'] as String? ?? '',
      robotStatus: json['robotStatus'] as String?,
      defect: json['defect'] as String?,
      defectCode: json['defectCode'] as String?,
      lat: (json['lat'] as num?)?.toDouble(),
      lng: (json['lng'] as num?)?.toDouble(),
    );
  }

  /// Every company with its robots (the seller API only answers a simulator on its own computer)
  Future<List<FleetCompany>> fleet() async {
    final data = await _call(
      'query { simulatorFleet { id name subdomain robots { id name serial kind online battery status openDefectId defect defectCode address lat lng } } }',
      const {},
    );
    return [
      for (final company in data['simulatorFleet'] as List<dynamic>)
        FleetCompany(
          id: (company as Map<String, dynamic>)['id'] as String,
          name: company['name'] as String,
          subdomain: company['subdomain'] as String,
          robots: [
            for (final robot in company['robots'] as List<dynamic>)
              FleetRobot(
                id: (robot as Map<String, dynamic>)['id'] as String,
                name: robot['name'] as String,
                serial: robot['serial'] as String,
                kind: robot['kind'] as String,
                online: robot['online'] as bool?,
                battery: (robot['battery'] as num?)?.toInt(),
                status: robot['status'] as String?,
                openDefectId: robot['openDefectId'] as String?,
                defect: robot['defect'] as String?,
                defectCode: robot['defectCode'] as String?,
                address: robot['address'] as String?,
                lat: (robot['lat'] as num?)?.toDouble(),
                lng: (robot['lng'] as num?)?.toDouble(),
              ),
          ],
        ),
    ];
  }

  /// Become this robot: the seller API gives it a new key (the old one stops working)
  Future<PairingDelivery> connect(FleetRobot robot) async {
    final data = await _call(
      r'mutation($robotId: ID!) { connectSimulatorRobot(robotId: $robotId) { apiKey robotName platformUrl } }',
      {'robotId': robot.id},
    );
    final json = data['connectSimulatorRobot'] as Map<String, dynamic>;
    return PairingDelivery(
      apiKey: json['apiKey'] as String,
      robotName: json['robotName'] as String? ?? robot.name,
      platformUrl: json['platformUrl'] as String? ?? '',
    );
  }

  /// Stop waiting (best effort: the seller API forgets us after a while anyway)
  Future<void> cancel(PairingTicket ticket) async {
    try {
      await _call(
        r'mutation($id: ID!, $secret: String!) { cancelPairing(id: $id, secret: $secret) }',
        {'id': ticket.id, 'secret': ticket.secret},
      );
    } on Object {
      // Nothing to undo
    }
  }
}
