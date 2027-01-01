# Cuántos hogares dejan de formarse si sube el alquiler: estimación con datos españoles (2026-12-31)

`formRent` dice cuánto baja el número de hogares cuando el alquiler pesa más en la renta de los jóvenes. Valía 0,2 y salía de ciudades de Estados Unidos (Paciorek, 2013). B5 vio
que es lo que más mueve el efecto de construir. Aquí se busca un valor español.

## Resumen

- **El dato español apunta a la mitad: 0,08, con un intervalo del 90 % de 0,01 a 0,15.** Un 10 % más de alquiler deja sin formarse un 0,8 % de los hogares, no un 2 %.
- **Sale de un efecto causal publicado,** no de nuestro panel de provincias. El panel da −0,85, pero no pasa sus propios controles y no se usa.
- **Solo mide a los jóvenes de 20 a 34 años.** Lo que hagan los demás no está medido, y empujaría el valor hacia arriba.
- **Cambiarlo a 0,1 mueve la cifra principal del juego.** Sin hacer nada, el alquiler de Madrid subiría un 51 % en ocho años, no un 34 %. **Está aplicado desde la versión 1.2 del modelo** (sección 5).

Para reproducirlo:

```powershell
.venv/Scripts/python.exe scripts/epa_cells.py --apply      # 68 trimestres de la EPA, 1,5 GB la primera vez
.venv/Scripts/python.exe scripts/fetch_es.py --apply --only hist_income_province
.venv/Scripts/python.exe scripts/form_rent_es.py --apply   # unos 10 s; escribe data/formation/es/
```

## 1. Regla fijada antes de ver los resultados

Escrita el 2026-12-31, con los datos de la EPA todavía descargándose. Ya se conocían las cifras de los dos trabajos publicados.

- **Qué se estima.** La caída porcentual del número de hogares, a población y edades iguales, por cada 1 % que sube el alquiler. Es la definición de `formRent`.
- **Resultado principal.** Nacidos en España, 48 provincias, 2011–2024, efectos fijos de provincia y de año, ponderado por población. El alquiler se
  mide con el índice de calidad constante del INE (IPVA).
- **Instrumentos.** Dos, porque el alquiler también sube donde llega más gente: (1) las llegadas de extranjeros que tocarían a cada provincia por dónde vivía cada origen en
  2008–2010; (2) el peso de los pisos turísticos por la evolución nacional del alquiler.
- **Cuándo vale.** Primera etapa con F de 10 o más, sin efecto en los mayores de 65 años (casi ninguno está expuesto al alquiler de mercado) y sin efecto de los alquileres de
  años posteriores.
- **Si vale,** el valor del modelo es el estimado, redondeado a 0,05, y el rango de la prueba de sensibilidad es su intervalo del 90 %, sin bajar de cero.
- **Si no vale,** el valor sale del efecto causal publicado para España convertido a hogares, y el panel solo sirve de contraste.

### Cambio en la regla: después del primer resultado y antes del segundo

El primer cálculo dio −0,67 (F 14,8) y **falló los dos controles**: el alquiler «afectaba» a los mayores de 65 (−1,27) y el de dos años después, al presente. Al buscar por qué:

- **La EPA cambió a quién llama persona de referencia.** Del tercer trimestre de 2020 al cuarto de 2021, según se renovaba la muestra, los hogares encabezados por mayores de 65 bajan de 0,62 a
  0,54 por persona, y los de 35 a 44 años suben de 0,49 a 0,61. Repartir los hogares por esa persona rompe la serie. **Medida nueva:** cada hogar se reparte a partes iguales entre sus
  adultos. El total de hogares es el mismo y no hay salto.
- **El control de los alquileres futuros estaba mal planteado.** Sin el alquiler del año en la ecuación, el de dos años después solo lo imita. Ahora entran los dos a la vez.

La regla queda así: vale si F ≥ 10, si el efecto en los mayores de 65 no se distingue de cero al 90 % y si el alquiler de dos años después, junto al del año, tampoco. Se añade el cálculo con la medida
original solo hasta 2019, antes del cambio.

### Corrección del instrumento de inmigración: después del segundo resultado y antes del tercero

- **Los códigos de origen de la EPA cambian con los años.** Rumanía y Bulgaria están en «resto de Europa» en 2008, en un código propio de 2009 a 2013 y en otro desde 2014. En 2021, otro grupo pasa
  de la UE‑15 a «resto de Europa»; por las cifras y la fecha, el Reino Unido. El instrumento trataba cada código como un origen distinto, y desde 2014 perdía a unas 750.000 personas.
- **Se corrige juntando toda Europa,** el único agrupado sin saltos en toda la serie. Los demás orígenes no cambian de código.
- **La regla sigue igual:** las mismas variantes, los mismos controles y la misma consecuencia si fallan.

