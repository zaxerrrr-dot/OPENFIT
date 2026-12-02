# Third-party notices

OpenFIT — Copyright (C) 2026 zaxerrrr-dot and contributors.
OpenFIT's own code is licensed under the **GNU AGPL v3.0** (see [LICENSE](LICENSE)).

## Code ported from openGym

OpenFIT is a sister app of [**openGym**](https://github.com/DuarteSantos8/openGym) —
Copyright (C) 2026 Duarte Santos, licensed under the **GNU AGPL v3.0** — and carries code ported from it
(through the Habcore Gym fork, <https://github.com/zaxerrrr-dot/GYMFORHABORE>, same licence):

- account mechanics: password hashing and policy, rate limiting and back-off (`api/lib/password.js`,
  `api/lib/rate-limit.js`, parts of `api/lib/auth.js`);
- the design tokens, UI building blocks and icon set (`frontend/src/index.css`, `frontend/src/components/ui.jsx`,
  `Icon.jsx`, `chrome.jsx`), theme handling (`frontend/src/lib/theme.js`) and the last-write-wins merge
  (`frontend/src/lib/merge.js`);
- the 1D barcode reader and the scanner flow (`frontend/src/lib/barcode.js`, `scan.js`, `scan-web.js`);
- for contract tests only, an unmodified copy of openGym's openNutrition client
  (`api/integration/test/vendor/gym/sister-nutrition.js`).

Modifications are released under the same licence. OpenFIT implements openGym's **openNutrition** contract
(`opennutrition.summary.v1`) on its own; openGym itself is not included and needs no changes to connect.

## Food data

OpenFIT ships **no food database**. The import tools in `tools/import/` let each instance build its own local copies
of the open datasets below; whoever runs an instance must keep these attributions visible to its users (the app
shows them under *More → Data sources*).

- **Open Food Facts** — <https://world.openfoodfacts.org>. The database is made available under the
  [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/); individual contents under the
  [Database Contents License (DbCL) 1.0](https://opendatacommons.org/licenses/dbcl/1-0/). Attribution: *Contains
  information from Open Food Facts, which is made available here under the Open Database License (ODbL).* A database
  derived from it and used publicly must stay under the ODbL (share-alike).
- **USDA FoodData Central** (Foundation Foods, SR Legacy) — U.S. Department of Agriculture, Agricultural Research
  Service, <https://fdc.nal.usda.gov>. Public domain,
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Suggested citation: *U.S. Department of
  Agriculture, Agricultural Research Service. FoodData Central.*
- **CIQUAL 2025** — Anses. 2025. *Table de composition nutritionnelle des aliments Ciqual 2025*,
  doi:[10.57745/RDMHWY](https://doi.org/10.57745/RDMHWY), <https://ciqual.anses.fr>. Licensed under the
  [Licence Ouverte / Open Licence 2.0 (Etalab)](https://www.etalab.gouv.fr/licence-ouverte-open-licence/).

The Polish names for USDA and CIQUAL foods in `data/slownik-pl/` are translations made for OpenFIT from those two
sources (CC0 and Licence Ouverte respectively) and are released under OpenFIT's licence, with the same attribution.

## Interface typeface: Geist

The app's text is set in [**Geist**](https://github.com/vercel/geist-font), Copyright 2024 The Geist Project
Authors, licensed under the SIL Open Font License 1.1 (full text in `frontend/src/fonts/OFL.txt`). The variable
Latin and Latin Extended files are served by OpenFIT itself; no font service is contacted.

## Icons and logo

The interface icons (`frontend/src/components/Icon.jsx`) are the stroke icon set of openGym (AGPL v3.0, see above).
The OpenFIT mark (ring + red "F", `frontend/src/components/Brand.jsx`, `docs/assets/`) is part of this project.

## Barcode scanner in the web app / PWA

The scanner in the browser and the installed PWA (`frontend/src/lib/zxing.js`, `scan-worker.js`) reads codes with:

- [**zxing-wasm**](https://github.com/Sec-ant/zxing-wasm) 3.1.8 — Copyright (c) 2023 Ze-Zheng Wu, **MIT License**.
  JavaScript bindings and the WebAssembly build of zxing-cpp. The compiled reader (`zxing_reader.wasm`) is served by
  the app itself from its `assets/` folder; no CDN is contacted.
- [**zxing-cpp**](https://github.com/zxing-cpp/zxing-cpp) — Copyright 2016 Nu-book Inc., Copyright 2016 ZXing
  authors, and the zxing-cpp contributors, licensed under the
  [**Apache License 2.0**](https://www.apache.org/licenses/LICENSE-2.0). The decoding engine compiled into
  `zxing_reader.wasm`. Apache-2.0 is compatible with GPLv3 / AGPLv3; the combined work is distributed under the AGPL.
- `@types/emscripten` (a dependency of zxing-wasm; type definitions only, not shipped) — MIT License.

Where the browser has a native `BarcodeDetector` it is tried first; OpenFIT's own 1D reader (ported from openGym,
see above) remains as a fallback. Video frames and photos are decoded in memory and never uploaded or stored.

Tests only (not part of the built app): [**bwip-js**](https://github.com/metafloor/bwip-js) 4 — Copyright (c)
2011-2025 Mark Warren; BWIPP Copyright (c) 2004-2025 Terry Burton, **MIT License**. It generates the bar patterns of
the synthetic barcode images used by the scanner tests (`frontend/src/testy/kody-syntetyczne.js`).

## Libraries

Runtime dependencies, each under its own licence (texts in the packages' `LICENSE` files):

| Package | Used for | Licence |
|---|---|---|
| [react](https://github.com/facebook/react), react-dom | interface | MIT |
| [zustand](https://github.com/pmndrs/zustand) | state | MIT |
| [vite](https://github.com/vitejs/vite) (build only) | bundling | MIT |
| [@simplewebauthn/browser, /server](https://github.com/MasterKale/SimpleWebAuthn) | passkeys | MIT |
| [nodemailer](https://github.com/nodemailer/nodemailer) | password-reset e-mail | MIT-0 |
| [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | optional AI assistant | Apache-2.0 |
| [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (with zxing-cpp) | barcode scanner in the browser / PWA | MIT (zxing-cpp: Apache-2.0) |
| [@capacitor/core, /ios](https://github.com/ionic-team/capacitor) | iOS shell | MIT |
| [@capacitor-mlkit/barcode-scanning](https://github.com/capawesome-team/capacitor-mlkit) | barcode scanner in the iOS app (wraps Google ML Kit) | Apache-2.0 |
| [@aparajita/capacitor-secure-storage](https://github.com/aparajita/capacitor-secure-storage) | session token in the iOS keychain | MIT |

Google ML Kit, pulled in by the iOS build through CocoaPods, is closed-source platform code under Google's terms;
it is not part of this repository. The server uses Node.js' built-in SQLite (`node:sqlite`) and no native modules.

## Services the app can talk to

Optional and off until the operator configures them: the Anthropic API (AI assistant, your own key), an SMTP
server (password-reset e-mail), the Open Food Facts API (one request with the bare barcode when a scanned product
is not in the local database). "Claude", "ChatGPT", "Apple Health" and "openGym" are names of their respective
owners; OpenFIT is not affiliated with or endorsed by them.
