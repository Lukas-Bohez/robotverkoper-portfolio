import 'dart:math' as math;

import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/api/robot_api.dart';
import 'package:bot/src/models/geo.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:flutter_test/flutter_test.dart';

/// A whole day of the demo in a few seconds.
///
/// The real robot ([RobotSimulator]) works for 24 hours on a clock that this test moves by itself. It drives, waits for
/// the lock, hands the order over, goes home, charges and asks for the next order, and now and then it gets stuck and a
/// technician solves it. After the day nothing may have stopped: the robot kept delivering, never stood idle with work
/// waiting, never ran dry and never stayed stuck longer than the technician needed.
///
/// The platform here is a model of `platform-simulator/src/demo-orders.ts` (and the demo API of the app); the platform
/// itself is tested against a model of the robot in `platform-simulator/test/day.test.ts`.

/// One step is one sync of the app (2 s of the platform clock); the robot's own clock runs 10× faster, as in the demo
const _step = Duration(seconds: 2);
const _stepsPerDay = 24 * 3600 ~/ 2;

/// The app looks for trouble every 30 s of the platform clock
const _problemEverySteps = 15;

/// A technician needs between 2 and 25 minutes
const _technicianMin = Duration(minutes: 2);
const _technicianSpan = Duration(minutes: 23);

/// The shop of the demo (the default home of a robot)
const _shop = LatLng(50.82473, 3.24975);

// ---------------------------------------------------------------- the platform, as a model

class _Order {
  _Order(this.number, this.customer, this.placedAt);

  final int number;
  final LatLng customer;
  final DateTime placedAt;
  String status = 'PLACED';
  bool assigned = false;
  bool lidWasOpen = false;

  /// How many trips were planned for this order: one that was given back gets a trip with a new id
  int plans = 0;
}

class _Command {
  _Command(this.id, this.type, this.dueAt, this.order);

  final String id;
  final CommandType type;
  final DateTime dueAt;
  final int? order;
  bool acked = false;
}

/// What the platform simulator does with one robot: new orders come in, the robot gets a trip, the shop loads it, the
/// customer takes it, and a technician can send the robot home or let it go on.
class _PlatformModel implements RobotApi {
  _PlatformModel({required this.now, required this.random});

  final DateTime Function() now;
  final double Function() random;
  final List<_Order> orders = [];
  final List<_Command> _commands = [];
  int _counter = 0;
  int _commandCounter = 0;
  DateTime? _lastPlaced;
  int delivered = 0;
  final List<Duration> waits = [];
  int maxOrdersKept = 0;

  static const _spacing = Duration(seconds: 3);
  static const _load = Duration(milliseconds: 400);
  static const _unlock = Duration(milliseconds: 300);
  static const _take = Duration(milliseconds: 2500);
  static const _maxOpen = 3;
  static const _customers = [
    (bearing: 10.0, metres: 450.0),
    (bearing: 130.0, metres: 380.0),
    (bearing: 250.0, metres: 700.0),
    (bearing: 70.0, metres: 600.0),
    (bearing: 310.0, metres: 480.0),
    (bearing: 190.0, metres: 520.0),
  ];

  LatLng _around(double bearing, double metres) {
    final radians = bearing * math.pi / 180;
    return LatLng(
      _shop.lat + math.cos(radians) * metres / 111320,
      _shop.lng +
          math.sin(radians) *
              metres /
              (111320 * math.cos(_shop.lat * math.pi / 180)),
    );
  }

  bool _isOpen(_Order order) => order.status != 'DELIVERED';

  _Order? get _active {
    for (final order in orders) {
      if (order.assigned && _isOpen(order)) return order;
    }
    return null;
  }

  bool get hasWork => orders.any(
    (order) => order.status == 'PLACED' || (order.assigned && _isOpen(order)),
  );

