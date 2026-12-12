# Vecinópolis

An argumentable simulator of a housing stock: who lives where, at what price, and what happens when the
rules change (rent caps, tourist-flat quotas, vacancy taxes, youth rent bonus, land and permits, public
housing). The engine is country-agnostic; each country is a data pack.

Status: **local prototype** with the synthetic `lab` pack (three invented zones). No number describes a
real place yet.

## Run

```powershell
npm install
npm test              # vitest: invariants, determinism, comparative statics, neutrality of the challenge
npm run sim           # CLI table, 10 years of the lab pack
npm run sim -- --quarters 32 --policy '{"rentCap":[1100,null,null]}'
npm run build:web     # bundles web/main.ts -> web/dist/app.js; then serve web/ with any static server
```

## Data (Spain pack, in progress)

```powershell
python scripts/fetch_es.py            # dry run: lists the INE tables of data/catalog/es.json
python scripts/fetch_es.py --apply    # downloads them to data/raw/es/ (not committed) with a sha256 manifest
python -m unittest scripts/test_fetch_es.py
```

Standard library only. The client accepts only https to `servicios.ine.es`, refuses redirects, caps size and
rejects malformed JSON. Source: INE (reuse with attribution).

## Layout

| Path | What |
|---|---|
| `src/step.ts` | One quarter: demography, search, migration, landlords, matching, prices, construction, fiscal |
| `src/init.ts` | t0 world from a pack and calibration of constants (landlord, tenure, zone) |
| `src/invariants.ts` | Conservation laws I1–I5; a violation is a bug, never a result |
| `src/game.ts` | Levers, the challenge and the headlines of the prototype |
| `packs/lab.ts` | Synthetic three-zone pack |
| `web/` | Local page: procedural isometric pixel-art diorama, levers, indicators |
| `docs/specs/` | Design spec (model equations, levers, tests, open questions) |

## Principles

- One engine (TypeScript), no second implementation: calibration in Python will call the CLI.
- Every effect is tested by sign, not by magnitude; magnitudes come from calibration (spec section 9).
- Simplifications are listed in the page itself. The model is there to be argued with.

## License

- Code: [GNU AGPL-3.0](LICENSE). If you run a modified version as a public web service, publish your changes.
- Data packs (`packs/`), documentation (`docs/`) and simulation outputs: [CC BY 4.0](LICENSE-DATA).
