# Vecinópolis: diseño v0 (producto y modelo)

> **2026-12-12. Versión v0.** El proyecto se llamó «Viviendum» hasta el 2026-12-12; el nombre elegido es
> **Vecinópolis** (§3). La palabra «juego» designa el producto y «modelo» el núcleo numérico.

## 1. Propósito y criterio de éxito

Vecinópolis es un simulador **argumentable** de un parque de viviendas. Sirve para ver qué pasa cuando
cambian la oferta, la demanda, la población, la migración o las políticas (topes, impuestos,
pisos turísticos, vivienda pública). Va dirigido a jóvenes de 20 a 35 años y a la ciudadanía general,
y tiene un modo experto. **No defiende ninguna tesis.**

El proyecto tiene éxito si se cumplen las tres condiciones:

1. **Comportamiento creíble.** Ante cada palanca, el modelo se mueve en el sentido que documenta la
   literatura empírica. Lo comprueban tests de estática comparativa (§12).
2. **Historia reproducida.** El paquete de España reproduce 2008–2025 dentro de la tolerancia del backtest.
3. **Comprensión en un minuto.** Una persona sin formación entiende en un minuto por qué ha subido su
   alquiler en la partida y lo comparte.

## 2. Decisiones heredadas

Todas las de la tabla del §1 de la auditoría. Este documento añade cuatro: el nombre y la URL (§3),
el sistema visual (§5), el modelo v0 (§6–7) y la forma del primer prototipo (§10).

## 3. Nombre y URL

**URL.** Mientras no haya un prototipo que lo merezca, se trabaja **en local**. Después se publica en
`tqh.es/vecinopolis/`, sin dominio nuevo. Para no tocar el build de `tqh-web`, la publicación será un
proyecto de Pages propio enrutado por el Worker `tqh-edge` en `/vecinopolis/*` (detalle en el plan de
despliegue, no ahora). La ruta pública usará el nombre que se elija.

**Nombre.** Candidatos comprobados el 2026-12-12 en la OEPM (búsqueda «contiene») y en dominios
(RDAP para el `.com`, DNS para el `.es`):

| Nombre | OEPM | `.com` | `.es` | Lectura |
|---|---|---|---|---|
| **Vecinópolis** | 0 | libre | libre | Cálido y neutral; habla de la gente, no del ladrillo. Encaja con el edificio en corte |
| **Ladrillópolis** | 0 | libre | libre | Muy pegadizo, pero «ladrillo» evoca especulación: puede leerse como tesis |
| **Habitópolis** | 0 | ocupado | libre | Neutral y descriptivo; algo frío |
| **Pisópolis** | 0 | ocupado | ocupado | Gracioso; sin dominios |
| **Patio de Luces** | 0 | ocupado | ocupado | Precioso y muy español (el edificio por dentro), sin dominios |
| Viviendum | 0 | libre | libre | Riesgo: VIVENDUM.COM (Adevinta) en vigor, clase 41 |
| Rellano | 23 coincidencias por subcadena; ELRELLANO.COM en clase 38 | ocupado | ocupado | Bonito, pero saturado |
| Azotea | 32 coincidencias, entre ellas AZOTEA INMOBILIARIA | — | — | Descartado |

**Decisión (2026-12-12): Vecinópolis**, por neutralidad, dominios libres para cuando toque y por su encaje
visual. Identificador técnico: `vecinopolis`.

## 4. Lo que enseñan los juegos de una sola mecánica

Se aprenden **ideas de diseño**, que no tienen derechos de autor. **No** se copian arte, textos,
código ni la expresión concreta de ningún juego. Fuentes leídas: Inside the Rent (CHPC), Sim Nimby,
DOMA/doma.play, Rent Hike y Parable of the Polygons. ULI, Next City, Planetizen y The Tyee rechazaron
la lectura automática (403).

