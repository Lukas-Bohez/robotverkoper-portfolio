# seller-pwa: de PWA voor de verkopers van de robots

Realtime defectenupdates stoppen de tijdelijke polling zodra de subscription herstelt. De opdrachtcontrole en resterende demonstratiepunten staan in [de controle van 18 november](../docs/controle-opdracht-2026-11-18.md).

De kaart vraagt een publiek Mapbox-token. Zet `VITE_MAPBOX_TOKEN=pk...` in `seller-pwa/.env.local` voor lokaal gebruik en herstart de demo. Voor Docker geef je `VITE_MAPBOX_TOKEN` of `MAPBOX_TOKEN` mee via de Compose-omgeving. Bij de productieversie moet de PWA opnieuw gebouwd worden omdat Vite de configuratie bij het bouwen opneemt. Bij een ontbrekend token of een kaartfout blijft de locatie leesbaar met een uitleg.

De verkopersapp toont op smallere schermen een inklapbaar hoofdmenu. Escape sluit het menu en zet de focus terug op de menuknop. De springlink zet toetsenbordfocus op de inhoud. Dialoogvensters houden Tab bij de zichtbare bediening. Brede tabellen scrollen binnen hun kaart.

De PWA van het project. Ze is voor de mensen die de robots **verkopen**: de robotfabrikant, "superadmin" genoemd in de klantfeedback ([#129](https://github.com/afsd-mct/26-ratty-raccoon/issues/129), zie [`docs/klantfeedback-129.md`](../docs/klantfeedback-129.md)).

Eigenaar: **Lukas** (zie [`../README.md`](../README.md)). De app staat buiten de npm-workspaces (eigen `package.json` en lockfile) en praat **alleen met de [`seller-api`](../seller-api/)**, niet met de API van het platform. Het ontwerp staat eerst in Figma (pagina's Inspiratie, Components en Design).

## Wat het doet

- **Inloggen** met e-mail en wachtwoord via Firebase of de [PKCE-demo met Keycloak](../docs/release.md#inloggen-met-pkce). In de lokale demobuild werkt het docentaccount met een demopaswoord.
- **Bedrijven:** lijst met aantal robots en defecten, nieuw bedrijf maken, en per bedrijf twee knoppen: **Robots openen** en **Rollen openen** (zo is het rollenscherm bereikbaar, zoals in het Figma-ontwerp). Geen personeel, klanten of e-mailadressen in beeld.
- **Robots per bedrijf:** lijst met een duidelijke statusbadge (online, offline, defect) en batterij, en een robot aanmaken en toekennen. Eén soort etenrobot: geïsoleerd, dus geen warm, koud of neutraal. De **API-sleutel wordt één keer getoond** en gaat vanzelf naar de robot-app die wacht; kopiëren kan ook.
- **Defecten:** een defect melden, een technieker kiezen of oproepen, een robot **vervangen** (oude robot bevestigen met QR of serienummer, vrije vervanger scannen of kiezen uit voorraad, lading behandelen en nieuwe sleutel ophalen) of het defect sluiten. Dat gebeurt op de **pagina van het defect**; de pagina van een robot is een overzicht met al zijn open defecten. Een robot met meer defecten blijft defect tot het laatste gesloten is: je lost ze één voor één op.
- **Dossiers van diefstal en verlies** ([#2](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/2), [`../docs/klantfeedback-2.md`](../docs/klantfeedback-2.md)): *Diefstal of verlies melden* in het ⋯-menu van een robot maakt een dossier met een nummer (`DOS-2026-0001`): wat is er weg (de robot en de goederen met aantal en waarde), waar, wanneer, het nummer van het proces-verbaal en wat ermee gebeurd is (open, teruggevonden, niet teruggevonden, afgesloten). Het formulier toont de laatst gemelde locatie, tijd en toestand. De melder geeft aan of de positie overeenkomt met het incident. Een bevestigde diefstallocatie krijgt een vaste pin op het dossier. Een diefstal opent zelf een defect, zodat de robot meteen vervangen kan worden. Het dossier is te **downloaden als PDF en als PNG**, voor de verzekering en de politie; de verzekeringsaanvraag zelf zit niet in de PWA.
- **Accounts en rollen** van een bedrijf: rollen maken uit blokken permissies. **Bekijken als rol**: zien wat een rol ziet, zonder iets te kunnen wijzigen.
- **Team:** eigen medewerkers, hun rollen en het logboek. Team, logboek, archief en rollenpresets gebruiken kaarten op smalle schermen. Tik of klik op een e-mailadres om het volledig te zien en te kopiëren. Op een telefoon kies je één rol tegelijk bij Rollen en rechten. Aangevinkte wijzigingen blijven bewaard als je van rol wisselt.
- Nederlands, Engels, Frans en Duits (één JSON-bestand per taal), mobiel en desktop, donkere modus via de tokens. Installeerbaar als app (PWA), werkt offline als schil.

## Starten

```bash
npm run dev              # in de root: MongoDB + platform-simulator + seller-api + deze PWA op http://localhost:5174
```

Of alleen deze app, met de seller-api al aan het draaien op `http://localhost:4200`:

```bash
cd seller-pwa
cp .env.example .env     # Firebase-waarden. Zonder: lokale demo-logins via npm run dev
npm install
npm run dev
```

`VITE_API_URL` wijst naar de seller-api (standaard `http://localhost:4200`). Nodig voor echte logins: `VITE_FIREBASE_*` in `.env` en de seller-api met `AUTH_MODE=firebase`.

## Code

| Map | Inhoud |
| --- | --- |
| `src/api/types.ts`, `src/graphql/` | de types (gegenereerd uit het schema van de API, pakket [`../seller-types/`](../seller-types/)) en de GraphQL-documenten per onderwerp |
| `src/stores/` | Pinia: `auth` (Firebase, OIDC en lokale demo), `me` (rol en rechten), `companies`, `robots`, `defects`, `dossiers`, … |
| `src/composables/` | `useLoad` en `useAction` (laden, fout, bezig), realtime, taal, `useDossierFiles` (de bestanden van een dossier) |
| `src/lib/` | hulpfuncties. Het dossier: `paper.ts` (opmaak van een A4-document), `pdf.ts` (PDF 1.4 zonder pakket), `png.ts` (de afbeelding via een canvas), `dossier-document.ts` (wat er in het dossier staat, in de taal van de lezer), `dossier-form.ts`, `download.ts` |
| `src/router/` | de routes en de bewaker: eerst inloggen, dan de rol, dan het recht van de pagina |
| `src/views/`, `src/components/` | de schermen van de Figma-flow |
| `src/i18n/`, `src/locales/` | vier talen; een test bewaakt dat elke taal dezelfde teksten en invulplaatsen heeft |

## Controleren

```bash
npm run test:unit        # Vitest
npm run type-check       # vue-tsc
npm run build            # productiebuild + typecheck
```

## Kanttekeningen

- **Firebase-adressen:** de app draait op `localhost:5174`; `localhost` staat standaard bij de toegestane domeinen van Firebase. Staat de app op een eigen adres, voeg dat dan toe bij *Authentication → Settings → Authorized domains*.
- **Rechten:** de knoppen volgen de rol, maar de **API beslist** bij elke oproep. Een schermfilter is geen beveiliging.
- **Controle:** `npm run check` in de root (type-check, lint, tests en build); GitHub Actions wordt niet gebruikt.

### Extra demostappen bij issue #22

- **Bedrijven → Magazijn** registreert een gebouwde robot en toont het QR-label. Een gebruiker met leesrechten ziet de voorraad. Voor registratie is het aparte recht `robots:stock` nodig. De beheerder kan het via rollen toekennen.
- Bij een lopend diefstaldossier kan de technieker de oude robot identificeren aan de hand van het dossier en rechtstreeks naar de voorraadselectie. Een lege voorraad kan worden vernieuwd nadat een bevoegde collega ze aanvult.
- **Dossiers** kun je zoeken op nummer, robot en bedrijf. Bij afgesloten dossiers verschijnt het incidentjaar zodra er meerdere jaren zijn. De teruglink op een dossier herstelt de filters of de gekozen melding op de diefstalkaart. Bij **Robotdefecten** verschijnen de jaarchips onder **Opgelost**. Open en Onderweg tonen alle actieve defecten.
- Nieuwe en gewijzigde dossiers verschijnen automatisch in de lijst. Op de detailpagina volgt het voorbeeld de opgeslagen versie. Wie intussen een concept heeft getypt, kan wijzigingen in verschillende velden samenvoegen. Bij overlap toont het formulier beide waarden en vraagt het welke versie je wil bewaren. Pas wanneer je opslaat, worden de wijzigingen gedeeld. Na een verbindingsfout bij het openen kun je hetzelfde dossier opnieuw proberen. Een statusactie bovenaan bevestigt de status en vermeldt of er nog edits in het concept staan. [Ontwerp en browsertest](../design/README.md#dossierconcept-samenvoegen)
- De kleurkiezer toont de knop en badge in licht en donker en kan de standaardkleur herstellen.

### Bedrijven en dispatch

Het bedrijvenoverzicht telt actieve bedrijven, robots en open defecten. Zoeken kan op naam en adres. De defectenlink van een bedrijf opent de lijst met een bedrijfsfilter in de URL. De dispatcher vergelijkt open taken en bevoegdheden in de toewijzingsdialoog. Na een gelijktijdige wijziging kan de dispatcher de actuele toewijzing ophalen en opnieuw kiezen. Een reistijd op het defectscherm hoort bij de ingelogde, toegewezen technieker.
