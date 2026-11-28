# Het contract van de verkopers-kant met het platform

De verkopers-kant en het platform van de bedrijven kennen elkaar alleen via de afspraken hieronder. Alles wat niet in dit bestand staat, is niet gedeeld. Sinds 28/10/2026 is er geen echt bestelplatform meer in deze repository: de platform-simulator speelt dat platform, en spreekt dit contract.

```
 Verkopers-PWA ──REST──► seller-api ──REST (gateway)──► platform
 (poort 5174)            (4200, GraphQL, eigen MongoDB)           (in de demo: platform-simulator, 4100)
                              ▲                                ▲
 Robot-app (simulator) ──pairing──┘                            │
        └────────────── GraphQL, robotcontract #9, x-api-key ──┘
```

## 1. Wat gedeeld wordt

| Gegeven | Richting | Wat precies |
| --- | --- | --- |
| Bedrijf | platform → verkoper | `id`, `name`, `subdomain`, `createdAt`. Een kleine **kopie** in de eigen database, ververst bij elke lijst |
| Nieuw bedrijf | verkoper → platform | `name`, `subdomain`, `adminEmail`. Het e-mailadres gaat naar het platform voor de uitnodiging en wordt **niet bewaard** |
| Rol van een bedrijf | verkoper ↔ platform | `name` en een lijst permissie-sleutels. Het platform bewaart ze, de verkoper leest ze er telkens uit |
| Robot | verkoper → platform | `companyId`, `modelKind` (FOOD of PARCEL), `name`. **Geen temperatuur**: de klant wil één geïsoleerde etenrobot ([#129](https://github.com/afsd-mct/26-ratty-raccoon/issues/129)). Het platform maakt de **sleutel** en geeft hem één keer terug |
| Robot intrekken | verkoper → platform | de sleutel werkt niet meer en de robot is offline |
| Live status | platform → verkoper | per robot `online` en `battery` |
| Permissie-sleutels | **kopie** | de 17 sleutels van het platform van de bedrijven, vastgelegd in `seller-api/src/permissions.ts` en `platform-simulator/src/permissions.ts` |

**Niet gedeeld:** personeel, klanten, e-mailadressen van personeel of klanten, menu, bestellingen, adressen, routes. De verkoper ziet ze niet en bewaart ze niet.

## 2. De gateway: wat het platform moet bieden

De seller-api praat met het platform via `PlatformGateway` (`seller-api/src/platform.ts`). `HttpPlatformGateway` doet dat over HTTP en JSON, met `Authorization: Bearer <PLATFORM_TOKEN>`. De platform-simulator is de implementatie voor de demo. Een echt platform sluit aan met een adapter die deze zeven oproepen vertaalt (bv. naar zijn GraphQL).

| Oproep | HTTP | Antwoord |
| --- | --- | --- |
| Bedrijven | `GET /companies` | lijst van `{ id, name, subdomain, createdAt }` |
| Bedrijf maken | `POST /companies` `{ name, subdomain, adminEmail }` | `201` het bedrijf, of `409 subdomain_taken` |
| Rollen | `GET /companies/:id/roles` | lijst van `{ id, name, permissions, locked }` |
| Rol maken | `POST /companies/:id/roles` `{ name, permissions }` | `201` de rol, of `400 unknown_permission`, `409 role_exists` |
| Rol verwijderen | `DELETE /companies/:id/roles/:roleId` | `204`, of `409 role_locked` voor de beheerder |
| Robot toekennen | `POST /robots` `{ companyId, modelKind, name }` | `201 { id, apiKey, apiKeyPrefix }` |
| Robot intrekken | `POST /robots/:id/retire` | `200`, mag twee keer |
| Live status | `GET /robots/live?ids=a,b` | lijst van `{ id, online, battery, lastSeenAt }` |

Fouten van het platform met een 4xx gaan met hun `code` en `message` door naar de gebruiker. Antwoordt het platform niet (netwerkfout, 5xx, 401 of 403), dan toont de seller-api de **laatst bekende gegevens** en markeert de lijst met `source: "cache"`. Iets aanmaken lukt dan niet (`502 platform_unavailable`).

## 3. Het robotcontract (#9)

De robot-app praat met het platform over GraphQL, met de sleutel van de robot in de header `x-api-key`: `reportTelemetry`, `pendingRobotCommands`, `ackRobotCommand`, `myRobot`, `myActiveTrip`, `walkingRoute`, `unlockWithPin`. Een echt platform implementeert dit; hier speelt de platform-simulator het. De platform-simulator (`POST /graphql`) antwoordt wat nodig is om te verbinden:

- `myRobot`: naam, bedrijf, soort, model en afmetingen;
- `reportTelemetry`: de robot staat **online** met zijn batterij (20 seconden lang; daarna offline tot hij weer meldt);
- de rest: niets te doen (geen commando's, geen rit).

## 4. De sleutel gaat vanzelf naar de simulator

Een sleutel wordt maar één keer getoond. In plaats van hem te kopiëren, gaat hij via de seller-api naar de simulator (een "pairing", zoals een tv die je koppelt):

| Stap | Oproep | Wie |
| --- | --- | --- |
| 1 | `POST /pairings` `{ device }` zonder login, antwoord `{ id, secret, code }` | de simulator meldt zich en wacht |
| 2 | `GET /pairings` (login) → `[{ id, device, code, loopback }]` | de PWA ziet wie wacht |
| 3 | `POST /pairings/:id/deliver` `{ robotId, apiKey }` (login) → `204` | de PWA geeft de sleutel |
| 4 | `GET /pairings/:id` met header `x-pairing-secret` → `{ status: "delivered", apiKey, robotName, platformUrl }` | de simulator haalt hem één keer op, daarna bestaat de pairing niet meer |

Veiligheid:

- De sleutel staat **alleen in het geheugen** van de seller-api, hoogstens 2 minuten en tot de simulator hem ophaalt. Hij komt niet in de database, niet in het logboek (alleen het begin van de sleutel) en niet in een bestand.
- Alleen een **ingelogde verkoper** met het recht om robots te maken kan een sleutel geven, en alleen de sleutel van een robot die de seller-api kent (het begin moet overeenkomen).
- De simulator bewijst wie hij is met het `secret` uit stap 1. Zonder dat geeft de API niets terug (`403`).
- Een simulator **op dezelfde pc** (`loopback`) krijgt de sleutel zonder vragen. Eén elders (een gsm) komt als keuze in beeld, met zijn code, en de verkoper klikt erop. De API luistert standaard alleen op `127.0.0.1`.
- Hoogstens 20 pairings tegelijk, 10 minuten wachttijd.

### Een robot kiezen per bedrijf (simulator op dezelfde pc)

Een sleutel wordt maar één keer getoond; een robot uit de seed heeft dus een sleutel die niemand kent. Een simulator **op dezelfde pc als de API** hoeft daarom niet te wachten op een pairing, maar kiest zelf: eerst een bedrijf, dan een robot.

| Stap | Oproep | Wie |
| --- | --- | --- |
| 1 | GraphQL `simulatorFleet` zonder login → bedrijven met hun robots (`id`, `name`, `serial`, `kind`, `online`, `battery`) | de simulator |
| 2 | GraphQL `connectSimulatorRobot(robotId)` zonder login → `{ apiKey, robotName, platformUrl }` | de simulator |
| 2b | GraphQL `simulatorReplacement(keyPrefix)` zonder login (ook alleen vanaf dezelfde computer) → `{ apiKey, robotName, platformUrl }` van de vervanger als de robot van die sleutel is vervangen, anders `null` | de simulator, elke 3 seconden |
| 3 | `POST /robots/:id/rekey` → `{ id, apiKey, apiKeyPrefix }`: een **nieuwe sleutel**, de oude werkt niet meer | seller-api → platform |

Beide GraphQL-oproepen antwoorden alleen een aanvraag van `127.0.0.1` of `::1` (anders `403 forbidden`); een gsm gebruikt de pairing hierboven. Kent het platform de robot niet (het verloor zijn toestand), dan maakt de seller-api hem daar opnieuw (`POST /robots`), met een nieuw platform-id, en de defecten volgen. Een robot in het magazijn heeft geen sleutel en staat er niet bij.

### Demo-klanten en -bestellingen (alleen de platform-simulator)

Een robot heeft in de demo pas iets te doen als er bestellingen zijn. De platform-simulator verzint er, volgens dit model: **een bedrijf heeft één winkel, en al zijn robots wonen daar**. Een robot vertrekt uit de winkel met een bestelling, brengt ze naar een klant over echte wegen en keert terug naar de winkel. Er is geen apart station. Dit is geen deel van het contract met een echt platform: bestellingen blijven daar van het platform.

| Wat | Hoe |
| --- | --- |
| Winkel en klanten | per bedrijf één winkel (een vaste plek in Kortrijk) en zes verzonnen klanten (namen en straten zijn niet echt) op 380 tot 700 m van de winkel. Om de ~30 seconden komt een nieuwe bestelling, hoogstens 3 open per bedrijf, enkel voor een bedrijf met een robot (`DEMO_ORDERS=off` zet dit uit) |
| Rit | de robot vraagt `myActiveTrip` en krijgt de oudste wachtende bestelling van zijn bedrijf en soort: een route over wegen van de winkel naar de klant, met als haltes `PICKUP` (begin van de route, de winkel) en `DROPOFF` (einde, de klant). **Een rit-id is voor één toewijzing:** de robot onthoudt de ritten die voorbij zijn (bezorgd, of door een technicus afgebroken met `RETURN`) en neemt ze nooit opnieuw. Geeft het platform een bestelling terug en biedt het ze opnieuw aan, ook aan dezelfde robot, dan krijgt ze een **nieuw rit-id** (`trip-order-42`, daarna `trip-order-42-2`). Anders weigert de robot ze voor altijd en blijft de bestelling aan hem toegewezen |
| Thuis | de robot onthoudt de plek van zijn `PICKUP` als zijn winkel en rijdt er na de levering naartoe, via de query `walkingRoute` (de weg tussen twee plaatsen; geen route gevonden: een rechte lijn) |
| Wegen | met `MAPBOX_TOKEN` Mapbox Directions (profiel `walking`), zoals het echte platform; zonder token of als Mapbox niet antwoordt de gratis OpenStreetMap-voetrouter; zonder internet een rechte lijn. `dev.mjs` leest het token uit `MAPBOX_TOKEN`, `platform-simulator/.env` of (enkel lezen) het token van de echte API |
| Probleem | meldt de robot `TILTED`, `SHAKEN`, `STUCK` of `PACKAGE_TAKEN`, dan zet het platform dat in de toestand van de robot (`tilted`, `errorCode` E-TILT / E-SHAKE / E-STUCK / E-THEFT, `errorText`). De seller-api kijkt om de 3 s naar de toestand van alle robots (`WATCH_ROBOTS=false` zet dat uit) en opent zelf een defect (gemeld door `robot`; gekanteld of gestolen = hoog, rest = gemiddeld), één keer per probleem |
| Opgelost | sluit iemand het defect, dan kiest de technieker wat de robot doet (`closeDefect(input: { next, cargoRemoved })`). Zit er nog eten in: eerst "eten eruit gehaald" aanvinken (kan in het sluit-venster zelf, dus waar het defect ook gesloten wordt), of kiezen: `RETURN_TO_SHOP` (terug naar de winkel, het eten is niet meer eetbaar) of `CONTINUE_DELIVERY` (doorrijden naar de klant). Zonder keuze weigert de API met `cargo_still_aboard`. Een vals alarm hoeft niets te kiezen en rijdt door. De seller-api vraagt dan het platform de robot te herstellen: `POST /robots/:id/recover { next: RETURN \| CONTINUE }` maakt de toestand schoon en stuurt het commando `RETURN` (de bestelling wacht op een andere robot) of `RESUME` (de robot gaat verder met zijn rit). `RESUME` is nieuw; een robot die het niet kent negeert het, een echt platform doet dit op zijn eigen manier. **Een robot, meer defecten, één voor één:** voor dezelfde robot kunnen er twee open defecten staan (een herstelling die heropend werd terwijl de robot intussen opnieuw een defect kreeg). Elk defect wordt **apart** gesloten en de robot blijft defect zolang er een open staat. Het platform krijgt `recover` pas bij het **laatste** open defect: wat er met het eten gebeurt, kiest de technieker dus ook pas dan; het eten dat eruit gehaald is, telt wel voor alle defecten van de robot. Wordt de robot vervangen, dan gaat hij uit dienst en sluiten zijn andere open defecten mee (`REPLACED`). **Herstel op de robot zelf:** drukt de technieker op de knop van de ESP32 of op *Hersteld* in de robot-app, dan meldt de robot een schone toestand (`reportCondition(input: { tilted: false, tiltDegrees: null, errorCode: null, errorText: null })`). Ziet de seller-api bij zijn volgende kijkronde (elke 3 seconden) dat het platform een schone toestand meldt voor een robot waarvan hij een probleem zag, dan sluit hij **alle** open defecten van die robot (`REPAIRED`, door `robot`) en vraagt het platform niets; een defect dat iemand typte voor een robot die nooit een probleem had, blijft open. Een platform dat `reportCondition` niet kent, wordt één keer gevraagd en daarna met rust gelaten |
| Lading | de robot meldt zelf of hij iets aan boord heeft (`reportCondition { hasCargo }`, enkel bij verandering; een platform zonder die oproep wordt genegeerd). Heeft de robot een sensor (de ESP32), dan meldt hij in dezelfde oproep ook de temperatuur ervan als `compartmentTemp`, per hele graad en enkel bij verandering: de site toont dan *Temperatuur vak* zoals de app. Het platform raadt het niet meer uit de bestelling. Komt de robot thuis aan de winkel, dan is zijn lading ingeleverd |
| Anoniem | de verkoper en de technieker krijgen nooit klantnamen, adressen of gerechten te zien. De seller-api laat aan de grens enkel de algemene woorden door (`anonymousCargo` / `anonymousAddress`, ook voor wat het platform stuurt en voor wat al opgeslagen is; migratie 5 ruimt een bestaande database op): de lading is `Bestelling #3 (eten)` of `Lading aan boord`, de plaats is `Bij de winkel`, `Onderweg`, `Bij een klant` of `Locatie`, met de kaartpositie. De platform-simulator doet hetzelfde bij het laden van een bewaarde toestand en noemt zijn verzonnen klanten `Klant 1` tot `Klant 6` zonder straat |
| Diefstal- of verliesdossier | De verkopers-API gebruikt de laatst bekende GPS-positie, tijd en anonieme telemetrie uit de robotconditie. Een diefstal gebruikt of opent een defect. Het dossier, de beoordeling van de melder en documenten blijven in de verkopers-API. Het bedrijfsplatform ontvangt via de bestaande robotoperaties de wijziging die volgt op herstel of vervanging, zoals de uitdienststelling van de oude robot en de registratie van de vervanger. Er is geen afzonderlijke dossier- of routewijzigingsmelding. |
| Lading nu | een open defect toont hoe de robot NU is (zit er nog eten in? waar staat hij?), niet hoe hij was toen het defect gemeld werd: de robot kan intussen geleverd hebben. Een gesloten defect bewaart het moment van melden. De platform-simulator maakt de lading leeg zodra een bestelling geleverd of teruggegeven is |
| Wachtrij | open defecten komen in een prioriteitswachtrij: eerst waarvoor een technieker is opgeroepen (de oproep die het langst wacht eerst), dan hulpvragen, dan eten aan boord, dan hoe erg, dan hoe lang open. De API stuurt ze zo (`defects(onlyOpen)`), het technieker-dashboard toont opgeroepen defecten bovenaan in een eigen blok "Opgeroepen: dit eerst" en ververst elke 10 s |
| Kaart | de technieker-weergave van de verkopers-PWA toont de plaats van de robot op een Mapbox-kaart (`VITE_MAPBOX_TOKEN`, door `dev.mjs` doorgegeven) met een pin en het spoor dat hij reed, en vraagt elke 8 s opnieuw zolang het defect open is. Zonder token: een pin op een gewoon blok |
| Bij de winkel | de robot meldt `ARRIVED`; na 4 s volgt het commando `LOCK` (de winkel laadt) |
| Bij de klant | `ARRIVED`; na 3 s `UNLOCK`; sluit niemand het deksel, dan volgt na 25 s `LOCK` en telt de bestelling als geleverd |
| Volgende | is de robot terug in de winkel, dan is hij weer vrij voor de volgende bestelling |
| Zichtbaar | `GET /demo` (pagina) en `GET /demo/orders` (JSON) op de platform-simulator, zonder login; de verkoper ziet de lading en de plaats van de robot in zijn toestand (`cargoSummary`, `location`), die het echte platform op zijn kaart kan volgen |
| Stille robot | meldt een robot 3 minuten niets, dan krijgt zijn bestelling een andere robot |

## 5. De eigen database

Een eigen **MongoDB** (`MONGODB_URI`, standaard poort 27028; in Docker een eigen container). Collecties: `robot_models`, `companies` (de kleine kopie, met `platformId`), `robots` (met `serial`, `apiKeyPrefix` en laatst bekende status, **zonder sleutel of hash**; een robot in het magazijn heeft nog geen bedrijf), `defects` (levenscyclus, toestand van de robot, plaats, veiligheidscontrole), `accounts`, `seller_roles` (rollen zijn data), `role_presets`, `audit` (logboek) en `_migrations`. **Niets wordt echt verwijderd**: overal soft delete (`deletedAt`), met een archief om uit te herstellen, en koude opslag (`coldAt`) voor oude defecten en logregels.

## Wat het platform er voor de feedback van 16/10 (#137) bij moet kunnen

De seller-API vraagt het platform (HTTP + JSON, `Authorization: Bearer <token>`) ook om:

| Methode en pad | Wat |
| --- | --- |
| `GET /companies/:id/roles?withArchived=true` | Rollen van een bedrijf, met `names` per taal (nl, en, fr, de) en `archivedAt` |
| `PATCH /companies/:id/roles/:roleId` | Naam, namen per taal en rechten wijzigen (de vergrendelde beheerdersrol niet) |
| `POST /companies/:id/roles/:roleId/archive` en `/restore` | Soft delete van een rol (vervangt `DELETE`) |
| `POST /robots/:id/reinstate` | Een robot weer in dienst nemen (de sleutel werkt weer) |
| `GET /robots/conditions?ids=a,b` | De toestand van robots: gekanteld, eten aan boord, klep, temperatuur, foutcode, plaats, online, batterij en het laatste robotsignaal. Zonder laatst ontvangen signaal is de tijd leeg. |
| `PUT /robots/:id/condition` | Alleen voor de simulator: de toestand met de hand zetten |

De robot-app meldt zijn toestand met de GraphQL-mutation `reportCondition(input)` (zelfde `x-api-key` als `reportTelemetry`). Ondersteunt een platform dit (nog) niet, dan toont de verkopers-PWA de toestand als onbekend: alles blijft werken.