| Lección | De dónde | Cómo entra en Vecinópolis |
|---|---|---|
| Una sola idea por pantalla. La mecánica se entiende jugando, no leyendo | Polygons, Inside the Rent | Cada reto aísla **una** palanca y **un** efecto (p. ej. «el tope y la temporada») |
| Un parámetro pequeño cruza un umbral y el resultado cambia de golpe | Polygons | Los deslizadores marcan el umbral donde la política pasa a ser vinculante (p. ej. tope < alquiler de mercado) |
| Se parte del mundo como está, no de un lienzo en blanco | Polygons | La partida arranca del estado real calibrado, nunca de un mapa vacío |
| La fricción del proceso es una variable, no ambientación | Sim Nimby | Los plazos de licencia y de obra son palancas con número (trimestres de retraso) |
| Varios actores con reglas explícitas y publicadas | doma.play | Hogares, caseros, promotores y sector público, cada uno con su regla de decisión en la ficha técnica |
| Las simplificaciones se declaran en la interfaz | doma.play | Botón «qué simplifica este modelo» en cada pantalla, generado desde la ficha técnica |
| Los efectos tardan: contratos, tasaciones, obras | doma.play | Retardos explícitos: contratos de 5 años, obra de 8–12 trimestres. La gráfica marca «aquí empezó la política» |
| Varios indicadores a la vez, ninguno fundido en un índice opaco | Rent Hike | Panel de 4–6 indicadores; los retos ponen objetivos sobre varios a la vez |
| La vivencia individual engancha más que el agregado | Rent Hike | «Tu caso» y los 5 hogares protagonistas: la misma política vista desde una vida |
| Sin una victoria ideológica | Polygons, doma.play | El sandbox no tiene «ganar»; los retos tienen objetivos plurales y nunca premian una ideología |
| Viralidad por sencillez y reconocimiento | Sim Nimby, Polygons | Primer reto jugable en menos de 60 s, sin registro, y resultado en una tarjeta |
| Código, datos y licencia publicados | (ninguno lo hacía) | Repo público con licencia clara: un punto diferencial |

## 5. Sistema visual

Oscar marcó siete de los ocho caminos. Siete estilos no pueden convivir en una misma pantalla, pero
sí repartirse por **niveles de zoom y por función**. Todo es coherente si comparten paleta, tipografía
e iconografía:

| Nivel o función | Camino | Técnica |
|---|---|---|
| **País** (mapa de zonas) | 1. Mapa editorial | Vector y código (MapLibre o SVG). Lo que se ve es lo que calcula el modelo |
| **Ciudad o zona** (vista de juego) | 2. Diorama isométrico + 6. Pixel art | **Isométrico en pixel art dibujado por código**: teselas procedurales (tejado de teja, cal, ladrillo visto, torre de PAU) que reflejan el estado (vacía, turística, en obra). Sin IA: escala y es determinista |
| **Edificio** (zoom máximo) | 3. Edificio en corte | Mismo pixel art isométrico abierto en sección, con los hogares en sus pisos |
| **Modo experto** | 4. Panel de políticas | Red de causas: palancas → mecanismos → indicadores, con el grosor del enlace igual a la contribución (Shapley, F5) |
| **Feedback narrativo** | 8. Prensa | Titulares generados desde el estado; fotos de portada ficticias hechas con ComfyUI |
| **Tutorial y explicaciones** | 7. Explicativo plano | Ilustración vectorial plana en las tarjetas «¿por qué ha pasado esto?» |

**IA local (ComfyUI)** solo para lo que no transporta datos: retratos de los 5 hogares, fotos de prensa
y concept art. **Paleta base:** cal `#f4f1ea`, teja `#d9542b`, azulejo `#1f4fa0`, ocre `#e3a33b` y pino `#5f9a4b`.

## 6. Modelo v0

### 6.1 Convenciones

Paso trimestral. Euros reales del año base. Las viviendas se cuentan en unidades y los hogares en
hogares. Todas las cantidades son continuas (se permiten fracciones). **Determinista:** la aleatoriedad
solo entra por el Monte Carlo de parámetros (F5).

