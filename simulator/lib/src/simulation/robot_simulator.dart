import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../api/robot_api.dart';
import '../models/geo.dart';
import '../models/robot.dart';

enum LogKind {
  tripReceived,
  arrivedPickup,
  arrivedDropoff,
  loaded,
  delivered,
  command,
  event,
  recovered,
  returnedHome,
  apiError,
  apiRestored,
  pinAccepted,
  pinRejected,
  hardwareShort,
  hardwareLong,
}

/// The weather the robot drives in: the colder, the faster the battery drains
enum Weather {
  mild(1, 18),
  cold(1.5, 3),
  frost(2.2, -7);

  const Weather(this.drainFactor, this.celsius);

  /// How many times more battery a metre costs than in mild weather
  final double drainFactor;

  /// The ambient temperature that the robot reports
  final int celsius;
}

class LogEntry {
  const LogEntry(this.at, this.kind, [this.detail]);
  final DateTime at;
  final LogKind kind;
  final String? detail;
}

/// The robot: drives its trip, executes commands, reports telemetry.
///
/// The UI calls [start] (real timers). Tests call [advance] and [sync] directly
/// to control the simulated time.
class RobotSimulator extends ChangeNotifier {
  RobotSimulator({
    required this.api,
    required this.name,
    LatLng? home,
    LatLng? at,
    List<Compartment>? compartments,
    this.speed = 1.4,
    DateTime Function()? clock,
    double Function()? random,
    double startBattery = 100,
    RobotStatus startStatus = RobotStatus.available,
    this.problem,
    this.problemCode,
    // A robot that starts somewhere lives there until its first trip says where its shop is: it charges there
  }) : home = home ?? at ?? defaultShop,
       position = at ?? home ?? defaultShop,
       battery = startBattery,
       status = startStatus,
       _clock = clock ?? DateTime.now,
       _roll = random ?? _random.nextDouble,
       compartments =
           compartments ??
           // A robot has exactly one compartment (the contract keeps the list
           // shape, with one element)
           [Compartment(index: 0, temperature: TemperatureType.neutral)];

  final RobotApi api;
  final String name;

  /// The shop of the demo, where a robot lives that was not told where it starts
  static const defaultShop = LatLng(50.82473, 3.24975);

  /// The shop of the robot: where it lives and returns to after a trip. It is the place where the robot
  /// loads, so a new trip sets it; before the first trip it is the place the robot starts at.
  LatLng home;

  /// Walking pace in metres per second (the robots drive on sidewalks)
  final double speed;
  final DateTime Function() _clock;
  final double Function() _roll;
  static final _random = Random();

  /// Battery use in percent per metre
  static const double drainPerMetre = 0.01;

  /// The shop charges a robot that stands there: percent per second (at 10× a minute from empty to full)
  static const double chargePerSecond = 1.2;

  /// Under this the robot does not take a new trip: it goes back to the shop to charge first
  static const double enoughToWork = 20;

  /// Within this many metres of its shop the robot counts as "at the shop"
  static const double atShopMetres = 20;

  /// How often the robot checks whether something happens to it by itself
  static const Duration problemEvery = Duration(seconds: 30);

  /// How likely it is that it then reports a problem (a bump, a stuck wheel, a tilt)
  static const double problemChance = 0.2;

  Weather weather = Weather.mild;

  /// Who this robot is (from the platform); null in demo mode until it is loaded
  RobotProfile? profile;
  bool _profileLoaded = false;

  /// The last answer to a PIN that was typed on the robot (null: nothing wrong)
  String? pinMessage;

  RobotStatus status;
  LatLng position;
  double battery;

  /// Why the company says this robot does not work (null: nothing known)
  String? problem;

  /// The same problem as a code (`E-STUCK`...), when the robot reported it itself: shown in the language of the app
  String? problemCode;
  final List<Compartment> compartments;

  /// The demo always runs at 10×: at walking speed a trip takes minutes, and this is a demonstration
  static const int timeFactor = 10;

  Trip? trip;
  RoutePath? _path;
  double travelled = 0;
  List<double> _stopDistances = const [];
  int _nextStop = 0;
  RobotStatus? _beforeProblem;
  final Set<String> _finishedTrips = {};

  /// The robot was recovered (button, app) and the platform has not heard it yet: the next round tells it
  bool _recoveredToTell = false;
  final List<TelemetryEvent> _pendingEvents = [];
  final List<LogEntry> log = [];
  String? lastError;
  bool _syncing = false;
  bool _syncAgain = false;

