# Demo starten, bouwen en indienen

## Windows en macOS

Haal de desktopdemo op via [GitHub Releases](https://github.com/Lukas-Bohez/robotverkoper-portfolio/releases) zodra het pakket daar beschikbaar is.

| Systeem | Openen |
| --- | --- |
| Windows 11 x64 | Dubbelklik op **Delivery-Robot-Demo-windows-x64.exe**. |
| macOS | Pak de ZIP voor Apple Silicon (`arm64`) of Intel (`x64`) uit en dubbelklik op **Start Delivery Robot Demo.command**. |

Het pakket bevat Node.js, de verkopers-PWA en -API, de platform-simulator, de ESP32-brug en de native Flutter-robotapp. De eerste start haalt de MongoDB-engine op als die nog ontbreekt. Houd daarvoor internet beschikbaar. Als de demo klaar is, opent de launcher de PWA en de robot-app. Log in met **docent@howest.be** en **P@ssword123**, en kies **Platform** in de robot-app. Zonder aangesloten ESP32 gebruikt de hardwarebrug zijn virtuele node. Firmware uploaden kan apart volgens de [hardwarehandleiding](../hardware/README.md#de-firmware-op-de-esp32-zetten).

Sluit op Windows het demovenster om te stoppen. Gebruik op macOS **Ctrl+C** in de demoterminal. Demo-gegevens blijven bewaard in `%LOCALAPPDATA%\Delivery Robot Demo` op Windows, of `~/Library/Application Support/Delivery Robot Demo` op macOS. De diensten gebruiken de lokale poorten 4100, 4200, 4310, 5174 en 27028. Stop een draaiende Docker-demo of ontwikkelomgeving voordat je de desktopdemo opent.

## PWA installeren

Open [de verkopers-PWA](http://localhost:5174) terwijl de Docker- of desktopdemo draait. Kies in Chrome of Edge **Installeren** via het pictogram in de adresbalk of via het browsermenu. De geïnstalleerde PWA opent in een eigen venster. Een eerder geladen inlogscherm kan offline openen. Inloggen, robotstatus en wijzigingen gebruiken de draaiende API.

## Desktopdemo bouwen

Bouw vanuit de broncode op het besturingssysteem waarvoor je het pakket maakt. Gebruik Node.js 24 LTS, Flutter 3.47.5 met Dart 3.13.4 of een compatibele latere Flutter-SDK, en op Windows de Visual Studio-workload **Desktop development with C++**. Op macOS zijn Xcode en de Flutter macOS-toolchain nodig. Zet de gekozen Node- en Flutter-binaries op je `PATH`.

```bash
npm run package:demo
```

Je vindt het pakket en de SHA-256-controlewaarde in `dist/release/`. De macOS-bouw bundelt de Node-engine voor de architectuur van de bouwmachine. Controleer het eindpakket op die architectuur. De pakketten zijn demobuilds zonder Apple-notarisatie of Windows Authenticode-ondertekening.

De ontwikkellauncher voor een bestaande Windows-checkout blijft te bouwen met `powershell -ExecutionPolicy Bypass -File demo-launcher\build.ps1`. Die gebruikt de geïnstalleerde ontwikkeltools en probeert bij het starten de firmware te flashen.

## Beoordeling en GitHub

Gebruik het [demodraaiboek](demo-feedback-25-november.md) met een verse Docker-database. `npm run check -- --strict` draait de lokale controles en `npm run check -- --only=demo --strict` repeteert de Docker-start, seeding en browserflows.

Open een feature-PR naar `develop` en merge met een merge-commit na de controles. Breng de gecontroleerde versie via een releasebranch naar `main`. Bouw en test de downloads op de doelplatformen. Tag de bijbehorende commit op `main` en voeg de geteste downloads en hun controlewaarden toe aan de GitHub-release.

Als GitHub Actions op de schoolrepository aanstaat, start de Linux-kwaliteitscontrole bij een code-PR naar `develop`. Gebruik op een PR uit dezelfde repository het label `verify-macos` voor Apple Silicon of `verify-macos-intel` voor Intel. De controle verifieert de ZIP, gebruikt het meegeleverde startbestand, controleert de PWA en de demodiensten en kijkt of de simulator en lokale poorten stoppen. De workflow is na het mergen ook handmatig beschikbaar en bewaart de geteste ZIP met zijn controlewaarde.

De [cursuswiki](https://github.com/afsd-mct/26-solution/wiki/Requirements-studenten) vraagt daarnaast een ZIP-kopie van de repository op Leho en twee ingevulde checklists. Gebruik hiervoor de **Source code (zip)** van dezelfde tag en het [projectdossier](https://github.com/afsd-mct/26-ratty-raccoon-lukas/blob/develop/docs/dossier-lukas.md).

## Inloggen met PKCE

Start de aparte Docker-demo met wachtwoordcontrole en Keycloak. Gebruik `http://localhost:5174` zodat de browser naar het ingestelde terugkeeradres terugkomt.

```bash
docker compose -f docker-compose.yml -f docker-compose.pkce.yml up --build --wait
```

Kies **Inloggen** en vul bij Keycloak **docent@howest.be** en **P@ssword123** in. Voor de rol van technieker gebruik je **technieker@fabrikant.be** met hetzelfde demopaswoord. De toegangstokens blijven in het geheugen van de PWA. De API vereist een geverifieerd e-mailadres en koppelt de gebruiker aan de rol in MongoDB. `npm run check -- --only=pkce --strict` draait de browserproef tegen een tijdelijke stack.

Stop de PKCE-demo met `docker compose -f docker-compose.yml -f docker-compose.pkce.yml down`. De meegeleverde realm bevat publieke demo-accounts en draait op localhost. De productieconfiguratie voor Firebase staat in de [README](../README.md#starten).