  /// Every few seconds: a new order comes in when fewer than three wait
  void tick() {
    final time = now();
    final open = orders.where(_isOpen).length;
    if (open < _maxOpen &&
        (_lastPlaced == null || time.difference(_lastPlaced!) >= _spacing)) {
      final spot =
          _customers[(random() * _customers.length).floor() %
              _customers.length];
      orders.add(_Order(++_counter, _around(spot.bearing, spot.metres), time));
      _lastPlaced = time;
    }
    final done = orders.where((order) => !_isOpen(order)).toList();
    for (final old in done.take(math.max(0, done.length - 20))) {
      orders.remove(old);
    }
    maxOrdersKept = math.max(maxOrdersKept, orders.length);
  }

  void _schedule(CommandType type, Duration after, _Order order) {
    _commands.add(
      _Command('cmd-${++_commandCounter}', type, now().add(after), order.number),
    );
  }

  void _deliver(_Order order) {
    order.status = 'DELIVERED';
    delivered++;
    waits.add(now().difference(order.placedAt));
    _commands.removeWhere((command) => command.order == order.number);
  }

  /// The technician solved the problem: back to the shop (the order waits for another robot) or on to the customer
  void recover({required bool goHome}) {
    final order = _active;
    if (order != null && goHome) {
      _commands.removeWhere((command) => command.order == order.number);
      // As the platform simulator does when it gives an order back: nothing of the first attempt stays
      order
        ..status = 'PLACED'
        ..assigned = false
        ..lidWasOpen = false;
    }
    _commands.add(
      _Command(
        'cmd-${++_commandCounter}',
        goHome ? CommandType.returnHome : CommandType.resume,
        now(),
        null,
      ),
    );
  }

  // ---- what the robot asks

  @override
  Future<void> reportTelemetry(Telemetry telemetry) async {
    final order = _active;
    if (order == null) return;
    final lidOpen = telemetry.compartments.first['lidOpen'] == true;
    if (telemetry.event == TelemetryEvent.arrived) {
      if (order.status == 'ASSIGNED') {
        order.status = 'LOADING';
        _schedule(CommandType.lock, _load, order);
      } else if (order.status == 'DELIVERING') {
        order.status = 'ARRIVED';
        _schedule(CommandType.unlock, _unlock, order);
        _schedule(CommandType.lock, _unlock + _take, order);
      }
    }
    // The shop closed the lid by hand and the robot drove off
    if (order.status == 'LOADING' &&
        distanceBetween(telemetry.position, _shop) > 25) {
      order.status = 'DELIVERING';
      _commands.removeWhere((command) => command.order == order.number);
    }
    if (order.status == 'ARRIVED') {
      if (lidOpen) order.lidWasOpen = true;
      if (order.lidWasOpen && !lidOpen) _deliver(order);
    }
  }

  @override
  Future<List<RobotCommand>> pendingCommands() async => [
    for (final command in _commands)
      if (!command.acked && !command.dueAt.isAfter(now()))
        RobotCommand(id: command.id, type: command.type, compartmentIndex: 0),
  ];

  @override
  Future<void> acknowledge(String commandId) async {
    final command = _commands
        .where((candidate) => candidate.id == commandId)
        .firstOrNull;
    if (command == null) return;
    command.acked = true;
    final order = orders
        .where((candidate) => candidate.number == command.order)
        .firstOrNull;
    if (order == null) return;
    if (command.type == CommandType.lock && order.status == 'LOADING') {
      order.status = 'DELIVERING';
    } else if (command.type == CommandType.lock && order.status == 'ARRIVED') {
      _deliver(order);
    }
  }

  @override
  Future<Trip?> activeTrip() async {
    var order = _active;
    if (order == null) {
      order = orders
          .where((candidate) => candidate.status == 'PLACED')
          .firstOrNull;
      if (order == null) return null;
      order
        ..status = 'ASSIGNED'
        ..assigned = true;
    }
    // A trip of an order that was given back and is handed out again has an id of its own
    final planned = ++order.plans;
    return Trip(
      id: planned == 1
          ? 'trip-${order.number}'
          : 'trip-${order.number}-$planned',
      route: [_shop, order.customer],
      stops: [
        TripStop(
          kind: StopKind.pickup,
          position: _shop,
          orderId: '${order.number}',
        ),
        TripStop(
          kind: StopKind.dropoff,
          position: order.customer,
          orderId: '${order.number}',
        ),
      ],
    );
  }