  /// Hooks for the phone: vibrate on an alert, play a sound on BEEP
  VoidCallback? onAlert;
  VoidCallback? onBeep;

  /// The ESP32 node (hardware/) beeps with the robot on BEEP: the technician hears where the robot is
  VoidCallback? onNodeBeep;

  Timer? _tickTimer;
  Timer? _syncTimer;
  Timer? _problemTimer;

  /// The robot stands at its shop (there it charges, and nothing happens to it)
  bool get atShop => distanceBetween(position, home) <= atShopMetres;

  RoutePath? get path => _path;
  TripStop? get nextStop {
    final stops = trip?.stops ?? const <TripStop>[];
    return _nextStop < stops.length ? stops[_nextStop] : null;
  }

  double get remainingMetres =>
      _path == null ? 0 : (_path!.length - travelled).clamp(0, double.infinity);

  // ── lifecycle ───────────────────────────────────────────────────

  void start({
    Duration tick = const Duration(milliseconds: 200),
    Duration syncEvery = const Duration(seconds: 2),
    bool problems = true,
  }) {
    stopTimers();
    _tickTimer = Timer.periodic(tick, (_) => advance(tick * timeFactor));
    _syncTimer = Timer.periodic(syncEvery, (_) => unawaited(sync()));
    // A robot that works all day sometimes hits something: it reports that by itself, so a technician
    // has something real to solve during a demonstration
    if (problems) {
      _problemTimer = Timer.periodic(problemEvery, (_) => maybeProblem());
    }
    unawaited(sync());
  }

  void stopTimers() {
    _tickTimer?.cancel();
    _syncTimer?.cancel();
    _problemTimer?.cancel();
    _tickTimer = null;
    _syncTimer = null;
    _problemTimer = null;
  }

  bool _disposed = false;

  @override
  void dispose() {
    _disposed = true;
    stopTimers();
    super.dispose();
  }

  void setWeather(Weather value) {
    weather = value;
    notifyListeners();
  }

  // ── driving ─────────────────────────────────────────────────────

  /// Moves the robot for [elapsed] of simulated time
  void advance(Duration elapsed) {
    final path = _path;
    final seconds = elapsed.inMicroseconds / 1e6;
    if (path == null || !status.isMoving) {
      // Standing at the shop: the battery goes up there, and the robot says so
      charge(seconds);
      return;
    }
    final before = travelled;
    // The robot never drives past the stop it is going to, however long the step is: it stops there, and the
    // battery is only used for the metres it really drove
    final limit =
        status == RobotStatus.returning || _nextStop >= _stopDistances.length
        ? path.length
        : _stopDistances[_nextStop].clamp(before, path.length);
    travelled = (travelled + speed * seconds).clamp(0, limit);
    position = path.pointAt(travelled);
    battery =
        (battery -
                (travelled - before) *
                    drainPerMetre *
                    weather.drainFactor *
                    (profile?.drainFactor ?? 1))
            .clamp(0, 100);
    _checkArrival();
    notifyListeners();
  }

  /// The shop charges the robot while it stands there with nothing to do (the demo has no charging station)
  void charge(double seconds) {
    if (status != RobotStatus.available && status != RobotStatus.charging) {
      return;
    }
    if (trip != null || !atShop || battery >= 100) return;
    battery = (battery + chargePerSecond * seconds).clamp(0, 100);
    status = battery >= 100 ? RobotStatus.available : RobotStatus.charging;
    notifyListeners();
  }

  void _checkArrival() {
    final path = _path!;
    if (status == RobotStatus.returning) {
      if (travelled >= path.length) _arriveHome();
      return;
    }
    if (_nextStop >= _stopDistances.length ||
        travelled < _stopDistances[_nextStop]) {
      return;
    }

    travelled = _stopDistances[_nextStop];
    position = path.pointAt(travelled);
    _pendingEvents.add(TelemetryEvent.arrived);
    if (trip!.stops[_nextStop].kind == StopKind.pickup) {
      status = RobotStatus.loading;
      _log(LogKind.arrivedPickup);
    } else {
      status = RobotStatus.atDropoff;
      _log(LogKind.arrivedDropoff);
    }
    unawaited(sync()); // report the arrival right away
  }

