# Formación de hogares y alquiler

## Por provincia

Recuentos de los microdatos de la Encuesta de Población Activa (INE), 2008–2024, y lo que se calcula con ellos. La lectura está en `docs/review/2026-12-31-formrent-espana.md`.

| Fichero | Qué tiene | Lo escribe |
|---|---|---|
| `cells.csv` | Personas, hogares, personas que viven con su padre o su madre y ocupados, por trimestre, provincia, edad y si nacieron fuera de España. `n` son las entrevistas; el resto, estimaciones de población | `scripts/epa_cells.py --apply` |
| `origins.csv` | Personas nacidas fuera, por región de nacimiento (código de la EPA) | igual |
| `young.csv` | Total nacional de 20 a 34 años: cuántos viven con sus padres y cuántos hogares forman los demás | igual |
| `panel.csv` | Una fila por provincia y año, con alquileres, renta e instrumentos | `scripts/form_rent_es.py --apply` |
| `estimates.csv` | Todas las variantes calculadas con el panel, también las que fallan los controles. `b` es el cambio de los hogares, en logaritmos, por unidad logarítmica de alquiler | igual |
| `converted.csv` | Los efectos causales publicados para España, convertidos a hogares | igual |

- **`households` y `shared`** cuentan los mismos hogares. `households` los asigna a la persona de referencia, como el INE; esa serie se rompe por edades entre 2020 y 2021. `shared` los reparte entre los adultos de la casa y
  no se rompe.
- **`region`** no se puede comparar entre años sin agrupar: Rumanía y Bulgaria cambian de código en 2009 y en 2014, y el Reino Unido en 2021. `form_rent_es.py` junta toda Europa.
- **`ar90`** es el intervalo de Anderson-Rubin, que aguanta instrumentos débiles. Puede dejar fuera a `b` cuando los dos instrumentos no coinciden.
- **2021–2023** usan los factores de elevación originales (base 2011) y 2024, los nuevos (base 2021). Los efectos fijos de año absorben el salto nacional.

## Por municipio, para los mayores de 35 años

Recuentos de las muestras del 10 % de los censos de 2011 y 2021. La lectura está en `docs/review/2027-01-01-formrent-mayores-35.md`.

| Fichero | Qué tiene | Lo escribe |
|---|---|---|
| `land.csv` | Píxeles de 50 metros de cada municipio en 2000: construidos, libres, con demasiada pendiente, con agua y sin leer. `share_free` es lo libre entre lo libre y lo construido | `scripts/land_es.py --apply` |
| `census_cells.csv` | Personas, hogares que llevan y personas que viven con su padre o su madre, por censo, municipio, edad y si nacieron en España. `n` son las personas de la muestra | `scripts/census_cells.py --apply` |
| `census_towns.csv` | Población, nacidos fuera, activos y parados en 2011 | igual |
| `atlas.csv` | Tamaño medio del hogar, edades y peso de los españoles, cada año de 2015 a 2024, en los municipios de `land.csv` | `scripts/atlas_towns.py --apply` |
| `census_panel.csv` | Lo que entra en el resultado principal: una fila por municipio, con el cambio de los hogares ya en unidades de `formRent`, pero con el signo del cambio | `scripts/form_rent_census.py --apply` |
| `census_estimates.csv` | Todas las variantes, también las que no cumplen la regla. `formRent` ya lleva su signo: positivo si se forman menos hogares | igual |
| `census_first_stage.csv` | Cuánto mueve el suelo libre los alquileres, según los años, los municipios y cómo se agrupan los errores | igual |

- **`town` es el código del INE sin el cero de la izquierda.** Vale 0 cuando el censo solo dice el tamaño del municipio, o si la persona vivía fuera.
- **`basis`** dice a qué municipio se asigna a cada persona: `now`, donde vive; `before`, donde vivía diez años antes (solo en 2021).
- **`ar90`** se busca entre −3 y 3: si llega a esos valores, no tiene límite por ese lado. Puede tener varios tramos, separados por `|`: lo que queda en medio está descartado.

Fuentes: elaboración propia con microdatos y tablas del INE, www.ine.es; alquileres de SERPAVI (Ministerio de Vivienda); mapas CORINE Land Cover 2000 y modelo del terreno del IGN (CC BY 4.0 scne.es).
