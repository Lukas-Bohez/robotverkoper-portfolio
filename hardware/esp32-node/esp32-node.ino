/*
 * ESP32-node of the delivery robot: shows the state of a robot with an RGB LED and a buzzer, and has a button.
 *
 *   green  = the robot is fine (solid at rest, a short dark flash every second while it drives, blinking slowly while it
 *            waits)       red = defect (the buzzer beeps)       the button solves the defect
 *
 * It also carries a motion sensor (MPU-6050 on a GY-521 module) that measures how the robot is tilted and shaken.
 *
 * The robot simulator (Flutter) tells this node what to show, through the bridge on the computer (hardware/bridge), over
 * the USB cable, or straight from a phone over Bluetooth. The same plain text lines on every road (USB: 115200 baud),
 * see hardware/README.md for every word:
 *
 *   computer -> node   HELLO | STATE <state> | BEEP [n] | MUTE 0|1 | PING | TEST | IMU 0|1 [hz] | ZERO
 *   node -> computer   READY esp32-node 1.1 [imu] [ble|spp] | BUTTON short | BUTTON long | PONG | LOG <text>
 *                      IMU ax ay az gx gy gz temperature tilt     (acceleration in g, rotation in deg/s, tilt from flat)
 *
 * Wiring (the parts of the project: 2x 470 ohm, 1x 1 kohm, RGB LED with common anode, piezo buzzer, push button):
 *
 *   RGB common (longest leg, +) --[470 ohm]-- 5V / VIN        red -> GPIO 25     green -> GPIO 26     blue -> GPIO 27
 *   buzzer + --[1 kohm]-- GPIO 33         buzzer - -- GND
 *   button leg 1 --[470 ohm]-- GPIO 4     button leg 2 -- GND                     (INPUT_PULLUP in the code)
 *   GY-521 (MPU-6050)  VCC -> 3V3   GND -> GND   SDA -> GPIO 21   SCL -> GPIO 22   AD0 -> GND
 *                      XDA, XCL, INT: not connected (XDA and XCL are the second I2C bus of the chip, for an extra sensor
 *                      such as a compass; INT announces a new reading, the code asks by itself)
 *   (on the module the pins are in the order VCC GND SCL SDA XDA XCL AD0 INT: SCL comes BEFORE SDA)
 *
 * Works with the Arduino-ESP32 core 2.x and 3.x (Arduino IDE: board "ESP32 Dev Module", PlatformIO: see platformio.ini).
 */

// The Arduino build puts a prototype of every function above the first function, before the structs below are defined:
// the types that functions take as a parameter have to be announced first.
struct Step;
struct ImuReading;

#include <Arduino.h>

// ---- what is on the board ------------------------------------------------------------------------------------------
// 1 = a GY-521 / MPU-6050 is wired to GPIO 21 and 22. 0 = no motion sensor (the code for it is left out).
#define USE_IMU 1
// Bluetooth: 0 = none. 1 = BLE with the Nordic UART service (a phone talks to the node directly, the Flutter app can
// connect). 2 = classic Bluetooth serial (SPP): Windows, Android and Linux make a serial port of it, and the bridge on
// the computer talks to that port like it does to the USB cable. BLE and classic together do not fit: choose one.
// With Bluetooth on the program is bigger: if the upload says "Sketch too big", choose Tools > Partition Scheme >
// "Huge APP (3MB No OTA/1MB SPIFFS)".
#define BT_MODE 1

#if USE_IMU
#include <Wire.h>
#endif
#if BT_MODE == 1
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#elif BT_MODE == 2
#include <BluetoothSerial.h>
#endif

#ifndef ESP_ARDUINO_VERSION_MAJOR
#define ESP_ARDUINO_VERSION_MAJOR 2
#endif

// ---- pins ----------------------------------------------------------------------------------------------------------
const uint8_t PIN_RED = 25;
const uint8_t PIN_GREEN = 26;
const uint8_t PIN_BLUE = 27;
const uint8_t PIN_BUZZER = 33;
const uint8_t PIN_BUTTON = 4;
const uint8_t PIN_SDA = 21;  // I2C of the motion sensor (the default pins of the ESP32)
const uint8_t PIN_SCL = 22;

