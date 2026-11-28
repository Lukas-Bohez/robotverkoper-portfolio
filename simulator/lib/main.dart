import 'package:flutter/material.dart';

import 'src/app.dart';
import 'src/hardware/flutter_blue_scanner.dart';
import 'src/hardware/hardware_node.dart';
import 'src/language.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // The language chosen last time, before the first frame (no flash of another language)
  final language = LanguageController();
  await language.load();
  // The ESP32 node next to the computer, when its bridge runs (hardware/README.md), or over Bluetooth from the
  // hardware sheet; else nothing changes
  runApp(
    BotApp(
      language: language,
      hardware: HardwareNode.local(scanner: FlutterBlueScanner()),
    ),
  );
}
