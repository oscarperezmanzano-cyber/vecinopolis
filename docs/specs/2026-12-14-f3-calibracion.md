# F3: calibración y backtest (spec, 2026-12-14)

> Desarrolla el §9 del diseño (`2026-12-12-vecinopolis-design.md`) y la fila F3 del plan. **Puerta de F3:** el paquete
> `es` reproduce la burbuja y el estallido de 2008–13 y la subida de 2014–25 dentro de la tolerancia de §3, con un
> análisis económico escrito y los datos ordenados para que un revisor externo pueda comprobarlo todo. **Decisión de
> Oscar (2026-12-14):** el análisis lo hace Claude con la mejor bibliografía disponible
> (`docs/review/2026-12-14-revision-economica-f3.md`); no hay que esperar a un economista para avanzar. **Sin segundo modelo:** Python solo ajusta; el modelo es el núcleo TS, que se invoca por CLI.

## 1. Punto de partida medido (2026-12-14)

El t0 de `es` se calibra con constantes de tenencia (`ascTenure`) que igualan la demanda de cada mercado a su
rotación. **En el mercado de compra no converge.** El peor error se queda en 0,647 (log) desde la iteración 10 y
agota las 60 iteraciones.

- **Dónde:** en Málaga, Gipuzkoa, Bizkaia, Cádiz, Madrid, Sevilla y Baleares, la demanda de compra ya es igual
  a su techo: todos los hogares que pueden comprar, compran. En Málaga la constante de compra se pega al tope (+30).
- **El techo** es la parte de cada cohorte que reúne la entrada (20 % + ITP) y una cuota dentro del 35 % de la
  renta (`ownShare`). En Málaga da unas 6.400 compras al año frente a un objetivo de 12.200.
- **Lo que dice el dato:** el INE (ETDP, tabla 6150) registra **35.115 compraventas** de vivienda en Málaga en los
  últimos 12 meses, y 692.179 en España. El objetivo no es demasiado alto: **el techo es demasiado bajo.**
- **Herencias (ETDP, tabla 6149): 211.198 viviendas al año** en España. La mayoría de las casas que deja un hogar
  que se disuelve no salen a la venta. En el modelo pasan a vacías y de ahí los caseros las reparten, lo cual es
  coherente con ese dato.

Tres causas en el bloque de asequibilidad, de mayor a menor peso medido:

1. **Ahorro y renta se tratan como independientes.** `ownShare` multiplica la probabilidad de tener la entrada
   por la de soportar la cuota. Pero el ahorro sale de la renta: van correlacionados. Con correlación perfecta,
   el techo de Málaga sube ×1,49 (Baleares ×1,45, Madrid ×1,42, Jaén ×1,02). Es una cota superior, no basta sola.
2. **La renta es por comunidad autónoma, no por provincia.** Málaga y Jaén tienen la misma renta por cohorte.
3. **La escala del ahorro** (`savingsYears`) es un supuesto sin dato. No recoge la ayuda familiar ni las herencias
   en vida, que en España financian buena parte de la primera compra.

## 2. Bloques de trabajo

Cada bloque entra por PR con su test visto en rojo. El test golden (`test/engine-golden.test.ts`) se regenera
**solo** en los commits que cambian el modelo a propósito, y el mensaje del commit lo dice.

### B1. Asequibilidad y t0 (primero: desbloquea la calibración)

1. **Renta por provincia.** Fuente: INE ADRH, «Indicadores de renta media y mediana» (una tabla por provincia,
   p. ej. 30656 para Albacete). Solo trae municipios y secciones, así que la renta neta media por hogar de la
   provincia se agrega ponderando por hogares, que salen de los «Indicadores demográficos» de la misma operación.
   El perfil por quintil y edad se conserva y se reescala por provincia.
2. **Correlación renta–ahorro.** Se sustituye el producto por una cópula gaussiana con correlación `rhoYS`:
   P(entrada y cuota) = Φ₂(a, b; ρ). Prior: 0,3–0,7. **Pendiente de leer** la fuente de la Encuesta Financiera
   de las Familias (Banco de España).
