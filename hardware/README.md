# ESP32-node: de robot, voelbaar gemaakt

Een ESP32 met een **RGB-LED**, een **buzzer** en een **knop**, via USB verbonden met de computer waarop de robotsimulator draait. Wat de robot doet, zie je en hoor je op het bord:

| | |
| --- | --- |
| 🟢 **Groen** | de robot is in orde |
| 🔴 **Rood + buzzer** | de robot is **defect**: een technicus moet komen |
| 🔘 **Knop (kort)** | de technicus lost het defect op, de robot rijdt verder |
| 🔘 **Knop (1,5 s ingedrukt)** | meldt een defect, alsof je de robot een schop geeft |

Dit is de optionele uitbreiding **"Interactie met hardware, bv. een ESP32"** uit de [requirements](https://github.com/afsd-mct/26-solution/wiki/Requirements-studenten#extra-features) en de wiki-pagina [ESP32: sensordata versturen](https://github.com/afsd-mct/26-solution/wiki/ESP32-sensordata-versturen). Daar stuurt de ESP32 een sensorwaarde naar de backend. Hier gaat het **twee kanten op**: de robot (de bron van de gegevens) stuurt zijn toestand naar de ESP32, en de knop stuurt een handeling terug die in de hele keten zichtbaar wordt.

## Hoe het samenhangt

```mermaid
flowchart LR
    P["Platform (simulator)"] -- "commando's: STOP, RETURN, RESUME, BEEP" --> R["Robotsimulator (Flutter)"]
    R -- "telemetrie + defecten" --> P
    P -- "defect" --> A["Verkopers-API (GraphQL)"] -- "subscription" --> W["Verkopers-PWA"]
    R -- "toestand van de gekozen robot, 1× per seconde" --> B["Hardware-brug (Node, poort 4310)"]
    B -- "USB, 115200 baud" --> E["ESP32: LED, buzzer, knop"]
    E -- "BUTTON short / long" --> B
    B -- "antwoord op het volgende bericht" --> R
```

Een lange druk op de knop laat de robot vastlopen. Dat gaat als telemetrie naar het platform, wordt een **defect in de verkopers-API** en verschijnt **live in de PWA** (GraphQL-subscription). Een technicus kan het daar oplossen, of met de korte druk op de knop: de LED gaat van rood naar groen.

Zonder ESP32 verandert er niets aan de robotsimulator. De brug tekent dan een **virtuele node** op <http://localhost:4310> (LED, buzzer en een knop die je kunt aanklikken, en schuifjes voor de sensor hieronder), zodat je de hele keten overal kunt tonen en testen.

Twee uitbreidingen, allebei optioneel:

- Een **bewegingssensor (MPU-6050)** op de node. Je kantelt of schudt de node en de robot loopt echt vast of slaat alarm, in plaats van dat je op een scenarioknop drukt. De app toont wat de sensor meet. Zie [De bewegingssensor](#de-bewegingssensor-mpu-6050).
- **Bluetooth**. De app zoekt de node zelf en praat zonder kabel en zonder brug met hem. Zo bereikt een gsm de node. Zie [Bluetooth](#bluetooth).

## Onderdelen en bedrading

2× 470 Ω, 1× 1 kΩ, 1 RGB-LED met gemeenschappelijke **plus** (common anode), 1 piëzo-buzzer, 1 drukknop, een ESP32-bordje met USB.

| Van | Naar | Via |
| --- | --- | --- |
| RGB common (langste poot, +) | **5V / VIN** | **470 Ω** |
| RGB rood (R) | **GPIO 25** | direct |
| RGB groen (G) | **GPIO 26** | direct |
| RGB blauw (B) | **GPIO 27** | direct |
| Buzzer + | **GPIO 33** | **1 kΩ** |
| Buzzer − | **GND** | – |
| Knop, poot 1 | **GPIO 4** | **470 Ω** |
| Knop, poot 2 | **GND** | – |

```
                        ESP32
                  ┌───────────────┐
   470 Ω          │            VIN│────────────┐
 ┌──/\/\/──────── │  (5 V via USB)│            │
 │                │               │         ┌──┴──┐ RGB-LED, common anode
 │   LED R ───────│GPIO 25        │         │  +  │ (langste poot = plus)
 │   LED G ───────│GPIO 26        │         └─┬─┬─┘
 │   LED B ───────│GPIO 27        │           │ │ R, G, B
 │                │               │
 │   buzzer + ──/\/\/── GPIO 33   │      1 kΩ tussen GPIO 33 en de +
 │   buzzer − ────────│GND        │
 │                │               │
 │   knop ──/\/\/─────│GPIO 4     │      470 Ω tussen GPIO 4 en de knop
 │   knop ────────────│GND        │
 └─ naar common (+)   └───────────────┘
```

Waarom het zo werkt:

- **Common anode**: de plus van de LED hangt aan 5 V, een kleur brandt als de GPIO **laag** is. De firmware zet een poot die donker moet blijven op *invoer* (hoge impedantie) in plaats van hoog: een pin die hoog is, geeft maar 3,3 V tegenover de 5 V van de common, en dan gloeit een rode LED nog een beetje.
- **De 470 Ω op de common** houdt de stroom per kleur rond 4 tot 6 mA. Geel (rood + groen) deelt die ene weerstand, en is daardoor iets zwakker. Dat is normaal.
- **De knop** trekt de pin naar GND. De pin heeft de interne pull-up (`INPUT_PULLUP`); de 470 Ω ertussen beschermt de pin en verandert niets aan de werking.
- **De buzzer met 1 kΩ** is zacht. Wie het harder wil, vervangt de 1 kΩ door 220 Ω. Een *actieve* buzzer (met ingebouwde oscillator) zet je in de firmware aan met `#define BUZZER_ACTIVE 1`; de standaard (`0`) geeft een blokgolf van 2700 Hz, wat bij een passieve piëzo werkt en bij een actieve meestal ook.

### De bewegingssensor (optioneel)

Een **GY-521**-bordje met een **MPU-6050** (versnellingsmeter en gyroscoop in één chip). Hij praat via I²C, met de standaardpinnen van de ESP32:

Alle acht pinnen van het bordje, in de volgorde waarin ze erop staan (van links naar rechts, met de pinnen naar je toe):

| # | Pin (GY-521) | Naar | Waarvoor |
| --- | --- | --- | --- |
| 1 | **VCC** | **3V3** (niet 5V) | voeding |
| 2 | **GND** | **GND** | massa |
| 3 | **SCL** | **GPIO 22** | I²C-klok |
| 4 | **SDA** | **GPIO 21** | I²C-data |
| 5 | **XDA** | *niet aansluiten* | de tweede I²C-bus van de chip (data), voor een extra sensor zoals een kompas. Wij hebben er geen: laat hem los |
| 6 | **XCL** | *niet aansluiten* | dezelfde tweede bus (klok). Ook los laten |
| 7 | **AD0** | **GND** | kiest het adres: aan GND is het `0x68`, aan 3V3 `0x69` (de firmware probeert beide) |
| 8 | **INT** | *niet aansluiten* | meldt "er is een nieuwe meting"; de firmware vraagt zelf, dus niet nodig |

```
      VCC   GND   SCL   SDA   XDA   XCL   AD0   INT
       │     │     │     │     ×     ×     │     ×      × = niet aansluiten
       │     │     │     │                 │
       │     │     │     └── GPIO 21 (SDA) │
       │     │     └── GPIO 22 (SCL)       │
       │     └─────────────────────────────┴── GND
       └────────────────────────────────────── 3V3
```

Let op de volgorde van de pinnen op het bordje: **VCC GND SCL SDA XDA XCL AD0 INT**. SCL staat dus *voor* SDA, en dat wordt vaak omgewisseld. XDA en XCL staan er direct achter: raak die niet aan, ook niet per ongeluk met een draad die er naast zit. Leg de node **plat**, met de sensor naar boven: dan wijst z omhoog en leest de sensor ongeveer `+1 g`. Ligt hij anders, gebruik dan **Nulpunt instellen** (zie hieronder).

Heb je geen sensor, zet dan `#define USE_IMU 0` bovenaan de firmware: de code ervoor valt weg en niets anders verandert.

## De firmware op de ESP32 zetten

Controleer de build vanuit de hoofdmap met `npm run check -- --only=firmware`. De Windows-launcher probeert bij zijn start dezelfde upload als `npm run flash`. Ontbreekt het USB-bord of lukt de upload niet, dan start de demo verder. Sluit de seriële monitor en stop de hardwarebrug voordat je opnieuw flasht. Sluit het bord via USB aan, kies zo nodig de juiste poort met `ESP32_PORT`, houd **BOOT** ingedrukt bij *Connecting…* en laat los zodra de upload begint. Herstart de demo en controleer `READY esp32-node` en `PONG` op 115200 baud. Controleer daarna een defectmelding en de herstelde toestand in de robot-app en PWA.

Eenmalig. De firmware is [`esp32-node/esp32-node.ino`](esp32-node/esp32-node.ino) (versie 1.1: met bewegingssensor en Bluetooth). Bovenaan staan twee schakelaars:

| Schakelaar | Standaard | Wat |
| --- | --- | --- |
| `USE_IMU` | `1` | `1`: een MPU-6050 hangt aan GPIO 21 en 22. `0`: geen sensor |
| `BT_MODE` | `1` | `0`: geen Bluetooth. `1`: Bluetooth Low Energy, de app verbindt zelf (aan te raden). `2`: klassiek Bluetooth-serieel (SPP). Het ene of het andere past niet samen in het geheugen |

> **Getest op een echt bord (ESP32-D0WD-V3, 4 MB).** De firmware compileert met PlatformIO (Arduino-ESP32 3.3.12; 1,27 MB van de 3 MB van de partitie *Huge APP*), staat erop, en antwoordt over USB (`READY esp32-node 1.1 ble`, `PONG`) en over Bluetooth: de app zoekt de node zelf, verbindt en draait rondes (`simulator/tool/ble_probe.dart`, met de radio van Windows). De brug zet de toestand `defect` door naar het bord. **Nog niet gezien of gehoord:** de kleuren van de LED, de buzzer, de knop en de bewegingssensor (die hing er bij de test niet aan: zonder sensor staat er geen `imu` achter `READY`). Probeer `TEST`, `IMU 1 10` en `ZERO` in de Serial Monitor. Zegt de Arduino IDE bij het uploaden **Sketch too big**, kies dan *Tools → Partition Scheme → Huge APP (3MB No OTA/1MB SPIFFS)*: Bluetooth maakt het programma groter.

**Met PlatformIO** (VS Code), zonder de Arduino IDE: `hardware/platformio.ini` staat klaar (bord `esp32dev`, de juiste partitie). Stop eerst de brug (die houdt de COM-poort vast), dan:

```bash
pio run -d hardware -t upload --upload-port COM3
pio device monitor -d hardware
```

De projectconfiguratie gebruikt Espressif 32 6.13.0 met de Arduino 2.x-BLE-bibliotheek. Die build genereerde op Windows een firmwarebestand van ongeveer 1,16 MB. Geeft de compiler op Windows `CreateProcess: No such file or directory` terwijl hij geïnstalleerd is, gebruik dan een kort pad voor `PLATFORMIO_CORE_DIR`. De include-paden van de ESP32-bibliotheken tellen mee voor de Windows-limiet op de commandolengte.

1. Installeer de **USB-driver** van je bordje als Windows het niet als poort (COMx) ziet: CP210x (Silicon Labs) of CH340.
2. Arduino IDE → *Boards Manager* → installeer **esp32 by Espressif Systems** (werkt met kern 2.x en 3.x).
3. Kies het bord **ESP32 Dev Module** en de poort (`Tools → Port`).
4. Open `esp32-node.ino` en klik op *Upload*. Houd bij sommige borden de **BOOT**-knop ingedrukt tot het uploaden begint.
5. Open de *Serial Monitor* (115200 baud, regeleinde "Newline"). Je ziet `READY esp32-node 1.1 imu ble` (zonder `imu` als de sensor niet antwoordt, en `ble` of `spp` naar gelang `BT_MODE`). Typ `TEST`: de LED loopt door alle kleuren en de buzzer piept drie keer. Zo zie je meteen of een draad verkeerd zit. Bij het opstarten doet het bord ook een korte zelftest (rood, groen, blauw, een piepje).

**Sluit de Serial Monitor daarna weer**: een poort kan maar één programma tegelijk hebben, en de brug heeft hem nodig.

## Starten

```bash
cd Lukas
npm run dev          # start alles, ook de hardware-brug (HARDWARE=off laat de brug weg)
# of alleen de brug:
npm run hardware
npm run hardware -- --port=COM3       # een bepaalde poort (Linux: /dev/ttyUSB0)
npm run hardware -- --virtual         # nooit een poort aanraken: alleen de virtuele node
npm run hardware:ports                # welke seriële poorten ziet de computer?
```

De brug zoekt zelf de ESP32 (een poort met "CP210x", "CH340" of "USB-SERIAL" in de naam; Bluetooth-poorten slaat hij over). Trek je de kabel eruit, dan zoekt hij opnieuw; steek je hem erin terwijl de virtuele node draait, dan schakelt hij vanzelf over. Open <http://localhost:4310> om te zien wat de brug denkt: verbonden of niet, de toestand, de laatste knopdrukken.

De Flutter-app vindt de brug **vanzelf** op `http://127.0.0.1:4310`. Waar hij staat is in te stellen bij het bouwen, bijvoorbeeld voor een gsm die de brug op de laptop gebruikt (start de brug dan met `BIND_HOST=0.0.0.0`):

```bash
flutter run --dart-define=HARDWARE_BRIDGE=http://192.168.0.12:4310
flutter run --dart-define=HARDWARE_BRIDGE=off      # geen hardware
```

Zodra de brug antwoordt, verschijnt bovenaan het robotscherm een label **ESP32 verbonden** (of **Virtuele ESP32**) met een bolletje in de kleur van de LED. De ESP32 toont de robot die je in de app hebt gekozen; kies je een andere, dan volgt de LED.

## Wat de ESP32 laat zien

| Toestand | Wanneer (status van de robot) | LED | Buzzer |
| --- | --- | --- | --- |
| `ok` | beschikbaar | groen | – |
| `charging` | aan het opladen | groen, knippert traag | – |
| `busy` | onderweg naar de zaak, de klant of terug | groen, met elke seconde een heel kort donker flitsje | – |
| `waiting` | bij de zaak of de klant, wacht op iemand | groen, knippert traag | – |
| `defect` | vastgelopen of defect | **rood** | twee piepjes, pauze, 8 rondes |
| `alarm` | geschud of de bestelling is weggenomen | rood, knippert snel | drie snelle piepjes, 10 rondes |
| `override` | handmatig gestopt door een technicus | paars | één piep |
| `offline` | niet verbonden met het platform | cyaan, knippert traag | – |
| `none` | geen robot gekozen, of de app is dicht | uit | – |
| *geen contact* | de brug of de app antwoordt 6 s niet meer | wit, knippert traag | – |

**Groen is goed, rood is een probleem.** Elke toestand waarin de robot in orde is (rust, onderweg, wachtend, opladend) is groen; alleen een defect of een alarm is rood, en alleen die twee laten de buzzer piepen. De toestanden onderscheiden zich door het ritme: stil groen is rust, groen met een kort donker flitsje is onderweg, groen dat traag knippert is wachten of opladen. (Eerder was onderweg blauw en wachten geel: in de demo staat een robot bijna altijd in een van die twee, dus de LED leek nooit groen te worden, en geel zag er rood uit.) De **buzzer dempen** kan met de knop met het luidsprekertje bovenaan het robotscherm: de buzzer blijft dan stil, ook bij een nieuw defect, tot je hem weer aanzet (`MUTE 1` en `MUTE 0`; de brug zegt het opnieuw tegen een bordje dat herstart).

De buzzer piept **een beperkt aantal rondes**, zodat een vergeten defect een klas niet gek maakt. De LED blijft rood tot het opgelost is. Een korte druk op de knop zet de buzzer meteen uit. Het platform kan ook `BEEP` sturen (de robot terugvinden): dan piept de ESP32 mee.

## De knop

- **Kort**: de technicus heeft het opgelost. Is de robot defect, vastgelopen, in alarm of handmatig gestopt, dan gaat hij verder (hetzelfde als de knop *Hersteld* in de app, het logboek van de robot noteert `ESP32-knop: kort ingedrukt`). De robot meldt dan aan het platform dat hij weer in orde is: de verkopers-API sluit **alle open defecten van die robot** (binnen enkele seconden) en de PWA toont dat vanzelf. Twee stijgende tonen bevestigen het en de LED wordt groen. Is er niets mis, dan klikt de buzzer alleen.
- **Lang (1,5 s)**: meldt een defect. De robot loopt vast, zoals met de scenarioknop *Vastgelopen*. Het platform ziet de gebeurtenis, de verkopers-API maakt er een defect van en de PWA toont het meteen.

## De bewegingssensor (MPU-6050)

De sensor meet hoe de node ligt en beweegt: de **versnelling** (in g, de zwaartekracht meegerekend, plat liggen is `0 0 1`), de **rotatie** (graden per seconde), de **temperatuur** van de chip en de **kanteling** (graden van plat, `0` is plat, `90` ligt op zijn kant). De node stuurt tien keer per seconde een regel `IMU`; de kanteling rekent hij uit de gefilterde waarden, zodat een trillende buzzer niet als kantelen telt.

**In de app.** De waarden staan altijd in beeld, in de strook **Bewegingssensor (MPU-6050)** onder de keuze van de robot (versnelling, rotatie, temperatuur, kanteling met een balk). Zolang de node een sensor heeft vraagt de app vier keer per seconde, zodat de getallen meebewegen. Tik op de strook, of op het label **ESP32 verbonden** bovenaan, voor het blad. Het toont:

- de waarden van de sensor, en een balk voor de kanteling die rood wordt vanaf 50°;
- een schakelaar **De sensor stuurt de robot**, die *standaard aan staat*. Staat hij aan, dan geldt voor de robot die je op de node ziet hetzelfde als voor de sensoren van een gsm: een node die langer dan 0,6 s meer dan **50° kantelt** laat de robot vastlopen (defect), en een **schok** van meer dan 12 m/s² (1,2 g) boven of onder de zwaartekracht zet het alarm af. Twee dingen komen erbij, omdat de sensor ze meet: **snel draaien** (meer dan 150° per seconde, om welke as ook) en **aanraken**: een hand op de chip warmt hem op, en een stijging van 1,5 °C binnen een halve minuut is een aanraking. Beide zetten het alarm af, en de strook zegt wat de laatste melding was (gekanteld, schok, snel gedraaid of aangeraakt). Een langzaam opwarmende kamer haalt die 1,5 °C niet. De eerste meting nadat de node verbindt, en elke keer dat je de schakelaar aanzet, is **vlak** (`ZERO`): een node die op zijn kant ligt laat de robot dus niet meteen vastlopen, maar kantelen vanaf daar wel. Na een schok wacht de detector 3 s voor een volgende. Hersteld is hij pas onder 30° kanteling, dus een node die blijft hellen veroorzaakt niet telkens een nieuw defect;
- een knop **Nulpunt instellen**: leg de node plat neer en tik. De node onthoudt dan de richting van de zwaartekracht en de ruststand van de gyroscoop (`ZERO`, ongeveer 0,2 s), en meet de kanteling vanaf daar. Doe dit als de node niet vlak ligt of als hij op nul 1° of 2° aanwijst.

De app vraagt de toestand vier keer per seconde zolang de node een sensor heeft (anders eenmaal per seconde), de sensor meet tien keer per seconde. Een schok tussen twee vragen zou dus gemist worden. Daarom houdt de brug (en bij Bluetooth de app zelf) de **hardste schok sinds de vorige vraag** bij (`jolt`, in g weg van 1 g) en geeft die mee. Een kanteling wordt met de leesbeurt van elke seconde gezien, dus het robotscherm reageert op een kanteling na ongeveer een halve seconde tot 1 seconde (de kanteling moet ook 0,6 s aanhouden).

**Zonder sensor** teken je hem op de webpagina van de brug (<http://localhost:4310>): de **virtuele node** heeft schuifjes voor rollen, hellen en schudden, en dezelfde regels als de echte node.

## Bluetooth

Met Bluetooth praat de app rechtstreeks met de node, zonder USB-kabel en zonder brug. Dat is de weg voor een **gsm**, die geen brug op zijn eigen toestel heeft. Zet in de firmware `BT_MODE 1` (de standaard). De node adverteert dan als **`RobotNode-XXXX`** (vier hexcijfers van zijn adres) met de **Nordic UART Service**, een serieel kanaal over Bluetooth Low Energy:

| | UUID |
| --- | --- |
| Service | `6E400001-B5A3-F393-E0A9-E50E24DCCA9E` |
| De app schrijft hier (RX van de node) | `6E400002-…` |
| De node meldt hier (TX, notificaties) | `6E400003-…` |

Het zijn **dezelfde tekstregels** als over USB (zie het protocol hieronder), in stukjes van hoogstens 20 bytes: de app knipt een regel zelf op en plakt de stukjes van de node weer aan elkaar (`LineAssembler`, `bluetoothChunks`).

**Verbinden in de app:**

Je kiest niets uit een lijst: de app zoekt en verbindt **zelf**.

1. Zet de node aan en start de app. Zit de node niet op de kabel van een brug (of draait alleen de virtuele node van de brug), dan zoekt de app meteen naar Bluetooth-apparaten die zich als `RobotNode-XXXX` melden of de serial-service van de node adverteren. Alle andere apparaten in de buurt (koptelefoons, horloges, tv's) worden genegeerd, ook als de telefoon of Windows ze wel doorgeeft.
2. Hoort de app er meer dan één, dan neemt ze de node waaraan ze het laatst verbonden was, anders die met het sterkste signaal. Het label bovenaan het robotscherm zegt eerst **ESP32 zoeken…** en dan **ESP32 verbonden (Bluetooth)**; het blad toont de sensor.
3. Vindt de app niets, dan zoekt ze om de 20 seconden opnieuw; valt de verbinding weg, dan zoekt ze meteen opnieuw. Het blad (tik op het label) zegt wat er speelt: zoeken, verbinden, niet gevonden, Bluetooth uit of niet toegestaan. **Opnieuw zoeken** doet het op bevel.
4. **Bluetooth verbreken en terug naar de brug** gaat terug naar USB. De app blijft dan van Bluetooth af tot je op **Opnieuw zoeken** tikt.

Zit er wel een echte node op de kabel van de brug, dan blijft de app daarbij en zoekt ze geen Bluetooth: de kabel is de betere weg.

Wat de brug doet (HELLO zeggen, de toestand elke seconde herhalen als hartslag, de knop en de sensor verzamelen), doet de app bij Bluetooth zelf (`BluetoothHardwareLink`). Valt de verbinding weg (de node te ver weg of zonder stroom), dan neemt de brug het weer over en meldt het blad het. Een apparaat dat geen node is, antwoordt niet op `HELLO` en wordt na 5 s losgelaten met een uitleg.

| Platform | Bluetooth |
| --- | --- |
| **Android** | ✅ Android 12 en hoger vragen "Apparaten in de buurt" (scannen en verbinden, zonder locatie). Android 11 en lager vragen de oude Bluetooth-rechten en locatie. Staat in `AndroidManifest.xml` |
| **Windows** | ✅ Met een Bluetooth-adapter. Het pakket (`flutter_blue_plus_winrt`) bouwt mee |
| **macOS** | 🟡 Rechten (`Info.plist`, `*.entitlements`) staan klaar, nog niet op een Mac gebouwd |
| **Web** | 🟡 Bouwt, maar de browser vraagt eerst zelf een apparaat; niet geprobeerd |
| **iOS** | ❌ Er is geen iOS-app |

> **Geprobeerd met een echte ESP32 op Windows.** `simulator/tool/ble_probe.dart` gebruikt dezelfde code als de app met de radio van de computer: het hoorde precies één node (andere apparaten komen er niet door), verbond (`RobotNode-1C2D`) en kreeg vier rondes antwoord (`flutter run -d windows -t tool/ble_probe.dart` in `simulator/` doet het opnieuw, handig als de app "Geen node gevonden" zegt). Android is niet geprobeerd. De rest is getest met een nep-node (de regels, het opknippen, het wisselen tussen USB en Bluetooth, het wegvallen, de schermen, de keuze van de node en wanneer de app zoekt). De licentie van het pakket (`flutter_blue_plus`) staat gratis gebruik toe voor onderwijs en niet-commercieel werk (`License.nonprofit`); voor een commercieel product is een licentie nodig.

`BT_MODE 2` (klassiek Bluetooth-serieel, SPP) maakt van de node een COM-poort op Windows of Linux. De brug slaat Bluetooth-poorten bij het zoeken over (openen kan lang blijven hangen), dus geef de poort zelf op: `npm run hardware -- --port=COM7`. Dat is niet geprobeerd.

## Het protocol

Tekstregels over USB (115200 baud, 8N1) of over Bluetooth, elke regel eindigt op `\n`. Je kunt het met de hand proberen in de Serial Monitor. Het staat in code in [`bridge/src/protocol.ts`](bridge/src/protocol.ts), in de firmware en in de app (`simulator/lib/src/hardware/node_protocol.dart`); `test/node_protocol_test.dart` leest de woorden van de brug en bewaakt dat de Flutter-app dezelfde gebruikt.

| Richting | Regel | Betekenis |
| --- | --- | --- |
| computer → node | `HELLO` | ben je er? (antwoord: `READY`) |
| | `STATE <toestand>` | toon deze toestand; wordt **elke seconde herhaald**, dat is ook de hartslag |
| | `BEEP [n]` | piep n keer (1 tot 9) |
| | `MUTE 0\|1` | buzzer uit of weer toegestaan |
| | `PING` | antwoord `PONG` |
| | `TEST` | LED en buzzer testen (voor de bedrading) |
| | `IMU 0\|1 [hz]` | de stroom van de bewegingssensor uit of aan, `hz` metingen per seconde (1 tot 50, standaard 10) |
| | `ZERO` | de node ligt nu plat: onthoud dat als nulpunt van de sensor |
| node → computer | `READY esp32-node 1.1 [imu] [ble\|spp]` | de node is klaar (bij het opstarten, tot hij iets hoort, en na `HELLO`); wat erachter staat is wat hij kan |
| | `IMU ax ay az gx gy gz t tilt` | een meting: versnelling in g, rotatie in °/s, temperatuur in °C, kanteling in graden van plat |
| | `BUTTON short` / `BUTTON long` | de knop |
| | `LOG <tekst>` | alles wat de node kwijt wil |

De **hartslag** is belangrijk: ziet de node 6 seconden geen regel, dan knippert hij wit ("geen contact") in plaats van een oude toestand te blijven tonen, en de buzzer zwijgt. Een `IMU`-regel met een ander aantal getallen dan acht (een halve regel van een kabel die eruit werd getrokken) telt niet als meting.

De brug (`bridge/`) praat HTTP met de robotsimulator:

| | |
| --- | --- |
| `POST /state` `{robot, state}` | de robotsimulator toont deze robot in deze toestand (1× per seconde, direct bij een wijziging). Het antwoord bevat de knopdrukken sinds de vorige keer (elke druk één keer), wat de node kan (`capabilities`), de laatste meting van de sensor (`imu`, leeg als die ouder is dan 3 s) en `jolt`, de hardste schok sinds de vorige keer |
| `POST /beep` `{count}` | laat de node piepen |
| `POST /press` `{kind}` | drukt op de knop van de **virtuele** node |
| `POST /zero` | de node ligt nu plat: nulpunt van de sensor |
| `POST /imu` `{on, hz}` | zet de stroom van de sensor uit of aan |
| `POST /tilt` `{roll, pitch, shake}` | kantelt en schudt de sensor van de **virtuele** node (de webpagina doet dit) |
| `GET /status`, `GET /events` | de toestand als JSON, of live (server-sent events) |
| `GET /` | de webpagina met de node getekend |

Zonder pakketten: op Windows praat de brug met de COM-poort via de .NET-klasse `SerialPort` (een klein PowerShell-script, [`bridge/src/serial.ps1`](bridge/src/serial.ps1)), op Linux en macOS met `stty`. DTR en RTS blijven uit, zodat het openen van de poort de ESP32 niet herstart.

## Controleren

```bash
cd Lukas
npm run check:quick                          # type-check, lint en unit-tests, ook die van de brug
npm test --prefix hardware/bridge            # alleen de brug: 79 tests
cd simulator && flutter test test/hardware_test.dart test/node_protocol_test.dart test/bluetooth_test.dart test/hardware_sheet_test.dart test/imu_strip_test.dart test/sensor_alarms_test.dart   # de Flutter-kant: 177 tests
```

Getest zonder hardware:

- **De brug** (79 tests; nieuw: de kleuren, de buzzer dempen, en het vinden van de poort om te flashen): het protocol en de woorden, de virtuele node (die hetzelfde antwoordt als de firmware, ook met haar sensor), het zoeken en weer verbinden van de brug (kabel eruit, kabel erin, poort bezet, geen antwoord), de meting van de sensor en de hardste schok tussen twee vragen, en de HTTP-kant (ook CORS voor de webversie van de app).
- **De app, de weg via de brug** (`hardware_test.dart`, 28): het volgen van de gekozen robot, de knop (kort en lang), het piepen bij `BEEP`, een brug die er niet is, en het label op het scherm.
- **De app, het protocol** (`node_protocol_test.dart`, 19): elke regel van de node en alle beschadigde varianten, het aan elkaar plakken en opknippen van regels, en dat de woorden en toestanden dezelfde zijn als in `bridge/src/protocol.ts` (de test leest dat bestand).
- **De app, Bluetooth en de sensor** (`bluetooth_test.dart`, 68): het zelf zoeken en verbinden (de sterkste node, de vorige node, niets gevonden, Bluetooth uit, een scan of verbinding die mislukt, een apparaat dat geen node is, niet tegelijk twee keer zoeken, niet zoeken als de kabel de node heeft, opnieuw verbinden na wegvallen, en dat andere apparaten niet voor een node worden aangezien), de verbinding met een nep-node (HELLO en READY, een apparaat dat geen node is, de hartslag, knop, sensor, schok, een verouderde meting, een wegvallende verbinding en een falende schrijfbeurt), het wisselen tussen brug en Bluetooth, terugvallen op de brug, en de sensor die de robot kantelt en schudt (nooit zonder schakelaar, een korte wiebel is geen kanteling, een schok binnen de wachttijd telt niet).
- **De app, de schermen** (`hardware_sheet_test.dart`, 20): de waarden van de sensor, de balk, de schakelaar, het nulpunt, de vier talen, de knop ESP32 koppelen en het blad dat zelf verbindt (zonder lijst), en meldt: zoeken, niets gevonden, Bluetooth uit, mislukt, verbroken en wegvallen.

**Niet in de automatische tests:**

- de **firmware** zelf. Ze compileert en draait op een bord (zie hierboven), maar er is geen test die ze in een lus bewaakt. Typ `TEST` en `IMU 1 10` in de Serial Monitor, en trek de kabel eruit om het witte knipperen te zien;
- de echte **LED, buzzer, knop en sensor**;
- het **zoeken en verbinden over Bluetooth** (`flutter_blue_scanner.dart`, het enige bestand dat het Bluetooth-pakket aanraakt) zit niet in de tests; het is met de hand geprobeerd op Windows met `tool/ble_probe.dart`. De web-build met het pakket slaagt en de Android- en macOS-rechten staan klaar, maar die zijn niet met een echte ESP32 geprobeerd.

## Problemen

| Je ziet | Dan |
| --- | --- |
| `Geen ESP32 gevonden`, maar hij is verbonden | Windows toont hem niet als COM-poort: installeer de CP210x- of CH340-driver. `npm run hardware:ports` laat zien wat de computer ziet |
| `De ESP32-poort kon niet worden geopend` | De Serial Monitor van de Arduino IDE (of een ander programma) heeft de poort. Sluit die |
| De Arduino IDE kan niet uploaden (*Access denied*, *port busy*, *Failed to connect*) | De brug houdt de poort vast, ook als de demo (`npm run dev`) draait. Stop de brug (of de hele demo), upload, en start daarna opnieuw. Blijft het mislopen: houd **BOOT** ingedrukt zodra de IDE *Connecting…* zegt |
| Het bordje stuurt na het uploaden nog steeds regels als `wifi weg` of `health: -1` | Het oude programma staat er nog op: de upload is niet gelukt. In de Serial Monitor (115200) moet na `HELLO` het woord `READY esp32-node …` komen |
| `De ESP32 antwoordt niet` | Staat de firmware erop? Is het de goede poort (`--port=COM3`)? Druk op de EN-knop van het bordje |
| De LED is nooit groen | Zet de robot in rust (status *Beschikbaar*) of laat hem rijden: beide zijn nu groen. `TEST` in de Serial Monitor of het opstarten van het bordje laat rood, groen en blauw zien; zie je daar groen, dan zitten de draden goed |
| LED brandt niet of in de verkeerde kleur | Draden R, G, B omgewisseld, of de common hangt niet aan 5 V. `TEST` in de Serial Monitor laat rood, groen, blauw, geel, paars, cyaan, wit zien |
| Buzzer is stil | De 1 kΩ is zacht: probeer 220 Ω. Een actieve buzzer: `#define BUZZER_ACTIVE 1` |
| Knop doet niets | Poot 2 moet aan GND, poot 1 via 470 Ω aan GPIO 4. De Serial Monitor toont `BUTTON short` |
| Geen label **ESP32 verbonden** in de app | De brug draait niet (`npm run hardware`), of de app zoekt op een ander adres (`--dart-define=HARDWARE_BRIDGE=…`). Op een gsm zonder brug zegt het label **ESP32 zoeken…** en dan **ESP32 verbonden (Bluetooth)**: de app verbindt zelf |
| Het blad zegt dat de node **geen bewegingssensor** meldt | In de Serial Monitor staat `READY … imu` niet. Staat `USE_IMU` op `1`? SCL en SDA niet omgewisseld (SCL staat *voor* SDA op het GY-521-bordje), VCC op 3V3, AD0 aan GND? Na het aansluiten zoekt de firmware elke 5 s opnieuw, dus de sensor hoeft niet bij het opstarten te hangen |
| De kanteling wijst 90° terwijl de node plat ligt | De sensor zit anders op het bordje dan de firmware verwacht. Leg de node plat en tik op **Nulpunt instellen** |
| De robot loopt vast zodra de node verbonden is | De schakelaar **De sensor stuurt de robot** staat aan en de node hangt scheef. Zet hem uit, of stel het nulpunt in |
| De robot reageert niet op schudden | De schok moet harder zijn dan 1,2 g boven of onder de zwaartekracht. Een rustige beweging haalt dat niet. De schakelaar moet aan staan |
| Het blad zegt **Geen node gevonden** | De app laat andere Bluetooth-apparaten bewust weg en zoekt alleen `RobotNode-XXXX`. Staat `BT_MODE` op `1`, en staat de firmware van `esp32-node.ino` op het bordje (niet een ander programma)? Een telefoon die al verbonden is met iets anders vindt hem soms niet; de app zoekt elke 20 s opnieuw. Op Android 12 en hoger moet je "Apparaten in de buurt" toestaan, op Android 11 en lager ook locatie en de locatiedienst. Trek de stroom van de node eruit en probeer opnieuw |
| **Verbinden mislukt: …does not answer** | Het apparaat is geen node, of de firmware heeft geen Bluetooth (`BT_MODE 0`) |
| De Bluetooth-verbinding valt steeds weg | De node is te ver weg. De app valt dan terug op de brug en zegt waarom; verbind opnieuw als je dichterbij bent |
