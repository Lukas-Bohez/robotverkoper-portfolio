import 'dart:convert';

import 'package:bot/l10n/app_localizations.dart';
import 'package:bot/src/api/foot_router.dart';
import 'package:bot/src/api/mock_robot_api.dart';
import 'package:bot/src/simulation/robot_simulator.dart';
import 'package:bot/src/api/pairing_client.dart';
import 'package:bot/src/api/pairing_watcher.dart';
import 'package:bot/src/models/robot.dart';
import 'package:bot/src/ui/connect_screen.dart';
import 'package:bot/src/ui/fleet_screen.dart';
import 'package:bot/src/ui/widgets/robot_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

Widget inApp(Widget child, {Locale locale = const Locale('nl')}) => MaterialApp(
  locale: locale,
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: child,
);

http.Response json(int status, Object body) => http.Response(
  jsonEncode(body),
  status,
  headers: {'content-type': 'application/json'},
);

/// A seller API that answers from a script: no network
class FakePairingClient extends PairingClient {
  FakePairingClient({this.steps = const [], this.failStart = false})
    : super(
        sellerApi: Uri.parse('http://seller.test'),
        device: 'Test-simulator',
      );

  /// What each check answers: null (nobody yet), a delivery, or an exception
  final List<Object?> steps;
  final bool failStart;
  int started = 0;
  int checks = 0;
  int cancelled = 0;

  @override
  Future<PairingTicket> start() async {
    if (failStart) throw const PairingException('down');
    started++;
    return PairingTicket(
      id: 'p$started',
      secret: 's$started',
      code:
          'AB$started'
          'XY',
    );
  }

  @override
  Future<PairingDelivery?> check(PairingTicket ticket) async {
    final step = checks < steps.length ? steps[checks] : null;
    checks++;
    if (step is Exception) throw step;
    return step as PairingDelivery?;
  }

  @override
  Future<void> cancel(PairingTicket ticket) async => cancelled++;

  /// The replacements the seller API knows, by the key of the old robot
  final replacements = <String, PairingDelivery>{};

  @override
  Future<PairingDelivery?> replacement(String apiKey) async =>
      replacements[apiKey];

  /// The companies the seller API lists, and the robots that were picked
  List<FleetCompany> companies = const [];
  final connected = <String>[];
  final unavailableRobots = <String>{};

  @override
  Future<List<FleetCompany>> fleet() async => companies;

  @override
  Future<PairingDelivery> connect(FleetRobot robot) async {
    connected.add(robot.id);
    if (unavailableRobots.contains(robot.id)) {
      throw const PairingException('down');
    }
    return PairingDelivery(
      apiKey: 'rb_new_${robot.id}',
      robotName: robot.name,
      platformUrl: 'http://127.0.0.1:4100/graphql',
    );
  }
}

const demoCompany = FleetCompany(
  id: 'c1',
  name: 'Demozaak',
  subdomain: 'demo',
  robots: [
    FleetRobot(
      id: 'r1',
      name: 'Food Robot 1',
      serial: 'RBT-000001',
      kind: 'FOOD',
      online: true,
    ),
    FleetRobot(
      id: 'r2',
      name: 'Parcel Robot 2',
      serial: 'RBT-000002',
      kind: 'PARCEL',
    ),
  ],
);
const gelatoCompany = FleetCompany(
  id: 'c2',
  name: 'Gelato Bar',
  subdomain: 'gelato',
  robots: [],
);

const delivery = PairingDelivery(
  apiKey: 'rb_secret-key-123',
  robotName: 'Food Robot 2',
  platformUrl: 'http://localhost:4100/graphql',
);

