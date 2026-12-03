# Demo na het feedbackmoment van 25 november 2026

[Issue #22](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/22)

Start de Windows-launcher vanuit de hoofdmap of draai `npm run dev`. Gebruik fictieve demogegevens. Voor een lokale oefening kun je `AUTH_MODE=dev` instellen. Meld aan als `docent@howest.be` voor beheer en dispatch en als `technieker@fabrikant.be` voor de uitvoering. Open voor de rolwissel een tweede browserprofiel.

Bereid twee verschillende robots van **Demozaak** voor, één met een herstelbaar defect en één voor het diefstaldossier. Reserveer `RBT-000417` of `RBT-000418` als vrije Food-robot. Houd `RBT-000419` (Parcel) bij de hand voor het verkeerde type en houd de QR of het serienummer van beide actieve robots klaar. Leg voor het dossier vooraf een fictieve melding met een tijd, een plaats en goederen vast.

## Oefenen zonder ESP32

`npm run check -- --only=demo` start een aparte Docker-omgeving met verse demogegevens, controleert de drie diensten en draait de Playwright-suite. Het script stopt de tijdelijke omgeving na de proef.

Voor de robot-app naast een handmatig draaiende Docker-demo:

1. Bouw vanuit `simulator/` met `flutter build web --dart-define=HARDWARE_BRIDGE=off --no-web-resources-cdn`.
2. Serveer het resultaat vanuit `seller-pwa/` met `npx vite preview --outDir ../simulator/build/web --host 127.0.0.1 --port 4380`. Open `http://127.0.0.1:4380` en kies **Platform**.
3. Ken in de PWA een Food-robot toe aan **Demozaak**. Vul in de robot-app de naam en de sleutel uit het eenmalige sleutelvenster in. Het standaard platformendpoint voor deze Docker-demo is `http://localhost:4100/graphql`.
4. Start de robot. Houd Robotdefecten open. Kies **Vastgelopen** in de robot-app, open het nieuwe defect in de PWA en kies **Hersteld** in de robot-app. De status in de PWA verandert live.

Deze proef is uitgevoerd met de gebouwde Flutter-webapp en Docker. De vrije keuze van een bestaande robot in de Flutter-app is achter Docker afgeschermd: de API ziet de verbinding via de containerbrug en opent deze daarvoor gereserveerde fleetquery alleen op zijn eigen loopback. De eenmalige robotsleutel is de route die hier is getest.

## Route 1 — dispatch, herstel en heropening

1. Meld aan voor **dispatch**. Zoek **Demozaak** op naam of adres en bekijk de aantallen boven het bedrijvenoverzicht. Open de defecten van Demozaak via het rode aantal. Herlaad de lijst en open een defect. Bij terugkeer blijft het bedrijfsfilter actief. Ga daarna via **Bedrijven → Demozaak → Robots** naar de eerste robot. Wissel naar **Rollen**, open hetzelfde adres op mobiel en keer terug naar **Robots**. Kies een blauwe bedrijfskleur, vergelijk de voorbeelden in licht en donker en herstel de standaardkleur.
2. Meld een fictief defect en open de toewijzing. Vergelijk het aantal lopende taken en de toegestane acties per technieker. Afstand is onbekend zolang de technieker geen positie deelt.
3. Open het nog niet toegewezen defect in twee dispatchsessies. Laat de eerste aan de demo-technieker toewijzen. Verstuur vanuit de tweede sessie een andere keuze op basis van de oude toestand en controleer dat de eerste toewijzing blijft staan. Klik in de dialoog op **Toewijzing vernieuwen** en controleer wie de taak nu heeft. Selecteer bewust iemand anders als je de taak wilt herverdelen.
4. Wissel naar de **technieker**. Open de toegewezen taak en registreer vertrek en aankomst apart. Zet de robot zo nodig via de platform-simulator offline, controleer de laatste bekende gegevens en zet hem weer online. Rond het herstel af.
5. Wissel naar **dispatch** en heropen de reparatie met een reden. Controleer het tijdstip van de vorige afhandeling en de heropening in het verloop. Wijs het defect opnieuw toe en sluit de flow opnieuw af als **technieker**.

## Route 2 — diefstal, dossier en voorraadwissel

1. Open **Magazijn** vanuit Bedrijven en registreer een gebouwde reserve. Toon het QR-label en controleer de voorraadstatus.
2. Meld als **beheerder** diefstal vanaf de tweede robot. Bekijk de laatste robotpositie, het tijdstip en de telemetrie. Kies of de positie overeenkomt. Vul de incidentplaats en -tijd in en voeg fictieve goederen toe. Open de dossierlijst in een tweede, ingelogde sessie. Maak het dossier, controleer of het erbij verschijnt en download de PDF. Open het dossier in beide sessies en wijzig de status in één sessie om te tonen dat de andere automatisch meeververst.
3. Bij bevestigde coördinaten toont het dossier een vaste kaartpin met incidentdatum. Open vanuit het dossier het gekoppelde defect om de robotpositie te bekijken. Oefen ook met een robot die nog geen positie heeft. Het dossier blijft mogelijk en toont de ontbrekende locatie.
4. Open **Dossiers → Diefstalkaart**. Selecteer de bevestigde melding en vergelijk eventueel nabijgelegen dossiers. Herlaad de URL om te tonen dat de kaart actief blijft.
5. Wijs het gekoppelde defect toe en wissel naar de **technieker**. Gebruik bij vermissing het gekoppelde diefstaldossier als referentie voor de oude robot. Toon de fysieke QR-controle op een afzonderlijke, aanwezige robot. Voer een ongeldige code in en probeer de Parcel-code. Ga vanuit de foutmelding verder naar **Kies uit voorraad**. Controleer dat alleen vrije Food-robots worden getoond.
6. Oefen lege voorraad in een aparte testdemo waarin alle passende reserves al in gebruik zijn. Controleer dat de keuze geblokkeerd blijft. Herstart voor de echte wissel met één vrije passende reserve.
7. Kies of scan de Food-reserve. Controleer de lading. Neem ze eruit of kies het vervolg dat de PWA aanbiedt. Bevestig, controleer de nieuwe sleutel en koppel de demo-robot opnieuw. Ga als **beheerder** terug naar het dossier. Het moet de oorspronkelijke robot, het vervangingsdefect en de opvolger tonen.

## Gecontroleerd in de lokale demo

- **Route 1.** In Chromium zijn de bedrijfstabbladen gecontroleerd op desktop en mobiel. Met aparte dispatch- en techniekerprofielen zijn de dubbele toewijzing, het getoonde offline-signaal, vertrek, aankomst, afhandeling en heropening gecontroleerd.
- **Route 2.** In Chromium zijn de QR van een geregistreerde reserverobot, het tabblad met bevestigde diefstallocaties, de dossierkaart met bevestigde locatie, de PDF en PNG, een dossier zonder bekende locatie, een ongeldige code, een verkeerde robotsoort, lege voorraad en een voltooide voorraadwissel gecontroleerd. Na de wissel stond de opvolger in het dossier.
- **Uiterlijk.** De bestaande kleurtests controleren de leesbaarheid van lichte en donkere aangepaste kleuren. De bevestigde incidentlocaties en kaarttegels zijn met een actieve Mapbox-configuratie in Chromium gecontroleerd.

## Kaartlaag en platformcontract

De diefstalkaart toont bevestigde incidentposities met datum en dossierlink. De telling groepeert meldingen binnen ongeveer 300 meter van het geselecteerde dossier. De robotpositie blijft zichtbaar op het gekoppelde defect. Zonder Mapbox blijft de lijst bruikbaar. Wie over een routewijziging beslist, moet vooraf met het bedrijfsplatform worden afgesproken.

De platform-simulator levert anonieme robottelemetrie. Het bedrijfssysteem ontvangt de gevolgen van herstel en wissel via de robotoperaties van het [platformcontract](../CONTRACT.md). Het dossier en de PDF blijven bij de verkoper, die kiest met wie die documenten worden gedeeld.

## Firmware

Draai `npm run check -- --only=firmware` vanuit de hoofdmap. Start de launcher met een aangesloten ESP32 en toon de USB-upload. Bij een geblokkeerde seriële poort start de demo verder. Stop de brug, sluit de seriële monitor, kies de juiste USB-poort en probeer opnieuw met **BOOT** bij *Connecting…*. Controleer daarna `READY` en `PONG` en toon een defect en herstel op het bord, in de robot-app en in de PWA. Zie de [hardwarehandleiding](../hardware/README.md#de-firmware-op-de-esp32-zetten).

Op 25 november is de firmware via USB op de ESP32 gezet. PlatformIO verifieerde de upload. Het bord stuurde `READY` en `PONG` via COM3 en leverde IMU-metingen. Een defect en herstel via de robot-app kwamen via de hardwarebrug in de API terecht. De PWA toonde **Hersteld** zonder herladen.

Bij de herproef op hetzelfde bord registreerde COM3 `BUTTON short` en `BUTTON long`. De lange en korte druk zijn daarnaast met een virtuele node door de volledige keten getest. Een lange druk opende het defect en een korte druk sloot het als `REPAIRED`. Zie [issue #22](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/22#hardwareproef-op-25-november-2026).
