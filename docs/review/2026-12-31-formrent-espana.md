# Cuántos hogares dejan de formarse si sube el alquiler: estimación con datos españoles (2026-12-31)

`formRent` dice cuánto baja el número de hogares cuando el alquiler pesa más en la renta de los jóvenes. Vale 0,2 y sale de ciudades de Estados Unidos (Paciorek, 2013). B5 vio
que es lo que más mueve el efecto de construir. Aquí se busca un valor español.

## Resumen

- **El dato español apunta a la mitad: 0,08, con un intervalo del 90 % de 0,01 a 0,15.** Un 10 % más de alquiler deja sin formarse un 0,8 % de los hogares, no un 2 %.
- **Sale de un efecto causal publicado,** no de nuestro panel de provincias. El panel daba −0,70, pero no pasa sus propios controles y no se usa.
- **Solo mide a los jóvenes de 20 a 34 años.** Lo que hagan los demás no está medido, y empujaría el valor hacia arriba.
- **Cambiarlo a 0,1 mueve la cifra principal del juego.** Sin hacer nada, el alquiler de Madrid subiría un 51 % en ocho años, no un 34 %. **El modelo sigue en 0,2** hasta que se decida.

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

## 2. Por qué no vale el panel de provincias

Con la medida corregida, el resultado principal es −0,70 (intervalo del 90 %, −1,06 a −0,35; F 14,8). Falla los dos controles y una prueba más:

| Prueba | Debería dar | Da |
|---|---|---|
| Hogares de mayores de 65 años | Cerca de cero | −0,68 (−1,11 a −0,24) |
| Alquiler de dos años después, junto al del año | Cero | −0,18 (−0,33 a −0,02) |
| Solo hasta 2019 | Parecido al total | −0,01 (−0,32 a 0,29) |

- **Todo el efecto está en 2020–2024.** Son los años de la pandemia, de la mayor llegada de extranjeros y de la renovación de la muestra de la EPA. Algo cambió a la vez en las provincias turísticas y
  en las de más inmigración, y el panel no puede separarlo del alquiler.
- **Con una tendencia propia para cada provincia no queda nada que medir:** la F cae a 2.
- **No se han probado más variantes.** Con 48 provincias siempre se encuentra alguna que dé el número que se busca. Están todas las calculadas en `data/formation/es/estimates.csv`.
- **El alquiler del IPVA es el de los contratos en vigor,** que se mueve menos que el de los nuevos. Otro motivo para no trasladar el −0,70.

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
- **El subsidio** subió entre 0,9 y 2,3 puntos los jóvenes de 22 años que vivían por su cuenta. La conversión supone que rebaja el alquiler medio (626 €) y que todos los de 20 a 34 reaccionan igual. Mide el primer
  año, así que se queda corto a la larga.
- **Lo que falta: los mayores de 35 años,** nueve de cada diez hogares. Para llegar a 0,2 tendrían que responder con 0,13 de media, contando a los propietarios que no se mueven. Parece mucho, pero nadie lo ha medido.

## 4. Qué cambiaría en el juego

Con el motor y el paquete actuales, ocho años, media de las 52 provincias ponderada por hogares:

| Resultado | Con 0,2 (hoy) | Con 0,1 |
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

## 5. Recomendación

**Pasar a 0,1, con un rango de 0 a 0,2 en la prueba de sensibilidad.** Es el valor que sale de la regla fijada al principio: la única medida causal española, redondeada a 0,05. El rango incluye el valor de hoy porque falta medir
a los mayores de 35 años.

Al cambiarlo hay que rehacer los objetivos de los retos (`npm run challenges -- --apply`), la referencia (`npm run golden`), la prueba de sensibilidad y los textos de la ficha.

## Preguntas para quien lo revise

1. ¿Es razonable cargar en el alquiler todo el efecto medido con el precio de compra?
2. ¿Hay alguna medida de cómo responden los hogares de más de 35 años: separaciones, vuelta a casa de los padres, pisos compartidos?
3. ¿Qué cambió en 2020–2024 en las provincias turísticas y de más inmigración, que hace caer los hogares por adulto en todas las edades?