**Índices:**
- Zona `z`.
- Cohorte `c = (q, a)`, con quintil de renta `q ∈ {1..5}` y tramo de edad del cabeza de familia
  `a ∈ {18–34, 35–49, 50–64, 65+}`: 20 cohortes.

### 6.2 Estado de una zona

| Símbolo | Qué es |
|---|---|
| `H[c,k]` | Hogares de la cohorte `c` en la tenencia `k ∈ {own, rent, temp, soc, nohh}`. `nohh` = hogares potenciales no formados (con sus padres o compartiendo sin contrato propio) |
| `homeless` | Personas sin vivienda (cola de la distribución) |
| `D[u]` | Viviendas por uso `u ∈ {ownocc, rent, temp, soc, str, second, vacant}`. `vacant` incluye en venta y retenidas |
| `pipe[l]`, `socPipe[l]` | Viviendas privadas y sociales que se terminan dentro de `l` trimestres |
| `R` | Alquiler de mercado de un contrato largo nuevo (€/mes), sin tope |
| `RT` | Alquiler de temporada o habitación (€/mes por plaza) |
| `P` | Precio de compraventa (€/vivienda) |
| `Eg` | Crecimiento trimestral esperado del precio (expectativas) |
| `Y[c]` | Renta mensual del hogar de la cohorte `c` |
| `fiscal` | Saldo acumulado de las administraciones por vivienda (€) |

### 6.3 Invariantes

Se comprueban en cada paso y fallan en voz alta si se rompen:

- **I1 Stock:** `Σ_u D[u] = Stock` (cada vivienda está en un solo uso).
- **I2 Propiedad:** `Σ_c H[c,own] = D[ownocc]`.
- **I3 Capacidades:** `Σ_c H[c,rent] ≤ D[rent]`; `Σ_c H[c,temp] ≤ ρ·D[temp]` (con `ρ` plazas por vivienda);
  `Σ_c H[c,soc] ≤ D[soc]`.
- **I4 Población:** la variación de `Σ H + homeless` entre dos pasos es igual a formación − disolución
  + migración internacional neta. Las migraciones internas suman cero entre zonas.
- **I5 Dominio:** todo es finito y ≥ 0; `R`, `RT` y `P` son > 0.

### 6.4 Secuencia de un trimestre

1. **Choques exógenos:** crecimiento de rentas `gY`, tipo hipotecario `i`, demanda turística `T[z]`,
   migración internacional `Mint`, coste de construcción `CC`.
2. **Demografía.** Envejecimiento (paso al tramo siguiente a tasa `1/(4·anchura)`). Disolución de hogares
   65+ a tasa `d`: sus viviendas en propiedad pasan a `vacant` (herencia o venta). Llegan hogares potenciales
   jóvenes a `nohh` a tasa `f`.
3. **Salidas a buscar.**
   - Fin de contrato largo con riesgo `hR = 1/20` por trimestre (LAU: 5 años).
   - Temporada con `hT = 1/2`.
   - Mudanza de propietarios con `hO`.
   - Fracción `σ` de `nohh` que busca emanciparse.

   Las viviendas que quedan libres conservan su uso: libres en `rent`, plazas libres en `temp`. Las de
   `ownocc` pasan a `vacant`.
4. **Migración.** Una fracción `m` de los buscadores elige zona con un logit:

   `U_z = βy·ln(Y_z) − βh·ln(Coste_z) + α_z − dist`

   La migración internacional `Mint` entra como buscadores repartidos con el mismo logit más un
   término de red.
