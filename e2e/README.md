# Browsertests van de demo (Playwright)

Playwright drijft een echte browser tegen de **draaiende demo**: de verkopers-website (`seller-pwa`), onze eigen API
(`seller-api`), de `platform-simulator` en MongoDB. Dat is de laag die unit-tests niet dekken: de website als geheel, met
de echte API en echte data. De fout van #208 (een robot die op de website defect bleef terwijl de robot-app hem als
hersteld toonde) zat precies daar.

```bash
npm run dev            # in de root, in een ander venster: simulator, API, website, MongoDB
npm run e2e            # deze tests; Playwright start zelf een browser
```

De eerste keer vraagt Playwright zijn eigen browser: `npm --prefix e2e exec playwright install chromium`. Vanuit de root start `npm run check -- --only=demo --strict` een verse Docker-stack voor de demo- en PWA-tests. `npm run check -- --only=pkce --strict` gebruikt een eigen Docker-stack met Keycloak.

| Bestand | Wat het bewijst |
| --- | --- |
| `tests/login.spec.ts` | een bezoeker moet inloggen en komt op de bedrijven; uitloggen vraagt opnieuw een login; de taalkeuze verandert de teksten en blijft bewaard |
| `tests/defects.spec.ts` | een robot met een open defect is defect en is weer gezond na het sluiten; **een robot met twee open defecten staat op zijn pagina met allebei, blijft defect als je er één sluit en is pas gezond na het laatste** (de regel van #208 is omgekeerd) |
| `tests/dossier.spec.ts` | een diefstal melden, het dossier als **PDF en PNG downloaden** (echte bestanden: `%PDF-1.4`, PNG-handtekening, de tekst erin), de status zetten, het dossier uit de lijst afsluiten en het terugvinden met een filter; zonder beschrijving is er geen dossier ([#2](https://github.com/afsd-mct/26-ratty-raccoon-lukas/issues/2)) |
| `tests/robots.spec.ts` | een robot met een open defect toont dat op zijn pagina en linkt naar het defect; een nieuwe robot krijgt zijn sleutel één keer te zien |
| `tests/pwa.spec.ts` | het manifest vraagt een zelfstandig venster en de service worker houdt het inlogscherm beschikbaar tijdens een offline herlaadbeurt |
| `tests/pkce.spec.ts` | Keycloak ontvangt een S256-challenge, de browser wisselt de code in met de passende verifier en de API accepteert het access token |

## Hoe ze werken

- **Eén voor één.** De tests delen één demodatabase, dus ze draaien na elkaar (`workers: 1`); anders sluiten ze elkaars
  defecten.
- **Op de demodata.** Ze gebruiken de robot `Demo Food Bot` van `Demozaak` (die heeft geen defect in de seed) en sluiten
  alles wat ze openen, zodat de demo bruikbaar blijft. `ensureNoOpenDefect` ruimt eerst op, ook als een vorige run
  halverwege stopte.
- **De sleutel-test laat één robot staan** (er is geen knop om een robot weg te halen). De demodata terugzetten:
  `AUTH_MODE=dev SEED_DEMO=true npm run cli --prefix seller-api -- reset` — met `npm run dev` draait de stack al met die
  twee instellingen.
- **Zonder Firebase.** De tests werken in de demomodus: `npm run dev` zet `AUTH_MODE=dev`, elk wachtwoord
  werkt en het e-mailadres moet van een medewerker zijn (zie [`../seller-pwa/.env.example`](../seller-pwa/.env.example)).
  Met Firebase-waarden in `seller-pwa/.env` moet je een echt wachtwoord invullen en werkt `login-dev-note` niet.
- **Een schone database:** de demodata blijft tussen runs bewaard in je thuismap (`~/.cache/robotverkoper-mongo`). Zijn de tests daar door eerder handwerk van slag, start dan een eigen stack: `MONGO_DATA_DIR=<een lege map> STATE_FILE=<een bestand> HARDWARE=off npm run dev`.
- **Een andere poort:** `E2E_BASE_URL=http://localhost:5174` (standaard is dat al zo).

## Nakijken

```bash
npm run e2e:headed     # met een zichtbaar browservenster
npm run e2e:ui         # de Playwright-UI: stap voor stap kijken
npm run report         # het rapport van de laatste run
npm run type-check     # de tests zelf nakijken
```

Bij een fout bewaart Playwright een **trace** in `test-results/`: `npx playwright show-trace <bestand>` toont de klikken,
de DOM en het netwerk van dat moment. In de root is het ook een stap van de controle:
`npm run check -- --only=browser` (die vraagt een draaiende demo).