  /// The battery a trip needs, there and back, in the weather of now, with a little to spare. The robot waits at
  /// the shop (and charges) until it has that, so it never runs dry on the road. Capped at a full battery.
  double batteryNeededFor(Trip next) {
    final stopPoints = [for (final stop in next.stops) stop.position];
    final route = next.route.length >= 2
        ? next.route
        : [position, ...stopPoints];
    final metres = route.length >= 2 ? RoutePath(route).length : 0.0;
    final needed =
        2 *
            metres *
            drainPerMetre *
            weather.drainFactor *
            (profile?.drainFactor ?? 1) +
        5;
    return needed.clamp(enoughToWork, 100).toDouble();
  }

  void _startTrip(Trip next) {
    trip = next;
    // The robot lives at the shop it loads at: that is where it comes back to
    if (next.stops.isNotEmpty && next.stops.first.kind == StopKind.pickup) {
      home = next.stops.first.position;
    }
    final stopPoints = [for (final stop in next.stops) stop.position];
    final route = next.route.length >= 2
        ? next.route
        : [position, ...stopPoints];
    final path = RoutePath(route.length >= 2 ? route : [position, position]);
    _path = path;
    travelled = 0;
    position = path.points.first;
    _nextStop = 0;
    _stopDistances = [
      for (final stop in next.stops)
        path.distanceAtPoint(path.closestPointIndex(stop.position)),
    ];
    status = next.stops.isNotEmpty && next.stops.first.kind == StopKind.pickup
        ? RobotStatus.toPickup
        : RobotStatus.onRoute;
    _log(LogKind.tripReceived, next.id);
    notifyListeners();
  }

  void _returnHome() {
    // Start at once on a straight line; the route along the streets replaces it
    // as soon as the platform has it (the robot must not drive through buildings)
    final from = position;
    final straight = RoutePath([from, home]);
    _path = straight;
    travelled = 0;
    _stopDistances = const [];
    _nextStop = 0;
    status = RobotStatus.returning;
    unawaited(_routeBack(from, straight));
  }

  Future<void> _routeBack(LatLng from, RoutePath straight) async {
    try {
      final route = await api.routeTo(from, home);
      // Only when the robot is still on that way back
      if (route == null ||
          route.length < 2 ||
          !identical(_path, straight) ||
          status != RobotStatus.returning) {
        return;
      }
      _path = RoutePath(route);
      travelled = 0;
      notifyListeners();
    } on Object {
      // No route: the straight line stays
    }
  }

  void _arriveHome() {
    final finished = trip;
    if (finished != null) {
      // The robot never drives a finished trip (or one that was cut short) again: a platform that gives an order back
      // and offers it again gives it a new trip id (CONTRACT.md)
      _finishedTrips.add(finished.id);
      unawaited(_tellTripFinished(finished.id));
    }
    trip = null;
    _path = null;
    travelled = 0;
    position = home;
    // Back at the shop: whatever was still aboard (food that is no longer fit to eat) is handed in
    for (final compartment in compartments) {
      compartment
        ..loaded = false
        ..lidOpen = false
        ..locked = true;
    }
    status = battery >= 100 ? RobotStatus.available : RobotStatus.charging;
    _log(LogKind.returnedHome);
    // Back at the shop with nothing to do: ask for the next order at once, not at the next round of syncs
    unawaited(sync());
  }

  /// The trip is over: the platform may use it, the demo API hands out the next trip. Never a reason to fail.
  Future<void> _tellTripFinished(String tripId) async {
    try {
      await api.tripFinished(tripId);
    } on Object {
      // Nobody listens: the robot just asks for work again
    }
  }

  // ── at the shop and the customer ────────────────────────────────

  /// The shop put the order in a compartment and closed the lid
  void markLoaded() {
    if (status != RobotStatus.loading) return;
    final compartment = compartments.firstWhere(
      (c) => !c.loaded,
      orElse: () => compartments.first,
    );
    compartment
      ..loaded = true
      ..lidOpen = false
      ..locked = true;
    _nextStop++;
    status = RobotStatus.onRoute;
    _log(LogKind.loaded, '${compartment.index + 1}');
    unawaited(sync());
    notifyListeners();
  }

  /// A lid is closed again (by the customer, the shop or a passer-by)
  void closeLids() {
    var delivered = false;
    for (final compartment in compartments.where((c) => c.lidOpen)) {
      compartment
        ..lidOpen = false
        ..locked = true;
      if (status == RobotStatus.atDropoff && compartment.loaded) {
        compartment.loaded = false;
        delivered = true;
      }
    }
    if (delivered) {
      _log(LogKind.delivered);
      _nextStop++;
      if (_nextStop >= (trip?.stops.length ?? 0)) {
        _returnHome();
      } else {
        status = RobotStatus.onRoute;
      }
    }
    unawaited(sync());
    notifyListeners();
  }

