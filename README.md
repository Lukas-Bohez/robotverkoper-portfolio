# Ratty Raccoon — Delivery Robot

> Dit is de publieke portfoliorepo van Lukas Bohez. Hier staan de projectbroncode, het ontwerp, de lokale PWA en Flutter-demo en de [desktopdownloads](https://github.com/Lukas-Bohez/robotverkoper-portfolio/releases). De schoolrepository beheert het beoordelingsdossier.

Advanced Full Stack Development (Howest MCT). **Alles in deze repository is van Lukas Bohez.**

Na de feedbackmomenten hebben de leerkrachten op 28/10/2026 besloten het groepswerk op te splitsen: wie aan het project werkte, werkt vanaf nu zelfstandig verder in een eigen repository, vanuit de basis van de eigen flows. Deze repository is een kopie van [`afsd-mct/26-ratty-raccoon`](https://github.com/afsd-mct/26-ratty-raccoon) van dat moment, **zonder het bestelplatform van de andere student**. De klantvraag blijft dezelfde.

Wat hier staat, en dus ook de enige onderdelen waaraan gewerkt wordt:

- de **verkopers-PWA** (de website van de robotfabrikant) en de **verkopers-API** met eigen MongoDB;
- de **platform-simulator**: speelt het platform van de bedrijven na, met bedrijven, rollen, robots en **gesimuleerde bestellingen** (het bestellen en bereiden is niet gebouwd maar gespeeld), en spreekt de **robot-API** van het contract ([#9](https://github.com/afsd-mct/26-ratty-raccoon/issues/9));
- de **robot-app** in Flutter (de gsm of de pc is de robot) en de **ESP32-node** met sensor, LED, buzzer en knop;
- het **ontwerp in Figma**, de demo-launcher en de lokale controles.

Het bestellen en leveren (de order-API, het menu, de klant-PWA, de keuken en de lader) is niet meer van ons: het wordt gesimuleerd door de platform-simulator, zodat de verkopers-kant en de robot er gewoon tegen blijven draaien. De documenten van vóór 28/10/2026 beschrijven soms nog dat werk. Het staat in de git-geschiedenis (tot en met commit `c4010d5`).

[Indienbestanden voor Advanced Full Stack Development](indienen/README.md)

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
| [`demo-launcher/`](demo-launcher/) | Bouwt een desktopdemo die de verkopers-PWA en de Flutter-robotapp opent | C#, Node |
| [`scripts/`](scripts/) | `npm run dev`, `npm run setup` en `npm run check` | Node |
| [`Advanced Fullstack Development.fig`](<Advanced Fullstack Development.fig>) en [`design/`](design/) | Het **ontwerp in Figma**: Inspiratie, Components (7 componenten met varianten) en Design (designsysteem, flow, 10 schermen voor desktop en telefoon, donkere modus). `design/` toont alles als afbeeldingen, met uitleg | Figma |

Het contract met het platform (wat er gedeeld wordt en hoe) staat in [`CONTRACT.md`](CONTRACT.md).

## Starten

**Voor de beoordeling** start je de applicatie in Docker. Compose start MongoDB, de platform-simulator, de verkopers-API en nginx met de gebouwde PWA. Bij een lege database gebeurt de seeding bij het starten.

```bash
docker compose up --build --wait
```

Open <http://localhost:5174>. Gebruik `docent@howest.be` en demopaswoord `P@ssword123`. De browser kan de PWA installeren. De installatiestappen en de desktopdemo staan in de [releasehandleiding](docs/release.md).

**Zonder Docker ontwikkelen** kan met:

```bash
npm run dev          # installeert de pakketten als dat nodig is en start alles: MongoDB, platform-simulator, API en PWA

# Een echt platform in plaats van de simulator (dat het contract van CONTRACT.md spreekt):
#   PLATFORM_URL=http://... PLATFORM_TOKEN=... npm run dev
```

`docker compose down` stopt de Docker-demo met behoud van gegevens. `docker compose down -v` wist ook de demodatabase en platformstatus. Voor echte Firebase-logins kopieer je `seller-pwa/.env.example` naar `seller-pwa/.env` en vul je de webconfiguratie van je Firebase-project in. Schakel **E-mail/wachtwoord** in bij Authentication, voeg het domein van de PWA toe aan de toegestane domeinen en maak je eerste beheerder aan met een geverifieerd e-mailadres. Stel `SELLER_ADMIN_EMAILS` in op dat adres voordat je de productieconfiguratie start.

```bash
docker compose --env-file seller-pwa/.env -f docker-compose.yml -f docker-compose.firebase.yml up --build
```

De Flutter-simulator draait op het toestel en verbindt op de democomputer met poort 4100 en 4200. Zie het [demodraaiboek](docs/demo-feedback-25-november.md) voor de geteste koppelroute in Docker.

| Wat | Adres |
| --- | --- |
| Website van de verkoper | <http://localhost:5174> |
| Verkopers-API | <http://localhost:4200> (`/health`) |
| Platform-simulator | <http://localhost:4100> (`/health`) |

**Inloggen.** `npm run dev` gebruikt Firebase zodra je de webconfiguratie invult. In Docker-demo en de desktopdemo werkt het lokale docentaccount met elk wachtwoord. De standaardpoortbinding van Docker-demo is `127.0.0.1`. De API weigert het demo-inloggen in productie.

**Een robot aan de simulator geven, zonder iets te kopiëren:**

1. Open de robot-app en kies **Platform**. De app meldt zich bij de verkopers-API en toont een code ("Wachten op een robot van de verkopers-PWA").
2. In de website: **Bedrijven → Robots openen → Robot aanmaken en toekennen**.
3. De sleutel gaat vanzelf naar de simulator. In het tabblad Platform staan de sleutel, de naam en het adres al ingevuld. Tik op **Start de robot**: de robot staat online in de website, met zijn batterij.

Een gsm elders op het netwerk krijgt de sleutel niet vanzelf: de verkoper kiest hem met één klik en ziet dezelfde code als op de gsm. Zie [`CONTRACT.md`](CONTRACT.md#4-de-sleutel-gaat-vanzelf-naar-de-simulator).

## Controleren

De twee demoscenario’s en de controles voor de feedback van 25 november staan in het [demodraaiboek](docs/demo-feedback-25-november.md).

Elke commit en pull request krijgt eerst een **lokale** controle. Op deze schoolrepository staat GitHub Actions uit. Zodra Actions is ingeschakeld, draait de kwaliteitsworkflow op code-PR's naar `develop`. De macOS-bouw heeft een aparte trigger om organisatieminuten te beperken.

```bash
npm run check                  # alles: type-check, lint, unit-tests, e2e-tests van de API, de PWA bouwen, Flutter, Docker-config
npm run check:quick            # snel (ongeveer een minuut): type-check, lint en unit-tests
npm run check -- --only=flutter,docker   # alleen deze stappen
npm run check -- --skip=e2e    # alles behalve deze stappen
npm run check -- --only=docker-up        # de volledige Docker-test: images bouwen, de stack starten, de health-checks vragen
npm run check -- --only=demo             # verse Docker-database, health-checks en volledige browsertests
npm run check -- --only=pkce             # browserlogin met authorization code, S256 en Keycloak
npm run check -- --verbose     # ook de uitvoer van elke stap, niet alleen van een stap die mislukt
npm run check -- --strict      # een stap die hier niet kan (Flutter of Docker ontbreekt) telt als mislukt
```

Elke stap draait, ook na een stap die mislukt, zodat één run alles toont wat er mis is. Een stap die op deze computer niet kan (Flutter of Docker niet geïnstalleerd) wordt overgeslagen met een melding. Zet `FLUTTER_BIN` of zet `flutter` op het PATH als het script Flutter niet vindt. De stappen en hun volgorde staan in [`scripts/check.mjs`](scripts/check.mjs).

Voor de Docker-demoproef volstaan Docker, Node.js, `npm ci --prefix e2e` en `npm exec --prefix e2e -- playwright install chromium`. Houd poorten 4100, 4200 en 5174 vrij. Het script gebruikt een tijdelijke projectnaam en ruimt alleen de containers, volumes en lokaal gebouwde images van dat project op. De proef heeft geen hardware of Firebase-account nodig.

Per onderdeel: `platform-simulator` 56 tests, `seller-api` 122 unit- en 228 e2e-tests, `seller-pwa` 200 Vitest-tests, de hardwarebrug 79 tests en de Flutter-app 328 tests. De Flutter-suite simuleert onder meer een volledig etmaal met robotstoringen of vorst. Playwright bevat 20 tests voor de gebouwde demo-PWA en één test voor de PKCE-aanmelding. De twee Docker-proeven staan hierboven.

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

De [PKCE-demomodus](docs/release.md#inloggen-met-pkce) gebruikt Keycloak met e-mailadres en wachtwoord. De browser gebruikt een authorization code met `S256`. De API controleert het ondertekende access token op uitgever, doelgroep, client en vervaldatum en bepaalt de rechten uit de verkopersrollen. In de Firebase-modus worden Firebase-ID-tokens gecontroleerd. De klant vroeg een login met e-mail en wachtwoord en liet de Google-login verwijderen. [Klantfeedback #129](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/klantfeedback-129.md)

## Beveiliging: CSRF, XSS en crashes

- **CSRF** (een andere site laat de browser van een ingelogde gebruiker een verzoek sturen): de API leest de login uit de header `Authorization: Bearer <Firebase-token>`, nooit uit een cookie. Een browser stuurt die header niet uit zichzelf mee, dus een vreemde site kan hem niet misbruiken. CORS (`seller-api/src/common/security/app-security.ts`) laat enkel de websites van `CORS_ORIGINS` toe.
- **XSS** (een aanvaller laat eigen script in een pagina lopen): Vue schrijft alle tekst als tekst, niet als HTML. De PWA gebruikt `v-html` op één plek, voor de QR-code: een SVG die onze eigen code tekent uit het nummer van de robot (alleen vormen, geen tekst van een gebruiker). De API stuurt enkel JSON, en `helmet` zet de beveiligingsheaders.
- **Crashes voorkomen:** een fout van de aanroeper (validatie, geen login, geen recht) krijgt een duidelijke foutcode (`{ code, message }`); een onverwachte fout wordt gelogd en de klant krijgt enkel de gewone melding, zonder details.
- **Wie wijzigde wat:** elke wijziging van een defect, een robot, een rol of een team komt in het logboek, zichtbaar in de PWA.

## AI-gebruik

Het vak verplicht het werken met AI. Een commit met AI-hulp (trailer `Co-Authored-By`) blijft het werk van de student die hem maakte: die stuurt de agent, controleert het resultaat en staat ervoor in. De regels voor de agent staan in [`AGENTS.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/AGENTS.md) (en [`CLAUDE.md`](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/CLAUDE.md), die ernaar verwijst). Wat niet getest is, staat er eerlijk bij.
