# El recargo a las viviendas vacías: a quién llega y qué cambia (2026-12-21, modelo 1.1)

Poner el recargo del IBI al máximo ganaba casi todos los retos en casi todas las provincias, y el juego no decía quién lo pagaba. Al mirarlo salieron un error y dos carencias.

## Qué estaba mal

1. **Se cobraba el 150 % a todas las vacías de España.** La ley (art. 72.4 bis de la Ley de Haciendas Locales, según el RDL 29/2026) reserva ese máximo para dueños de cuatro o más viviendas,
   vacías más de tres años y sin causa justificada. Los demás pagan como mucho el 50 %, y solo en zonas tensionadas.
2. **El texto de la palanca decía «hasta el 150 % que permite la ley»**, sin decir a quién.
3. **Ninguna palanca decía quién la paga.** Una medida que gana sin coste a la vista parece gratis.

## El supuesto nuevo: 15 % de las vacías

`vacancyReach` = 0,15: la parte de las vacías que paga el recargo que marca la palanca. Quien paga un recargo menor cuenta en proporción.

No hay ningún dato directo. La cuenta es:

| Pieza | Valor | De dónde sale |
|---|---|---|
| Vacías de dueños con muchas viviendas | 0,30 | Fotocasa Research 2022: los que tienen tres o más son el 27 % de quienes tienen alguna vacía |
| De ellas, vacías más de dos años y sin causa | 0,42 | Fotocasa Research 2022. En la encuesta vasca de 2023 (EUV), un 31 % lleva más de dos años sin uso |
| Resto de dueños, en zona tensionada | 0,70 × 0,42 × 0,20 | El 0,20 es la población en zonas tensionadas, de fuente secundaria sin comprobar |
| Lo que pagan frente al máximo | 1/3 | 50 % frente a 150 % |

0,30 × 0,42 + 0,70 × 0,42 × 0,20 × 1/3 ≈ 0,146.

Supone que todos los ayuntamientos lo aplican y consiguen probar que la vivienda está vacía. En eso es un máximo. El análisis de sensibilidad lo mueve entre 0,05 y 0,40.

## Qué cambia en los retos

El recargo solo, al 150 % y sin tocar nada más, medido a los ocho años:

| Reto | Se ofrece en | Gana el recargo solo | Ganan cupo y recargo | Gana construir más | Gana el segundo camino nuevo | Gana solo vivienda pública |
|---|---|---|---|---|---|---|
| Esfuerzo de los jóvenes | 49 | 0 | 3 | 49 | 49 | 27 |
| Pisos en alquiler | 48 | 3 | 2 | 48 | 48 | 30 |
| Gente en la calle | 48 | 0 | 6 | 48 | 48 | 29 |

Antes, el recargo solo ganaba 48 de los 49 retos de esfuerzo.

**El segundo camino ha tenido que cambiar.** La regla exige dos caminos opuestos. Con cupo y recargo a solas, los retos se habrían ofrecido solo en 26 (esfuerzo), 5 (alquiler) y 25 (gente en la
calle) provincias, y Madrid habría perdido el de alquiler. Ahora el segundo camino es la acción pública: cupo del 30 %, recargo del 150 % y la vivienda pública que cabe en los 2.000 M€ más lo que
recauda el recargo (`scripts/routes.ts`). La vivienda pública hace casi todo el trabajo.

En Madrid los objetivos quedan en el 2,5 % (esfuerzo), el 1 % (alquiler) y el 5 % (gente en la calle).

## Sensibilidad

Análisis repetido con 21 supuestos y 5.888 combinaciones (`scripts/sensitivity_es.py --apply --n 256`). No falló ninguna.

| Esfuerzo de los jóvenes a los ocho años | Mediana | Nueve de cada diez | Lo que más pesa (índice total) |
|---|---|---|---|
| Suelo ×2,5 | −5 % | −9 a −4 % | Hogares que no se forman 0,43 · efecto a la larga de las viviendas en el precio 0,19 · ritmo 0,15 |
| Cupo, recargo y vivienda pública | −6 % | −8 a −5 % | Caseros 0,35 · hogares que no se forman 0,28 · **a cuántas vacías llega el recargo 0,28** |

(Cifras de la versión 1.1; las de la 1.2, en la [nota del 2026-12-31](2026-12-31-formrent-espana.md), sección 6.) Los dos rangos siguen solapados casi enteros: el modelo no puede decir cuál de los dos caminos baja más el esfuerzo. El recibo del IBI, que antes decidía el segundo (0,68), ya no está entre
los tres que más pesan. Los demás resultados no cambian respecto a la nota del 20 de diciembre.

## Quién paga cada medida

Cada palanca lleva una línea «Quién lo paga», igual para todas (`src/burden.ts`). Cuando el modelo tiene la cifra, la da: lo que deja de cobrar un casero frente a no hacer nada, el recibo por
vivienda, el gasto anual del bono y de la vivienda pública. En «Suelo y licencias» dice que las calles las paga quien urbaniza y que el modelo **no** cuenta colegios ni impuestos de la obra nueva.

## Para quien revise

1. ¿Hay un dato mejor de cuántas vacías son de grandes propietarios? El Catastro lo tendría.
2. ¿Es razonable que el recargo mueva a los dueños en proporción a la parte de vacías que lo paga? El modelo los trata a todos como un dueño medio.
3. ¿Cuánto cuesta urbanizar, por vivienda? Contestada en la [nota del 2027-01-02](2027-01-02-barrios-nuevos-quien-paga.md): lo paga por ley quien urbaniza, así que no es un coste público ni da ventaja a construir.