5. **Decisión de los caseros.** Las unidades **libres** (vacías en `rent`, viviendas equivalentes de
   plazas libres en `temp`, `str` y `vacant` salvo la obra nueva en venta) se reparten entre
   `{rent, temp, str, vacant}` con un logit sobre el rendimiento neto anual:
   - `y_rent = [min(R, tope)·12·(1−vR)·(1−π·λ) − cR]·(1−τR) / P`
   - `y_temp = [RT·ρ·12·(1−vT) − cT]·(1−τT) / P · legalT`
   - `y_str  = [T[z] − cS] / P`, con `D[str] ≤ cuota`
   - `y_vac  = 4·Eg − recargoIBI`

   Reparto: `share_u = exp(θL·y_u) / Σ exp(θL·y_u)`. Las unidades ocupadas no se mueven.
6. **Tenencia elegida por los buscadores.** Cada cohorte elige entre las opciones factibles con un logit:

   `V_k = −βc·ln(coste_k / Y) − γ_k`

   - **own:** factible si la entrada `(1−LTV)·P·(1+ITP) ≤ ahorro_c` y la cuota (anualidad a 25 años
     de `LTV·P` al tipo `i`) `≤ 0,35·Y`. Coste = cuota + IBI + mantenimiento.
   - **rent:** coste `min(R, tope) − bono_c`.
   - **temp:** coste `RT` y penalización de calidad `γ_temp`.
   - **nohh:** coste 0 y penalización `γ_nohh` (la opción exterior).
   - **soc:** solo para los quintiles 1–2, por cola (§6.4.7).

   Las opciones con `coste/Y > 0,6` se descartan.
7. **Emparejamiento por mercado** `k ∈ {rent, temp, own}`, con `U` = buscadores y `V` = unidades libres
   (para `own`, la fracción en venta `ψ` de `vacant`):

   `M = min(U, V, μ_k·U^α·V^(1−α))`

   - Los emparejados ocupan la unidad: `vacant → ownocc` en `own`.
   - `soc` empareja `min(elegibles, libres)` por orden de quintil.
   - Los no emparejados vuelven a `nohh`. Una fracción `η` de los no emparejados del quintil 1 sin red
     familiar cae en `homeless`.
8. **Precios** por tensión `θ_k = U_k / V_k` (antes del emparejamiento):
   - `ln R  += κR·ln(θ_rent / θ*)`
   - `ln RT += κT·ln(θ_temp / θ*)`
   - `ln P  += κP·ln(θ_own / θ*) + ω·Eg`
   - `Eg += λ·(gP − Eg)` (expectativas adaptativas)

   **Con tope**, `R` sigue moviéndose como precio sombra: mide la presión. Pero las nuevas firmas se hacen
   a `min(R, tope)`.
9. **Construcción.** `inicios = s0·Stock·(P/Pref)^ε·(CCref/CC)^ε`. Entran en `pipe[L]`; la obra terminada
   pasa a `vacant` (en venta). La vivienda pública: `socPipe[Ls]` según el programa, y al terminar pasa a
   `soc`. Ruina a tasa `δ` desde `vacant` y `second`.
10. **Fiscalidad:**
    - Ingresos: ITP de las compraventas, IRPF de los alquileres (con la reducción), recargo de IBI de las vacías.
    - Gastos: bono de alquiler y obra de vivienda pública.
11. **Indicadores:**
    - Esfuerzo por cohorte (`coste/Y`).
    - Sobrecarga (porcentaje con coste > 40 % de la renta, definición de Eurostat).
    - Tasa de emancipación de los jóvenes (`1 − nohh / potenciales`).
    - `homeless`, vacantes, `R`, `RT` y `P` reales.
    - Saldo fiscal.

### 6.5 Por qué esta forma

- **La incidencia de una subvención emerge del modelo.** Nadie escribe que «el casero captura el
  X % del bono»: el bono sube la demanda y el precio absorbe una parte según la elasticidad de oferta.
- **Las vías de escape de un tope emergen de los rendimientos relativos** de los usos (`y_rent` frente a
  `y_temp`, `y_str` y `y_vac`), no de una regla escrita a mano.
