# F3 B5: qué supuestos mandan y qué no miden los datos (2026-12-20)

> **Actualizado el 2026-12-21:** el recargo a las vacías llega ahora al 15 % de ellas, y con eso cambian los retos y el segundo camino. Lo vigente está en [la nota del recargo](2026-12-21-recargo-vacias.md).

Con esto se cierra F3. Dos preguntas: de qué depende lo que enseña el juego, y cuáles de sus parámetros quedan de verdad fijados por los
datos de 2008–2025. Para reproducirlo:

```powershell
.venv/Scripts/python.exe scripts/sensitivity_es.py                                # en seco: los 20 supuestos y sus rangos
.venv/Scripts/python.exe scripts/sensitivity_es.py --apply --n 256 --workers 11   # unos 25 min
```

## Resumen

- **El sentido de las medidas aguanta.** En nueve de cada diez pruebas, todas bajan el esfuerzo de los jóvenes y el tope quita pisos de alquiler largo.
- **El modelo no puede decir cuál de los dos caminos es mejor.** Más suelo baja el esfuerzo entre un 4 y un 9 %; el cupo con el recargo, también entre un 4 y un 9 %.
  Cambió con la versión 1.2: [sección 6](2026-12-31-formrent-espana.md).
- **Lo que más pesa es cuántos hogares lleguen.** Explica el 55 % de lo que varía la subida del alquiler, y es un supuesto, no un resultado.
- **Seis de los quince parámetros del ajuste no están bien medidos.** Tres son del juego: las velocidades del precio y del alquiler, y el peso de lo reciente en lo que
  la gente espera. Los otros tres son del crédito de 2008–2020.

## Cómo se ha hecho

- 20 supuestos a la vez, independientes y con reparto uniforme. Los ajustados van de la mitad al doble de su valor, sin salir del rango del ajuste. Los demás, en el rango de
  su fuente. La lista, con motivos, está en `scripts/sensitivity_es.py`.
- 5.632 combinaciones (diseño de Saltelli sobre una secuencia de Sobol, n = 256), con cinco simulaciones de ocho años cada una. No falló ninguna.
- Índice de primer orden: la parte de la variación que explica un supuesto por sí solo. Índice total: también la que explica combinado con otros. Intervalos del
  95 % por *bootstrap*.
- Cada resultado es la media de las 52 provincias, ponderada por sus hogares. Las medidas locales se aplican en todas a la vez, y el tope es un 15 % más bajo que el alquiler
  de partida, para que cada resultado sea una sola cifra. En el juego van en una provincia.

## Qué sale

Mediana y rango del 5 al 95 % de las combinaciones.

| Resultado, a los ocho años | Mediana | Nueve de cada diez | Lo que más pesa (índice total) |
|---|---|---|---|
| Subida del alquiler sin hacer nada, en euros de hoy | +21 % | +9 a +43 % | Ritmo de hogares 0,55 · caseros 0,15 · hogares que no se forman 0,13 |
| Esfuerzo con suelo ×2,5 | −5 % | −9 a −4 % | Hogares que no se forman 0,43 · efecto a la larga de las viviendas en el precio 0,20 · ritmo 0,17 |
| Esfuerzo con cupo del 30 % y recargo del 150 % | −6 % | −9 a −4 % | Recibo del IBI 0,68 · caseros 0,13 · hogares que no se forman 0,13 |
| Esfuerzo con el tope | −30 % | −40 a −22 % | Ritmo 0,55 · caseros 0,15 · hogares que no se forman 0,13 |
| Pisos de alquiler largo con el tope | −67 % | −81 a −49 % | Caseros 0,57 · ritmo 0,37 |
| Esfuerzo con un bono de 300 € | −21 % | −23 a −18 % | Caseros 0,43 · ritmo 0,39 |
| Coste público del bono | 38.000 M€ | 35.000 a 42.000 | Caseros 0,30 · peso del coste al elegir 0,25 · ritmo 0,19 |

«Caseros» es cuánto persiguen la rentabilidad (`thetaL`).

- **Los efectos casi se suman.** Los índices de primer orden suman entre 0,95 y 1,05: hay poca interacción entre supuestos.
- **`formRent` pesa más de lo que parece.** Es el que más mueve el efecto de construir, y viene de ciudades de Estados Unidos. Una estimación española sería la mejora más útil: está en [la nota del 2026-12-31](2026-12-31-formrent-espana.md) y apunta a la mitad. Aplicada desde la versión 1.2, con la sensibilidad repetida.
- **El recibo del IBI decide el otro camino.** Por eso importaba corregirlo (B3f, §8). Falta el total nacional del Catastro para afinarlo.
- **`anchorStock` mueve el efecto de construir** (0,20) y los datos no lo miden: se impone en 2,3 desde B3d.
- **El tope sale muy dañino para la oferta** (−67 %), y el modelo no tiene nada que lo frene: ni caseros que aguanten por costumbre ni inspección. Léase como un máximo.

## Qué parámetros no miden los datos

Un parámetro no está identificado si el ajuste lo lleva a un límite, si arranques con un coste parecido (hasta un 5 % peor) acaban en valores muy distintos, o si cambiarlo apenas empeora el
ajuste.

| Parámetro | Valor | Por qué no |
|---|---|---|
| `kappaP`, rapidez del precio | 0,005 | En su límite inferior |
| `kappaR`, rapidez del alquiler | 0,128 | Los arranques buenos se reparten por el 29 % del rango |
| `lambda`, peso de lo reciente en lo que se espera | 0,90 | En su límite, y cambiarlo no altera el ajuste |
| `dstiYears`, años que tarda en endurecerse el crédito | 3,6 | Los arranques se reparten por el 67 % del rango |
| `loansTrough` y `loansBack`, calendario del crédito racionado | 6,9 y 12 años | En su límite |

Sí quedan determinados `eps`, `startsTheta`, `thetaL`, `omega`, `anchor`, `overvalued`, `dsti0`, `dstiEnd` y `loansDepth`, siempre **dentro de este modelo**: si la estructura está mal, el valor
también. A estos se suman los que se imponen sin ajustar: `anchorStock`, `anchorRate`, `formRent` y `homelessRent`.

El intervalo de cada parámetro sale de la curvatura del coste y no cuenta que los errores de una provincia se parecen de un año a otro. Es un mínimo. No se ha hecho la distribución posterior
completa que preveía la spec: con seis parámetros sin identificar, daría sobre todo el rango de partida.

## Para el juego

Las tres velocidades mal medidas pesan poco: ninguna pasa del 2 % en ningún resultado. Lo que hay que enseñar al público son el ritmo de hogares, cuánto persiguen los caseros la rentabilidad y el
recibo del IBI. La ficha técnica lo hace.