// ---- settings ------------------------------------------------------------------------------------------------------
const char* const NAME = "esp32-node";
const char* const VERSION = "1.1";
const unsigned long LINK_LOST_MS = 6000;   // no line from the computer for this long: the white "no link" blink
const unsigned long DEBOUNCE_MS = 25;
const unsigned long LONG_PRESS_MS = 1500;
const uint8_t MAX_DEFECT_ROUNDS = 8;       // a forgotten defect does not beep for ever: a few rounds, then only the LED
const uint8_t MAX_ALARM_ROUNDS = 10;
const uint16_t BUZZER_HZ = 2700;           // the resonance of most small piezo buzzers
// 1 = an ACTIVE buzzer (it makes its own tone when it has power): the pin is just switched on and off.
// 0 = a PASSIVE piezo: the pin gets a square wave of BUZZER_HZ. When unsure, keep 0: an active buzzer also sounds.
#define BUZZER_ACTIVE 0

// ---- the states and what they look like ----------------------------------------------------------------------------
enum State : uint8_t { S_OK, S_CHARGING, S_BUSY, S_WAITING, S_DEFECT, S_ALARM, S_OVERRIDE, S_OFFLINE, S_NONE, S_LINK_LOST, S_COUNT };
enum Rhythm : uint8_t { SOLID, SLOW, FAST, PULSE, OFF };
enum Sound : uint8_t { SILENT, ONCE, DEFECT_SOUND, ALARM_SOUND };

// colour bits: 1 = red, 2 = green, 4 = blue
struct Look {
  const char* name;
  uint8_t colour;
  Rhythm rhythm;
  Sound sound;
};

const Look LOOKS[S_COUNT] = {
    {"ok", 2, SOLID, SILENT},          // green
    {"charging", 2, SLOW, SILENT},     // green, blinking slowly
    {"busy", 2, PULSE, SILENT},        // green with a short dark flash every second: on its way, everything fine
    {"waiting", 2, SLOW, SILENT},      // green, blinking slowly: waiting for the shop or the customer
    {"defect", 1, SOLID, DEFECT_SOUND},// red + beeps
    {"alarm", 1, FAST, ALARM_SOUND},   // red, blinking fast + quick beeps
    {"override", 5, SOLID, ONCE},      // magenta (red + blue)
    {"offline", 6, SLOW, SILENT},      // cyan (green + blue), blinking slowly
    {"none", 0, OFF, SILENT},          // everything off
    {"link", 7, SLOW, SILENT},         // white, blinking slowly: the computer does not answer
};

bool needsTechnician(State state) { return state == S_DEFECT || state == S_ALARM || state == S_OVERRIDE; }

// ---- the buzzer: patterns that play without blocking the loop ------------------------------------------------------
struct Step {
  uint16_t hz;  // 0 = silence
  uint16_t ms;
};

const Step DEFECT_ROUND[] = {{BUZZER_HZ, 200}, {0, 150}, {BUZZER_HZ, 200}, {0, 2450}};
const Step ALARM_ROUND[] = {{BUZZER_HZ, 120}, {0, 80}, {BUZZER_HZ, 120}, {0, 80}, {BUZZER_HZ, 120}, {0, 1480}};
const Step ONCE_STEPS[] = {{BUZZER_HZ, 300}};
const Step CLICK[] = {{BUZZER_HZ, 35}};
const Step LONG_CONFIRM[] = {{BUZZER_HZ, 80}, {0, 70}, {BUZZER_HZ, 80}};
const Step SOLVED[] = {{2000, 90}, {0, 30}, {2800, 140}};
const Step TEST_STEPS[] = {{1500, 120}, {2000, 120}, {2700, 120}};

Step beepBuffer[18];  // BEEP n: n times (150 ms on, 150 ms off)

const Step* playing = nullptr;
uint8_t playingCount = 0;
uint8_t playingIndex = 0;
uint8_t roundsLeft = 0;  // how many times the pattern still repeats after this one
unsigned long stepEndsAt = 0;
bool muted = false;        // silenced for now (by the button); a new state may speak again
bool mutedByUser = false;  // MUTE 1 from the app: stays until MUTE 0