  @override
  Future<void> reportCondition({
    required bool hasCargo,
    double? compartmentTemp,
  }) async {}

  @override
  Future<void> reportRecovered() async {}

  @override
  Future<void> tripFinished(String tripId) async {}

  @override
  Future<List<LatLng>?> routeTo(LatLng from, LatLng to) async => null;

  @override
  Future<RobotProfile?> profile() async =>
      const RobotProfile(name: 'Day', kind: RobotKind.food);

  @override
  Future<void> unlockWithPin(String pin) async =>
      throw const RobotApiException('This platform cannot check a PIN');
}

// ---------------------------------------------------------------- the day

/// The same numbers every run: a failing day can be played again
double Function() _dice(int seed) => math.Random(seed).nextDouble;

class _DayResult {
  int delivered = 0;
  int problems = 0;
  int solved = 0;
  double minBattery = 100;
  Duration longestIdleWithWork = Duration.zero;
  Duration longestGap = Duration.zero;
  Duration longestStuck = Duration.zero;
  Duration longestAtStop = Duration.zero;
  double endBattery = 100;
}

Duration _max(Duration a, Duration b) => a > b ? a : b;

/// Counts the deliveries that the robot logged (the log keeps the last 50 entries, newest first)
class _DeliveryCounter {
  _DeliveryCounter(this.sim);

  final RobotSimulator sim;
  LogEntry? _seen;
  int count = 0;

  void update() {
    for (final entry in sim.log) {
      if (identical(entry, _seen)) break;
      if (entry.kind == LogKind.delivered) count++;
    }
    if (sim.log.isNotEmpty) _seen = sim.log.first;
  }
}

/// Plays 24 hours of the platform clock. Every step is one sync of the app. [onStep] is the shop, the customer and the
/// platform doing their part; [technician] solves a problem ([goHome]: back to the shop, else on with the trip).
Future<_DayResult> _playDay({
  required RobotApi api,
  required DateTime Function() now,
  required void Function(Duration) moveClock,
  required void Function(RobotSimulator sim) onStep,
  required bool Function() hasWork,
  required int Function() delivered,
  required void Function(RobotSimulator sim, {required bool goHome})
  technician,
  required int seed,
  Weather weather = Weather.mild,
  void Function()? afterSync,
}) async {
  final roll = _dice(seed);
  final sim = RobotSimulator(api: api, name: 'Day', clock: now, random: roll)
    ..weather = weather;
  final result = _DayResult();
  DateTime? technicianAt;
  DateTime? stuckSince;
  DateTime? idleSince;
  DateTime? atStopSince;
  var lastDeliveries = 0;
  var lastDeliveryAt = now();

  for (var step = 1; step <= _stepsPerDay; step++) {
    moveClock(_step);
    onStep(sim);
    sim.advance(_step * RobotSimulator.timeFactor);

    // A technician looks at a robot in trouble after a while: back to the shop, or on to the customer
    if (sim.status.isProblem) {
      technicianAt ??= now().add(
        _technicianMin +
            Duration(seconds: (roll() * _technicianSpan.inSeconds).floor()),
      );
      if (!now().isBefore(technicianAt)) {
        technician(sim, goHome: roll() < 0.5);
        result.solved++;
        technicianAt = null;
        // Whatever happens to the robot next is a new problem
        stuckSince = null;
      }
    } else {
      technicianAt = null;
    }

    if (step % _problemEverySteps == 0) {
      final before = sim.status.isProblem;
      sim.maybeProblem();
      if (!before && sim.status.isProblem) result.problems++;
    }
    await sim.sync();
    // The syncs that the robot starts by itself (an arrival is reported at once) finish too
    await Future<void>.delayed(Duration.zero);
    afterSync?.call();

    result.minBattery = math.min(result.minBattery, sim.battery);

    // How long a robot stays in trouble: from the moment it is stuck until the technician has done his part
    if (sim.status.isProblem) {
      stuckSince ??= now();
      result.longestStuck = _max(
        result.longestStuck,
        now().difference(stuckSince),
      );
    } else {
      stuckSince = null;
    }

    // A robot that is well and charged, at home, with an order waiting for it, must take that order at once
    final idle =
        sim.trip == null &&
        (sim.status == RobotStatus.available ||
            sim.status == RobotStatus.charging);
    if (idle && hasWork() && sim.battery >= 30) {
      idleSince ??= now();
      result.longestIdleWithWork = _max(
        result.longestIdleWithWork,
        now().difference(idleSince),
      );
    } else {
      idleSince = null;
    }

    // The shop and the customer answer within seconds: no stop (loading, at the customer) lasts minutes
    if (sim.status == RobotStatus.loading ||
        sim.status == RobotStatus.atDropoff) {
      atStopSince ??= now();
      result.longestAtStop = _max(
        result.longestAtStop,
        now().difference(atStopSince),
      );
    } else {
      atStopSince = null;
    }

    final done = delivered();
    if (done != lastDeliveries) {
      result.longestGap = _max(
        result.longestGap,
        now().difference(lastDeliveryAt),
      );
      lastDeliveries = done;
      lastDeliveryAt = now();
    }
  }
  result
    ..delivered = delivered()
    ..endBattery = sim.battery;
  sim.dispose();
  return result;
}