## 2. Por qué no vale el panel de provincias

El resultado principal es −0,85 (intervalo del 90 %, −1,23 a −0,47; F 13,6). Con el instrumento sin corregir era −0,70. Falla los dos controles:

| Prueba | Debería dar | Da |
|---|---|---|
| Hogares de mayores de 65 años | Cerca de cero | −0,86 (−1,32 a −0,40) |
| Alquiler de dos años después, junto al del año | Cero | −0,18 (−0,33 a −0,02) |

- **Los mayores de 65 «responden» tanto como el total.** Casi ninguno está expuesto al alquiler de mercado. Lo que baja los hogares por adulto en esas provincias afecta a todas las edades, y no parece el alquiler.
- **Con una tendencia propia para cada provincia no queda nada que medir:** la F cae a 0,9.
- **Hasta 2019 el efecto es la mitad y con un instrumento débil:** −0,42 (−0,83 a −0,01; F 8,3).
- **El peso de los pisos turísticos es el de 2021,** el primer año del que hay dato por provincia. Está dentro del periodo, así que ese instrumento puede recoger parte de lo que intenta explicar.
- **No se han probado más variantes,** salvo la de las tendencias, que se añadió después como comprobación. Con 48 provincias siempre se encuentra alguna que dé el número que se busca. Están todas las calculadas en `data/formation/es/estimates.csv`.
- **El alquiler del IPVA es el de los contratos en vigor,** que se mueve menos que el de los nuevos. Otro motivo para no trasladar el −0,85.

## 3. De dónde sale el 0,08

**Chiocchio, Guner y Sánchez-Marcos (2026)**, *Priced Out of Parenthood* (HCEO, documento de trabajo 2026-017), siguen a los municipios españoles de 2016 a 2022. Su instrumento es el suelo disponible.

1. Si el precio de compra sube un 10 %, vive con sus padres casi un punto más de los jóvenes de 20 a 34 años (0,096 por unidad logarítmica; error 0,050).
2. Con el mismo instrumento, los alquileres se mueven 3,7 veces menos que los precios (tabla B.6: 1,22 frente a 0,33). Si todo el efecto pasara por el alquiler, serían 0,36.
3. Quien se va de casa forma algo más de medio hogar (0,56), porque muchos viven en pareja o comparten piso. Con la EPA, los jóvenes que se han ido suman un 10 % de los hogares de España.

| Lectura | Elasticidad de los hogares | Intervalo del 90 % |
|---|---|---|
| **Todo el efecto pasa por el alquiler** | **0,08** | 0,01 a 0,15 |
| Todo pasa por el precio de compra | 0,02 | 0,00 a 0,04 |
| Subsidio de 210 € de 2008 (Aparicio-Fenoll y Oppedisano, IZA DP 6651) | 0,01 a 0,04 | Sin calcular |

- **La primera lectura es la más alta de las tres.** Es también la que corresponde al modelo, donde los hogares solo miran el alquiler.
- **El intervalo se queda corto:** solo cuenta el error del primer paso, no el del 3,7.
- **El subsidio** subió entre 0,9 y 2,3 puntos los jóvenes de 22 años que vivían por su cuenta. La conversión supone que rebaja el alquiler medio (626 €) y que todos los de 20 a 34 reaccionan en la misma proporción. Mide el primer
  año, así que se queda corto a la larga.
- **Lo que falta: los mayores de 35 años,** nueve de cada diez hogares. Para llegar a 0,2 tendrían que responder con 0,13 de media, contando a los propietarios que no se mueven. Parece mucho, pero no he encontrado ninguna medida. Tampoco ha salido al [intentar medirlo con los censos](2027-01-01-formrent-mayores-35.md).

## 4. Qué cambia en el juego

Medido antes de decidir, con el motor y el paquete de la versión 1.1: ocho años, media de las 52 provincias ponderada por hogares:

| Resultado | Con 0,2 | Con 0,1 |
|---|---|---|
| Subida del alquiler sin hacer nada, en euros de hoy | +25 % | +33 % |
| En Madrid | +34 % (de 1.005 a 1.345 €) | +51 % (a 1.516 €) |
| Esfuerzo de los jóvenes con suelo ×2,5 | −5,8 % | −8,2 % |
| Con cupo, recargo y vivienda pública | −5,6 % | −6,2 % |
| Con el tope | −31,7 % | −35,4 % |
| Con el bono de 300 € | −20,1 % | −19,5 % |
| Provincias con reto de esfuerzo | 49 | 50 |
| Provincias con reto de alquiler largo | 48 | **30** |
| Provincias con reto de sinhogarismo | 48 | 49 |

