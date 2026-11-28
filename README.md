# Delivery robot · `26-ratty-raccoon-lukas`

> **Portfolio copy (snapshot of 28 November 2026).** Source code, design and READMEs of my part of the school project, taken from my private school repository. The school documents (customer feedback, teacher checklists, contribution evidence) and the CI setup are left out; links to them open the private school repository, so they only work with access. No secrets are included: `.env` files are never committed, and the demo accounts use example addresses. / Dit is een kopie voor mijn portfolio van mijn deel van het schoolproject.

Advanced Full Stack Development (Howest MCT). **Alles in deze repository is van Lukas Bohez.**

Na de feedbackmomenten hebben de leerkrachten op 28/10/2026 besloten het groepswerk op te splitsen: wie aan het project werkte, werkt vanaf nu zelfstandig verder in een eigen repository, vanuit de basis van de eigen flows. Deze repository is een kopie van [`afsd-mct/26-ratty-raccoon`](https://github.com/afsd-mct/26-ratty-raccoon) van dat moment, **zonder het bestelplatform van de andere student**. De klantvraag blijft dezelfde.

Wat hier staat, en dus ook de enige onderdelen waaraan gewerkt wordt:

- de **verkopers-PWA** (de website van de robotfabrikant) en de **verkopers-API** met eigen MongoDB;
- de **platform-simulator**: speelt het platform van de bedrijven na, met bedrijven, rollen, robots en **gesimuleerde bestellingen** (het bestellen en bereiden is niet gebouwd maar gespeeld), en spreekt de **robot-API** van het contract ([#9](https://github.com/afsd-mct/26-ratty-raccoon/issues/9));
- de **robot-app** in Flutter (de gsm of de pc is de robot) en de **ESP32-node** met sensor, LED, buzzer en knop;
- het **ontwerp in Figma**, de demo-launcher en de lokale controles.

Het bestellen en leveren (de order-API, het menu, de klant-PWA, de keuken en de lader) is niet meer van ons: het wordt gesimuleerd door de platform-simulator, zodat de verkopers-kant en de robot er gewoon tegen blijven draaien. De documenten van vóór 28/10/2026 beschrijven soms nog dat werk. Het staat in de git-geschiedenis (tot en met commit `c4010d5`).

## Zo lees je dit project, in deze volgorde

Van de vraag van de klant tot het dossier. Elke stap verwijst naar de volgende.

| Stap | Lees | Je ziet |
| --- | --- | --- |
| 1 | [`../docs/klantfeedback-129.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-129.md) | Wat de klant vroeg, en per wens wat er gedaan is en waar je het ziet |
| 2 | [`design/README.md`](design/README.md) en het Figma-bestand | **Het ontwerp, eerst**: designsysteem, flow, 7 componenten, 10 schermen voor desktop en telefoon, donkere modus |
| 3 | [`CONTRACT.md`](CONTRACT.md) | Wat een platform van bedrijven moet kunnen (de platform-simulator speelt het), en hoe de sleutel vanzelf naar de simulator gaat |
| 4 | [`seller-api/README.md`](seller-api/README.md) en [`platform-simulator/README.md`](platform-simulator/README.md) | De API met eigen database, en het platform dat hij speelt |
| 5 | [`seller-pwa/README.md`](seller-pwa/README.md) | De PWA die het ontwerp uit stap 2 bouwt |
| 6 | [`simulator/README.md`](simulator/README.md) | De robot-app (Flutter) |
| 7 | `../docs/demo-draaiboek.md` (2a en 2c) | Alles starten en tonen, stap voor stap |
| 8 | [Controleren](#controleren) | Tests en type-check |
| 9 | [`docs/bijdragen.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/bijdragen.md) | Wat er in de loop van het project gebouwd is, met bewijs uit git |
| 10 | [`docs/dossier-lukas.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/dossier-lukas.md) en het [projectdossier](README.md#projectdossier) | De checklists van de leerkrachten, eerlijk ingevuld, met werktijd, succes en moeilijkheid |

**Gebouwd naar de wensen van de klant** ([#129](https://github.com/afsd-mct/26-ratty-raccoon/issues/129)): een eigen PWA voor de robotverkoper, zonder personeel of klantgegevens, met defecten en vervangen, rollen van bedrijven, bekijken als rol, één geïsoleerde etenrobot en geen Google-login. Per wens staat in [`docs/klantfeedback-129.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-129.md) wat er gedaan is en waar je het ziet.

**Nieuw sinds 29/10/2026** ([#2](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/2), [`docs/klantfeedback-2.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-2.md)): bij **diefstal van een robot of verlies van goederen** maak je een **dossier** (wat is er weg, waar, wanneer, wat is ermee gebeurd) dat je als **PDF en als PNG** downloadt voor de verzekering en de politie. Een gestolen robot krijgt zelf een defect, zodat hij meteen vervangen kan worden. De verzekeringsaanvraag zelf zit niet in de PWA.

## Wat staat waar

| Map | Wat | Techniek |
| --- | --- | --- |
| [`seller-pwa/`](seller-pwa/) | De PWA voor de **verkopers van de robots**: bedrijven aanmaken, robots toekennen, defecten en vervangen, **dossiers bij diefstal en verlies (PDF en PNG)**, rollen van een bedrijf, bekijken als rol, team en logboek | Vue 3, Nuxt UI, Pinia |
| [`seller-api/`](seller-api/) | De **eigen API en database** van de verkopers: robotmodellen, robots (alleen het begin van de sleutel), defecten, dossiers van diefstal en verlies, eigen medewerkers, logboek | NestJS, **GraphQL** (code first), **MongoDB** (eigen database), TypeORM, DataLoader, subscriptions |
| [`platform-simulator/`](platform-simulator/) | Speelt het **platform van de bedrijven** na met verzonnen bedrijven, rollen en robots, en spreekt het **volledige robotcontract** ([#9](https://github.com/afsd-mct/26-ratty-raccoon/issues/9)): telemetrie, de wachtende commando's (`STOP`, `RETURN`, `RESUME`, `LOCK`, `UNLOCK`, `BEEP`), de rit met zijn stops, de wandelroute, en de **status en beschikbaarheid** van de robot (beschikbaar, onderweg, defect) | Node 24, TypeScript, zonder pakketten |
| [`simulator/`](simulator/) | De robotsimulator: de gsm (of pc) is de robot. De sleutel van een nieuwe robot komt vanzelf uit de PWA | Flutter |
| [`hardware/`](hardware/README.md) | Een **ESP32-node** met RGB-LED, buzzer, knop en een bewegingssensor (MPU-6050): hij toont de robot die je in de app kiest, zijn knop lost een defect op en zijn sensor kantelt en schudt de robot. De **brug** (Node, zonder pakketten) praat USB met de ESP32 en HTTP met de app; een gsm praat rechtstreeks via **Bluetooth**. Zonder ESP32 tekent de brug een virtuele node | Arduino (C++), Node 24, Flutter |
| [`demo-launcher/`](demo-launcher/) | `Delivery Robot Demo.exe`: start alles hierboven met één klik | C# |
| [`scripts/`](scripts/) | `npm run dev`, `npm run setup` en `npm run check` | Node |
| [`Advanced Fullstack Development.fig`](<Advanced Fullstack Development.fig>) en [`design/`](design/) | Het **ontwerp in Figma**: Inspiratie, Components (7 componenten met varianten) en Design (designsysteem, flow, 10 schermen voor desktop en telefoon, donkere modus). `design/` toont alles als afbeeldingen, met uitleg | Figma |

Het contract met het platform (wat er gedeeld wordt en hoe) staat in [`CONTRACT.md`](CONTRACT.md).

## Starten

Met één klik (Windows): bouw de exe eenmalig met `powershell -ExecutionPolicy Bypass -File demo-launcher\build.ps1` en dubbelklik op **Delivery Robot Demo**. De launcher zet bij elke start **eerst de firmware op de ESP32** (`npm run flash`, ongeveer een halve minuut, PlatformIO nodig), zodat het bordje nooit een oud of ander programma draait; zonder bordje of zonder PlatformIO wordt dat overgeslagen en een mislukte upload stopt de demo niet (`FLASH=off` zet het uit, `ESP32_PORT=COM5` kiest de poort). Of in een terminal:

```bash
npm run dev          # installeert de pakketten als dat nodig is en start alles: MongoDB, platform-simulator, API en PWA

# Een echt platform in plaats van de simulator (dat het contract van CONTRACT.md spreekt):
#   PLATFORM_URL=http://... PLATFORM_TOKEN=... npm run dev
```

**In Docker** (de leerkrachten willen dat de applicatie in containers draait): met een eigen MongoDB-container.

```bash
docker compose up --build        # eigen MongoDB, platform-simulator, verkopers-API en de PWA
docker compose down -v           # alles weer opruimen, ook de gegevens
```

Open <http://localhost:5174> en log in met `docent@howest.be` en een willekeurig wachtwoord (lokale demo-logins, geen Firebase nodig). Met echte Firebase-logins en de gebouwde PWA achter nginx:

```bash
docker compose --env-file seller-pwa/.env -f docker-compose.yml -f docker-compose.firebase.yml up --build
```

Zet dan `SELLER_ADMIN_EMAILS` op het e-mailadres van de eerste beheerder. De Windows- of gsm-simulator draait niet in Docker: die verbindt met `http://localhost:4100` en `http://localhost:4200`.

| Wat | Adres |
| --- | --- |
| Website van de verkoper | <http://localhost:5174> |
| Verkopers-API | <http://localhost:4200> (`/health`) |
| Platform-simulator | <http://localhost:4100> (`/health`) |

**Inloggen.** Staan de Firebase-waarden in `seller-pwa/.env`, dan log je in met je echte account. Zonder die waarden start de demo met **lokale logins** (geen internet nodig): log in met `docent@howest.be` of `lukas@example.com` en een willekeurig wachtwoord: beide zijn **superadmin** van het verkopersdeel en mogen alles. Die logins bestaan alleen in de dev-server en de API weigert ze in productie.

**Een robot aan de simulator geven, zonder iets te kopiëren:**

1. Open de robot-app en kies **Platform**. De app meldt zich bij de verkopers-API en toont een code ("Wachten op een robot van de verkopers-PWA").
2. In de website: **Bedrijven → Robots openen → Robot aanmaken en toekennen**.
3. De sleutel gaat vanzelf naar de simulator. In het tabblad Platform staan de sleutel, de naam en het adres al ingevuld. Tik op **Start de robot**: de robot staat online in de website, met zijn batterij.

Een gsm elders op het netwerk krijgt de sleutel niet vanzelf: de verkoper kiest hem met één klik en ziet dezelfde code als op de gsm. Zie [`CONTRACT.md`](CONTRACT.md#4-de-sleutel-gaat-vanzelf-naar-de-simulator).

## Controleren

De twee demoscenario’s en de controles voor de feedback van 25 november staan in het [demodraaiboek](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/demo-feedback-25-november.md).

Alles wordt **lokaal** gecontroleerd voor elke commit en elke pull request. GitHub Actions staat op repositoryniveau uit. De workflowbestanden hebben alleen een handmatige trigger.

```bash
npm run check                  # alles: type-check, lint, unit-tests, e2e-tests van de API, de PWA bouwen, Flutter, Docker-config
npm run check:quick            # snel (ongeveer een minuut): type-check, lint en unit-tests
npm run check -- --only=flutter,docker   # alleen deze stappen
npm run check -- --skip=e2e    # alles behalve deze stappen
npm run check -- --only=docker-up        # de volledige Docker-test: images bouwen, de stack starten, de health-checks vragen
npm run check -- --only=demo             # verse Docker-database, health-checks en volledige browsertests
npm run check -- --verbose     # ook de uitvoer van elke stap, niet alleen van een stap die mislukt
npm run check -- --strict      # een stap die hier niet kan (Flutter of Docker ontbreekt) telt als mislukt
```

Elke stap draait, ook na een stap die mislukt, zodat één run alles toont wat er mis is. Een stap die op deze computer niet kan (Flutter of Docker niet geïnstalleerd) wordt overgeslagen met een melding. Zet `FLUTTER_BIN` of zet `flutter` op het PATH als het script Flutter niet vindt. De stappen en hun volgorde staan in [`scripts/check.mjs`](scripts/check.mjs).

Voor de Docker-demoproef volstaan Docker, Node.js, `npm ci --prefix e2e` en `npm exec --prefix e2e -- playwright install chromium`. Houd poorten 4100, 4200 en 5174 vrij. Het script gebruikt een tijdelijke projectnaam en ruimt alleen de containers, volumes en lokaal gebouwde images van dat project op. De proef heeft geen hardware of Firebase-account nodig.

Per onderdeel: `platform-simulator` 56 tests (waaronder twee **dagtests**: een etmaal met negen nagebootste robots in zes seconden), `seller-api` 122 unit- en 228 e2e-tests (`npm test` en `npm run test:e2e`, met een MongoDB in het geheugen), `seller-pwa` 200 tests (Vitest), 18 browsertests tegen de draaiende demo (Playwright, `npm run check -- --only=browser`), de hardware-brug 79 tests (`npm test --prefix hardware/bridge`) en de Flutter-app 324 tests (waaronder negen **dagtests**: de echte robot een etmaal lang, ook in vorst) (`flutter test` in `simulator/`, waarvan 134 voor de ESP32-node en Bluetooth).

**Niet in de automatische tests:** de USB-upload en het gedrag van de fysieke ESP32 (de firmwarebuild hoort bij de volledige controle), de echte LED, buzzer, knop en sensor, en het zoeken en verbinden over Bluetooth met een echt toestel (met de hand geprobeerd op Windows, `simulator/tool/ble_probe.dart`). Zie [`hardware/README.md`](hardware/README.md#controleren).

Wie wat schreef, staat in [`docs/bijdragen.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/bijdragen.md), in [`docs/bijdragen-lukas-per-flow.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/bijdragen-lukas-per-flow.md) en in de git-geschiedenis (`git log --follow`, `git blame`).

## Projectdossier

De checklists van de leerkrachten, eerlijk ingevuld, met werktijd, succes en moeilijkheid: [`docs/dossier-lukas.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/dossier-lukas.md). Wat de klant vroeg en wat er gedaan is: [`docs/klantfeedback-129.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-129.md), [`docs/klantfeedback-137.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-137.md) en de issues van deze repository (het eerste daarvan is [#2, wat bij diefstal van een robot](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/2)). Wat er gebouwd is, met bewijs uit git: [`docs/bijdragen.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/bijdragen.md).

**Demo-account.** In de lokale demo log je in met `docent@howest.be` (evaluatie-account) of `lukas@example.com` en een willekeurig wachtwoord. Met Firebase-waarden in `seller-pwa/.env` gelden de echte accounts.

| Milestone | Datum | Inhoud |
| --- | --- | --- |
| **Demo 2**: realtime & incidenten | vr 6/11/2026 | Tussentijdse video |
| **Einddemo** | ±18/12/2026 | De volledige checklist, in Docker |

## Authenticatie en PKCE

We loggen in met **Firebase e-mail + wachtwoord**, zoals het referentieproject. Er is **geen Google-login**: de klant vertrouwt die niet ([#129](https://github.com/afsd-mct/26-ratty-raccoon/issues/129), zie [`docs/klantfeedback-129.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-129.md)). Die login gebruikt geen authorization-code-flow, dus ook geen PKCE; de Firebase-SDK beheert de ID-tokens en de verkopers-API controleert ze met de publieke sleutels van Google. Zonder Firebase-waarden draait de lokale demo met `AUTH_MODE=dev`: elk wachtwoord werkt, en de API weigert die modus in productie.

## Beveiliging: CSRF, XSS en crashes

- **CSRF** (een andere site laat de browser van een ingelogde gebruiker een verzoek sturen): de API leest de login uit de header `Authorization: Bearer <Firebase-token>`, nooit uit een cookie. Een browser stuurt die header niet uit zichzelf mee, dus een vreemde site kan hem niet misbruiken. CORS (`seller-api/src/common/security/app-security.ts`) laat enkel de websites van `CORS_ORIGINS` toe.
- **XSS** (een aanvaller laat eigen script in een pagina lopen): Vue schrijft alle tekst als tekst, niet als HTML. De PWA gebruikt `v-html` op één plek, voor de QR-code: een SVG die onze eigen code tekent uit het nummer van de robot (alleen vormen, geen tekst van een gebruiker). De API stuurt enkel JSON, en `helmet` zet de beveiligingsheaders.
- **Crashes voorkomen:** een fout van de aanroeper (validatie, geen login, geen recht) krijgt een duidelijke foutcode (`{ code, message }`); een onverwachte fout wordt gelogd en de klant krijgt enkel de gewone melding, zonder details.
- **Wie wijzigde wat:** elke wijziging van een defect, een robot, een rol of een team komt in het logboek, zichtbaar in de PWA.

## AI-gebruik

Het vak verplicht het werken met AI. Een commit met AI-hulp (trailer `Co-Authored-By`) blijft het werk van de student die hem maakte: die stuurt de agent, controleert het resultaat en staat ervoor in. De regels voor de agent staan in [`AGENTS.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/AGENTS.md) (en [`CLAUDE.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/CLAUDE.md), die ernaar verwijst). Wat niet getest is, staat er eerlijk bij.
