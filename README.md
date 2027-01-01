# Vecinópolis

An argumentable simulator of a housing stock: who lives where, at what price, and what happens when the
rules change (rent caps, tourist-flat quotas, vacancy taxes, youth rent bonus, land and permits, public
housing). The engine is country-agnostic; each country is a data pack.

Play it at **https://tqh.es/vecinopolis/** (in Spanish). [Technical sheet](https://tqh.es/vecinopolis/ficha): how it works, its
assumptions and what it gets wrong.

The page opens with `es` (Spain, 52 provinces from open data, on a tile map); `lab` is a synthetic pack of three
invented zones. In `es` there are three challenges, played in the province you govern against doing nothing. Their
targets are computed by province (`npm run challenges -- --apply` writes `packs/es-challenges.json`) so that two
opposite routes can win, and that is checked in all 52 provinces (`VECINOPOLIS_SLOW=1 npm test`).

The expert mode takes a game apart: how much each measure adds and through which channel (`src/contributions.ts`), what happens under
200 other sets of assumptions (`src/uncertainty.ts`), and six ready-made games, one per school of economic thought
(`src/schools.ts`, with their sources for and against in `web/schools.ts`). None of the six leads on every figure in any province,
and a test keeps it that way.

## Run

```powershell
npm install
npm test              # vitest: invariants, determinism, comparative statics, neutrality of the challenge
npm run sim           # CLI table, 10 years of the lab pack
npm run sim -- --quarters 32 --policy '{"rentCap":[1100,null,null]}'
npm run sim -- --pack es --shocks shocks.json --params '{"kappaP":0.05}' --fields price,rent --json
                      # what the F3 fit calls: a pack (lab, es or a JSON file), a quarterly shock path
                      # {"start":"2008Q1","quarters":[{"i":0.05,"gY":0.004},...]}, parameter overrides
npm run build:web     # bundles web/main.ts -> web/dist/app.js; then serve web/ over http (the bundle starts
                      # itself as a Web Worker, which browsers refuse from file://)
npm run site          # build:web, and then site/ with only the files that are published (scripts/site.ts)
```

## Data (Spain pack)

`packs/es.json` is the Spain pack: 52 provinces built from open data (INE, MIVAU). It is committed, so the
engine and the tests do not need Python. To rebuild it:

```powershell
uv venv .venv; uv pip install --python .venv/Scripts/python.exe -r scripts/requirements.txt
.venv/Scripts/python.exe scripts/fetch_es.py            # dry run: lists the sources of data/catalog/es.json
.venv/Scripts/python.exe scripts/fetch_es.py --apply    # downloads them to data/raw/es/ (not committed), sha256 manifest
.venv/Scripts/python.exe scripts/build_es.py            # dry run: prints the zone table and national totals
.venv/Scripts/python.exe scripts/build_es.py --apply    # writes packs/es.json
.venv/Scripts/python.exe -m unittest scripts/test_fetch_es.py scripts/test_build_es.py
```

Backtest 2008–2025 (spec F3): `scripts/build_history_es.py --apply` writes the 2008 pack (`packs/es-2008.json`), the
shock path (`packs/es-shocks-2008.json`) and the observed targets (`data/backtest/es/`, with a data dictionary).
`scripts/fit_es.py --apply` fits the free parameters to those targets through the CLI and writes `data/fit/es/`
(read `docs/review/2026-12-20-hogares-b3f.md` first: 8 of the 10 tolerance checks pass, and how much building more lowers the
price depends on an elasticity that is imposed, not measured by these data). `build_es.py` takes the fitted behaviour and the
household growth of 2022-2025 from here, so after a new fit run it again, and then the challenges.
`scripts/report_es.py --apply` compares the reference fit with the data by province and writes `data/backtest/es/report/`; the
page `web/backtest.html` shows it. **The country is reproduced; provinces only in rough order**,
and only because the path tells the model where households went. Going forward each province is assumed to keep its pace of
2022-2025: read `docs/review/2026-12-20-hogares-b3f.md` before using any provincial result.