- **El emparejamiento con fricción** (función de matching de Cobb-Douglas, estándar en mercados de
  búsqueda) genera vacantes y colas de forma endógena, y da un precio sombra cuando hay tope.

### 6.6 Parámetros v0 y fuentes

Cada parámetro tendrá en `params.json` su valor, su rango, su fuente y su fecha. Los valores del paquete
`lab` son **sintéticos y verosímiles**; los del paquete `es` saldrán de la calibración (F3). Priors y
referencias:

| Parámetro | Rango prior | Fuente o justificación |
|---|---|---|
| `α` (elasticidad del matching) | 0,5–0,7 | Petrongolo y Pissarides (2001), revisión de funciones de matching |
| `hR` | 1/20 por trimestre | LAU tras el RDL 7/2019: prórroga hasta 5 años (7 si el casero es persona jurídica) |
| Umbral de sobrecarga | 40 % | Eurostat, *housing cost overburden rate* |
| `ε` (elasticidad de oferta) | 0,3–3 por zona | Forma funcional de Saiz (2010); el valor español sale de la calibración |
| Efecto de los pisos turísticos | sentido: + alquiler, + precio | Garcia-López et al. (2020), Barcelona. Magnitud a extraer en F3 |
| Efecto del tope en la oferta | sentido: − oferta de alquiler largo | Diamond, McQuade y Qian (2019, San Francisco); estudios sobre Cataluña 2020–21. Magnitud a extraer en F3 |
| `κR, κT, κP, λ, ω, θL, βc, γ_k, μ_k` | a calibrar | Sin prior directo: se identifican con el backtest. Los no identificables se declaran como tales |

**Pendiente de verificar antes de F3:** todas las magnitudes citadas se leerán del paper original.
Este documento solo afirma sentidos y formas funcionales.

### 6.7 Cambios forzados por la implementación (2026-12-12)

Al correr el modelo aparecieron siete fallos de diseño. Cada uno se corrigió con un test:

1. **Caseros: ajuste de stock, no de flujo.** Repartir cada trimestre los pisos libres según las cuotas de
   t0 mandaba a otros usos el alquiler que quedaba libre: las vacías se multiplicaban por 4 sin tocar nada.
   Ahora el logit fija **cuotas objetivo del parque** (alquiler, temporada, turístico, vacía). El casero se
   acerca a ellas a ritmo `reallocShare` y **solo con pisos libres**: nadie es desahuciado para cambiar de uso.
2. **Constantes de tenencia calibradas.** Sin ellas, 550 € de temporada ganaban a 1.300 € de alquiler largo,
   y 35.000 buscaban temporada frente a 2.600 alquiler. `ascTenure[z][k]` se ajusta en t0 por contracción
   (tipo BLP) para que la demanda de cada mercado iguale su rotación: salidas más disoluciones.
3. **Búsqueda secuencial con rebote.** Orden: comprar, alquiler largo, temporada. Quien no casa en un
   mercado vuelve a elegir entre los que quedan o se queda donde está. Sin esto, un tope no afecta al
   mercado secundario.
4. **Vivienda pública por lista de espera**, no por elección de mercado. Primero una cuota para personas sin
   hogar. Después, hogares de quintiles 1–2 que viven de alquiler, en temporada o con su familia. Al salir
   liberan pisos de mercado. Antes, la vivienda pública nueva se quedaba vacía.
5. **Precio sombra con tope.** La estrechez que mueve `R` se evalúa a `R`, no al tope. Antes, `R` llegaba
   a 3 veces el alquiler de mercado.
6. **Desplazamiento de oferta** (`startsMultiplier`). La elasticidad sola solo actúa si `P` se aleja de
   `Pref`. Suelo y licencias desplazan la curva de oferta.
7. **Esfuerzo joven a la manera del CJE.** Alquiler neto de bono entre el ingreso medio de todos los hogares
   jóvenes, con composición fija. Medirlo sobre los inquilinos daba artefactos de composición.

