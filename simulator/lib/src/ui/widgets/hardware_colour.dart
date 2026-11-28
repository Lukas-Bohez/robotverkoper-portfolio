import 'package:flutter/material.dart';

import '../../hardware/hardware_node.dart';

/// The colour of the LED of the node for a state: green is good (at rest, on its way, waiting), red is defect
Color hardwareColour(HardwareState state) => switch (state) {
  HardwareState.ok ||
  HardwareState.charging ||
  HardwareState.busy ||
  HardwareState.waiting => const Color(0xFF22C55E),
  HardwareState.defect || HardwareState.alarm => const Color(0xFFEF4444),
  HardwareState.override => const Color(0xFFD946EF),
  HardwareState.offline => const Color(0xFF06B6D4),
  HardwareState.none => const Color(0xFF94A3B8),
};
