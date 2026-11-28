import 'package:flutter/widgets.dart';

import 'hardware_node.dart';

/// Gives the screens the ESP32 node of the app (null: the app runs without hardware, as in every widget test)
class HardwareScope extends InheritedWidget {
  const HardwareScope({super.key, required this.node, required super.child});

  final HardwareNode? node;

  static HardwareNode? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<HardwareScope>()?.node;

  @override
  bool updateShouldNotify(HardwareScope oldWidget) => node != oldWidget.node;
}