**Signo ambiguo y no testeado: `RT` con tope.** El rebote de demanda lo sube; la oferta que se pasa a
temporada (2,5 plazas por piso) lo baja. Es un objetivo de calibración con datos (Cataluña 2024–25), no una
propiedad del modelo.

## 7. Palancas v0

| Palanca | Entra en | Rango en el juego |
|---|---|---|
| Tope de alquiler (zona) | `min(R, tope)` en caseros y hogares | 50–150 % del alquiler de partida, o sin tope |
| Restricción de temporada | `legalT` | 0 (prohibida) a 1 (libre) |
| Cuota de pisos turísticos | `D[str] ≤ cuota` | 0–200 % del stock de partida |
| Recargo de IBI a vacías | `y_vac` | 0–150 % |
| Bono de alquiler joven | `bono_c` para `a = 18–34`, `q ≤ 3` | 0–400 €/mes |
| Vivienda pública | `socPipe` | 0–X viviendas/año por zona, con coste |
| Agilidad de licencias | `L` | 6–16 trimestres |
| Suelo y densidad | `ε` | ×0,5 a ×2 |
| Plazo de recuperación por impago | `π·λ` | 3–24 meses |

**Choques de escenario** (no son palancas): `Mint`, `i`, `T[z]` y `gY`.

## 8. Paquetes de país

```
packs/<id>/pack.json       metadatos: nombre, moneda, año base, zonas, cohortes
packs/<id>/zones.json      zonas con estado inicial, distancias y amenidades
packs/<id>/params.json     parámetros {valor, rango, fuente, fecha}
packs/<id>/scenarios/*.json choques exógenos por trimestre
packs/<id>/levers.json     palancas disponibles, base legal e instituciones que las controlan
```

Un esquema y un test validan cualquier paquete. `lab` (3 zonas sintéticas: Capital, Corona e Interior) es
el primero: sirve para el tutorial, los tests y el prototipo. `es` llega en F1.

**Estado (2026-12-12):** `packs/es.json`, 52 provincias, generado por `scripts/build_es.py` desde INE y MIVAU,
en un único JSON (no en los cinco ficheros de arriba, que quedan para cuando haya escenarios y palancas por país).
Reproduce los hogares de la ECP y el parque del Censo 2021 llevado al último recuento de hogares. Lo que no es
dato va como supuesto con nombre en el bloque `meta`.

## 9. Calibración y validación (F3)

- **Priors** del §6.6. **Ajuste bayesiano** a las series 2008–2025 (precio, alquiler, compraventas, visados,
  hogares). Python llama al núcleo TS por CLI: no existe una segunda implementación.
- **Tolerancia** del backtest a fijar en la spec de F3. Se publica el error por zona y periodo.
- Sensibilidad de Sobol y lista pública de parámetros no identificables.

## 10. Prototipo local v0

Para decidir si merece la pena un dominio:

- Núcleo TS con el paquete `lab`.
- CLI que corre un escenario y saca una tabla.
- Página local con diorama isométrico en pixel art generado por código, 6 palancas (tope, cupo turístico,
  recargo de vacías, bono joven, suelo y licencias, vivienda pública), 6 indicadores frente a «sin
  cambios», titulares y estado compartible en la URL.
- **Reto (hecho):** en 8 años, esfuerzo joven en la Capital por debajo del 46 % (hoy 51,5 %), sin perder
  alquiler largo, sin más hogares sin techo y con un coste fiscal neto de 1.000 M€ como máximo. Con el 35 %
  en 5 años de la versión anterior no se podía ganar.
  Ganan rutas de tradición política distinta (suelo; cupo turístico + recargo de vacías). Las respuestas de
  una sola palanca pierden: el tope solo pierde oferta; el bono solo es caro y sube el alquiler. Hay un
  test que lo comprueba (`test/game.test.ts`).
