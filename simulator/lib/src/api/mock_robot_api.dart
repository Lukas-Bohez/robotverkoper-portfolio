import 'dart:math' as math;

import '../models/geo.dart';
import '../models/robot.dart';
import 'foot_router.dart';
import 'robot_api.dart';

/// A demo trip around the Howest campus in Kortrijk: from the shop (where the robot lives) to the customer.
/// The robot comes back to the shop afterwards.
const Trip demoTrip = Trip(
  id: 'demo-trip',
  route: [
    LatLng(50.82473, 3.24975), // the shop
    LatLng(50.82600, 3.25400),
    LatLng(50.82820, 3.26080), // the customer
  ],
  stops: [
    TripStop(
      kind: StopKind.pickup,
      position: LatLng(50.82473, 3.24975),
      orderId: 'demo-order',
    ),
    TripStop(
      kind: StopKind.dropoff,
      position: LatLng(50.82820, 3.26080),
      orderId: 'demo-order',
    ),
  ],
);

/// The customers of the demo, as a direction (degrees, 0 = north) and a distance from the shop, like the demo of
/// the platform does. The first trip goes to the customer of [demoTrip]; after that these follow, round and round.
const List<({double bearing, double metres})> _demoCustomers = [
  (bearing: 10, metres: 450),
  (bearing: 130, metres: 380),
  (bearing: 250, metres: 700),
  (bearing: 70, metres: 600),
  (bearing: 310, metres: 480),
  (bearing: 190, metres: 520),
];

/// The point [metres] from [origin] in the direction [bearing]
LatLng _around(LatLng origin, double bearing, double metres) {
  final radians = bearing * math.pi / 180;
  return LatLng(
    origin.lat + math.cos(radians) * metres / 111320,
    origin.lng +
        math.sin(radians) *
            metres /
            (111320 * math.cos(origin.lat * math.pi / 180)),
  );
}

/// The [number]th trip of a demo robot: number 1 is [demoTrip], then each next trip goes to another customer
/// of the shop, with an id of its own (a robot never drives the same trip id twice)
Trip demoTripNumber(int number, {LatLng? shop}) {
  if (number <= 1) return demoTrip;
  final from = shop ?? demoTrip.route.first;
  final spot = _demoCustomers[(number - 2) % _demoCustomers.length];
  final customer = _around(from, spot.bearing, spot.metres);
  return Trip(
    id: 'demo-trip-$number',
    route: [from, customer],
    stops: [
      TripStop(
        kind: StopKind.pickup,
        position: from,
        orderId: 'demo-order-$number',
      ),
      TripStop(
        kind: StopKind.dropoff,
        position: customer,
        orderId: 'demo-order-$number',
      ),
    ],
  );
}

/// Demo mode: an API in memory, until the robot API of the platform exists.
/// The demo panel of the app sends commands here like the platform would.
///
/// A demo robot keeps working: when a trip is over ([tripFinished]) the next order comes in, for another customer
/// (turn that off with [endless] false to give a robot exactly the trips you set).
class MockRobotApi implements RobotApi {
  MockRobotApi({
    Trip? trip,
    RobotProfile? profile,
    this.pin = '1234',
    this.router,
    this.endless = true,
  }) : _trip = trip ?? demoTrip,
       _profile =
           profile ??
           const RobotProfile(
             name: 'Demo',
             kind: RobotKind.food,
             temperatureType: TemperatureType.warm,
           );

  final RobotProfile _profile;

  /// How demo mode finds the way back along footpaths (null: a straight line)
  final RouteFinder? router;

  /// The PIN that opens the compartment in demo mode (when the profile says so)
  final String pin;

  /// Whether a finished trip is followed by the next demo trip
  final bool endless;

  Trip? _trip;

  /// How many demo trips were handed out (the first is [demoTrip])
  int _tripNumber = 1;
  final List<Telemetry> reported = [];
  final List<String> acknowledged = [];
  final List<RobotCommand> _queue = [];
  int _nextId = 1;

  /// Plays the platform: puts a command in the queue of the robot
  void send(CommandType type, {int? compartmentIndex}) {
    _queue.add(
      RobotCommand(
        id: 'demo-${_nextId++}',
        type: type,
        compartmentIndex: compartmentIndex,
      ),
    );
  }

  /// Gives the robot a new trip (or none)
  set trip(Trip? trip) {
    _trip = trip;
    _onStreets = false;
  }

  /// The trip's route has been replaced by one along the streets (or there is no router)
  bool _onStreets = false;

  /// The trips that were reported as finished (for the tests)
  final List<String> finished = [];

  @override
  Future<void> tripFinished(String tripId) async {
    finished.add(tripId);
    // Only the trip that is the current one: a late message about an older trip changes nothing
    if (!endless || _trip?.id != tripId) return;
    _trip = demoTripNumber(++_tripNumber, shop: _trip?.route.first);
    _onStreets = false;
  }

  @override
  Future<void> reportTelemetry(Telemetry telemetry) async =>
      reported.add(telemetry);

  /// What the robot said about its cargo (demo mode: for the tests)
  final List<bool> cargoReports = [];

  /// The compartment temperatures the robot told (only when its sensor measured one)
  final List<double> temperatureReports = [];

  /// How many times the robot said that its problem was solved (demo mode: for the tests)
  int recoveredReports = 0;

  @override
  Future<void> reportRecovered() async => recoveredReports++;

  @override
  Future<void> reportCondition({
    required bool hasCargo,
    double? compartmentTemp,
  }) async {
    cargoReports.add(hasCargo);
    if (compartmentTemp != null) temperatureReports.add(compartmentTemp);
  }

  @override
  Future<List<RobotCommand>> pendingCommands() async => List.of(_queue);

  @override
  Future<void> acknowledge(String commandId) async {
    _queue.removeWhere((command) => command.id == commandId);
    acknowledged.add(commandId);
  }

  @override
  Future<Trip?> activeTrip() async {
    final trip = _trip;
    if (trip == null || _onStreets || router == null) return trip;
    _onStreets = true;
    // Shop → customer along footpaths, like the platform does (the first stop is the shop itself)
    final stops = <LatLng>[trip.route.first];
    for (final stop in trip.stops) {
      if (stop.position.lat != stops.last.lat ||
          stop.position.lng != stops.last.lng) {
        stops.add(stop.position);
      }
    }
    final route = <LatLng>[];
    for (var i = 1; i < stops.length; i++) {
      final leg = await router!(stops[i - 1], stops[i]);
      if (leg == null) return trip; // no router: the hand-made route stays
      route.addAll(route.isEmpty ? leg : leg.skip(1));
    }
    return _trip = Trip(id: trip.id, stops: trip.stops, route: route);
  }

  @override
  Future<RobotProfile?> profile() async => _profile;

  @override
  Future<List<LatLng>?> routeTo(LatLng from, LatLng to) async =>
      router?.call(from, to);

  @override
  Future<void> unlockWithPin(String entered) async {
    if (entered.trim() != pin) throw const RobotApiException('Wrong PIN');
    send(CommandType.unlock, compartmentIndex: 0);
  }
}
