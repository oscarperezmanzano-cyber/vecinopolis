# Formación de hogares y alquiler, por provincia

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

Fuente: elaboración propia con microdatos del INE, www.ine.es.
