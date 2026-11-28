import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/api/robot_api.dart';
import 'package:bot/src/models/geo.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/ui/fleet_screen.dart';
import 'package:flutter_test/flutter_test.dart';

/// Lets the syncs that the simulator starts by itself finish
Future<void> settle() => Future<void>.delayed(Duration.zero);

RobotSimulator newSimulator(RobotApi api) =>
    RobotSimulator(api: api, name: 'Test', clock: () => DateTime(2026, 9, 24));

/// Drives until the robot reaches its next stop
Future<void> driveToNextStop(RobotSimulator sim) async {
  sim.advance(const Duration(hours: 1));
  await settle();
}

Future<RobotSimulator> atCustomer(MockRobotApi api) async {
  final sim = newSimulator(api);
  await sim.sync();
  await driveToNextStop(sim);
  sim.markLoaded();
  await driveToNextStop(sim);
  return sim;
}

/// A demo API that cannot hear the robot say that its problem is solved, until [reachable]
class _FlakyRecoveryApi extends MockRobotApi {
  bool reachable = false;
  int told = 0;

  @override
  Future<void> reportRecovered() async {
    if (!reachable) throw const RobotApiException('The platform is unreachable');
    told++;
  }
}

/// A demo API whose router bends every leg, and remembers what it was asked
class MockRouteApi extends MockRobotApi {
  MockRouteApi(List<List<LatLng>> asked)
    : super(
        router: (from, to) async {
          asked.add([from, to]);
          return [
            from,
            LatLng((from.lat + to.lat) / 2 + 0.0004, (from.lng + to.lng) / 2),
            to,
          ];
        },
      );
}