void buzzerTone(uint16_t hz) {
#if BUZZER_ACTIVE
  digitalWrite(PIN_BUZZER, hz > 0 ? HIGH : LOW);
#elif ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWriteTone(PIN_BUZZER, hz);
#else
  ledcWriteTone(0, hz);
#endif
}

void buzzerBegin() {
#if BUZZER_ACTIVE
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
#elif ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_BUZZER, BUZZER_HZ, 8);
  ledcWriteTone(PIN_BUZZER, 0);
#else
  ledcSetup(0, BUZZER_HZ, 8);
  ledcAttachPin(PIN_BUZZER, 0);
  ledcWriteTone(0, 0);
#endif
}

void stopSound() {
  playing = nullptr;
  buzzerTone(0);
}

void playSteps(const Step* steps, uint8_t count, uint8_t repeats) {
  if (muted || mutedByUser) return;
  playing = steps;
  playingCount = count;
  playingIndex = 0;
  roundsLeft = repeats;
  buzzerTone(steps[0].hz);
  stepEndsAt = millis() + steps[0].ms;
}

void updateSound(unsigned long now) {
  if (playing == nullptr || (long)(now - stepEndsAt) < 0) return;
  playingIndex++;
  if (playingIndex >= playingCount) {
    if (roundsLeft == 0) return stopSound();
    roundsLeft--;
    playingIndex = 0;
  }
  buzzerTone(playing[playingIndex].hz);
  stepEndsAt = now + playing[playingIndex].ms;
}

void beepTimes(uint8_t times) {
  if (times < 1) times = 1;
  if (times > 9) times = 9;
  for (uint8_t i = 0; i < times; i++) {
    beepBuffer[i * 2] = {BUZZER_HZ, 150};
    beepBuffer[i * 2 + 1] = {0, 150};
  }
  playSteps(beepBuffer, times * 2, 0);
}

// ---- the LED ---------------------------------------------------------------------------------------------------------
// Common anode: a leg gives light when the pin is LOW. A leg that must be dark is set to INPUT (high impedance):
// a pin that is HIGH is only 3.3 V against the 5 V of the common leg, which would still make a red LED glow a little.
void ledWrite(uint8_t pin, bool on) {
  if (on) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  } else {
    pinMode(pin, INPUT);
  }
}

void showColour(uint8_t colour) {
  ledWrite(PIN_RED, colour & 1);
  ledWrite(PIN_GREEN, colour & 2);
  ledWrite(PIN_BLUE, colour & 4);
}

void updateLed(const Look& look, unsigned long now) {
  bool on = true;
  switch (look.rhythm) {
    case SOLID: on = true; break;
    case SLOW: on = (now / 1000) % 2 == 0; break;
    case FAST: on = (now / 250) % 2 == 0; break;
    case PULSE: on = now % 1000 >= 120; break;  // dark for 0.12 s every second
    case OFF: on = false; break;
  }
  showColour(on ? look.colour : 0);
}

// ---- state --------------------------------------------------------------------------------------------------------------
State hostState = S_NONE;     // what the computer asked for
State shown = S_NONE;          // what is shown now (hostState, or S_LINK_LOST)
unsigned long lastLineAt = 0;
bool heardComputer = false;    // until the first line, READY is repeated, so the bridge finds the node at once

// ---- Bluetooth ------------------------------------------------------------------------------------------------------------
String usbBuffer;   // a line that is still arriving, per road
String btBuffer;

#if BT_MODE == 1
#define NUS_SERVICE "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"
#define NUS_RX "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"  // the phone writes here
#define NUS_TX "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"  // the node notifies here
const uint8_t BLE_CHUNK = 20;                           // what fits in a notification when no bigger MTU is agreed

BLECharacteristic* bleTx = nullptr;
volatile bool bleConnected = false;
// The Bluetooth task puts bytes in this ring, the loop takes them out (one writer, one reader)
volatile char bleRing[256];
volatile uint16_t bleHead = 0;
volatile uint16_t bleTail = 0;

class NodeServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer*) { bleConnected = true; }
  void onDisconnect(BLEServer*) {
    bleConnected = false;
    BLEDevice::startAdvertising();  // the next phone can connect
  }
};

class NodeRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) {
    auto value = characteristic->getValue();
    for (size_t i = 0; i < value.length(); i++) {
      uint16_t next = (bleHead + 1) % sizeof(bleRing);
      if (next == bleTail) break;  // full: drop the rest rather than block
      bleRing[bleHead] = value[i];
      bleHead = next;
    }
  }
};

void bleBegin() {
  char name[24];
  snprintf(name, sizeof(name), "RobotNode-%04X", (uint16_t)(ESP.getEfuseMac() >> 32));
  BLEDevice::init(name);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new NodeServerCallbacks());
  BLEService* service = server->createService(NUS_SERVICE);
  bleTx = service->createCharacteristic(NUS_TX, BLECharacteristic::PROPERTY_NOTIFY);
  bleTx->addDescriptor(new BLE2902());
  BLECharacteristic* rx = service->createCharacteristic(NUS_RX, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rx->setCallbacks(new NodeRxCallbacks());
  service->start();
  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(NUS_SERVICE);
  advertising->setScanResponse(true);
  BLEDevice::startAdvertising();
}

void bleSend(const String& line) {
  if (!bleConnected || bleTx == nullptr) return;
  String text = line + "\n";
  for (size_t at = 0; at < text.length(); at += BLE_CHUNK) {
    size_t size = min((size_t)BLE_CHUNK, text.length() - at);
    bleTx->setValue((uint8_t*)text.c_str() + at, size);
    bleTx->notify();
    delay(2);  // the stack drops notifications that follow too fast
  }
}
#elif BT_MODE == 2
BluetoothSerial serialBt;
#endif

// One line to every road that is open: USB, and Bluetooth when a phone or computer is connected
void emit(const String& line) {
  Serial.println(line);
#if BT_MODE == 1
  bleSend(line);
#elif BT_MODE == 2
  if (serialBt.hasClient()) serialBt.println(line);
#endif
}

void say(const char* word) { emit(String(word)); }

void startSoundFor(State state) {
  switch (LOOKS[state].sound) {
    case DEFECT_SOUND: playSteps(DEFECT_ROUND, 4, MAX_DEFECT_ROUNDS - 1); break;
    case ALARM_SOUND: playSteps(ALARM_ROUND, 6, MAX_ALARM_ROUNDS - 1); break;
    case ONCE: playSteps(ONCE_STEPS, 1, 0); break;
    case SILENT: break;
  }
}

void show(State next) {
  if (next == shown) return;
  State before = shown;
  shown = next;
  muted = false;  // a new state may speak again, also after the button silenced the old one
  stopSound();
  if (next == S_LINK_LOST) return;
  // From a problem to a good state: two rising notes, "solved"
  if (needsTechnician(before) && !needsTechnician(next) && next != S_NONE) playSteps(SOLVED, 3, 0);
  else startSoundFor(next);
}

bool parseState(const String& word, State& out) {
  for (uint8_t i = 0; i < S_LINK_LOST; i++) {
    if (word == LOOKS[i].name) {
      out = (State)i;
      return true;
    }
  }
  return false;
}

// ---- the motion sensor (MPU-6050) -----------------------------------------------------------------------------------------
bool imuPresent = false;  // set when the sensor answers
void ready();
#if USE_IMU
const uint8_t MPU_REG_WHO_AM_I = 0x75;
const uint8_t MPU_REG_PWR_MGMT_1 = 0x6B;
const uint8_t MPU_REG_CONFIG = 0x1A;
const uint8_t MPU_REG_GYRO_CONFIG = 0x1B;
const uint8_t MPU_REG_ACCEL_CONFIG = 0x1C;
const uint8_t MPU_REG_DATA = 0x3B;          // 14 bytes: accel x y z, temperature, gyro x y z (each 16 bit, high byte first)
const float ACCEL_LSB_PER_G = 8192.0f;       // range +-4 g
const float GYRO_LSB_PER_DPS = 65.5f;        // range +-500 degrees a second
const float SHAKE_FILTER = 0.35f;            // how much a new reading counts (a low pass takes out the hum of the buzzer)