- **Reto de España (hecho, 2026-12-13):** se juega en la provincia que gobiernas. En 8 años, esfuerzo joven un 5 %
  por debajo del que tendría sin hacer nada, alquiler largo y sinhogarismo no peores que sin hacer nada, y coste
  fiscal del Estado de 2.000 M€ como máximo (unos 250 M€/año, el orden del Bono Alquiler Joven real). Se compara
  con «sin hacer nada» y no con «hoy» porque la línea base española se mueve sola: la migración suma un 20 % de
  alquiler largo en 8 años. Calibrado en las 52 provincias: el suelo (×2,5) y el cupo turístico (30 % del parque
  turístico) más el recargo de vacías ganan en todas; el tope solo pierde entre el 8 y el 52 % del alquiler largo
  donde muerde (en Ceuta el alquiler baja en la línea base, el tope al 85 % casi no muerde y pierde por esfuerzo);
  el bono de 300 € solo cuesta unos 25.600 M€. El margen más justo es Zaragoza (5,9 % frente al 5 % pedido).
  Tests en `test/challenge-es.test.ts` (Madrid y Zaragoza siempre; las 52 con `VECINOPOLIS_SLOW=1`).
- **Cambio del 2026-12-21 (modelo 1.1):** el recargo solo llega al 15 % de las vacías, así que cupo y recargo ya no ganan
  solos. El segundo camino suma la vivienda pública que cabe en los 2.000 M€. Cada palanca dice quién la paga. Los objetivos
  de cada provincia están en `packs/es-challenges.json`; el porqué, en `docs/review/2026-12-21-recargo-vacias.md`.

## 11. Neutralidad (verificada por tests)

- Los textos del juego no nombran partidos y atribuyen las tesis («los partidarios del tope sostienen…»).
- Ningún reto premia una ideología: los objetivos son siempre plurales.
- Las partidas de las escuelas económicas (§13.2) tienen todas los mismos apartados, con fuentes a favor y en contra, y la misma medida
  va al mismo nivel en todas.
- Toda tarjeta compartida lleva los supuestos y la versión del modelo.
- Se reutiliza el patrón de `democracia-tqh/test_build.py`.

## 12. Estrategia de tests

- **Invariantes** I1–I5 con tests de propiedades (fast-check): parámetros aleatorios dentro de su rango,
  políticas aleatorias, 80 trimestres.
- **Estática comparativa:** contra la línea base, cada palanca mueve los indicadores en el sentido
  documentado. Son los tests de credibilidad del §1.1:
  - Tope vinculante → baja el stock en `rent`, sube el de `temp` y sube `RT`.
  - Cuota turística → baja `str`, sube `rent` y baja `R` en la zona turística.
  - Oferta más elástica → baja `P` y baja `nohh`.
  - Bono → sube `R` (incidencia).
  - Recargo de vacías → baja `vacant`.
  - Más migración → sube `R`.
  - Vivienda pública → baja `homeless` del quintil 1.
- **Determinismo:** misma entrada, misma salida, byte a byte.
- **Rendimiento:** 80 trimestres × 400 zonas en menos de 1 s (benchmark en CI cuando exista `es`).
  Medido el 2026-12-12 con `es` (52 provincias): 80 trimestres en 1,5 s con la calibración incluida. Aún no
  llega: la migración es O(zonas²) y la calibración repite el paso 60 veces. Pendiente de perfilar antes de las FUA.

## 13. Fuera de alcance de v0

Mapa real de España, modo campaña, rankings, cuenta, Monte Carlo y Shapley, eventos, hogares protagonistas,
isométrico, «tu caso», fiscalidad fina (plusvalía, SOCIMI, IVA) y crédito endógeno. Todo está en el plan,
fases F4–F8.

**F4 publicada el 2026-12-20** en https://tqh.es/vecinopolis/: mapa y edificio en corte, «tu caso», tarjeta, tres retos y ficha técnica. `npm run site` prepara
`site/`, que se sube al proyecto de Cloudflare Pages `tqh-vecinopolis`; el Worker `tqh-edge` (repo de TQH) lo sirve bajo `/vecinopolis/`. Ningún economista lo ha
revisado todavía, y la ficha lo dice.

