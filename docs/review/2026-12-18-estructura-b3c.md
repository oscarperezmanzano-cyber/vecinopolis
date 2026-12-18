# F3 B3c: cambios de estructura contra el backtest 2008–2025 (2026-12-18)

El primer ajuste (`2026-12-17-ajuste-b3.md`) terminó con un diagnóstico: el modelo no hacía la V del precio y ningún
parámetro lo arreglaba. Aquí se prueban tres piezas de estructura y se corrige un dato de entrada. Para reproducirlo:

```powershell
.venv/Scripts/python.exe scripts/fit_es.py            # dry run: una corrida por variante
.venv/Scripts/python.exe scripts/fit_es.py --apply --starts 4 --max-evals 60   # ~50 min con 8 procesos
```

> Desde B3d (`2026-12-18-caida-b3d.md`), `fit_es.py` ajusta otras variantes: conserva la base y «las tres» (`b3c`). Para repetir
> las seis de este informe, usar el commit `829a954`.

## Resumen

- **La causa principal era un dato, no una ecuación: faltaban hogares.** Con la demografía fija, el modelo bajaba de
  17,7 a 16,9 millones de hogares entre 2008 y 2017, mientras la EPA cuenta 17,1 y 18,5. Las viviendas vacías se
  acumulaban (de 2,4 a 4,3 millones) y el precio no podía remontar.
- Con los hogares de la EPA y las tres piezas, el modelo cumple **7 de las 10 comprobaciones** de la tolerancia
  aprobada (spec, §3). El precio baja, toca fondo y se recupera.
- **Sigue sin cumplir tres:** el valle llega en 2021 y no en 2014; la caída hasta 2013 es del 16 % y no del 30 %; y
  las compraventas se quedan a un punto (MAPE 26,1 %, límite 25 %).
- El pack `es` y el reto no cambian: las piezas están apagadas por defecto.

## Qué se añadió

| Pieza | Campo | Qué hace | Por qué |
|---|---|---|---|
| Hogares como dato | `natural` (por trimestre) | Crecimiento de los hogares sin migración exterior, medido | INE, EPA, tabla 65269. Supuesto `natural_growth` de `build_history_es.py` |
| Precio asimétrico | `priceDown` | Parte de cada bajada que llega al precio | Los vendedores se resisten a vender con pérdidas (Genesove y Mayer 2001) |
| Iniciadas según ventas | `startsTheta` | Los promotores construyen menos cuando se vende despacio, antes de que baje el precio | Ver «Bibliografía» |
| Crédito racionado | `loans` (por trimestre) | Parte de los compradores solventes que consigue el préstamo | Racionamiento por cantidad en la crisis |

También cambió la vara de medir, así que los costes **no son comparables** con los del 2026-12-17:
- el alquiler se compara como alquiler de los contratos en vigor, que es lo que mide SERPAVI (antes, el de los nuevos);
- las compraventas se indexan a la media de 2008, no a un solo trimestre.

## Resultado

Seis variantes, cada una desde los mismos cuatro puntos de partida. Error en logaritmos (rmse):

| Variante | Parámetros | Coste | Precio | Compraventas | Alquiler | Terminaciones | Comprobaciones |
|---|---|---|---|---|---|---|---|
| Base | 9 | 3,52 | 0,198 | 0,537 | 0,164 | 0,980 | 3 de 10 |
| + precio asimétrico | 10 | 3,48 | 0,197 | 0,539 | 0,161 | 0,981 | 3 de 10 |
| + crédito racionado | 12 | 3,32 | 0,192 | 0,507 | 0,162 | 0,963 | 3 de 10 |
| + iniciadas según ventas | 10 | 2,71 | 0,186 | 0,573 | 0,122 | 0,672 | 4 de 10 |
| + precio asimétrico e iniciadas | 11 | 2,64 | 0,181 | 0,566 | 0,121 | 0,670 | 5 de 10 |
| **Las tres** | 14 | **2,23** | **0,166** | 0,527 | **0,109** | **0,615** | **7 de 10** |

La tolerancia, en la variante con las tres:

| Comprobación | Modelo | Límite | |
|---|---|---|---|
| Precio nacional, MAPE | 8,8 % | ≤ 10 % | cumple |
| Pico del precio | 2008T1 | 2008T1 ± 4 trimestres | cumple |
| Valle del precio | 2021T2 | 2014T3 ± 4 trimestres | **no** |
| Caída 2008–2013 | −16 % | entre −25 % y −45 % | **no** |
| Precio por provincia, MAPE mediano | 12,6 % | ≤ 15 % | cumple |
| Precio por provincia, la peor | 29,4 % | ≤ 30 % | cumple, por poco |
| Alquiler nacional, MAPE | 6,5 % | ≤ 10 % | cumple |
| Alquiler por provincia, MAPE mediano | 5,4 % | ≤ 15 % | cumple |
| Compraventas, MAPE | 26,1 % | ≤ 25 % | **no**, por poco |
| Compraventas, sentido del ciclo | −50 % y luego +222 % | −43 % y luego +128 % | cumple |