uint8_t mpuAddress = 0x68;                   // AD0 to GND. With AD0 to 3V3 the address is 0x69.
bool imuStreaming = true;
unsigned long imuEveryMs = 100;              // 10 readings a second
unsigned long imuLastAt = 0;
unsigned long imuTriedAt = 0;
uint8_t imuErrors = 0;
// Where "flat" is: the direction of gravity when the node lies as it should (ZERO sets it), and the rest value of the gyro
float refX = 0, refY = 0, refZ = 1;
float biasGx = 0, biasGy = 0, biasGz = 0;
float filtered[3] = {0, 0, 1};

bool mpuWrite(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(mpuAddress);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

bool mpuRead(uint8_t reg, uint8_t* buffer, uint8_t size) {
  Wire.beginTransmission(mpuAddress);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  return Wire.requestFrom((int)mpuAddress, (int)size) == size && Wire.readBytes(buffer, size) == size;
}

bool mpuAnswers(uint8_t address) {
  Wire.beginTransmission(address);
  return Wire.endTransmission() == 0;
}

// Wakes the sensor and sets its ranges; false when nothing answers on the I2C wires
bool imuBegin() {
  imuTriedAt = millis();
  if (mpuAnswers(0x68)) mpuAddress = 0x68;
  else if (mpuAnswers(0x69)) mpuAddress = 0x69;
  else return false;
  // A reset first (the chip may still hold what an earlier program set), then out of sleep with the clock taken from the
  // gyro (PLL, as the datasheet advises). With the internal oscillator (0x00) a GY-521 can answer on the wires and still
  // report nothing but zeros.
  mpuWrite(MPU_REG_PWR_MGMT_1, 0x80);
  delay(100);
  bool ok = mpuWrite(MPU_REG_PWR_MGMT_1, 0x01);
  delay(50);
  ok = ok && mpuWrite(MPU_REG_CONFIG, 0x03);       // low pass filter of 44 Hz
  ok = ok && mpuWrite(MPU_REG_GYRO_CONFIG, 0x08);  // +-500 degrees a second
  ok = ok && mpuWrite(MPU_REG_ACCEL_CONFIG, 0x08); // +-4 g
  if (ok) {
    uint8_t who = 0;
    mpuRead(MPU_REG_WHO_AM_I, &who, 1);
    char text[48];
    snprintf(text, sizeof(text), "LOG motion sensor at 0x%02X, WHO_AM_I 0x%02X", mpuAddress, who);
    emit(String(text));
  }
  imuErrors = 0;
  return ok;
}

struct ImuReading {
  float ax, ay, az, gx, gy, gz, temperature;
};

bool imuRead(ImuReading& reading) {
  uint8_t raw[14];
  if (!mpuRead(MPU_REG_DATA, raw, sizeof(raw))) return false;
  // Not called `word`: Arduino.h has a macro word(x) that turns word(2) into the number 2, and every reading came out as ~0
  auto s16 = [&](int at) { return (int16_t)((raw[at] << 8) | raw[at + 1]); };
  reading.ax = s16(0) / ACCEL_LSB_PER_G;
  reading.ay = s16(2) / ACCEL_LSB_PER_G;
  reading.az = s16(4) / ACCEL_LSB_PER_G;
  reading.temperature = s16(6) / 340.0f + 36.53f;
  reading.gx = s16(8) / GYRO_LSB_PER_DPS - biasGx;
  reading.gy = s16(10) / GYRO_LSB_PER_DPS - biasGy;
  reading.gz = s16(12) / GYRO_LSB_PER_DPS - biasGz;
  return true;
}

// The angle between gravity now and gravity when the node lay flat (0 = as it was set, 90 = on its side)
float imuTilt(float x, float y, float z) {
  float a = sqrtf(x * x + y * y + z * z);
  float b = sqrtf(refX * refX + refY * refY + refZ * refZ);
  if (a == 0 || b == 0) return 0;
  float cosine = (x * refX + y * refY + z * refZ) / (a * b);
  if (cosine > 1) cosine = 1;
  if (cosine < -1) cosine = -1;
  return acosf(cosine) * 57.29578f;
}

// "The node lies flat now": remember the direction of gravity and the rest value of the gyro (about a fifth of a second)
void imuZero() {
  if (!imuPresent) return;
  float sx = 0, sy = 0, sz = 0, gx = 0, gy = 0, gz = 0;
  int n = 0;
  biasGx = biasGy = biasGz = 0;
  for (int i = 0; i < 20; i++) {
    ImuReading r;
    if (imuRead(r)) {
      sx += r.ax; sy += r.ay; sz += r.az; gx += r.gx; gy += r.gy; gz += r.gz;
      n++;
    }
    delay(10);
  }
  if (n == 0) return;
  refX = sx / n; refY = sy / n; refZ = sz / n;
  biasGx = gx / n; biasGy = gy / n; biasGz = gz / n;
  emit("LOG zero point set");
}

void imuSetStream(const String& argument) {
  imuStreaming = !argument.startsWith("0");
  int space = argument.indexOf(' ');
  if (space > 0) {
    int hz = argument.substring(space + 1).toInt();
    if (hz >= 1 && hz <= 50) imuEveryMs = 1000 / hz;
  }
}

// Sends a reading at the stream rate. Without a sensor it looks for one every 5 seconds (it may be plugged in later).
void imuUpdate(unsigned long now) {
  if (!imuPresent) {
    if (now - imuTriedAt >= 5000 && imuBegin()) {
      imuPresent = true;
      ready();  // tell the computer that there is a motion sensor now
    }
    return;
  }
  if (!imuStreaming || now - imuLastAt < imuEveryMs) return;
  imuLastAt = now;
  ImuReading r;
  if (!imuRead(r)) {
    if (++imuErrors >= 10) {  // the wires came loose
      imuPresent = false;
      emit("LOG motion sensor lost");
    }
    return;
  }
  imuErrors = 0;
  filtered[0] += SHAKE_FILTER * (r.ax - filtered[0]);
  filtered[1] += SHAKE_FILTER * (r.ay - filtered[1]);
  filtered[2] += SHAKE_FILTER * (r.az - filtered[2]);
  // The tilt comes from the filtered values (a vibrating buzzer must not look like a tilt); the raw values go out as they
  // are, so a shake still shows as a jolt
  char text[96];
  snprintf(text, sizeof(text), "IMU %.2f %.2f %.2f %.0f %.0f %.0f %.1f %.1f", r.ax, r.ay, r.az, r.gx, r.gy, r.gz, r.temperature,
           imuTilt(filtered[0], filtered[1], filtered[2]));
  emit(String(text));
}
#endif

// ---- commands from the computer ---------------------------------------------------------------------------------------------
void ready() {
  String line = String("READY ") + NAME + " " + VERSION;
  if (imuPresent) line += " imu";
#if BT_MODE == 1
  line += " ble";
#elif BT_MODE == 2
  line += " spp";
#endif
  emit(line);
}

void runTest() {
  const uint8_t colours[] = {1, 2, 4, 3, 5, 6, 7, 0};
  for (uint8_t colour : colours) {
    showColour(colour);
    buzzerTone(colour == 0 || mutedByUser ? 0 : 1200 + colour * 200);
    delay(250);
  }
  buzzerTone(0);
  shown = S_COUNT;  // forces the look of the current state to be set again
  show(hostState);
}

void handleLine(String line) {
  line.trim();
  if (line.length() == 0) return;
  lastLineAt = millis();
  heardComputer = true;
  int space = line.indexOf(' ');
  String word = space < 0 ? line : line.substring(0, space);
  String argument = space < 0 ? "" : line.substring(space + 1);
  argument.trim();

  if (word == "HELLO") {
    ready();
  } else if (word == "PING") {
    say("PONG");
  } else if (word == "STATE") {
    State state;
    if (parseState(argument, state)) {
      hostState = state;
      show(state);
    } else {
      emit("LOG unknown state: " + argument);
    }
  } else if (word == "BEEP") {
    beepTimes(argument.toInt());
  } else if (word == "MUTE") {
    mutedByUser = argument == "1";
    if (mutedByUser) stopSound();
  } else if (word == "TEST") {
    runTest();
#if USE_IMU
  } else if (word == "IMU") {
    imuSetStream(argument);
  } else if (word == "ZERO") {
    imuZero();
#endif
  } else {
    emit("LOG unknown command: " + word);
  }
}

// One character of a line from any road; a complete line is handled
void feed(String& buffer, char c) {
  if (c == '\n') {
    handleLine(buffer);
    buffer = "";
  } else if (c != '\r') {
    buffer += c;
    if (buffer.length() > 64) buffer = "";  // garbage: start again
  }
}

void readInput() {
  while (Serial.available() > 0) feed(usbBuffer, (char)Serial.read());
#if BT_MODE == 1
  while (bleTail != bleHead) {
    char c = bleRing[bleTail];
    bleTail = (bleTail + 1) % sizeof(bleRing);
    feed(btBuffer, c);
  }
#elif BT_MODE == 2
  while (serialBt.available() > 0) feed(btBuffer, (char)serialBt.read());
#endif
}

// ---- the button -------------------------------------------------------------------------------------------------------------------
bool buttonDown = false;         // debounced state
bool buttonRaw = false;
unsigned long rawChangedAt = 0;
unsigned long pressedAt = 0;
bool longSent = false;

void updateButton(unsigned long now) {
  bool raw = digitalRead(PIN_BUTTON) == LOW;  // pressed pulls the pin to GND
  if (raw != buttonRaw) {
    buttonRaw = raw;
    rawChangedAt = now;
  }
  if (now - rawChangedAt >= DEBOUNCE_MS && raw != buttonDown) {
    buttonDown = raw;
    if (buttonDown) {
      pressedAt = now;
      longSent = false;
    } else if (!longSent) {
      // A short press: a click, and it silences a beeping defect at once. The computer decides what is solved.
      say("BUTTON short");
      bool silence = needsTechnician(shown);
      stopSound();
      muted = false;  // the click itself may sound
      playSteps(CLICK, 1, 0);
      muted = silence;  // after the click the buzzer stays quiet until the state changes
    }
  }
  if (buttonDown && !longSent && now - pressedAt >= LONG_PRESS_MS) {
    longSent = true;
    say("BUTTON long");
    muted = false;
    playSteps(LONG_CONFIRM, 3, 0);
  }
}

// ---- Arduino -------------------------------------------------------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  buzzerBegin();
#if USE_IMU
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(400000);
  imuPresent = imuBegin();
#endif
#if BT_MODE == 1
  bleBegin();
#elif BT_MODE == 2
  char name[24];
  snprintf(name, sizeof(name), "RobotNode-%04X", (uint16_t)(ESP.getEfuseMac() >> 32));
  serialBt.begin(name);
#endif
  showColour(0);
  // A little self-test at power on, so a wrong wire shows at once: red, green, blue, and a chirp
  const uint8_t colours[] = {1, 2, 4, 0};
  for (uint8_t colour : colours) {
    showColour(colour);
    delay(200);
  }
  buzzerTone(2000);
  delay(80);
  buzzerTone(2800);
  delay(120);
  buzzerTone(0);
  lastLineAt = millis();
  shown = S_COUNT;
  show(S_NONE);
  delay(100);
  ready();
}

unsigned long lastReadyAt = 0;

void loop() {
  unsigned long now = millis();
  readInput();
  updateButton(now);
#if USE_IMU
  imuUpdate(now);
#endif

  // The computer repeats STATE every second. When that stops, the node says so instead of showing an old state.
  bool lost = heardComputer && now - lastLineAt > LINK_LOST_MS;
  if (lost) show(S_LINK_LOST);
  else if (shown == S_LINK_LOST) show(hostState);

  // Until the first line from the computer: say READY every 2 seconds (the bridge may open the port after the boot)
  if (!heardComputer && now - lastReadyAt > 2000) {
    lastReadyAt = now;
    ready();
  }

  updateSound(now);
  updateLed(LOOKS[shown == S_COUNT ? S_NONE : shown], now);
}