### 13.1 Modo experto (F5, 2027-01-01)

Cambia el mapa y las tarjetas por la red de causas del §5, para la provincia que se gobierna. Las palancas son las del juego.

- **Canales.** `step()` admite una política distinta para cada vía por la que una medida llega al mercado (`Ports`): `money` (quién paga qué; no
  mueve cantidades), `landlords` (decisión de uso), `households` (formación, elección de tenencia) y `works` (obra privada y pública). Con la
  misma política en las cuatro, el modelo es el de siempre: los tests de referencia no cambian.
- **Reparto.** Entre medidas, valor de Shapley: media de lo que añade cada una en todos los órdenes. Dentro de cada medida, `money` primero y
  después `landlords` y `households`, en media de sus dos órdenes (valor de Owen con ese orden fijado). Las partes suman el cambio total de cada
  indicador en cada trimestre. Un solo Shapley sobre todos los pares medida-canal no sirve: promedia mundos donde los caseros reaccionan a un tope
  que nadie aplica, y ahí el alquiler se dispara.
- **Coste.** Con los hogares de cada provincia dados (`baseShock.arrivals` del paquete), cada provincia es independiente y se simula sola. El resultado
  es el del país entero, salvo la tolerancia de la calibración de t0 (menos del 0,05 %). La cuenta pública necesita las otras
  51 si hay medidas nacionales: se calculan solo cuando se abre esa cifra.
- **Incertidumbre.** 200 sorteos (hipercubo latino, semilla fija) de los factores de `data/fit/es/sensitivity/report.json`, cada uno con su línea
  base. Se enseñan la franja del 5 al 95 %, en cuántas pruebas se mantiene el signo y los supuestos con más correlación de rangos al cuadrado
  (a partir de 0,05). La cuenta pública con medidas nacionales queda fuera: habría que repetir el país entero.

### 13.2 Partidas de seis escuelas (F5, 2027-01-01)

Seis partidas ya montadas en el modo experto (`src/schools.ts`, textos y fuentes en `web/schools.ts`): economía urbana, del bienestar, de los
mercados imperfectos, del mercado unitario, política crítica y ecológica.

- **Niveles.** La misma medida, al mismo nivel en todas. Suelo ×2,5, bono de 300 € y vivienda pública a tres cuartos de su palanca; cupo al 30 % de
  los pisos turísticos de t0 y recargo completo, como en los caminos de los retos. Nadie los ajusta mirando el resultado.
- **Dos topes.** El del juego es una cifra fija para ocho años, es decir, el control «duro» que Arnott (1995) distingue del «suave» que defiende. Para
  su partida se pone en el alquiler de t0 más un 2 % anual (un 17 % en total). En diez provincias no llega a actuar.
- **Comparación.** Cada provincia se simula sola, así que la cuenta pública es la de la provincia: con medidas nacionales y locales mezcladas, la del
  país no se puede comparar. Las 200 pruebas son las del §13.1 y se piden aparte.
- **Ninguna gana en todo.** `test/schools.test.ts` lo comprueba en las 52 provincias. Si un cambio del modelo lo rompe, hay que revisar los textos.
- **Retos.** Las partidas no miran el reto: la de economía urbana los gana todos (es uno de los dos caminos) y las que gastan mucho, ninguno. Por eso
  están en el modo experto, donde el reto no se ve.

## 14. Preguntas abiertas para Oscar

1. ~~Nombre~~ → **Vecinópolis** (2026-12-12).
2. ~~Reparto de los siete estilos por nivel de zoom del §5~~ → aprobado con el prototipo (2026-12-12).
3. ~~Licencia~~ → **AGPL-3.0** para el código y **CC BY 4.0** para los datos y documentos (2026-12-12).