void main() {
  test(
    'a robot that the company reports defective starts defective, at its place',
    () async {
      final api = MockRobotApi();
      final sim = RobotSimulator(
        api: api,
        name: 'Food Robot 2',
        at: const LatLng(50.8283, 3.2647),
        startBattery: 41,
        startStatus: RobotStatus.defect,
        problem: 'Wielmotor links blokkeert',
      );
      await sim.sync();
      expect(sim.status, RobotStatus.defect);
      expect(sim.problem, 'Wielmotor links blokkeert');
      expect(sim.position.lat, 50.8283);
      expect(sim.position.lng, 3.2647);
      expect(sim.battery, 41);
      // A defective robot does not drive away on its own
      sim.advance(const Duration(seconds: 30));
      expect(sim.position.lat, 50.8283);

      // The technician solved it: the robot waits for work again, without the complaint
      sim.recover();
      expect(sim.status, RobotStatus.available);
      expect(sim.problem, isNull);
    },
  );

  test(
    'a robot that starts at its own place (not at the demo shop) charges there: that place is its shop until the first trip',
    () async {
      final sim = RobotSimulator(
        api: MockRobotApi(),
        name: 'Test',
        at: const LatLng(50.8283, 3.2647),
        startBattery: 30,
      );
      expect(sim.atShop, isTrue);
      sim.advance(const Duration(seconds: 10));
      expect(sim.status, RobotStatus.charging);
      expect(sim.battery, greaterThan(30));
      sim.advance(const Duration(seconds: 120));
      expect(sim.battery, 100);
      expect(sim.status, RobotStatus.available);
    },
  );

  test('pressing Recovered tells the platform that the problem is solved, once', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();
    sim.report(TelemetryEvent.stuck);
    await settle();
    expect(sim.status, RobotStatus.stuck);
    expect(api.recoveredReports, 0);

    // The button of the ESP32 node, or Recovered in the app
    sim.recover();
    await settle();
    await settle();
    expect(sim.status, isNot(RobotStatus.stuck));
    expect(api.recoveredReports, 1);

    // Not again with the next rounds
    await sim.sync();
    await sim.sync();
    expect(api.recoveredReports, 1);
  });

  test('a robot that is not in trouble says nothing about a recovery', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();
    sim.recover();
    await settle();
    expect(api.recoveredReports, 0);
  });

  test('when the platform cannot be reached the recovery is told with the next round', () async {
    final api = _FlakyRecoveryApi();
    final sim = newSimulator(api);
    await sim.sync();
    sim.report(TelemetryEvent.stuck);
    await settle();
    sim.recover();
    await settle();
    await settle();
    expect(api.told, 0);
    expect(sim.lastError, isNotNull);

    api.reachable = true;
    await sim.sync();
    expect(api.told, 1);
    await sim.sync();
    expect(api.told, 1);
  });

  test('at the shop the robot charges until it is full', () async {
    final api = MockRobotApi();
    final sim = RobotSimulator(api: api, name: 'Test', startBattery: 40);
    sim.advance(const Duration(seconds: 10));
    expect(sim.status, RobotStatus.charging);
    expect(sim.battery, greaterThan(40));
    sim.advance(const Duration(seconds: 120));
    expect(sim.battery, 100);
    expect(sim.status, RobotStatus.available);
  });

  test(
    'a robot that is nearly empty goes home to charge instead of taking a trip',
    () async {
      final api = MockRobotApi();
      final sim = RobotSimulator(
        api: api,
        name: 'Test',
        startBattery: 8,
        home: RobotSimulator.defaultShop,
        at: const LatLng(50.835, 3.27),
      );
      expect(sim.atShop, isFalse);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      expect(sim.trip, isNull);
    },
  );

  test('now and then the robot reports a problem by itself', () async {
    final api = MockRobotApi();
    var roll = 0.0;
    final sim = RobotSimulator(api: api, name: 'Test', random: () => roll);
    // At its own shop nothing happens to it
    sim.maybeProblem();
    expect(sim.status, RobotStatus.available);

    await sim.sync();
    expect(sim.status, RobotStatus.toPickup);
    roll = 0.9; // nothing this time
    sim.maybeProblem();
    expect(sim.status, RobotStatus.toPickup);
    roll = 0.0; // a bump: the robot stops and reports it
    sim.maybeProblem();
    expect(sim.status, RobotStatus.stuck);
    expect(
      sim.problem,
      isNull,
    ); // the reason comes from the app, not from the robot
  });

  test('picks up the active trip and drives at walking pace', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);

    await sim.sync();
    expect(sim.status, RobotStatus.toPickup);
    expect(sim.trip?.id, 'demo-trip');

    // The robot lives at the shop: it is there at once and waits to be loaded
    sim.advance(const Duration(seconds: 10));
    expect(sim.status, RobotStatus.loading);
    sim.markLoaded();

    final before = sim.remainingMetres;
    sim.advance(const Duration(seconds: 10));
    expect(sim.remainingMetres, closeTo(before - 14, 0.001)); // 1.4 m/s
    // The demo robot is a food robot: its small battery drains 1.3 times faster
    final drain = RobotSimulator.drainPerMetre * 1.3;
    expect(sim.battery, closeTo(100 - 14 * drain, 1e-9)); // only the 14 m that it drove
  });

  test('a robot only uses battery for the metres it really drove, even in one long step', () async {
    final sim = newSimulator(MockRobotApi());
    await sim.sync();
    // A whole hour in one step: it stops at the shop (the first stop) and has not driven a metre
    sim.advance(const Duration(hours: 1));
    expect(sim.status, RobotStatus.loading);
    expect(sim.battery, 100);
    sim.markLoaded();
    sim.advance(const Duration(hours: 1));
    expect(sim.status, RobotStatus.atDropoff);
    final used = 100 - sim.battery;
    final drain = RobotSimulator.drainPerMetre * 1.3;
    expect(used, closeTo(sim.path!.length * drain, 1e-9));
  });

  test('drains the battery faster in the cold', () async {
    Future<double> usedIn(Weather weather) async {
      final sim = newSimulator(MockRobotApi());
      await sim.sync();
      sim.advance(const Duration(seconds: 10)); // at the shop, waiting to be loaded
      sim.markLoaded();
      sim.setWeather(weather);
      sim.advance(const Duration(seconds: 100));
      return 100 - sim.battery;
    }

    final mild = await usedIn(Weather.mild);
    expect(mild, closeTo(140 * RobotSimulator.drainPerMetre * 1.3, 1e-9));
    expect(await usedIn(Weather.cold), closeTo(mild * 1.5, 1e-9));
    expect(await usedIn(Weather.frost), closeTo(mild * 2.2, 1e-9));
  });

  test(
    'a sync asked for during a running sync is repeated, not lost',
    () async {
      final api = MockRobotApi();
      final sim = newSimulator(api);
      final first = sim.sync();
      final second = sim.sync(); // e.g. a demo button pressed during the sync
      await Future.wait([first, second]);
      await settle();
      await settle();
      expect(api.reported.length, greaterThanOrEqualTo(2));
    },
  );

  test('a LOCK command at the shop means: loaded, drive on', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();
    await driveToNextStop(sim);
    expect(sim.status, RobotStatus.loading);

    api.send(CommandType.lock, compartmentIndex: 0);
    await sim.sync();
    expect(sim.status, RobotStatus.onRoute);
    expect(sim.compartments.first.loaded, isTrue);
  });

  test(
    'a LOCK command at the customer means: taken, close up and go home',
    () async {
      final api = MockRobotApi();
      final sim = await atCustomer(api);
      expect(sim.status, RobotStatus.atDropoff);
      api.send(CommandType.unlock, compartmentIndex: 0);
      await sim.sync();
      expect(sim.compartments.first.lidOpen, isTrue);

      api.send(CommandType.lock, compartmentIndex: 0);
      await sim.sync();
      expect(sim.compartments.first.lidOpen, isFalse);
      expect(sim.status, RobotStatus.returning);
    },
  );

  test(
    'the shop where the robot loads is its home: it comes back there',
    () async {
      // Another company's shop, far from where the app starts
      const shop = LatLng(50.8293, 3.2652);
      const customer = LatLng(50.8310, 3.2700);
      final api = MockRobotApi(
        endless: false,
        trip: const Trip(
          id: 'other-shop',
          route: [shop, customer],
          stops: [
            TripStop(kind: StopKind.pickup, position: shop, orderId: 'o1'),
            TripStop(kind: StopKind.dropoff, position: customer, orderId: 'o1'),
          ],
        ),
      );
      final sim = newSimulator(api);
      await sim.sync();
      expect(sim.home.lat, shop.lat);
      await driveToNextStop(sim);
      expect(sim.status, RobotStatus.loading);
      expect(sim.position.lat, closeTo(shop.lat, 1e-9));
      sim.markLoaded();
      await driveToNextStop(sim);
      api.send(CommandType.unlock, compartmentIndex: 0);
      await sim.sync();
      sim.closeLids();
      expect(sim.status, RobotStatus.returning);
      await driveToNextStop(sim);
      // Back at the shop, with a battery that is not full: it charges there
      expect(sim.status, RobotStatus.charging);
      expect(sim.position.lat, closeTo(shop.lat, 1e-9));
      expect(sim.position.lng, closeTo(shop.lng, 1e-9));
    },
  );

  test(
    'the robot tells the platform when it has something aboard and when not',
    () async {
      final api = MockRobotApi();
      final sim = newSimulator(api);
      await sim.sync();
      expect(api.cargoReports, [false]); // empty at the start, said once
      await sim.sync();
      expect(api.cargoReports, [false]); // only changes are told

      await driveToNextStop(sim);
      sim.markLoaded();
      await settle();
      await sim.sync();
      expect(api.cargoReports, [false, true]);
    },
  );

  test(
    'the robot tells the temperature of its sensor, per whole degree and only when it changes',
    () async {
      final api = MockRobotApi();
      final sim = newSimulator(api);
      await sim.sync();
      expect(api.temperatureReports, isEmpty); // no sensor, nothing to tell

      sim.sensorTemperature = 23.6;
      await sim.sync();
      expect(api.temperatureReports, [24.0]);

      sim.sensorTemperature = 24.2; // still 24 degrees: the robot does not talk
      await sim.sync();
      sim.sensorTemperature = 24.4;
      await sim.sync();
      expect(api.temperatureReports, [24.0]);

      sim.sensorTemperature = 25.1;
      await sim.sync();
      expect(api.temperatureReports, [24.0, 25.0]);
    },
  );

  test(
    'RESUME lets a repaired robot go on, RETURN sends it home with the food',
    () async {
      final api = MockRobotApi(endless: false);
      final sim = await atCustomer(api);
      sim.report(TelemetryEvent.stuck);
      await settle();
      expect(sim.status, RobotStatus.stuck);

      api.send(CommandType.resume);
      await sim.sync();
      expect(
        sim.status,
        RobotStatus.atDropoff,
      ); // where it was: at the customer, the order still aboard
      expect(sim.compartments.first.loaded, isTrue);

      sim.report(TelemetryEvent.tilted);
      await settle();
      api.send(CommandType.returnHome);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      await driveToNextStop(sim);
      // Back at the shop it charges, and the food is handed in
      expect(sim.status, RobotStatus.charging);
      expect(sim.compartments.first.loaded, isFalse);
    },
  );

  test('a parcel robot with a large compartment drains the least', () async {
    Future<double> usedBy(DemoKind kind) async {
      final api = MockRobotApi(profile: kind.profile('Test'));
      final sim = newSimulator(api);
      await sim.sync();
      sim.advance(const Duration(seconds: 10)); // at the shop, waiting to be loaded
      sim.markLoaded();
      sim.advance(const Duration(seconds: 100));
      return 100 - sim.battery;
    }

    final food = await usedBy(DemoKind.food);
    final small = await usedBy(DemoKind.parcelSmall);
    final large = await usedBy(DemoKind.parcelLarge);
    expect(food, greaterThan(small));
    expect(small, greaterThan(large));
  });

  test(
    'knows what it is: kind, compartment and how customers open it',
    () async {
      final sim = newSimulator(
        MockRobotApi(
          profile: DemoKind.parcelLarge.profile('P', unlockOnDevice: true),
        ),
      );
      expect(sim.profile, isNull);
      await sim.sync();
      expect(sim.profile?.kind, RobotKind.parcel);
      expect(sim.profile?.widthMm, 500);
      expect(sim.profile?.temperatureType, isNull);
      expect(sim.profile?.unlockOnDevice, isTrue);
    },
  );

  test(
    'reports the temperature of the weather, and the real position',
    () async {
      final api = MockRobotApi();
      final sim = newSimulator(api);
      await sim.sync();
      expect(api.reported.last.toJson()['temperature'], 18.0);
      sim.setWeather(Weather.frost);
      await sim.sync();
      expect(api.reported.last.toJson()['temperature'], -7.0);

      expect(api.reported.last.position.lat, sim.position.lat);
      expect(api.reported.last.position.lng, sim.position.lng);
    },
  );

  test('a PIN typed on the robot is checked by the platform', () async {
    final api = MockRobotApi(
      profile: DemoKind.food.profile('F', unlockOnDevice: true),
    );
    final sim = newSimulator(api);
    await sim.sync();
    await driveToNextStop(sim);
    sim.markLoaded();
    await driveToNextStop(sim);
    expect(sim.status, RobotStatus.atDropoff);

    expect(await sim.submitPin('0000'), isFalse);
    expect(sim.pinMessage, isNotNull);
    expect(sim.compartments.first.lidOpen, isFalse);

    expect(await sim.submitPin('1234'), isTrue);
    expect(sim.pinMessage, isNull);
    await settle();
    expect(sim.compartments.first.lidOpen, isTrue);
  });

  test('the way back follows the streets, not a straight line', () async {
    // The route home that the router found: it bends around a building
    const around = [
      LatLng(50.8282, 3.2608),
      LatLng(50.8290, 3.2570),
      LatLng(50.8260, 3.2530),
      LatLng(50.82473, 3.24975),
    ];
    final api = MockRobotApi(
      endless: false,
      router: (from, to) async => around,
    );
    final sim = newSimulator(api);
    await sim.sync();
    await driveToNextStop(sim);
    sim.markLoaded();
    await driveToNextStop(sim);
    api.send(CommandType.unlock, compartmentIndex: 0);
    await sim.sync();
    sim.closeLids();
    expect(sim.status, RobotStatus.returning);
    // At once on a straight line, so the robot never waits for the router
    expect(sim.path!.points, hasLength(2));

    await settle();
    expect(sim.status, RobotStatus.returning);
    expect(sim.path!.points, around);

    await driveToNextStop(sim);
    expect(sim.status, RobotStatus.charging);
  });

  test('in demo mode the trip also follows the streets', () async {
    final asked = <List<LatLng>>[];
    final api = MockRouteApi(asked);
    final sim = newSimulator(api);
    await sim.sync();
    // the robot lives at the shop: one leg, shop → customer, along the streets
    expect(asked, hasLength(1));
    expect(sim.path!.points, hasLength(3));
    expect(sim.path!.points.first.lat, closeTo(demoTrip.route.first.lat, 1e-9));
  });

  test('without a route the way back stays a straight line', () async {
    final api = MockRobotApi(router: (from, to) async => null);
    final sim = newSimulator(api);
    await sim.sync();
    await driveToNextStop(sim);
    sim.markLoaded();
    await driveToNextStop(sim);
    api.send(CommandType.returnHome);
    await sim.sync();
    await settle();
    expect(sim.status, RobotStatus.returning);
    expect(sim.path!.points, hasLength(2));
  });

  test(
    'a late route does not replace a way back that is already over',
    () async {
      final api = MockRobotApi(
        endless: false,
        router: (from, to) async {
          await Future<void>.delayed(const Duration(milliseconds: 50));
          return [from, const LatLng(50.83, 3.26), to];
        },
      );
      final sim = newSimulator(api);
      await sim.sync();
      await driveToNextStop(sim);
      sim.markLoaded();
      await driveToNextStop(sim);
      api.send(CommandType.returnHome);
      await sim.sync();
      sim.advance(const Duration(hours: 1)); // already home
      expect(sim.status, RobotStatus.charging);
      await Future<void>.delayed(const Duration(milliseconds: 120));
      expect(sim.status, RobotStatus.charging);
      expect(sim.path, isNull);
    },
  );

  test('reports telemetry in the format of the contract', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();

    final json = api.reported.first.toJson();
    expect(json.keys, containsAll(['lat', 'lng', 'battery', 'compartments']));
    // One robot, one compartment
    expect(json['compartments'], [
      {'index': 0, 'lidOpen': false, 'locked': true},
    ]);
  });

  test('stops at the shop, gets loaded, drives on to the customer', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();

    await driveToNextStop(sim);
    expect(sim.status, RobotStatus.loading);
    expect(sim.position.lat, closeTo(50.82473, 1e-9)); // the shop
    expect(api.reported.map((t) => t.event), contains(TelemetryEvent.arrived));

    sim.markLoaded();
    expect(sim.status, RobotStatus.onRoute);
    expect(sim.compartments.first.loaded, isTrue);
    expect(sim.compartments.first.locked, isTrue);

    await driveToNextStop(sim);
    expect(sim.status, RobotStatus.atDropoff);
    expect(sim.remainingMetres, closeTo(0, 0.001));
  });

  test(
    'the customer opens the compartment with UNLOCK, closing the lid delivers',
    () async {
      final api = MockRobotApi();
      final sim = await atCustomer(api);

      api.send(CommandType.unlock, compartmentIndex: 0);
      await sim.sync();
      expect(sim.compartments.first.locked, isFalse);
      expect(sim.compartments.first.lidOpen, isTrue);
      expect(api.acknowledged, hasLength(1));

      sim.closeLids();
      expect(sim.compartments.first.loaded, isFalse);
      expect(sim.compartments.first.locked, isTrue);
      expect(sim.status, RobotStatus.returning);

      sim.advance(const Duration(hours: 1));
      expect(sim.status, RobotStatus.charging);
      expect(sim.trip, isNull);
      expect(sim.position.lat, sim.home.lat);
    },
  );

  test('tilting stops the robot until a technician recovers it', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();
    sim.advance(const Duration(seconds: 10));

    sim.report(TelemetryEvent.tilted);
    await settle();
    expect(sim.status, RobotStatus.stuck);
    expect(api.reported.last.event, TelemetryEvent.tilted);

    final remaining = sim.remainingMetres;
    sim.advance(const Duration(seconds: 10));
    expect(sim.remainingMetres, remaining); // a stuck robot does not move

    sim.recover();
    expect(
      sim.status,
      RobotStatus.loading,
    ); // back to what it was doing at the shop
  });

  test('a taken package raises an alarm and opens the compartment', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    await sim.sync();
    await driveToNextStop(sim);
    sim.markLoaded();

    sim.report(TelemetryEvent.packageTaken);
    await settle();
    expect(sim.status, RobotStatus.alarm);
    expect(sim.compartments.first.loaded, isFalse);
    expect(sim.compartments.first.lidOpen, isTrue);
    expect(api.reported.last.event, TelemetryEvent.packageTaken);
  });

  test(
    'STOP hands the robot to the technician, RETURN sends it home',
    () async {
      final api = MockRobotApi();
      final sim = newSimulator(api);
      await sim.sync();
      sim.advance(const Duration(seconds: 30));
      sim.markLoaded();
      await settle();
      sim.advance(const Duration(seconds: 30));

      api.send(CommandType.stop);
      await sim.sync();
      expect(sim.status, RobotStatus.manualOverride);

      api.send(CommandType.returnHome);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      sim.advance(const Duration(hours: 1));
      expect(sim.status, RobotStatus.charging);
      expect(sim.position.lng, sim.home.lng);
    },
  );

  test('BEEP plays a sound and ignores unknown command types', () async {
    final api = MockRobotApi();
    final sim = newSimulator(api);
    var beeps = 0;
    sim.onBeep = () => beeps++;

    api.send(CommandType.beep);
    await sim.sync();
    expect(beeps, 1);
    expect(RobotCommand.fromJson({'id': '1', 'type': 'DANCE'}), isNull);
  });

  test(
    'keeps events while the platform is unreachable and sends them later',
    () async {
      final api = _FlakyApi();
      final sim = newSimulator(api);

      sim.report(TelemetryEvent.stuck);
      await settle();
      expect(sim.lastError, isNotNull);
      expect(sim.log.first.kind, LogKind.apiError);

      api.online = true;
      await sim.sync();
      expect(sim.lastError, isNull);
      expect(api.reported.map((t) => t.event), [TelemetryEvent.stuck]);
    },
  );

  group('a robot keeps working after its first delivery', () {
    test(
      'in demo mode the next order follows by itself, for another customer',
      () async {
        final api = MockRobotApi();
        final sim = newSimulator(api);

        await _deliverOne(api, sim);
        expect(api.finished, ['demo-trip']);
        // Not idle: the second order is already on its way to the shop
        expect(sim.trip?.id, 'demo-trip-2');
        expect(sim.status, RobotStatus.toPickup);

        final first = demoTrip.stops.last.position;
        final second = sim.trip!.stops.last.position;
        expect(distanceBetween(first, second), greaterThan(100));
      },
    );

    test(
      'and a third, a fourth and a fifth: it never stops by itself',
      () async {
        final api = MockRobotApi();
        final sim = newSimulator(api);
        final seen = <String>[];
        for (var i = 0; i < 5; i++) {
          seen.add(sim.trip?.id ?? (await _first(api, sim)));
          await _deliverOne(api, sim);
          // Whatever the battery, it charges at the shop and goes on
          sim.battery = 100;
        }
        expect(seen, [
          'demo-trip',
          'demo-trip-2',
          'demo-trip-3',
          'demo-trip-4',
          'demo-trip-5',
        ]);
        expect(api.finished, hasLength(5));
        expect(sim.trip, isNotNull);
      },
    );

    test('a trip that the platform keeps offering after it was delivered is not driven twice', () async {
      final api = MockRobotApi(endless: false);
      final sim = newSimulator(api);
      await _deliverOne(api, sim);
      expect(sim.trip, isNull);
      await sim.sync();
      expect(sim.status, RobotStatus.charging);
      expect(sim.trip, isNull);
    });

    test(
      'a trip with a new id is picked up as soon as the robot is home',
      () async {
        final api = MockRobotApi(endless: false);
        final sim = newSimulator(api);
        await _deliverOne(api, sim);
        expect(sim.status, RobotStatus.charging);

        api.trip = demoTripNumber(7);
        await sim.sync();
        expect(sim.trip?.id, 'demo-trip-7');
        expect(sim.status, RobotStatus.toPickup);
      },
    );

    test('a platform that cannot be told that a trip is over does not stop the robot', () async {
      final api = _DeafApi();
      final sim = newSimulator(api);
      await _deliverOne(api, sim);
      expect(sim.lastError, isNull);
      expect(sim.trip?.id, 'demo-trip-2');
    });
  });

  group('the battery of a trip', () {
    test(
      'a trip needs the battery for there and back, and more in the cold',
      () async {
        final sim = newSimulator(MockRobotApi());
        final mild = sim.batteryNeededFor(demoTrip);
        sim.setWeather(Weather.frost);
        final frost = sim.batteryNeededFor(demoTrip);
        expect(mild, greaterThan(RobotSimulator.enoughToWork));
        expect(frost, greaterThan(mild));
        expect(frost, lessThanOrEqualTo(100));
      },
    );

    test('a robot that cannot make it there and back charges first, then leaves', () async {
      final api = MockRobotApi();
      final sim = RobotSimulator(
        api: api,
        name: 'Test',
        clock: () => DateTime(2026, 9, 24),
        startBattery: 21,
      );
      sim.setWeather(Weather.frost);
      await sim.sync();
      // 21 % is not enough for the whole way in the frost: it waits at the shop
      expect(sim.trip, isNull);
      expect(sim.battery, lessThan(sim.batteryNeededFor(demoTrip)));

      sim.advance(const Duration(minutes: 1));
      expect(sim.battery, greaterThan(21));
      sim.advance(const Duration(hours: 1));
      await sim.sync();
      expect(sim.battery, greaterThanOrEqualTo(sim.batteryNeededFor(demoTrip)));
      expect(sim.trip?.id, 'demo-trip');
      expect(sim.status, RobotStatus.toPickup);
    });

    test('a trip that starts always gets home with some battery left, even in the frost', () async {
      final api = MockRobotApi(endless: false);
      final sim = newSimulator(api);
      sim.setWeather(Weather.frost);
      // Exactly the battery the trip needs (for this robot: its kind drains at its own pace)
      sim.profile = await api.profile();
      sim.battery = sim.batteryNeededFor(demoTrip);
      await _deliverOne(api, sim);
      expect(sim.battery, greaterThan(0));
    });
  });

  test(
    'a technician who sends the robot home takes the old defect text away',
    () async {
      final api = MockRobotApi();
      final sim = RobotSimulator(
        api: api,
        name: 'Food Robot 2',
        at: const LatLng(50.8283, 3.2647),
        startStatus: RobotStatus.defect,
        problem: 'Wielmotor links blokkeert',
      );
      await sim.sync();
      expect(sim.problem, isNotNull);

      api.send(CommandType.returnHome);
      await sim.sync();
      expect(sim.status, RobotStatus.returning);
      expect(sim.problem, isNull);
    },
  );
}