3. **Escala del ahorro**, con la ayuda familiar dentro: la menor escala (en pasos de 0,5) con la que **todas** las
   provincias convergen. La primera idea era dejar un margen del 10 % bajo el techo en todas, pero el barrido
   (2026-12-14, ρ = 0,5) mostró que lo decide una sola provincia: Málaga pide ×3,5 cuando la mediana ya está al
   43 % de su techo con ×2,5. Subir el ahorro de toda España para cubrir un hueco de Málaga distorsionaría las otras 51.
   Validación cruzada: las compras del modelo frente a las compraventas de la ETDP por provincia deben guardar una
   proporción estable. La ETDP incluye compras entre propietarios, extranjeros e inversores, que el modelo v0 no
   tiene (`hO = 0`), así que se compara el patrón entre provincias, no el nivel.
3b. **Demanda no residente** (extranjeros e inversores), probable causa de que Málaga esté al límite de su techo. Pieza
   aparte, con dato por provincia, antes del ajuste B3.
4. **Informe de calibración.** `initWorld` devuelve qué zonas no convergen y por qué (techo de compra o límite de
   la constante). Una zona que no converge es un fallo visible, no un silencio.
5. Con B1 dentro se recalcula la tabla del reto por la regla aprobada (`localCut`, que ahora guarda también qué
   ruta se queda corta, para que la página diga el motivo correcto).

**Hecho el 2026-12-14** (`ρ = 0,5`, escala ×2,5, renta provincial del ADRH): las 52 provincias convergen. Málaga
queda al 97 % de su techo y la mediana al 48 %. Las tres causas pesan así en Málaga: renta provincial ×1,08,
correlación y escala juntas el resto.

### B2. Historia: estado inicial de 2008 y perturbaciones 2008–2025

- **Pack `es-2008`:** el estado de 2008 con los mismos adaptadores de `build_es.py` en modo histórico: hogares
  (ECP/EPA), parque (Censo 2011 retrotraído con las terminaciones), precio (MIVAU 35101, trimestral desde 1995).
  El alquiler de antes de 2011 no tiene SERPAVI: se retrotrae con el IPC de alquiler del INE, y ese hueco se declara.
- **Trayectorias trimestrales de las perturbaciones** (`Shock`):
  - `i`: tipo medio de las hipotecas sobre vivienda (INE, hipotecas; o BdE);
  - `gY`: renta real (contabilidad regional y ADRH desde 2015);
  - `intl`: saldo migratorio exterior (INE EM);
  - `cc`: coste de construcción (índice del MITMA);
  - `str`: turísticos. No hay datos por provincia antes de 2020 (INE, medición experimental). Se modela 0 y se declara.
- **CLI:** `npm run sim -- --pack <json> --shocks <json> --params <json> --json`, sin E/S aparte de leer y escribir.

**Hecho (2026-12-14), con estas diferencias respecto al plan.**

Los ficheros:
- CLI con `--pack`, `--shocks`, `--params` y `--fields`;
- `packs/es-2008.json` y `packs/es-shocks-2008.json`;
- las series objetivo en `data/backtest/es/`, con su diccionario.

Las diferencias:
- **Censo de partida:** el parque sale del Censo 2011 (INE 3457), no del de 2021, y los hogares, del Padrón.
- **Coste de construcción:** el índice del Ministerio no se pudo descargar. `cc` se reconstruye con la ETCL y el
  IPRI del INE (supuesto `labour_share_of_cost`).
- **Emigración:** el motor admite ahora emigración neta (`intl` < 0).
- **Calibración de 2008:** no cierra en 8 provincias, porque la cuota supera el límite de esfuerzo; queda para B3.
- **Cartera de obra inicial:** empieza en estado estacionario, así que las terminaciones de 2008–09 saldrán bajas.
- **Hogares por provincia antes de 2013:** siguen sin serie.

El detalle está en el informe de revisión, §3.

### B3. Ajuste

**B3a, hecho (2026-12-17): el crédito varía en el tiempo.**
- Cada trimestre de la trayectoria puede traer `dsti` (esfuerzo máximo), `ltv` y `years` (plazo). Si no los trae,
  valen los parámetros.
- El plazo es dato: INE, tablas 24458 (mensual, desde 2009) y 24461 (anual). Fue de 27 años en 2008 y de 23–25
  después.
- El CLI calibra el estado inicial a las condiciones del primer trimestre de la trayectoria, así que una corrida
  arranca en reposo en vez de dar un salto en su primer paso.
- **Hallazgo:** con el plazo de 2008 y el esfuerzo máximo de hoy (35 %), siguen sin calibrar 7 provincias. Con un
  55 % calibran las 52 (peor error 0,003). Con 45 % quedan 3 y con 50 %, solo Bizkaia. El esfuerzo no se observa:
  es parámetro libre del ajuste, con su trayectoria de 2008 a 2025.

