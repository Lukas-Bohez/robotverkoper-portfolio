import '../models/geo.dart';
import '../models/robot.dart';

/// What the robot needs from the platform (contract #9, robot and simulator).
abstract class RobotApi {
  /// mutation reportTelemetry(input: TelemetryInput!)
  Future<void> reportTelemetry(Telemetry telemetry);

  /// query pendingRobotCommands (polling in Demo 1, a subscription in Demo 2)
  Future<List<RobotCommand>> pendingCommands();

  /// mutation reportCondition(input): what the robot knows about itself that the platform cannot see, such as
  /// whether it carries something and the temperature its own sensor measures (the ESP32 node, when there is one).
  /// A platform that does not know it is ignored: nothing breaks.
  Future<void> reportCondition({
    required bool hasCargo,
    double? compartmentTemp,
  }) async {}

  /// mutation reportCondition(input): the problem of the robot is solved (the technician pressed Recovered in the app, or
  /// the button of the ESP32 node). The robot says that its condition is clean again, so the platform and the website of
  /// the seller know: its open defects are closed. A platform that does not know it is ignored.
  Future<void> reportRecovered() async {}

  /// mutation ackRobotCommand(id: ID!)
  Future<void> acknowledge(String commandId);

  /// query myActiveTrip, null when the robot has nothing to do
  Future<Trip?> activeTrip();

  /// The robot is back at its shop and the trip is over (delivered, or given up). A platform works out the next
  /// trip from its own orders and ignores this; the demo API of the app hands out the following demo trip, so a
  /// demo robot keeps working after its first delivery.
  Future<void> tripFinished(String tripId) async {}

  /// query walkingRoute: the way to a place along footpaths, null for a straight line
  Future<List<LatLng>?> routeTo(LatLng from, LatLng to) async => null;

  /// query myRobot: the kind, the compartment and how customers open it
  Future<RobotProfile?> profile() async => null;

  /// mutation unlockWithPin(pin): the customer typed a PIN on the robot.
  /// Throws [RobotApiException] for a wrong PIN.
  Future<void> unlockWithPin(String pin) async =>
      throw const RobotApiException('This platform cannot check a PIN');
}

class RobotApiException implements Exception {
  const RobotApiException(this.message);
  final String message;

  @override
  String toString() => 'RobotApiException: $message';
}