`scripts/sensitivity_es.py --apply` varies 20 assumptions at once (Sobol indices) and lists the parameters the data do not identify:
`docs/review/2026-12-20-sensibilidad-b5.md`.

| What | Source |
|---|---|
| Stock by use (main, empty, sporadic), tenure | INE, Censo de Población y Viviendas 2021 (tables 59531, 59520, 59523) |
| Households (latest) | INE, Estadística Continua de Población (60133) |
| Tourist dwellings | INE, Viviendas turísticas, experimental (39364) |
| Rents | MIVAU, Sistema Estatal de Referencia del Precio del Alquiler (SERPAVI), 2024 |
| Prices | MIVAU, Valor tasado de la vivienda libre, latest quarter |
| Income, below-market rent, tenure profiles | INE, Encuesta de Condiciones de Vida (49146, 9997, 9994, 59953) |
| Migration from abroad | INE, Estadística de Migraciones y Cambios de Residencia (69764) |

What is not data is a named assumption: `scripts/build_es.py` (`ASSUMPTIONS`) and the `meta` block of the pack
list each one with its reason. Known gaps: rents of Navarra and Bizkaia are imputed from prices (foral tax
regimes are outside SERPAVI); income is regional, not provincial; completions and public housing are pending.

The fetcher uses the standard library only. It accepts https to four official hosts, refuses redirects, caps
size and checks the structure of every file (JSON shape, CSV header, XLS/XLSX magic and workbook part).

## Layout

| Path | What |
|---|---|
| `src/step.ts` | One quarter: demography, search, migration, landlords, matching, prices, construction, fiscal |
| `src/init.ts` | t0 world from a pack and calibration of constants (landlord, tenure, zone) |
| `src/invariants.ts` | Conservation laws I1–I5; a violation is a bug, never a result |
| `src/game.ts` | Levers (sized per pack and province), the scenario in the URL hash, the challenge and the headlines |
| `src/contributions.ts` | What each measure adds to each figure and through which channel (Shapley value between measures, Owen value inside each one) |
| `src/uncertainty.ts` | The same game under 200 draws of the uncertain assumptions: bands, sign, drivers |
| `packs/lab.ts` | Synthetic three-zone pack |
| `packs/es.json` | Spain, 52 provinces (generated by `scripts/build_es.py`) |
| `src/packio.ts` | Loads and type-checks a JSON pack; `src/params.ts` holds the default parameters |
| `web/` | The page: pack selector, province tile map, isometric diorama, levers, indicators. `web/main.ts` is both the page and its simulation worker (`web/worker.ts`) |
| `web/expert.ts` | Expert mode: the network of causes, the table and the texts. `web/expert-panel.ts` puts them on the page and `web/expert-jobs.ts` queues the work for a second worker |
| `web/ficha.html` | Technical sheet for the public; its numbers come from the pack, the fit and the sensitivity analysis (`web/sheet.ts`) |
| `web/backtest.html` | The model against the data, 2008–2025: charts by province, errors, what it does not reproduce (`web/backtest.ts`) |
| `docs/specs/` | Design spec (model equations, levers, tests, open questions) |

## Principles

- One engine (TypeScript), no second implementation: the calibration in Python calls the CLI.
- Every effect is tested by sign, not by magnitude; magnitudes come from calibration (spec section 9).
- Simplifications are listed in the page itself. The model is there to be argued with.

## License

- Code: [GNU AGPL-3.0](LICENSE). If you run a modified version as a public web service, publish your changes.
- Data packs (`packs/`), backtest series and fits (`data/backtest/`, `data/fit/`), documentation (`docs/`) and simulation outputs: [CC BY 4.0](LICENSE-DATA).
- The TQH name and logo in the header of the pages are not covered by these licenses: if you publish your own version, replace the
  header and the footer (between the `tqh-shell` marks) with yours.