**B3b, hecho (2026-12-17): primer ajuste.** Resultado y lectura en `docs/review/2026-12-17-ajuste-b3.md`; datos en
`data/fit/es/`.
- Cartera de obra inicial en el pack `es-2008` (`pipe0`): las terminaciones de 2008–2010 salen del dato.
- `scripts/fit_es.py`: modo por mínimos cuadrados ponderados sobre 9 parámetros (incluida la trayectoria del esfuerzo
  máximo), llamando al CLI. Baja el coste de 24,1 a 3,6 en unos 2 minutos.
- **Hallazgo:** el modelo no genera la V del precio. El ajuste apaga la dinámica de precio (`kappaP`, `omega` en sus
  límites) y las iniciadas no caen lo bastante. Cuatro parámetros en sus límites: falta estructura.

**B3c, hecho (2026-12-18): cambios de estructura, cada uno contrastado con el ajuste.** Resultado en
`docs/review/2026-12-18-estructura-b3c.md`.
- **Hallazgo:** faltaban hogares. El modelo perdía 0,7 millones entre 2008 y 2017; la EPA cuenta 1,4 más. El crecimiento
  de los hogares entra ahora como dato (`natural`), y sin eso ninguna pieza hacía la V.
- Precio asimétrico (`priceDown`), iniciadas según la velocidad de venta (`startsTheta`) y crédito racionado (`loans`),
  apagados por defecto. Con los tres, 7 de las 10 comprobaciones de §3 (la base, 3).
- El racionamiento es provisional: dos de sus tres parámetros acaban en su límite.

**B3d, hecho (2026-12-18): que el precio caiga antes y más.** Resultado en `docs/review/2026-12-18-caida-b3d.md`.
- Ventas forzosas (`forced`, `forcedShare`) y ganancia esperada (`expGain`): descartadas. Con todas las ejecuciones dentro, la
  caída hasta 2013 cambia 0,1 puntos.
- Ancla del precio (`anchor`, `overvalued`): el precio corrige hacia el nivel que sostienen renta, tipo y viviendas por
  hogar. Caída del 28 % hasta 2013 y valle en 2016T1; 8 de las 10 comprobaciones. Describe la caída, no la explica.
- **`anchorStock` (2,3) se impone, no se ajusta.** Libre, cumple las diez, pero se va a cero y construir más dejaría de bajar el
  precio. Los datos no lo identifican. El efecto de construir un 50 % más sobre el precio de 2025 va de −0,5 % a −5,5 %
  según su valor: B4 y B5 tienen que llevar ese rango.

**B3e, hecho (2026-12-19): los hogares van adonde fueron.** Resultado en `docs/review/2026-12-19-hogares-b3e.md`.
- `arrivals`: llegadas netas de hogares por provincia y trimestre, como dato (INE: Censo 2011, 2852 y 60133). Sustituye a la migración del
  motor en 2008–2025; sin él, el motor es el de antes.
- Precio por provincia desde 2013: la correlación con el dato pasa de −0,33 a 0,65. Coste 1,97 → 1,43 y 9 de las 10 comprobaciones.
  «La provincia hace lo mismo que el país» empata en precio y gana en alquiler y compraventas.
- **Hallazgo:** los hogares con casa crecen un 4,5 % de 2008 a 2025, y en el dato, un 17 %. Quedan esperando aunque haya viviendas vacías.

**B3f, hecho (2026-12-20): los hogares encuentran casa, y el futuro sale del mismo ajuste.** Resultado en
`docs/review/2026-12-20-hogares-b3f.md`.
- Con el número de hogares como dato, nadie renuncia a buscar: los hogares con casa cuadran con la EPA (19,95 millones en 2025). Es un dato, no un resultado.
- El pack `es` usa los parámetros del ajuste y el ritmo de hogares de 2022–2025. `formRent` y `homelessRent` son supuestos con fuente.
- **Hallazgo:** con un `kappaR` alto el alquiler subía y bajaba un 6 % cada trimestre, y el dato anual no lo veía. El motor frena ahora el
  alquiler que se da la vuelta. Todo se reajustó después.