  // ── problems: sensors and scenario buttons ──────────────────────

  /// Something happened to the robot: report it right away
  void report(TelemetryEvent event) {
    switch (event) {
      case TelemetryEvent.arrived:
        // Scenario button: jump to the next stop
        if (!status.isMoving || _nextStop >= _stopDistances.length) return;
        travelled = _stopDistances[_nextStop];
        _checkArrival();
        notifyListeners();
        return;
      case TelemetryEvent.tilted:
      case TelemetryEvent.stuck:
        _enterProblem(RobotStatus.stuck);
      case TelemetryEvent.shaken:
        _enterProblem(RobotStatus.alarm);
      case TelemetryEvent.packageTaken:
        final taken =
            compartments.where((c) => c.loaded).firstOrNull ??
            compartments.first;
        taken
          ..loaded = false
          ..lidOpen = true;
        _enterProblem(RobotStatus.alarm);
    }
    _pendingEvents.add(event);
    _log(LogKind.event, event.apiName);
    onAlert?.call();
    unawaited(sync());
    notifyListeners();
  }

  /// Now and then something happens to the robot by itself: a bump, a stuck wheel. It reports that, so a
  /// technician has something real to solve during the demonstration. At its own shop nothing happens to it.
  void maybeProblem() {
    if (status.isProblem || status == RobotStatus.manualOverride) return;
    // A robot that stands still at its own shop is safe; one that is on its way is not
    final idle =
        status == RobotStatus.available || status == RobotStatus.charging;
    if (idle && atShop) return;
    if (_roll() >= problemChance) return;
    report(_roll() < 0.5 ? TelemetryEvent.tilted : TelemetryEvent.stuck);
  }

  void _enterProblem(RobotStatus problem) {
    if (!status.isProblem && status != RobotStatus.manualOverride) {
      _beforeProblem = status;
    }
    status = problem;
  }

  /// The button of the ESP32 node was pressed (hardware/README.md). A short press is the technician who solved the
  /// problem; a long press (1.5 s) plays one: the robot gets stuck, the same as the scenario button "stuck".
  void hardwareButton({required bool long}) {
    _log(long ? LogKind.hardwareLong : LogKind.hardwareShort);
    final inProblem = status.isProblem || status == RobotStatus.manualOverride;
    if (!long && inProblem) {
      recover();
    } else if (long && !inProblem) {
      report(TelemetryEvent.stuck);
    } else {
      notifyListeners();
    }
  }

  /// A technician solved the problem: continue where the robot was
  void recover() {
    if (!status.isProblem && status != RobotStatus.manualOverride) return;
    status = _beforeProblem ?? RobotStatus.available;
    _beforeProblem = null;
    problem = null;
    _recoveredToTell = true;
    _log(LogKind.recovered);
    // Tell the platform at once: the website of the seller closes the defects of this robot
    unawaited(sync());
    notifyListeners();
  }

  // ── commands from the platform ──────────────────────────────────

  void _execute(RobotCommand command) {
    switch (command.type) {
      case CommandType.unlock:
        final compartment =
            _compartment(command.compartmentIndex) ??
            compartments.where((c) => c.loaded).firstOrNull ??
            compartments.first;
        compartment
          ..locked = false
          ..lidOpen = true;
        onAlert?.call();
      case CommandType.lock:
        // At the shop, LOCK means: the order is in, close up and leave
        if (status == RobotStatus.loading) markLoaded();
        // At the customer, LOCK means: the order was taken, close up and go home
        if (status == RobotStatus.atDropoff) closeLids();
        for (final compartment in compartments) {
          compartment
            ..lidOpen = false
            ..locked = true;
        }
      case CommandType.stop:
        _enterProblem(RobotStatus.manualOverride);
      case CommandType.returnHome:
        // A technician sent the robot back to the shop: whatever was wrong is solved
        _beforeProblem = null;
        problem = null;
        _returnHome();
      case CommandType.beep:
        onBeep?.call();
        onNodeBeep?.call();
      case CommandType.resume:
        recover();
    }
    _log(LogKind.command, command.type.apiName);
  }

  bool _holdsBack(RobotCommand command) =>
      (status.isProblem || status == RobotStatus.manualOverride) &&
      (command.type == CommandType.lock || command.type == CommandType.unlock);

