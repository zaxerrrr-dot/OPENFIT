<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img src="docs/assets/hero-dark.svg" alt="OpenFIT – your food diary, your server, your data" width="100%">
  </picture>
</p>

<p align="center">
  <b>English</b> · <a href="README.pl.md">Polski</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-c0271f"></a>
  <img alt="PWA" src="https://img.shields.io/badge/PWA-offline%20ready-5a0fc8">
  <img alt="iOS" src="https://img.shields.io/badge/iOS-15.5%2B-000000?logo=apple&logoColor=white">
  <img alt="Languages: English, Polski" src="https://img.shields.io/badge/languages-EN%20%C2%B7%20PL-2f81f7">
  <img alt="Self-hosted" src="https://img.shields.io/badge/self--hosted-docker%20compose-2496ed?logo=docker&logoColor=white">
  <a href="#works-with-opengym--plug-and-play"><img alt="Works with openGym" src="https://img.shields.io/badge/works%20with-openGym-e5322d"></a>
</p>

# OpenFIT

**OpenFIT is a self-hosted food diary.** Log what you eat in grams, see calories and macros against a goal that
is explained to you line by line, scan barcodes, and keep the whole thing – accounts, diary, product databases – on
a server you control. It installs as a PWA, builds as an iPhone app with Apple Health, speaks English and Polish,
and plugs straight into [openGym](https://github.com/DuarteSantos8/openGym).

No ads, no subscriptions, no tracking. Food data comes from open databases:
Open Food Facts, USDA FoodData Central and CIQUAL.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/en-today.webp" width="230" alt="Today: calories left, macros, water, weight"><br><sub><b>Today</b> – kcal left, macros, water</sub></td>
    <td align="center"><img src="docs/screenshots/en-search.webp" width="230" alt="Search results with kcal per 100 g"><br><sub><b>Search</b> – kcal and macros per 100 g</sub></td>
    <td align="center"><img src="docs/screenshots/en-scanner.webp" width="230" alt="Barcode scanner"><br><sub><b>Scanner</b> – EAN / UPC</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/en-product.webp" width="230" alt="Adding a product in grams"><br><sub><b>Add</b> – grams first, portions one tap away</sub></td>
    <td align="center"><img src="docs/screenshots/en-assistant.webp" width="230" alt="Assistant: write what you ate"><br><sub><b>Assistant</b> – write what you ate</sub></td>
    <td align="center"><img src="docs/screenshots/en-history.webp" width="230" alt="History: weekly calories and weight"><br><sub><b>History</b> – week, balance, weight</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/en-survey.webp" width="230" alt="Onboarding survey"><br><sub><b>Survey</b> – a minute, skippable</sub></td>
    <td align="center"><img src="docs/screenshots/en-goal-explained.webp" width="230" alt="How the goal is calculated"><br><sub><b>“How these numbers are calculated”</b></sub></td>
    <td align="center"><img src="docs/screenshots/en-opengym.webp" width="230" alt="Connect to openGym with a pairing code"><br><sub><b>Connect to openGym</b> – one code</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/en-desktop.webp" width="820" alt="OpenFIT on a computer"><br>
  <sub>The same app on a computer.</sub>
</p>

<details>
<summary><b>Polski interfejs</b> (the same screens in Polish)</summary>
<br>
<table>
  <tr>
    <td align="center"><img src="docs/screenshots/pl-today.webp" width="230" alt="Dziś"><br><sub>Dziś</sub></td>
    <td align="center"><img src="docs/screenshots/pl-search.webp" width="230" alt="Wyszukiwarka"><br><sub>Wyszukiwarka</sub></td>
    <td align="center"><img src="docs/screenshots/pl-scanner.webp" width="230" alt="Skaner"><br><sub>Skaner</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/pl-goal-explained.webp" width="230" alt="Skąd te liczby"><br><sub>„Skąd te liczby”</sub></td>
    <td align="center"><img src="docs/screenshots/pl-assistant.webp" width="230" alt="Asystent"><br><sub>Asystent</sub></td>
    <td align="center"><img src="docs/screenshots/pl-opengym.webp" width="230" alt="Połącz z openGym"><br><sub>Połącz z openGym</sub></td>
  </tr>
</table>
</details>

<sub>Screenshots show a demo account; the products come from Open Food Facts (ODbL).</sub>

## Features

**Diary**
- Six meals through the day, from breakfast to snacks.
- **Grams by default** – every list shows kcal and macros per 100 g; portions from the database are one tap away.
- Quick kcal entry, water, weight, a note for the day, weekly history with balance against your goal.

**Finding food**
- Fast search with typo correction over millions of products; **products sold in Poland come first**, then the
  rest of Open Food Facts, then generic foods (USDA, CIQUAL) with Polish names.
- **Barcode scanner** (EAN-13, EAN-8, UPC) in the browser and, natively, in the iPhone app.
- Your own products and **recipes** built from ingredients.

**Goals you can check**
- A one-minute survey proposes calories and macros with the **Mifflin–St Jeor** formula, activity level and your
  pace – and shows every step under *“How these numbers are calculated”*
  ([the algorithm, in Polish](docs/ALGORYTM-CELOW.md)). A floor on calories is always applied.
- Separate goal for training days; a new proposal when your weight changes.

**Everywhere**
- **PWA**: installable, works offline, syncs when the connection is back.
- **iOS app** (Capacitor): native scanner and **Apple Health** – writes meals as nutrition data (numbers and the
  meal name only), reads weight, active energy, steps and workouts.
- **English and Polski** – the interface follows the browser (Polish for Polish browsers, English for everyone
  else) and each account can pin its own language.

**Assistant and connector** (both optional)
- **Claude text assistant**: write “2 eggs and a slice of bread with butter” and get a list of foods to approve.
  Calories and macros are always computed from the database, never by the model. Needs your own Anthropic API key.
- **MCP connector for Claude / ChatGPT**: add your OpenFIT as a custom connector (OAuth) and log meals from a chat.

**For whoever runs it**
- **Multiple accounts** with full data isolation, open / invite-only / closed registration, passkeys.
- **Admin panel**: accounts, reset codes, invites. Export and delete-account for every user.
- Hardened by default: read-only API container, no public API, `noindex`, strict CSP, rate limits.

## Works with openGym – plug and play

OpenFIT speaks openGym's **openNutrition** protocol (`opennutrition.summary.v1`). Any openGym instance – the
official one, your own, a fork – connects to it **without a single change in openGym**.

1. **In OpenFIT**: *More → Connect to openGym → Generate a pairing code*
   (in Polish: *Więcej → Połącz z openGym → Wygeneruj kod parowania*).
   The code has 8 characters, works once and expires after 10 minutes.
2. **In openGym**: *Settings → Integrations → Sister apps → openNutrition*
   - **openNutrition address** – the address of your OpenFIT, e.g. `https://fit.example.com/fit`
   - **Code or token** – the 8-character code → **Link**
3. Done. openGym shows “Connected”; your daily nutrition appears next to your workouts.

| | |
|---|---|
| **What openGym gets** | Daily totals only: kcal, protein, carbs, fat, fibre, your energy and protein goals, the number of protein meals and the fasting window. |
| **What never leaves OpenFIT** | Meals, food names, barcodes, weight, notes, the product databases. openGym cannot read them and does not store them. |
| **Who can read** | Only the device that redeemed the code (it keeps a token). Each OpenFIT account pairs separately and exposes only its own totals. |
| **Disconnecting** | In OpenFIT: *Connect to openGym → Revoke* (openGym immediately shows “Needs attention”). In openGym: *Unlink*. |

On the server the integration is one switch, `INTEGRATION_ENABLED=1` (the default in `docker-compose.yml`). The two
integration routes accept any origin, never credentials – authorisation is the code or the token – and are
rate-limited; `INTEGRATION_ORIGINS` narrows them to listed origins. The contract lives in
[`contract/schemas/summary.v1.schema.json`](contract/schemas/summary.v1.schema.json) and is tested against an
unmodified copy of openGym's client.

## Quick start

You need Docker with the compose plugin, Python ≥ 3.9 (for building the food databases) and a reverse proxy with TLS
for anything beyond localhost.

```bash
git clone https://github.com/zaxerrrr-dot/OPENFIT.git openfit && cd openfit

# 1. settings
cp .env.example .env && chmod 600 .env        # edit FIT_ORIGINS / FIT_RP_ID for your domain

# 2. data directory (outside the repository; uid 1000 = the user inside the container)
sudo mkdir -p /var/lib/openfit/dane /var/lib/openfit/zrodla /var/lib/openfit/tmp
sudo chown -R 1000:1000 /var/lib/openfit

# 3. build and start → http://127.0.0.1:18795/fit/
docker compose up -d --build

# 4. first account = owner + administrator (asks for a password, min. 12 characters)
tools/zaloz-konto.sh yourname

# 5. food databases (USDA and CIQUAL take a minute; Open Food Facts is a download of over 1 GB
#    and needs 15 GB of free disk while it builds). CIQUAL needs the Python package openpyxl.
sudo python3 -I tools/import/zbuduj.py --tylko usda,ciqual
sudo python3 -I tools/import/zbuduj.py --tylko off
```

The API picks up new or rebuilt databases on the fly. A weekly refresh can run from the systemd timer in
`tools/import/systemd/`.

**Reverse proxy.** The web container listens on `127.0.0.1:18795` and serves the app under `/fit/`. Minimal nginx:

```nginx
server {
  server_name fit.example.com;
  listen 443 ssl;                       # + your certificates
  location /fit/ {
    proxy_pass http://127.0.0.1:18795;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
  # only if you enable the MCP connector (OAuth discovery at the domain root):
  location /.well-known/ { proxy_pass http://127.0.0.1:18795; proxy_set_header Host $host; }
}
```

**iPhone app.** Built on your own Mac with Xcode (a free Apple ID is enough):
`./scripts/zbuduj-lokalnie.command` – see [docs/BUDOWA-IOS.md](docs/BUDOWA-IOS.md) (Polish).

## Configuration

Everything is set in `.env` next to `docker-compose.yml`; [`.env.example`](.env.example) documents each variable.

| Variable | What it does | Default |
|---|---|---|
| `BASE_PATH` | Sub-path the app is served under | `/fit` |
| `OPENFIT_BIND`, `OPENFIT_PORT` | Host address and port of the web container | `127.0.0.1`, `18795` |
| `OPENFIT_DIR` | Data directory on the host (`dane/` diary, `zrodla/` databases) | `/var/lib/openfit` |
| `TRUSTED_PROXY` | Reverse proxy whose `X-Forwarded-For` is trusted | `172.16.0.0/12` |
| `FIT_ORIGINS`, `FIT_RP_ID` | Public origin(s) and the passkey domain | – |
| `FIT_PUBLIC_URL` | Public address (links in e-mails, MCP connector) | – |
| `REGISTRATION`, `INVITE_ONLY`, `FIRST_USER_WEB` | Who can create accounts | open |
| `LEGAL`, `LEGAL_VERSION` | Require acceptance of your terms and privacy policy at sign-up | off |
| `SMTP_URL`, `MAIL_FROM` | Password reset by e-mail (otherwise: a code from the administrator) | off |
| `INTEGRATION_ENABLED`, `INTEGRATION_ORIGINS` | openNutrition integration for openGym | on, any origin |
| `ANTHROPIC_API_KEY` | Enables the Claude assistant (each account still opts in and has limits) | off |
| `MCP_ENABLED` (+ `MCP_*` limits) | MCP connector for Claude / ChatGPT at `<FIT_PUBLIC_URL>mcp` | off |

The app name lives in one place (`frontend/app.config.json`, `api/config/app.json`) if you want to rebrand a fork.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    PWA["Browser / PWA<br/>offline, IndexedDB"]
    IOS["iPhone app<br/>Capacitor · scanner · Apple Health"]
    GYM["openGym<br/>any instance"]
    AI["Claude / ChatGPT<br/>MCP connector"]
  end
  RP["Your reverse proxy<br/>TLS"]
  subgraph compose["docker compose"]
    WEB["openfit-web<br/>nginx · static PWA · CSP · rate limits"]
    API["openfit-api<br/>Node 24 · node:sqlite · read-only rootfs"]
  end
  DB[("dane/<br/>accounts · diary")]
  SRC[("zrodla/<br/>OFF · USDA · CIQUAL<br/>SQLite + FTS5")]
  EXT["Optional services<br/>Anthropic API · SMTP · OFF barcode lookup"]

  PWA --> RP
  IOS --> RP
  GYM -- "daily totals<br/>opennutrition.summary.v1" --> RP
  AI -- "OAuth + /mcp" --> RP
  RP --> WEB --> API
  API --> DB
  API --> SRC
  API -.-> EXT
```

- **`api/`** – Node 24 with the built-in SQLite, no native modules. Contract: [`api/openapi.yaml`](api/openapi.yaml)
  and JSON Schemas in [`contract/`](contract/).
- **`frontend/`** – React 19 + Vite PWA; `frontend/ios/` is the Capacitor shell with the Swift Apple Health plugin.
- **`tools/import/`** – builds the product databases from the open datasets (Python, streaming, quality filters).
- **`tests/`** – contract, security, isolation, performance and end-to-end suites (`tests/uruchom.sh`).

More detail (in Polish): [architecture](docs/ARCHITEKTURA.md) · [data sources and search](docs/ZRODLA-DANYCH.md) ·
[data rules](docs/ZASADY-DANYCH.md) · [goal algorithm](docs/ALGORYTM-CELOW.md) · [iOS build](docs/BUDOWA-IOS.md).

## Data sources & licences

OpenFIT ships **no food data**; your instance builds its own copies of these open databases. Keep the attributions
visible to your users – the app lists them under *More → Data sources*.

| Source | What | Licence | Attribution |
|---|---|---|---|
| [Open Food Facts](https://world.openfoodfacts.org) | Packaged products with barcodes | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (database), [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/) (contents) | Contains information from Open Food Facts, made available under the Open Database License (ODbL). |
| [USDA FoodData Central](https://fdc.nal.usda.gov) | Generic foods (Foundation Foods, SR Legacy) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) – public domain | U.S. Department of Agriculture, Agricultural Research Service. FoodData Central. |
| [CIQUAL 2025](https://ciqual.anses.fr) | Generic European foods | [Licence Ouverte / Open Licence 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) | Anses. 2025. Table de composition nutritionnelle des aliments Ciqual 2025. doi:10.57745/RDMHWY |

A scanned barcode that is missing locally is looked up at Open Food Facts with a single request that carries only
the barcode. You can also plug in a database of your own through a small adapter
([docs/ZRODLA-DANYCH.md](docs/ZRODLA-DANYCH.md)) – its licence is then your responsibility.

Third-party code, fonts and libraries: [NOTICE.md](NOTICE.md).

## Privacy

A food diary is **health data**. OpenFIT is built so that it stays where you put it:

- **Self-hosted**: accounts, diary and databases are files in a directory on your server. No telemetry, no
  analytics, no third-party scripts or fonts.
- **Isolation**: every record belongs to one account; nothing is shared between accounts and nothing is public
  except the sign-in pages.
- **Minimal outflow, always opt-in**: openGym receives daily totals only after you pair it; the assistant sends
  your sentence and candidate product names to Anthropic only if the operator set a key and you turned it on;
  Apple Health gets numbers and the meal name, never food names.
- **Your data is yours**: export everything, delete the account and all of its data from the app.
- **Logs** hold the method, the route pattern and the status – never queries, bodies or product names.

If you open your instance to other people you become the controller of their health data: publish your own terms
and privacy policy and switch on `LEGAL=on` so sign-up requires explicit consent. OpenFIT gives estimates for
healthy adults; it is not medical advice.

## Contributing

Issues and pull requests are welcome.

```bash
cd api && npm ci && npm test                 # API tests (Node ≥ 24)
cd frontend && npm ci && npm test            # front-end tests (vitest); npm run dev:mock runs the UI without a server
tests/uruchom.sh szybkie                     # contract + security + isolation suites
tools/instaluj-hak.sh                        # pre-commit guard: no data files, no secrets
```

- Never commit data: no databases, exports, `.env` files or keys (the pre-commit hook enforces it).
- Interface texts live in `frontend/src/i18n/{en,pl}/` – every key must exist in both languages (a test checks it).
- Code comments and internal docs are currently in Polish; English contributions are just as welcome.
- The app stays free: no paid features, ads or tracking.

## License

OpenFIT is free software under the **GNU Affero General Public License v3.0** – see [LICENSE](LICENSE). If you run
a modified version for other people, the AGPL requires you to offer them its source.

OpenFIT includes code ported from [openGym](https://github.com/DuarteSantos8/openGym) (AGPL-3.0, © Duarte Santos);
food data and other third-party material are credited in [NOTICE.md](NOTICE.md).
