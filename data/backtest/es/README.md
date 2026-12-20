# Datos del backtest de España, 2008–2025

Series oficiales que el ajuste de F3 compara con el modelo, y las perturbaciones con que se mueve el modelo.
Todo sale de datos abiertos del INE, del Ministerio de Vivienda (MIVAU) y del Consejo General del Poder Judicial (CGPJ). Las transformaciones las hace
`scripts/build_history_es.py`, y cada supuesto que no es dato está en su `HIST_ASSUMPTIONS`, con su motivo.

**Para regenerarlo:**

```
python scripts/fetch_es.py --apply
python scripts/build_history_es.py --apply
```

La versión de los datos es la de la descarga del 2026-12-14 (la del CGPJ y la tabla 24468, del 2026-12-18; la 60133, del 2026-12-19); las URL, los tamaños y los sha256 están en
`data/raw/es/manifest.json`, que no se publica.

## Formato

Todos los CSV tienen el mismo formato «ordenado» (una observación por fila): `series, zone, period, value, unit`.

- `zone`: código INE de la provincia (`28` = Madrid) o `es` para el total nacional. En `price_index_ipv`, el
  código de la comunidad autónoma.
- `period`: `2008Q1` en las series trimestrales y `2008` en las anuales.
- Los huecos no se rellenan: si falta una fila, el dato no está publicado.
- Todo va en euros corrientes, sin deflactar (supuesto `nominal_terms`).

## Perturbaciones: `shocks.csv` y `packs/es-shocks-2008.json`

72 trimestres, de 2008Q1 a 2025Q4. El JSON es lo que lee el motor (`npm run sim -- --shocks`); el CSV es la misma
serie para leerla en una hoja de cálculo.

| Serie | Qué es | Fuente | Transformación |
|---|---|---|---|
| `shock_i` | Tipo de interés medio al constituir hipotecas sobre viviendas, anual | INE, Estadística de Hipotecas, tablas 24457 (mensual, desde 2009) y 24460 (anual) | Media de los tres meses del trimestre. En 2008 se usa la media anual (la serie mensual empieza en 2009) |
| `shock_gY` | Crecimiento trimestral de la renta neta media por hogar | INE, ECV, tabla 49146 | La encuesta del año y recoge la renta de y−1. Crecimiento anual repartido en cuatro trimestres iguales. 2025 repite el crecimiento de 2024 (la ECV de 2026 aún no ha salido) |
| `shock_intl` | Saldo migratorio con el extranjero, en hogares por trimestre | INE: EM, tabla 24403 (semestral, 2008–2021) y EMCR, tabla 69764 (anual, desde 2022) | Personas / 2,5 personas por hogar, igual que el pack de t0. Es negativo de 2010 a 2015 |
| `shock_years` | Plazo medio de las hipotecas sobre viviendas al constituirse, en años | INE, Estadística de Hipotecas, tablas 24458 (mensual, desde 2009) y 24461 (anual) | Igual que `shock_i`: media trimestral y, en 2008, la media anual (27 años). El motor lo usa como plazo del préstamo |
| `shock_natural` | Crecimiento trimestral de los hogares sin la migración exterior (formación menos disolución), sobre el total de hogares | INE, EPA, tabla 65269 (hogares, total nacional, trimestral) | Variación centrada de cuatro trimestres menos `shock_intl`. Una sola tasa para todas las provincias (supuesto `natural_growth`) |
| `arrivals` (solo en el JSON) | Hogares que cada provincia gana o pierde con las demás y con el extranjero, por trimestre. Suman `shock_intl` | INE: Censo 2011, población (2852) y, desde 2021, hogares de la ECP (60133) | Crecimiento de los hogares de la provincia menos `shock_natural` (supuesto `arrivals`). El motor lo usa en lugar de su propia migración |
| `shock_forced` | Ejecuciones hipotecarias sobre vivienda habitual, por trimestre. El CSV trae el total nacional; el JSON, una cifra por provincia | CGPJ, ejecuciones hipotecarias presentadas por provincia (trimestral, desde 2007) e INE, tabla 24468 (parte que es vivienda habitual, desde 2014) | Presentadas × parte de vivienda habitual del año (antes de 2014, la de 2014: 43 %), con cuatro trimestres de retraso (supuestos `foreclosures_home_share` y `foreclosures_lag`). Son ejecuciones iniciadas, no lanzamientos |
| `shock_cc` | Índice de coste de construcción (2008Q1 = 1) | INE: ETCL, tabla 6062 (coste laboral por hora en construcción) e IPRI, tabla 76655 (bienes intermedios) | 0,4 × mano de obra (media móvil centrada 2×4, que quita la estacionalidad) + 0,6 × materiales |

## Series objetivo