Por años, con la media de 2008 = 1 (terminaciones, en miles de viviendas):

| | 2009 | 2011 | 2013 | 2015 | 2018 | 2020 | 2022 | 2024 | 2025 |
|---|---|---|---|---|---|---|---|---|---|
| Precio, dato | 0,93 | 0,84 | 0,72 | 0,71 | 0,77 | 0,78 | 0,84 | 0,92 | 1,03 |
| Precio, base | 0,99 | 0,97 | 0,93 | 0,87 | 0,83 | 0,81 | 0,81 | 0,81 | 0,81 |
| Precio, las tres | 0,97 | 0,91 | 0,85 | 0,80 | 0,73 | 0,70 | 0,77 | 0,88 | 0,99 |
| Compraventas, dato | 0,75 | 0,65 | 0,57 | 0,64 | 0,94 | 0,76 | 1,18 | 1,16 | 1,29 |
| Compraventas, las tres | 0,84 | 0,66 | 0,50 | 0,50 | 0,99 | 1,38 | 1,71 | 1,58 | 1,60 |
| Terminaciones, dato | 424 | 179 | 60 | 49 | 64 | 88 | 90 | 101 | 94 |
| Terminaciones, base | 424 | 227 | 192 | 150 | 132 | 113 | 102 | 64 | 51 |
| Terminaciones, las tres | 424 | 154 | 74 | 39 | 34 | 48 | 72 | 74 | 81 |

## Qué se queda

- **Hogares como dato: sí.** Es una medición oficial que sustituye a un supuesto que no se cumplía.
- **Iniciadas según ventas: sí.** Es la pieza que más aporta (coste 3,52 → 2,71 con un parámetro) y corrige el
  desplome de la construcción, que la base no veía.
- **Precio asimétrico: sí, con reservas.** Sola casi no mejora nada. Junto a las iniciadas baja poco el coste
  (2,71 → 2,64), pero el precio ya se recupera y su MAPE nacional entra en el margen.
- **Crédito racionado: provisional.** Baja el coste un 16 % más y añade dos comprobaciones, pero con tres parámetros, y
  dos acaban en su límite: lo peor en 2015 y la vuelta a la normalidad en 2027. Eso no es la sequía de crédito de 2009–2013,
  es un freno lento que tapa otra cosa. No debe leerse como una estimación del racionamiento.

## Qué falta

1. **El precio baja tarde y poco.** En los datos casi toda la caída ocurre antes de 2014; en el modelo se reparte hasta
   2021. El precio solo responde a la proporción entre compradores y viviendas en venta. Faltan, como hipótesis por probar:
   las ventas forzosas (ejecuciones hipotecarias), que añaden oferta justo en la crisis, y que los compradores esperen
   cuando prevén bajadas (la ganancia o pérdida esperada en el coste de ser propietario).
2. **Compraventas de 2020 en adelante, demasiado altas** (1,38 frente a 0,76 en 2020, el año del confinamiento). El
   modelo no tiene compras entre propietarios ni el cierre de 2020.
3. **Siete parámetros siguen en su límite** (`dsti0`, `dstiYears`, `dstiEnd`, `lambda`, `omega`, `loansTrough`,
   `loansBack`): casi todos dan forma al crédito. La trayectoria del esfuerzo máximo y la del racionamiento compiten por
   explicar lo mismo, y con estas series no se separan.

## Límites

- Los hogares de la EPA son los que ya viven por su cuenta. En la crisis se emanciparon menos jóvenes, así que el
  crecimiento de los hogares *potenciales* queda corto. Además se usa una sola tasa para todas las provincias.
- La serie de la EPA tiene un escalón en 2020–2021 (pandemia y cambio de base) que entra en la trayectoria.
- El ajuste usa los mismos años que la comprobación: no hay periodo reservado. Cumplir la tolerancia no es prueba de que
  el modelo prediga.
- Sigue siendo un modo, sin incertidumbre.

## Bibliografía

- Genesove y Mayer (2001), «Loss Aversion and Seller Behavior: Evidence from the Housing Market», *QJE* 116(4).
- Whitehead (1999), «Urban Housing Markets: Theory and Policy», cap. 40 de Cheshire y Mills (eds.), *Handbook of
  Regional and Urban Economics*, vol. 3. De ahí salen tres apoyos, uno en contra:
  - los precios de compra se ajustan despacio (DiPasquale y Wheaton 1994);
  - la elasticidad de oferta a largo plazo va de cerca de 1 (Reino Unido) a 1,2–2,8 (EE. UU.); el ajuste da 2,3;
  - en EE. UU. las vacías pesan en la decisión de construir, pero en el Reino Unido Tsoukis y Westaway (1994) no
    encuentran que la rotación influya en las iniciadas. `startsTheta` se apoya en lo primero y en que aquí mejora el
    ajuste.