/// What a day has to show, whatever the weather or the dice
void _expectAGoodDay(_DayResult day, {int minDeliveries = 40}) {
  expect(
    day.delivered,
    greaterThanOrEqualTo(minDeliveries),
    reason: 'the robot delivered ${day.delivered} orders in a day',
  );
  expect(
    day.problems,
    greaterThan(30),
    reason: 'only ${day.problems} problems: the day does not test recovery',
  );
  // A problem that was not solved yet started in the last minutes of the day
  expect(day.solved, greaterThanOrEqualTo(day.problems - 1));
  expect(
    day.longestIdleWithWork,
    lessThanOrEqualTo(const Duration(seconds: 60)),
    reason: 'the robot stood idle with an order waiting for it',
  );
  expect(
    day.longestGap,
    lessThanOrEqualTo(const Duration(hours: 3)),
    reason: 'the robot went ${day.longestGap.inMinutes} min without a delivery',
  );
  expect(
    day.longestStuck,
    lessThanOrEqualTo(
      _technicianMin + _technicianSpan + const Duration(minutes: 1),
    ),
    reason: 'the robot stayed stuck for ${day.longestStuck.inMinutes} min',
  );
  expect(
    day.longestAtStop,
    lessThanOrEqualTo(const Duration(minutes: 3)),
    reason: 'the robot waited ${day.longestAtStop.inMinutes} min at a stop',
  );
  expect(
    day.minBattery,
    greaterThanOrEqualTo(1),
    reason: 'the battery ran dry',
  );
}