  Compartment? _compartment(int? index) => index == null
      ? null
      : compartments.where((c) => c.index == index).firstOrNull;

  // ── talking to the platform ─────────────────────────────────────

  Telemetry telemetry([TelemetryEvent? event]) => Telemetry(
    position: position,
    battery: battery,
    compartments: [for (final c in compartments) c.toTelemetry()],
    temperature: weather.celsius.toDouble(),
    event: event,
  );

  /// The customer typed a PIN on the robot: the platform checks it
  Future<bool> submitPin(String pin) async {
    pinMessage = null;
    try {
      await api.unlockWithPin(pin);
      _log(LogKind.pinAccepted);
      notifyListeners();
      await sync();
      return true;
    } on RobotApiException catch (error) {
      pinMessage = error.message;
      _log(LogKind.pinRejected);
      notifyListeners();
      return false;
    }
  }

  /// Report telemetry, execute pending commands and pick up a new trip.
  Future<void> sync() async {
    if (_syncing) {
      // A button was pressed while a sync was running: run once more right after
      _syncAgain = true;
      return;
    }
    _syncing = true;
    final events = List.of(_pendingEvents);
    _pendingEvents.clear();
    var sent = 0;
    try {
      if (!_profileLoaded) {
        profile = await api.profile();
        _profileLoaded = true;
      }
      if (events.isEmpty) {
        await api.reportTelemetry(telemetry());
      } else {
        for (final event in events) {
          await api.reportTelemetry(telemetry(event));
          sent++;
        }
      }

      await _reportCondition();

      // Solved on the robot itself: the platform hears it, and the seller's website closes the defects of this robot.
      // When the platform cannot be reached the flag stays and the next round tries again.
      if (_recoveredToTell) {
        await api.reportRecovered();
        _recoveredToTell = false;
      }

      for (final command in await api.pendingCommands()) {
        // A robot in trouble cannot load or hand over an order. The platform keeps the command until the robot can do
        // it: acknowledging it now would lose it, and the robot would wait for it for ever after the repair.
        if (_holdsBack(command)) continue;
        _execute(command);
        await api.acknowledge(command.id);
      }

      if (status.isProblem || status == RobotStatus.manualOverride) {
        // Nothing to ask: the robot stands still until a technician looks at it
      } else if (trip == null && battery < enoughToWork && !atShop) {
        // Too empty to work: first back to the shop, where it charges
        _returnHome();
      } else if ((status == RobotStatus.available ||
              status == RobotStatus.charging) &&
          trip == null &&
          battery >= enoughToWork) {
        final next = await api.activeTrip();
        if (next != null &&
            !_finishedTrips.contains(next.id) &&
            battery >= batteryNeededFor(next)) {
          _startTrip(next);
        }
      }

      if (lastError != null) {
        lastError = null;
        _log(LogKind.apiRestored);
      }
    } on Object catch (error) {
      // Keep the events that were not sent for the next try
      _pendingEvents.insertAll(0, events.skip(sent));
      if (lastError == null) _log(LogKind.apiError, '$error');
      lastError = '$error';
    } finally {
      _syncing = false;
      // A round can end after the screen is gone (the robot was let go while it talked to the platform)
      if (!_disposed) notifyListeners();
    }
    // Events and button presses that came in during this sync go out right away, not 2 s later
    final again = _syncAgain || _pendingEvents.isNotEmpty;
    _syncAgain = false;
    if (again && lastError == null && !_disposed) unawaited(sync());
  }

  /// What the sensor of the robot measures in degrees (the ESP32 node), null when there is no sensor. The robot tells it
  /// as the temperature of its compartment, so the website shows the same as the app.
  double? sensorTemperature;

  /// Whether the robot carries something, and its temperature, are told by the robot itself (only when they change;
  /// the temperature per whole degree, so a reading that flickers does not make the robot talk all the time)
  bool? _reportedCargo;
  int? _reportedTemperature;

  Future<void> _reportCondition() async {
    final carrying = compartments.any((c) => c.loaded);
    final measured = sensorTemperature;
    final degrees = measured?.round();
    if (carrying == _reportedCargo && degrees == _reportedTemperature) return;
    await api.reportCondition(
      hasCargo: carrying,
      compartmentTemp: degrees?.toDouble(),
    );
    _reportedCargo = carrying;
    _reportedTemperature = degrees;
  }

  void _log(LogKind kind, [String? detail]) {
    log.insert(0, LogEntry(_clock(), kind, detail));
    if (log.length > 50) log.removeLast();
  }
}