| Fichero | Serie | Zonas | Periodo | Fuente | Qué recoge |
|---|---|---|---|---|---|
| `price_appraisal.csv` | `price_appraisal`, EUR/m² | 52 + `es` | 2008Q1–2025Q4, trimestral | MIVAU, valor tasado de la vivienda libre (35101) | Tasaciones, no precios de cierre. Suavizan el ciclo y reaccionan con algo de retraso |
| `price_index_ipv.csv` | `price_index_ipv`, base 2015 = 100 | 19 CC. AA. + `es` | 2008Q1–2025Q4, trimestral | INE, Índice de Precios de Vivienda (80270) | Precios de compraventas reales, notariales, con calidad constante. Es la mejor serie de precio, pero solo llega a comunidad autónoma |
| `sales.csv` | `sales`, `sales_new`, `sales_used`: viviendas por trimestre | 52 + `es` | 2008Q1–2025Q4 | INE, ETDP (6150) | Compraventas inscritas en los registros, de todos los compradores |
| `completions.csv` | `completions`: viviendas al año | 52 | 2008–2025, anual | MIVAU: libres terminadas (32201) más protegidas con calificación definitiva (31306) | Terminaciones, libres más protegidas |
| `rent_serpavi.csv` | `rent_serpavi`: EUR/mes | 50 | 2011–2024, anual | MIVAU, SERPAVI (IRPF) | Mediana del alquiler de los contratos vigentes que se declaran a Hacienda |
| `rent_cpi.csv` | `rent_cpi`, base 2021 = 100 | `es` | 2008Q1–2025Q4, trimestral | INE, IPC, alquiler de vivienda (24079) | Alquileres en vigor, no contratos nuevos |
| `population.csv` | `population`: personas a 1 de enero | 52 | 2008–2021, anual | INE, Cifras oficiales de población (2852) | No se ajusta a ella. Desde B3e entra en `arrivals`, así que comparar con ella los hogares del modelo ya no es una prueba independiente |
| `households.csv` | `households`: hogares con casa | 52 + `es` | 2008Q1–2025Q4, trimestral | INE: EPA (65269), Censo 2011, población (2852) y, desde 2021, hogares de la ECP (60133) | El total sigue a la EPA, al nivel del censo de 2011. **No es independiente:** de aquí salen `shock_natural` y `arrivals` |

## Informe: `report/`

Lo escribe `scripts/report_es.py --apply` con el ajuste de referencia. Lectura en `docs/review/2026-12-20-hogares-b3f.md`.

| Fichero | Qué tiene |
|---|---|
| `errors.csv` | Una fila por serie, zona y tramo de años (`all`, `bust` 2008–2013, `recovery` 2014–2019, `last` 2020–2025): número de datos, error medio absoluto (`mape`), sesgo (`bias`) y el error de dos reglas sin modelo: todo sigue como al principio (`mape_flat`) y la provincia hace lo que el país (`mape_nation`) |
| `provinces.csv` | Cambio de cada provincia entre dos años, modelo y dato. En `people`, hogares del modelo frente a población |
| `report.json` | Lo mismo y las series, para la página `web/backtest.html` |

## Lo que hay que saber antes de comparar

1. **Compraventas frente a `transactions` del modelo.** El modelo solo cuenta los hogares que pasan a ser
   propietarios. La ETDP cuenta todas las compraventas, también las de un propietario que cambia de casa, las de
   inversores y las de compradores no residentes. Por eso la tolerancia de §3 de la spec pide sobre todo que la
   dirección del ciclo sea correcta (MAPE ≤ 25 %).
2. **El IPC de alquiler crece mucho menos que el alquiler de mercado:** +22 % de 2008 a 2025, porque recoge
   contratos en vigor, que se actualizan poco. Sirve para la forma del ciclo, no para el nivel. El nivel lo dan
   SERPAVI y el pack de t0.
3. **SERPAVI no tiene Navarra (31) ni Bizkaia (48).** Sale del IRPF estatal, y esas haciendas son forales.
   Araba y Gipuzkoa sí traen datos.
4. **Tasaciones sin publicar** (MIVAU no da el dato cuando hay pocas tasaciones). Faltan trimestres en ocho
   provincias:

   | Provincia | Trimestres que faltan |
   |---|---|
   | Teruel (44) | 4 |
   | Cuenca (16), Huesca (22) | 3 cada una |
   | Palencia (34), Soria (42) | 2 cada una |
   | Ourense (32), Segovia (40), Melilla (52) | 1 cada una |

5. **Terminaciones de 2024 en Las Palmas (35) y Santa Cruz de Tenerife (38):** MIVAU no publica las protegidas, así
   que esas dos filas solo suman las libres. Las protegidas de los años vecinos van de 0 a 196, así que el error es
   pequeño. El builder lo avisa.
6. **El empalme de migraciones no es exacto.** Para 2021 hay dos cifras:
   - la EM da 148.070 personas;
   - la EMCR, que la sustituye, da 191.094.

   La serie usa la EM hasta 2021 y la EMCR desde 2022, así que en 2022 hay un escalón metodológico, además del real.
7. **El coste de construcción es una aproximación.** No se ha podido descargar el índice del Ministerio (ICCE).
   El peso de la mano de obra (0,4) es un supuesto, y B5 mide cuánto importa.
8. **Turísticos:** no hay serie por provincia antes de 2020, así que la trayectoria no los mueve.
9. **No hay una serie oficial de hogares por provincia antes de 2013.** La ECH empieza en 2013 y la ECP de hogares, en 2021.
   `households.csv` la reconstruye con el censo, la población y el total de la EPA, suponiendo que el tamaño del hogar cambia igual en todas.

## Hechos que la serie muestra (para leer el backtest)

| Serie | Al inicio (2008Q1) | Mínimo | Al final (2025Q4) |
|---|---|---|---|
| Valor tasado nacional | 2.101 €/m² | 1.456 €/m² en 2014Q3 (−30,7 %) | 2.230 €/m² |
| Compraventas nacionales | 162.267 por trimestre | 67.374 en 2013Q4 (−58 %) | 179.431 |

- **Tipo hipotecario:**
  - 5,1 % en 2008;
  - mínimo por debajo del 2 % en 2021–2022;
  - 3,4 % en 2024.
- **Renta por hogar:** cae de 2009 a 2014 y crece con fuerza de 2022 a 2024.
- **Saldo migratorio:** negativo de 2010 a 2015, y de más de 600.000 personas al año desde 2022.