void main() {
  // Simulating a full day can take longer while the rest of the stack is being built.
  const dayTimeout = Timeout(Duration(minutes: 2));
  group('a whole day with the demo API of the app (a demo robot that never has to stop)', () {
    for (final seed in [1, 2, 3]) {
      test('keeps delivering all day, also after problems (day $seed)', () async {
        var time = DateTime(2026, 10, 17, 8);
        final api = MockRobotApi();
        var loadAsked = false;
        var dropAsked = false;
        _DeliveryCounter? counter;
        final result = await _playDay(
          api: api,
          now: () => time,
          moveClock: (d) => time = time.add(d),
          // The shop closes the lid when the robot is loaded, the customer takes the order and the lid closes again
          onStep: (sim) {
            counter ??= _DeliveryCounter(sim);
            if (sim.status == RobotStatus.loading) {
              if (!loadAsked) api.send(CommandType.lock, compartmentIndex: 0);
              loadAsked = true;
            } else {
              loadAsked = false;
            }
            if (sim.status == RobotStatus.atDropoff) {
              if (!dropAsked) {
                api.send(CommandType.unlock, compartmentIndex: 0);
                api.send(CommandType.lock, compartmentIndex: 0);
              }
              dropAsked = true;
            } else {
              dropAsked = false;
            }
          },
          afterSync: () => counter?.update(),
          hasWork: () => true,
          delivered: () => counter?.count ?? 0,
          technician: (sim, {required goHome}) =>
              goHome ? api.send(CommandType.returnHome) : sim.recover(),
          seed: seed,
        );
        _expectAGoodDay(result);
      }, timeout: dayTimeout);
    }
  });

  group('a whole day against the platform (a model of the platform simulator)', () {
    for (final seed in [1, 2, 3]) {
      test('keeps delivering all day, also after problems (day $seed)', () async {
        var time = DateTime(2026, 10, 17, 8);
        final model = _PlatformModel(now: () => time, random: _dice(seed + 100));
        final result = await _playDay(
          api: model,
          now: () => time,
          moveClock: (d) => time = time.add(d),
          onStep: (sim) => model.tick(),
          hasWork: () => model.hasWork,
          delivered: () => model.delivered,
          technician: (sim, {required goHome}) => model.recover(goHome: goHome),
          seed: seed,
        );
        _expectAGoodDay(result);
        final waits = [...model.waits]..sort();
        // Nobody waits for ever, and the platform keeps only a handful of orders
        expect(waits.last, lessThanOrEqualTo(const Duration(hours: 4)));
        expect(model.maxOrdersKept, lessThanOrEqualTo(20 + 3));
      }, timeout: dayTimeout);
    }

    test('in frost the battery runs down faster, but the robot keeps working and never runs dry', () async {
      var time = DateTime(2026, 10, 17, 8);
      final model = _PlatformModel(now: () => time, random: _dice(77));
      final result = await _playDay(
        api: model,
        now: () => time,
        moveClock: (d) => time = time.add(d),
        onStep: (sim) => model.tick(),
        hasWork: () => model.hasWork,
        delivered: () => model.delivered,
        technician: (sim, {required goHome}) => model.recover(goHome: goHome),
        seed: 5,
        weather: Weather.frost,
      );
      _expectAGoodDay(result, minDeliveries: 25);
    }, timeout: dayTimeout);
  });

  group('an order that was given back', () {
    test('is taken again by the same robot when the platform offers it under a new trip id, and not under the old one', () async {
      // The robot never drives a trip twice that it finished or that was cut short (the technician sent it home). A
      // platform that gives the order back and offers it again gives it a new trip id: then the robot goes.
      final api = MockRobotApi(endless: false);
      final sim = RobotSimulator(
        api: api,
        name: 'Test',
        clock: () => DateTime(2026, 10, 17, 8),
      );
      await sim.sync();
      expect(sim.status, RobotStatus.toPickup);
      final first = sim.trip!;

      api.send(CommandType.returnHome, compartmentIndex: 0);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      sim.advance(const Duration(minutes: 10));
      await Future<void>.delayed(Duration.zero);

      // Offered under the old id: the robot does not take it (that trip is over)
      await sim.sync();
      expect(sim.trip, isNull);

      // Offered under a new id: the robot takes it
      api.trip = Trip(id: '${first.id}-2', stops: first.stops, route: first.route);
      await sim.sync();
      expect(sim.status, RobotStatus.toPickup);
      expect(sim.trip!.id, '${first.id}-2');
      sim.dispose();
    });

    test('is never driven twice when it was delivered', () async {
      final api = MockRobotApi(endless: false);
      final sim = RobotSimulator(
        api: api,
        name: 'Test',
        clock: () => DateTime(2026, 10, 17),
      );
      await sim.sync();
      sim.advance(const Duration(hours: 1));
      await Future<void>.delayed(Duration.zero);
      api.send(CommandType.lock, compartmentIndex: 0);
      await sim.sync();
      sim.advance(const Duration(hours: 1));
      await Future<void>.delayed(Duration.zero);
      expect(sim.status, RobotStatus.atDropoff);
      api.send(CommandType.unlock, compartmentIndex: 0);
      api.send(CommandType.lock, compartmentIndex: 0);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      sim.advance(const Duration(hours: 1));
      await Future<void>.delayed(Duration.zero);
      // The platform has not marked the order delivered yet and still offers it: the robot does not drive it again
      await sim.sync();
      expect(sim.trip, isNull);
      expect(sim.status, isNot(RobotStatus.toPickup));
      sim.dispose();
    });
  });
}