void main() {
  group('PairingClient', () {
    Object? variablesOf(http.Request request) =>
        (jsonDecode(request.body) as Map)['variables'];

    PairingClient clientAnswering(
      http.Response Function(http.Request) answer,
    ) => PairingClient(
      sellerApi: Uri.parse('http://127.0.0.1:4200'),
      client: MockClient((request) async => answer(request)),
    );

    test('announces the device and gets a ticket', () async {
      late http.Request seen;
      final client = PairingClient(
        sellerApi: Uri.parse('http://127.0.0.1:4200'),
        device: 'Windows-simulator',
        client: MockClient((request) async {
          seen = request;
          return json(200, {
            'data': {
              'createPairing': {'id': 'p1', 'secret': 's1', 'code': '4K7Q'},
            },
          });
        }),
      );
      final ticket = await client.start();
      expect(seen.method, 'POST');
      expect(seen.url.toString(), 'http://127.0.0.1:4200/graphql');
      expect(variablesOf(seen), {
        'input': {'device': 'Windows-simulator'},
      });
      expect((ticket.id, ticket.secret, ticket.code), ('p1', 's1', '4K7Q'));
    });

    test('keeps waiting while nobody gave a key, then gets it', () async {
      var answers = 0;
      final client = clientAnswering((request) {
        expect(variablesOf(request), {'id': 'p1', 'secret': 's1'});
        answers++;
        return json(200, {
          'data': {
            'collectPairing': answers == 1
                ? {'status': 'waiting', 'apiKey': null}
                : {
                    'status': 'delivered',
                    'apiKey': 'rb_abc',
                    'robotName': 'Food Robot 2',
                    'platformUrl': 'http://localhost:4100/graphql',
                    'robotStatus': 'DEFECT',
                    'defect': 'Wielmotor links blokkeert',
                    'defectCode': 'E-STUCK',
                    'lat': 50.8283,
                    'lng': 3.2647,
                  },
          },
        });
      });
      const ticket = PairingTicket(id: 'p1', secret: 's1', code: '4K7Q');
      expect(await client.check(ticket), isNull);
      final got = await client.check(ticket);
      expect(got!.apiKey, 'rb_abc');
      expect(got.robotName, 'Food Robot 2');
      expect(got.platformUrl, 'http://localhost:4100/graphql');
      // The key comes with the state of the robot
      expect(got.isDefective, isTrue);
      expect(got.defect, 'Wielmotor links blokkeert');
      expect(got.defectCode, 'E-STUCK');
      expect(got.lat, 50.8283);
      expect(got.lng, 3.2647);
    });

    test(
      'says when the pairing expired and when the API is not there',
      () async {
        const ticket = PairingTicket(id: 'p1', secret: 's1', code: 'X');
        final gone = clientAnswering(
          (_) => json(200, {
            'errors': [
              {
                'message': 'gone',
                'extensions': {'domainCode': 'pairing_not_found'},
              },
            ],
            'data': null,
          }),
        );
        await expectLater(gone.check(ticket), throwsA(isA<PairingExpired>()));

        final down = PairingClient(
          sellerApi: Uri.parse('http://127.0.0.1:4200'),
          client: MockClient(
            (_) async => throw http.ClientException('refused'),
          ),
        );
        await expectLater(down.start(), throwsA(isA<PairingException>()));
        await expectLater(down.check(ticket), throwsA(isA<PairingException>()));
        await down.cancel(ticket); // never throws

        final notThere = clientAnswering((_) => json(404, {'message': 'x'}));
        await expectLater(notThere.start(), throwsA(isA<PairingException>()));
      },
    );

    test('names the device after the platform it runs on', () {
      expect(defaultDeviceName(), isNotEmpty);
    });
  });

  group('FleetClient', () {
    test('lists the companies with their robots', () async {
      late http.Request seen;
      final client = PairingClient(
        sellerApi: Uri.parse('http://127.0.0.1:4200'),
        client: MockClient((request) async {
          seen = request;
          return json(200, {
            'data': {
              'simulatorFleet': [
                {
                  'id': 'c1',
                  'name': 'Demozaak',
                  'subdomain': 'demo',
                  'robots': [
                    {
                      'id': 'r1',
                      'name': 'Food Robot 1',
                      'serial': 'RBT-000001',
                      'kind': 'FOOD',
                      'online': true,
                      'battery': 80,
                    },
                  ],
                },
                {
                  'id': 'c2',
                  'name': 'Gelato Bar',
                  'subdomain': 'gelato',
                  'robots': [],
                },
              ],
            },
          });
        }),
      );
      final fleet = await client.fleet();
      expect(seen.url.path, '/graphql');
      expect(fleet.map((c) => c.name), ['Demozaak', 'Gelato Bar']);
      expect(fleet.first.robots.single.battery, 80);
      expect(fleet.last.robots, isEmpty);
    });

    test(
      'reads the state of a robot: its defect and where it stands',
      () async {
        final client = PairingClient(
          sellerApi: Uri.parse('http://127.0.0.1:4200'),
          client: MockClient(
            (request) async => json(200, {
              'data': {
                'simulatorFleet': [
                  {
                    'id': 'c1',
                    'name': 'Demozaak',
                    'subdomain': 'demo',
                    'robots': [
                      {
                        'id': 'r1',
                        'name': 'Food Robot 2',
                        'serial': 'RBT-000212',
                        'kind': 'FOOD',
                        'online': true,
                        'battery': 41,
                        'status': 'DEFECT',
                        'openDefectId': 'd1',
                        'defect': 'Wielmotor links blokkeert',
                        'defectCode': 'E-STUCK',
                        'address': 'Locatie A, Kortrijk',
                        'lat': 50.8283,
                        'lng': 3.2647,
                      },
                      {
                        'id': 'r2',
                        'name': 'Demo Food Bot',
                        'serial': 'RBT-000211',
                        'kind': 'FOOD',
                        'online': true,
                        'battery': 87,
                        'status': 'ONLINE',
                      },
                    ],
                  },
                ],
              },
            }),
          ),
        );
        final robots = (await client.fleet()).single.robots;
        expect(robots.first.isDefective, isTrue);
        expect(robots.first.defect, 'Wielmotor links blokkeert');
        expect(robots.first.defectCode, 'E-STUCK');
        expect(robots.first.address, 'Locatie A, Kortrijk');
        expect(robots.first.lat, 50.8283);
        expect(robots.first.lng, 3.2647);
        // A robot without a defect or a place: the simulator starts at the shop
        expect(robots.last.isDefective, isFalse);
        expect(robots.last.defectCode, isNull);
        expect(robots.last.lat, isNull);
      },
    );

    test('connecting gives the new key of the chosen robot', () async {
      late http.Request seen;
      final client = PairingClient(
        sellerApi: Uri.parse('http://127.0.0.1:4200'),
        client: MockClient((request) async {
          seen = request;
          return json(200, {
            'data': {
              'connectSimulatorRobot': {
                'apiKey': 'rb_new',
                'robotName': 'Food Robot 1',
                'platformUrl': 'http://127.0.0.1:4100/graphql',
              },
            },
          });
        }),
      );
      final got = await client.connect(demoCompany.robots.first);
      expect((jsonDecode(seen.body) as Map)['variables'], {'robotId': 'r1'});
      expect(got.apiKey, 'rb_new');
      expect(got.platformUrl, 'http://127.0.0.1:4100/graphql');
    });
  });

  group('RobotPicker', () {
    Future<void> pump(
      WidgetTester tester,
      FakePairingClient client,
      List<FleetRobot?> picks, {
      Locale locale = const Locale('nl'),
    }) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        inApp(
          Scaffold(
            body: RobotPicker(
              sellerApi: Uri.parse('http://seller.test'),
              clientFactory: (_) => client,
              onSelected: picks.add,
            ),
          ),
          locale: locale,
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('choose a company, then one of its robots', (tester) async {
      final client = FakePairingClient()
        ..companies = [demoCompany, gelatoCompany];
      final picks = <FleetRobot?>[];
      await pump(tester, client, picks);

      await tester.tap(find.byKey(const Key('picker-company')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Demozaak').last);
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('picker-robot-c1')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Food Robot 1 · RBT-000001'), findsOneWidget);
      await tester.tap(find.textContaining('Parcel Robot 2').last);
      await tester.pumpAndSettle();
      expect(picks.last?.id, 'r2');
    });

    testWidgets('a defective robot says what the company reports', (
      tester,
    ) async {
      final client = FakePairingClient()
        ..companies = const [
          FleetCompany(
            id: 'c1',
            name: 'Demozaak',
            subdomain: 'demo',
            robots: [
              FleetRobot(
                id: 'r1',
                name: 'Food Robot 2',
                serial: 'RBT-000212',
                kind: 'FOOD',
                // The API answers the name of the GraphQL enum, in capitals
                status: 'DEFECT',
                defect: 'Wielmotor links blokkeert',
              ),
            ],
          ),
        ];
      final picks = <FleetRobot?>[];
      await pump(tester, client, picks);
      await tester.tap(find.byKey(const Key('picker-robot-c1')));
      await tester.pumpAndSettle();
      expect(find.textContaining('RBT-000212 · defect'), findsOneWidget);
      await tester.tap(find.textContaining('RBT-000212 · defect').last);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('picker-defect')), findsOneWidget);
      expect(find.textContaining('Wielmotor links blokkeert'), findsOneWidget);
      expect(picks.last?.isDefective, isTrue);
    });

    testWidgets(
      'a robot that reported its problem itself says it in the language of the app',
      (tester) async {
        final client = FakePairingClient()
          ..companies = const [
            FleetCompany(
              id: 'c1',
              name: 'Demozaak',
              subdomain: 'demo',
              robots: [
                FleetRobot(
                  id: 'r1',
                  name: 'Food Robot 2',
                  serial: 'RBT-000212',
                  kind: 'FOOD',
                  status: 'DEFECT',
                  // What the platform wrote is Dutch; the code is what the app translates
                  defect: 'De robot zit vast',
                  defectCode: 'E-STUCK',
                ),
              ],
            ),
          ];
        await pump(tester, client, [], locale: const Locale('fr'));
        await tester.tap(find.byKey(const Key('picker-robot-c1')));
        await tester.pumpAndSettle();
        await tester.tap(find.textContaining('RBT-000212').last);
        await tester.pumpAndSettle();
        final shown = tester
            .widget<Text>(find.byKey(const Key('picker-defect')))
            .data!;
        expect(shown, contains('Le robot est bloqué'));
        expect(shown, isNot(contains('De robot zit vast')));
      },
    );

    testWidgets('a company without robots says so', (tester) async {
      final client = FakePairingClient()
        ..companies = [demoCompany, gelatoCompany];
      await pump(tester, client, []);
      await tester.tap(find.byKey(const Key('picker-company')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Gelato Bar').last);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('picker-no-robots')), findsOneWidget);
    });

    testWidgets('says so when the seller API cannot be reached', (
      tester,
    ) async {
      final client = _DownClient();
      await pump(tester, client, []);
      expect(find.byKey(const Key('picker-failed')), findsOneWidget);
    });

    testWidgets('the only company with robots is already chosen', (
      tester,
    ) async {
      final client = FakePairingClient()
        ..companies = [gelatoCompany, demoCompany];
      await pump(tester, client, []);
      expect(find.byKey(const Key('picker-robot-c1')), findsOneWidget);
    });
  });

  group('FleetEntry', () {
    test('a robot that the app shows as defective starts defective', () {
      final entry = FleetEntry.platform(
        'Food Robot 2',
        Uri.parse('http://127.0.0.1:4100/graphql'),
        'rb_key',
        // What the seller API sends with the key
        robotStatus: 'DEFECT',
        defect: 'Sensor vast',
        defectCode: 'E-STUCK',
        lat: 50.8283,
        lng: 3.2647,
      );
      expect(entry.simulator.status, RobotStatus.defect);
      expect(entry.simulator.problem, 'Sensor vast');
      expect(entry.simulator.problemCode, 'E-STUCK');
      expect(entry.simulator.position.lat, 50.8283);
      expect(entry.simulator.position.lng, 3.2647);
    });

    test('a healthy robot starts available', () {
      final entry = FleetEntry.platform(
        'Demo Food Bot',
        Uri.parse('http://127.0.0.1:4100/graphql'),
        'rb_key',
        robotStatus: 'ONLINE',
      );
      expect(entry.simulator.status, RobotStatus.available);
      expect(entry.simulator.problem, isNull);
    });
  });

  group('PairingWatcher', () {
    PairingWatcher watcherFor(
      FakePairingClient client, {
      void Function(PairingDelivery)? onDelivery,
    }) => PairingWatcher(
      clientFactory: (_) => client,
      interval: const Duration(milliseconds: 5),
      retry: const Duration(milliseconds: 5),
      onDelivery: onDelivery,
    );

    Future<void> until(bool Function() condition) async {
      for (var i = 0; i < 400 && !condition(); i++) {
        await Future<void>.delayed(const Duration(milliseconds: 5));
      }
      expect(condition(), isTrue, reason: 'it did not happen in time');
    }

    test('waits with a code, reports the key once and stops', () async {
      final got = <PairingDelivery>[];
      final client = FakePairingClient(steps: [null, null, delivery]);
      final watcher = watcherFor(client, onDelivery: got.add);
      addTearDown(watcher.dispose);
      watcher.start(Uri.parse('http://seller.test'));
      await until(() => watcher.state == PairingState.waiting);
      expect(watcher.code, 'AB1XY');
      await until(() => got.isNotEmpty);
      expect(got.single.apiKey, 'rb_secret-key-123');
      await until(() => watcher.state == PairingState.idle);
      final checks = client.checks;
      await Future<void>.delayed(const Duration(milliseconds: 40));
      expect(client.checks, checks, reason: 'it stopped asking');
    });

    test('keeps waiting for the next robot when asked to', () async {
      final got = <PairingDelivery>[];
      final second = PairingDelivery(
        apiKey: 'rb_two',
        robotName: 'Robot 3',
        platformUrl: delivery.platformUrl,
      );
      final client = FakePairingClient(steps: [delivery, null, second]);
      final watcher = watcherFor(client, onDelivery: got.add);
      addTearDown(watcher.dispose);
      watcher.start(Uri.parse('http://seller.test'), keepWaiting: true);
      await until(() => got.length == 2);
      expect(got.map((d) => d.apiKey), ['rb_secret-key-123', 'rb_two']);
      expect(
        client.started,
        greaterThanOrEqualTo(2),
        reason: 'a new pairing after every key',
      );
    });

    test('says it cannot reach the seller API, and tries again', () async {
      final client = FakePairingClient(failStart: true);
      final watcher = watcherFor(client);
      addTearDown(watcher.dispose);
      watcher.start(Uri.parse('http://seller.test'));
      await until(() => watcher.state == PairingState.unreachable);
      expect(watcher.code, isNull);
    });

    test('asks for a new pairing when the old one expired', () async {
      final client = FakePairingClient(steps: [const PairingExpired(), null]);
      final watcher = watcherFor(client);
      addTearDown(watcher.dispose);
      watcher.start(Uri.parse('http://seller.test'));
      await until(() => client.started >= 2);
      expect(watcher.state, PairingState.waiting);
    });

    test('tells the seller API when it stops', () async {
      final client = FakePairingClient();
      final watcher = watcherFor(client);
      watcher.start(Uri.parse('http://seller.test'));
      await until(() => watcher.state == PairingState.waiting);
      watcher.stop();
      expect(client.cancelled, 1);
      expect(watcher.state, PairingState.idle);
      watcher.dispose();
    });
  });

  group('the platform tab', () {
    setUp(() => SharedPreferences.setMockInitialValues({}));

    testWidgets(
      'shows the code while it waits, and fills in the key when the seller gives it',
      (tester) async {
        tester.view.physicalSize = const Size(800, 3000);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final client = FakePairingClient(steps: [null, delivery]);
        await tester.pumpWidget(
          inApp(ConnectScreen(pairingClientFactory: (_) => client)),
        );
        await tester.pump(const Duration(milliseconds: 50));
        await tester.pump(const Duration(milliseconds: 50));
        // The app opens in demo mode now, so the platform tab is one tap away
        await tester.tap(find.text('Platform'));
        await tester.pump(const Duration(milliseconds: 50));
        expect(find.byKey(const Key('pairing')), findsOneWidget);
        expect(find.byKey(const Key('pairing-status')), findsOneWidget);
        expect(
          find.text('Wachten op een robot van de verkopers-PWA…'),
          findsOneWidget,
        );
        expect(find.text('Code: AB1XY'), findsOneWidget);

        // The seller makes a robot: its key and address are in the form, nothing was copied
        await tester.pump(const Duration(seconds: 2));
        await tester.pump(const Duration(seconds: 2));
        expect(
          find.text('Sleutel van Food Robot 2 ontvangen. Tik op Start.'),
          findsOneWidget,
        );
        expect(
          tester
              .widget<TextFormField>(find.byKey(const Key('platform-key')))
              .controller!
              .text,
          'rb_secret-key-123',
        );
        expect(
          tester
              .widget<TextFormField>(find.byKey(const Key('platform-url')))
              .controller!
              .text,
          'http://localhost:4100/graphql',
        );
        expect(
          tester
              .widget<TextFormField>(find.byKey(const Key('robot-name')))
              .controller!
              .text,
          'Food Robot 2',
        );
        expect(client.cancelled, 0);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('starting the whole fleet keeps the state that the app shows', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      // Nobody hands a robot over while the fleet starts: this test is about the state the app shows
      final client = FakePairingClient()
        ..companies = const [
          FleetCompany(
            id: 'c1',
            name: 'Demozaak',
            subdomain: 'demo',
            robots: [
              FleetRobot(
                id: 'r1',
                name: 'Food Robot 2',
                serial: 'RBT-000212',
                kind: 'FOOD',
                // The app shows this robot as broken before the demo even starts
                status: 'DEFECT',
                defect: 'Wielmotor links blokkeert',
              ),
            ],
          ),
        ];
      await tester.pumpWidget(
        inApp(ConnectScreen(pairingClientFactory: (_) => client)),
      );
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(find.text('Platform'));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(find.byKey(const Key('start-fleet')));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      expect(find.text('Defect'), findsOneWidget);
      expect(find.byKey(const Key('problem-from-app')), findsOneWidget);
      expect(find.textContaining('Wielmotor links blokkeert'), findsOneWidget);
      expect(client.connected, ['r1']);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('starting a picked robot only connects that robot', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final client = FakePairingClient()..companies = [demoCompany];
      await tester.pumpWidget(
        inApp(ConnectScreen(pairingClientFactory: (_) => client)),
      );
      await tester.pump();
      await tester.tap(find.text('Platform'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('picker-robot-c1')));
      await tester.pumpAndSettle();
      await tester.tap(find.textContaining('RBT-000002').last);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('start')));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      expect(client.connected, ['r2']);
      expect(find.byType(FleetScreen), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'a partial fleet starts without reconnecting successful robots',
      (tester) async {
        tester.view.physicalSize = const Size(800, 3000);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final client = FakePairingClient()
          ..companies = [demoCompany]
          ..unavailableRobots.add('r2');
        await tester.pumpWidget(
          inApp(ConnectScreen(pairingClientFactory: (_) => client)),
        );
        await tester.pump();
        await tester.tap(find.text('Platform'));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(const Key('start-fleet')));
        await tester.pump();
        await tester.pump(const Duration(seconds: 1));
        expect(client.connected, ['r1', 'r2']);
        expect(find.byType(FleetScreen), findsOneWidget);
        expect(
          find.text('Een deel van de robots kon niet worden verbonden.'),
          findsOneWidget,
        );
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets(
      'says the seller API is not reachable, and the key can still be typed',
      (tester) async {
        tester.view.physicalSize = const Size(800, 3000);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        await tester.pumpWidget(
          inApp(
            ConnectScreen(
              pairingClientFactory: (_) => FakePairingClient(failStart: true),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 50));
        await tester.pump(const Duration(milliseconds: 50));
        // Demo mode is the start; the platform tab is where the seller API is asked for a robot
        await tester.tap(find.text('Platform'));
        await tester.pump(const Duration(milliseconds: 50));
        expect(
          find.text(
            'De verkopers-API is niet bereikbaar. Vul de sleutel zelf in.',
          ),
          findsOneWidget,
        );
        expect(find.byKey(const Key('platform-key')), findsOneWidget);
        await tester.pumpWidget(const SizedBox());
      },
    );

    testWidgets('demo mode does not wait for anything', (tester) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final client = FakePairingClient();
      await tester.pumpWidget(
        inApp(ConnectScreen(pairingClientFactory: (_) => client)),
      );
      await tester.pump(const Duration(milliseconds: 50));
      // The app opens in demo mode: it never asks the seller API for a robot, so there is nothing to cancel either
      expect(find.byKey(const Key('pairing')), findsNothing);
      expect(client.started, 0, reason: 'demo mode waits for nothing');
      expect(client.cancelled, 0);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets(
      'a robot that the seller makes later joins the running fleet by itself',
      (tester) async {
        tester.view.physicalSize = const Size(800, 3000);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.reset);
        final client = FakePairingClient(steps: [null, null, delivery]);
        final first = FleetEntry.demo('Robot #1', DemoKind.food);
        await tester.pumpWidget(
          inApp(
            FleetScreen(
              first: first,
              endpoint: Uri.parse('http://localhost:4100/graphql'),
              sellerApi: Uri.parse('http://seller.test'),
              pairingClientFactory: (_) => client,
            ),
          ),
        );
        // The pairing watcher asks the seller API every 2 seconds: give it a few chances
        for (var i = 0; i < 4; i++) {
          await tester.pump(const Duration(seconds: 2));
        }
        // The joined robot is in the robot dropdown and is the one you see now
        expect(find.byKey(const Key('fleet-robot')), findsOneWidget);
        expect(
          find.text('Food Robot 2 is toegevoegd aan de robots.'),
          findsOneWidget,
        );
        expect(find.text('Food Robot 2'), findsWidgets);
        await tester.pumpWidget(const SizedBox());
        expect(client.cancelled, greaterThanOrEqualTo(1));
      },
    );
  });

  testWidgets(
    'a robot that was replaced is swapped in place, so you look at the new robot',
    (tester) async {
      tester.view.physicalSize = const Size(800, 3000);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final client = FakePairingClient();
      client.replacements['rb_old_key_123456'] = const PairingDelivery(
        apiKey: 'rb_new_key_654321',
        robotName: 'Food Robot 2',
        platformUrl: 'http://127.0.0.1:4100/graphql',
      );
      final api = MockRobotApi(
        profile: DemoKind.food.profile('Food Robot 1'),
        router: footRouter(),
      );
      final first = FleetEntry(
        RobotSimulator(api: api, name: 'Food Robot 1'),
        api,
        companyId: 'c1',
        companyName: 'Demozaak',
        apiKey: 'rb_old_key_123456',
      );
      await tester.pumpWidget(
        inApp(
          FleetScreen(
            first: first,
            endpoint: Uri.parse('http://localhost:4100/graphql'),
            sellerApi: Uri.parse('http://seller.test'),
            pairingClientFactory: (_) => client,
          ),
        ),
      );
      await tester.pump(const Duration(seconds: 3));
      await tester.pump();
      expect(
        find.text('Food Robot 1 is vervangen: je bekijkt nu Food Robot 2.'),
        findsOneWidget,
      );
      await tester.pumpWidget(const SizedBox());
    },
  );
}

class _DownClient extends FakePairingClient {
  @override
  Future<List<FleetCompany>> fleet() async =>
      throw const PairingException('down');
}
