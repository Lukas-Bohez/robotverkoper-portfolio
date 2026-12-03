# seller-api: de eigen API en database van de verkopers

De API achter de [`seller-pwa`](../seller-pwa/). Ze is gebouwd met **NestJS, GraphQL (code first) en MongoDB**, heeft een **eigen database** en praat met het platform van de bedrijven via één kleine poort (zie [`../CONTRACT.md`](../CONTRACT.md)). In de demo is dat platform de [`platform-simulator`](../platform-simulator/).

- NestJS, `@nestjs/graphql` + Apollo, TypeORM (MongoDB), DataLoader, subscriptions (graphql-ws), class-validator, migraties, vitest en supertest. `npm run db:memory` start een MongoDB zonder Docker.
- Login met Firebase Admin of een OIDC-access token voor de [PKCE-demo](../docs/release.md#inloggen-met-pkce). Voor de lokale demo zonder identiteitsprovider is er `AUTH_MODE=dev`.
- Alles wat de API bewaart is soft delete: er wordt nergens echt verwijderd (een test bewaakt dat).

## Starten

```bash
cd seller-api
npm install
cp .env.example .env     # past de instellingen aan; zonder .env gelden de standaardwaarden
npm run db:memory        # een MongoDB zonder Docker, in een ander venster
npm run start:dev         # http://127.0.0.1:4200/graphql (herstart bij elke wijziging; `npm run build && npm run start:prod` zonder)
```

Gemakkelijker: `npm run dev` in de root start deze API samen met de simulator, de MongoDB en de website.

| Instelling | Standaard | Wat |
| --- | --- | --- |
| `AUTH_MODE` | `firebase` | `firebase` controleert Firebase-ID-tokens en vraagt `FIREBASE_PROJECT_ID`. `oidc` controleert access tokens. `dev` ondersteunt lokale demo-logins buiten productie |
| `OIDC_ISSUER`, `OIDC_JWKS_URL`, `OIDC_AUDIENCE`, `OIDC_CLIENT_ID` | | Vereist bij `AUTH_MODE=oidc`. De API controleert de handtekening, uitgever, doelgroep en client van elk token |
| `SELLER_ADMIN_EMAILS` | | wie beheerder (superadmin) is vanaf het begin, komma's ertussen. In de demo (`npm run dev`, Docker) zijn dat `docent@howest.be` en `lukas@example.com` |
| `MONGODB_URI` | `mongodb://127.0.0.1:27028/seller` | onze eigen database |
| `PLATFORM_URL`, `PLATFORM_TOKEN` | `http://127.0.0.1:4100`, `dev-platform-token` | het platform (de simulator) |
| `ROBOT_API_URL` | `PLATFORM_URL` + `/graphql` | waar een robot verbindt, gaat mee met de sleutel naar de simulator |
| `CORS_ORIGINS` | `http://localhost:5174,http://127.0.0.1:5174` | welke websites de API mogen aanroepen |
| `BIND_HOST` | `127.0.0.1` | enkel deze pc. `0.0.0.0` laat een gsm op het netwerk erbij |
| `SEED_DEMO` | `false` | vult een lege database met demorobots en defecten (nooit in productie) |
| `REQUIRE_VERIFIED_EMAIL` | in Firebase-productie `true` | vereist een bevestigd Firebase-adres. In OIDC-modus is een bevestigd adres altijd verplicht |

## Wat ze doet

Eén GraphQL-eindpunt op `/graphql` (queries, mutaties en subscriptions over websocket). Elke operatie vraagt een recht; het schema staat in `dist/schema.gql` na `npm run generate:graphql` en is de bron van de types van de PWA ([`../seller-types/`](../seller-types/)).

| Onderwerp | Operaties | Recht |
| --- | --- | --- |
| Wie ben ik | `me`, `health` (open) | elke ingelogde |
| Bedrijven | `companies`, `company`, `createCompany`, `setCompanyBrandColor`, `removeCompany`, `restoreCompany` | `companies:*` |
| Robots | `robots`, `robot`, `robotByCode`, `stockRobots`, `robotModels`, `createRobot` (de sleutel komt **één keer** terug), `removeRobot`, `restoreRobot` | `robots:*` |
| Defecten | `defects`, `defectsByStatus`, `defect`, `nearbyDefects`, `reportDefect`, `assignDefect`, `claimDefect`, `releaseDefect`, `arriveAtDefect`, `updateDefectChecklist`, `removeDefectCargo`, `closeDefect`, `reopenDefect`, `replaceRobot`, `callTechnician`, `requestHelp`, `technicians`. Een robot kan meer open defecten hebben (`Robot.openDefectIds`); elk wordt **apart** gesloten en de robot blijft defect tot het laatste, dan pas hoort het platform dat hij verder kan | `defects:*`, `robots:replace` |
| **Dossiers van diefstal en verlies** | `dossiers`, `dossier`, `createDossier`, `updateDossier`, `dossierChanged` | `defects:read` (bekijken en volgen), `defects:report` (maken en aanpassen) |
| Rollen van bedrijven | `companyRoles`, `createCompanyRole`, `updateCompanyRole`, `copyCompanyRole`, `rolePresets`, `applyRolePreset`, … | `company-roles:manage` |
| Team | `accounts`, `addAccount`, `sellerRoles`, `createSellerRole`, `auditLog` | `accounts:manage`, `roles:manage`, `audit:read` |
| Archief | `archive`, `restoreArchived`, `moveToColdStorage`, `coldStorageYears` | `archive:*` |
| De simulator | `waitingPairings`, `createPairing`, `collectPairing`, `deliverToSimulator`, `simulatorFleet`, `connectSimulatorRobot`, `simulatorReplacement` | `robots:create` (of het geheim van de koppeling) |
| Realtime | subscriptions `defectsChanged`, `defectUpdated`, `technicianCalled`, `waitingPairingsChanged` | |

Bij een vervanging is een code van een vrije magazijnrobot van hetzelfde type verplicht. De API controleert de voorraad opnieuw bij het bevestigen. Dispatch kan de huidige toewijzing meesturen als voorwaarde voor een wijziging.

Fouten komen als GraphQL-fout met een stabiele `extensions.domainCode` (bijvoorbeeld `robot_not_in_stock`); de website vertaalt die code in vier talen.

### Dossiers (diefstal en verlies, [#2](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/2))

Een dossier legt vast wat er gestolen of verloren is, voor de verzekering en de politie ([`../docs/klantfeedback-2.md`](../docs/klantfeedback-2.md)).

- `createDossier(robotId, input)`: soort `THEFT` of `LOSS`, tijdstip, plaats (tekst), omschrijving, goederen (aantal en waarde), nummer van het proces-verbaal. De API legt vast hoe de robot **op dat moment** was (naam, serienummer, model, bedrijf, laatst gehoord, en de **GPS-positie**: wat het platform van de robot hoort, anders de laatste positie die de robot stuurde, anders de plek van zijn defect), zodat het dossier klopt ook als de robot later vervangen of uit dienst gehaald wordt. De melder kan de getoonde GPS-positie bevestigen of aanduiden dat ze afwijkt. Bij een bevestiging controleert de API opnieuw de coördinaten. Zonder goederen worden de goederen genomen die het platform in de robot meldt (anoniem: "Lading aan boord").
- Bij **diefstal** opent de API een defect met ernst *groot* (of gebruikt het open defect van de robot), zodat de robot vervangen kan worden met de bestaande flow. Een verlies van goederen raakt het defect niet.
- `updateDossier(id, input)`: status (`OPEN`, `RECOVERED`, `NOT_RECOVERED`, `CLOSED`), toelichting, plaats, nummer van het proces-verbaal, goederen. Elke wijziging komt met e-mailadres en tijd in `history`; een aanroep die niets verandert schrijft niets.
- De PWA stuurt de laatst ingelezen `version` mee als `expectedVersion`. MongoDB controleert de versie bij het opslaan. Bij een gelijktijdige wijziging krijgt de verliezende schrijfactie de domeincode `dossier_changed` (409). Bestaande dossiers zonder opgeslagen versie beginnen op 0.
- `dossierChanged(dossierId: ID)` geeft na aanmaak of wijziging het dossier-ID door. Zonder filter volgt de PWA de lijst. Op de detailpagina volgt ze het geopende dossier en haalt ze de bijgewerkte velden op via de normale query.
- Nummers: `DOS-<jaar>-<volgnummer>`. `dossiers(status, robotId, defectId)` geeft de nieuwste eerst.
- Het logboek krijgt `dossier.created` en `dossier.updated`.

## Code

| Map | Inhoud |
| --- | --- |
| `src/main.ts`, `app.module.ts`, `config/` | opstarten, instellingen en wat niet samen mag (bv. dev-logins in productie) |
| `src/authentication/` | Firebase-, OIDC- en lokale demotokens, de rechten (`permissions.ts`) en de wachter voor elke operatie |
| `src/companies/`, `robots/`, `defects/`, `dossiers/` | wat er gebeurt: bedrijven, robots, defecten en vervangen, dossiers (`entities/`, `dto/`, `*.service.ts`, `*.resolver.ts`) |
| `src/roles/`, `role-presets/`, `seller-roles/`, `accounts/` | rollen van bedrijven, presets, rollen en medewerkers van het team |
| `src/archive/`, `audit/`, `preferences/`, `pairings/` | archief en koude opslag, logboek, voorkeuren, de sleutel van de PWA naar de simulator (enkel in het geheugen) |
| `src/platform/` | `PlatformGateway` en de HTTP-versie: de poort naar het platform |
| `src/common/` | `DomainException` en de vorm van fouten, anonimiseren van wat het platform meldt, geo- en Mongo-hulpjes, beveiliging (helmet, CORS), realtime. DataLoaders staan bij hun onderwerp (bijvoorbeeld `defects/defects.loaders.ts`) |
| `src/database/` | TypeORM, de migraties |
| `src/seed/` | de robotmodellen en de demodata |
| `src/generate-schema.ts` | schrijft `dist/schema.gql` zonder de API of de database te starten |

## Controleren

```bash
npm test                  # unit-tests (vitest)
npm run test:e2e          # e2e-tests met een MongoDB in het geheugen
npm run type-check
npm run lint
npm run generate:graphql  # schrijft dist/schema.gql; daarna `npm run generate` in seller-types
```

De e2e-tests starten de echte app met een MongoDB in het geheugen en een nagemaakt platform. Eén ervan loopt elke operatie van het schema af (zonder login, zonder rol). De sleutel van een robot staat in geen enkele collectie en in geen logboek (een test bewaakt dat).

De mutatie `addStockRobot` vereist `robots:stock` en hergebruikt de bestaande voorraadregistratie. De robot krijgt een serienummer en QR-label. De platformkoppeling en sleutel ontstaan pas bij de effectieve toekenning.