- Coste 1,43 → 1,49 y 8 de las 10 comprobaciones: se pierde la caída hasta 2013 (24,1 %, límite 25 %).
- Tres retos con el objetivo calculado por provincia (`packs/es-challenges.json`).
- La revisión encontró dos medidas mal de tamaño: el recargo a vacías se calculaba sobre un IBI tres veces mayor que el real, y el bono formaba hogares de
  todas las edades. Corregidas; la línea base y el ajuste no cambian.

- Parámetros libres: los del §6.6 sin dato (`κ`, `λ`, `ω`, `θL`, `βc`, `γ_k`, `μ_k`, `rhoYS`, escala del ahorro, `ε` por
  grupos de provincias). Priors del §6.6.
- Método, en dos pasos:
  1. modo por mínimos cuadrados ponderados (SciPy), para tener un punto de partida barato;
  2. posterior con SMC-ABC o MCMC sobre un emulador.

  Con el motor actual, una corrida de 52 zonas y 72 trimestres cuesta ~0,5 s: 10.000 corridas son ~1,5 h en una máquina.
- **Series objetivo:**
  - precio (MIVAU 35101, trimestral);
  - alquiler (SERPAVI 2011–2024, anual);
  - compraventas (ETDP 6150, mensual desde 2007);
  - terminaciones (MIVAU 32201);
  - hogares (ECP).

  Pesos iguales por serie, normalizados por su varianza.

### B4. Informe de backtest

**Hecho (2026-12-19).** Lectura en `docs/review/2026-12-19-backtest-b4.md`, página en `web/backtest.html`, datos en
`data/backtest/es/report/`.
- **Hallazgo:** el país sale bien (precio, 3,4 % de error) y las provincias no. Desde 2013 la correlación entre el cambio real del
  precio y el del modelo es de −0,33, y «la provincia hace lo mismo que el país» gana al modelo en 40 de 52.
- Los hogares del modelo no siguen a la población de cada provincia (correlación 0,06), y en los datos el precio sí (0,73).
- De ahí salió B3e (arriba). Las cifras al día son las de su informe.

Error por zona y periodo (MAPE) para cada serie, gráfico observado frente a modelo, y la lista de lo que no se
reproduce. Se publica con el paquete.

### B5. Sensibilidad

**Hecho (2026-12-20). Con esto se cierra F3.** Lectura en `docs/review/2026-12-20-sensibilidad-b5.md`, datos en `data/fit/es/sensitivity/`.
- El sentido de las medidas aguanta en nueve de cada diez pruebas. Los rangos de los dos caminos se solapan: el modelo no puede decir cuál es mejor.
- Lo que más pesa es el ritmo de hogares, que es un supuesto. Seis de los quince parámetros ajustados no están identificados.
- No se hace la posterior completa (SMC-ABC o MCMC) que preveía B3: con esos seis daría sobre todo el rango de partida.

Incluye `anchorStock` y `anchorRate`, que B3d impone sin ajustarlos.

Índices de Sobol de primer orden y totales sobre los indicadores del reto. Lista pública de parámetros no
identificables.

## 3. Tolerancia (aprobada por Oscar el 2026-12-14)

| Serie | Alcance | Tolerancia |
|---|---|---|
| Precio, índice nacional | 2008–2025 | MAPE ≤ 10 %; pico y valle con ±4 trimestres de margen; caída de 2008–13 entre −25 % y −45 % |
| Precio por provincia | 2008–2025 | MAPE mediano ≤ 15 %; ninguna por encima del 30 % |
| Alquiler, nacional | 2011–2024 | MAPE ≤ 10 % |
| Alquiler por provincia | 2011–2024 | MAPE mediano ≤ 15 % |
| Compraventas, nacional | 2008–2025 | dirección del ciclo correcta; MAPE ≤ 25 % (el modelo no tiene compras entre propietarios) |

## 4. Riesgos

- **Datos que faltan antes de 2011** (alquiler) y **antes de 2020** (turísticos): el backtest de esos tramos es más
  débil, y se dice.
- **Identificación:** con 52 zonas y unas 70 observaciones por serie, varios `γ_k` y `μ_k` no se identifican por separado. B5 lo
  hace explícito en vez de esconderlo.
- **El reto cambia.** Cada bloque que mueve el t0 mueve los márgenes del reto. La suite lenta de neutralidad
  decide, con la regla aprobada.
- **Revisión experta:** la hace Claude, que también construye el modelo, así que hay conflicto de interés. Se
  compensa publicando los datos, el código y las preguntas abiertas para que cualquier economista pueda
  revisarlo (informe de revisión, §5 y §6).