- **Construir ayuda más,** porque los hogares que aparecen al bajar el alquiler se comen menos parte de la bajada.
- **El punto de partida es más duro.** Si los hogares no ceden, todo el ajuste recae en el alquiler. En la realidad también se ajusta de otras formas que el modelo no tiene hacia delante: que lleguen menos hogares
  a las provincias caras o que más gente comparta piso.
- **El orden de las medidas no cambia.**

## 5. Decisión: 0,1, aplicado en la versión 1.2

**El modelo pasa a 0,1, con un rango de 0 a 0,2 en la prueba de sensibilidad** (2026-12-31). Es el valor que sale de la regla fijada al principio, redondeado a 0,05. De las dos medidas causales españolas se toma la de 2016–2022:
es la reciente, cubre de los 20 a los 34 años y no depende de una ayuda que duró poco. 
El rango incluye el valor anterior porque falta medir a los mayores de 35 años.

Lo que se mueve al aplicarlo, sin hacer nada y a los ocho años:

| España | Con 0,2 | Con 0,1 |
|---|---|---|
| Hogares (19,95 millones al empezar) | 20,96 millones | 21,29 millones |
| Viviendas en alquiler largo | +39 % | +47 % |
| Viviendas vacías | −12 % | −18 % |
| Esfuerzo de los jóvenes (32 % al empezar) | 42 % | 45 % |
| Hogares sin techo | +16 % | +23 % |

- **El reto de alquiler largo deja de ofrecerse en 18 provincias,** entre ellas Madrid, Barcelona y Valencia. En esas tres se queda corto el camino de cupo, recargo y vivienda pública; en las otras
  15, el de construir más.
- **Los dos caminos siguen ganando y las medidas sueltas siguen perdiendo** en todas las provincias donde se ofrece cada reto (`VECINOPOLIS_SLOW=1 npm test`).
- **Dos límites de la prueba de calibración han subido:** la subida del alquiler en Madrid, del 50 al 60 %, y la del parque de alquiler, del 45 al 55 %. Están para cazar explosiones, y ahora
  salen un 51 % y un 47 %.

## 6. Sensibilidad con el rango nuevo

Análisis repetido con 21 supuestos y 5.888 combinaciones (`scripts/sensitivity_es.py --apply`), con `formRent` entre 0 y 0,2 en vez de entre 0,1 y 0,3. No falló ninguna.

| Resultado, a los ocho años | Mediana | Nueve de cada diez | Lo que más pesa (índice total) |
|---|---|---|---|
| Subida del alquiler sin hacer nada, en euros de hoy | +28 % | +11 a +71 % | Ritmo de hogares 0,52 · hogares que no se forman 0,24 · caseros 0,21 |
| Esfuerzo con suelo ×2,5 | −8 % | −18 a −5 % | **Hogares que no se forman 0,64** · ritmo 0,25 · efecto a la larga de las viviendas en el precio 0,06 |
| Esfuerzo con cupo, recargo y vivienda pública | −7 % | −10 a −5 % | Caseros 0,40 · hogares que no se forman 0,35 · a cuántas vacías llega el recargo 0,19 |
| Esfuerzo con el tope | −34 % | −50 a −24 % | Ritmo 0,52 · hogares que no se forman 0,24 · caseros 0,21 |
| Esfuerzo con un bono de 300 € | −20 % | −24 a −16 % | Caseros 0,41 · ritmo 0,41 · hogares que no se forman 0,10 |

- **El modelo se inclina ahora por construir más, sin asegurarlo.** Con los mismos supuestos en los dos caminos, construir baja más el esfuerzo de los jóvenes en el 66 % de las pruebas. Con el
  rango anterior era el 38 %.
- **Esa respuesta depende de este parámetro.** Construir gana en el 87 % de las pruebas con `formRent` por debajo de 0,05 y en el 42 % por encima de 0,15.
- **Son medias de las provincias, con las medidas aplicadas en todas.** En el juego, el camino público baja más el esfuerzo en 35 de las 52, y construir en las otras 17, que suman
  el 57 % de los hogares: 8 de las 10 mayores están ahí. En Madrid, construir lo baja un
  17,5 % y el otro camino, un 3,1 %, porque la vivienda pública que haría falta no cabe en el presupuesto.
- **`formRent` pesa más que antes,** así que medir a los hogares de más de 35 años sería la mejora más útil. Intentado el 2027-01-01 con los censos: [no se ha podido medir](2027-01-01-formrent-mayores-35.md).

## Preguntas para quien lo revise

1. ¿Es razonable cargar en el alquiler todo el efecto medido con el precio de compra?
2. ¿Hay alguna medida de cómo responden los hogares de más de 35 años: separaciones, vuelta a casa de los padres, pisos compartidos?
3. ¿Qué hace caer los hogares por adulto en todas las edades, también entre los mayores, en las provincias turísticas y de más inmigración?