/// One complete order: load at the shop, drive to the customer, hand it over, drive home
Future<void> _deliverOne(MockRobotApi api, RobotSimulator sim) async {
  await sim.sync();
  expect(sim.status, RobotStatus.toPickup);
  await driveToNextStop(sim);
  expect(sim.status, RobotStatus.loading);
  sim.markLoaded();
  await driveToNextStop(sim);
  expect(sim.status, RobotStatus.atDropoff);
  api.send(CommandType.unlock, compartmentIndex: 0);
  await sim.sync();
  sim.closeLids();
  expect(sim.status, RobotStatus.returning);
  sim.advance(const Duration(hours: 1));
  await settle();
  await settle();
}

/// Gives the trip of the demo, then the first trip again and again (the order of a platform that never moves on)
Future<String> _first(MockRobotApi api, RobotSimulator sim) async {
  await sim.sync();
  return sim.trip!.id;
}

/// A platform that fails when it is told that a trip is over
class _DeafApi extends MockRobotApi {
  @override
  Future<void> tripFinished(String tripId) async {
    await super.tripFinished(tripId);
    throw const RobotApiException('not interested');
  }
}

class _FlakyApi extends MockRobotApi {
  _FlakyApi() : super(trip: null);
  bool online = false;

  @override
  Future<void> reportTelemetry(Telemetry telemetry) async {
    if (!online) throw const RobotApiException('offline');
    await super.reportTelemetry(telemetry);
  }
}
