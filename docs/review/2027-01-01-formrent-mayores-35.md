# Cuántos hogares de más de 35 años dejan de formarse si sube el alquiler (2027-01-01)

`formRent` vale 0,1 desde la versión 1.2 y solo está medido de 20 a 34 años ([nota del 2026-12-31](2026-12-31-formrent-espana.md)). Aquí se busca la parte de los mayores de 35, nueve de cada diez hogares.

## 1. Regla fijada antes de ver los resultados

Escrita y subida el 2027-01-01, antes de descargar los microdatos de los censos. Lo único consultado son los diseños de registro, la cobertura de los alquileres y los mapas.

**Por qué no se repite el panel de provincias.** No pasó sus controles, y buscarle variantes hasta que los pase no mide nada. Aquí cambian los datos, el territorio y el instrumento.

- **Datos.** Muestras del 10 % de los hogares de los censos de 2011 y 2021 (INE). Dicen quién vive con quién, el municipio y, en 2021, dónde vivía cada persona diez años antes.
- **Territorio.** Municipios con código propio en los dos ficheros (más de 20.000 habitantes en 2011) y al menos 100 alquileres de piso declarados en 2011 y en 2021 (SERPAVI). Quedan fuera el País Vasco y Navarra, que no están en SERPAVI.
- **Qué se cuenta.** Cada hogar vale 1 y se reparte a partes iguales entre sus adultos (18 años o más) que no conviven con su padre o su madre. Quien vive con sus padres cuenta 0, tenga la edad que tenga. Así, que un hijo no se vaya
  no cambia lo que cuentan sus padres, que es lo que estropeaba el control de los mayores de 65 en el panel.
- **Grupos.** 20–34, 35–49, 50–64 y 65 o más. Resultado principal: nacidos en España, asignados en 2021 al municipio donde vivían en 2011, para que mudarse a otro municipio no se confunda con dejar de formar un hogar.
- **Ecuación.** Cambio de 2011 a 2021 de los hogares por persona de cada grupo, sobre el cambio del logaritmo del alquiler mediano por metro cuadrado de los pisos. Controles, todos de 2011: comunidad autónoma, logaritmo de la
  población, peso de los nacidos fuera y tasa de paro. Ponderado por la población de 2011. Errores agrupados por provincia.
- **Instrumento.** El de Chiocchio, Guner y Sánchez-Marcos (2026): qué parte del suelo que podría ser urbano seguía libre en 2000 (CORINE Land Cover 2000, sin agua ni humedales y con menos de 15 grados de pendiente). Donde queda poco
  suelo, la misma demanda sube más el alquiler.
- **Unidades.** Las de `formRent`: la caída porcentual del total de hogares de España por cada 1 % que sube el alquiler. Cada grupo aporta su efecto por persona, por su población, entre el total de hogares. Las aportaciones se suman.

**Cuándo vale.** Tienen que cumplirse las cuatro:

1. El instrumento mueve los alquileres: F de 10 o más.
2. En los mayores de 65 años el efecto no se distingue de cero (intervalo del 90 %). Casi ninguno está expuesto al alquiler de mercado.
3. En los de 20 a 34 años sale algo compatible con lo publicado: los intervalos del 90 % se solapan (0,01 a 0,15).
4. Es lo bastante preciso como para decidir: la mitad del intervalo del 90 % de los de 35 a 64 años no pasa de 0,10.

**Qué se hace con el resultado.**

- **Si vale,** `formRent` pasa a ser 0,08 más la aportación de los de 35 a 64 años (cero si sale negativa), redondeado a 0,05. El rango de la prueba de sensibilidad sale de sumar los dos intervalos, sin bajar de cero.
- **Si falla cualquiera,** `formRent` se queda en 0,1 con rango de 0 a 0,2 y se escribe que no se ha podido medir. No se prueban más especificaciones con estos datos.

**Variantes que se calculan y se publican todas, pasen o no:** por municipio de residencia en 2021; sin comunidades autónomas; sin Madrid ni Barcelona; con todos los nacidos, también fuera; sin ponderar; y sin instrumento.

**Contraste aparte, que no decide.** El tamaño medio del hogar del Atlas de Distribución de Renta (INE, 2015–2024) da los hogares por adulto de cada municipio, de todas las edades, cada año. Con el mismo instrumento multiplicado por la
evolución nacional del alquiler, debería dar un total compatible con la suma de los grupos.

### Detalle del contraste: después del resultado principal y antes de calcularlo

El resultado principal ya se conoce y no cumple la regla (F de 2,5). El contraste se fija aquí en tres variantes, que se publican las tres: con efectos de municipio y de comunidad por año, que es la que corresponde al resultado principal; con
efectos de municipio y de año, como el estudio original; y la primera añadiendo el peso de los españoles, porque a las ciudades con poco suelo también llega más gente de fuera. Todas descuentan la edad media y el peso de los mayores de 65.
Sigue sin decidir nada.

## 2. Resultado: no se ha podido medir

**No cumple la regla, así que `formRent` se queda en 0,1 con rango de 0 a 0,2.** El modelo no cambia y la web tampoco.

Son 347 municipios de 46 provincias. En las unidades de `formRent`, para los de 35 a 64 años sale 0,18, con un intervalo del 90 % de 0,01 a 0,35.

| Condición | Qué ha salido | ¿Pasa? |
|---|---|---|
| 1. El instrumento mueve los alquileres, F de 10 o más | F de 2,5 | **No** |
| 2. Mayores de 65 indistinguibles de cero | 0,02 (−0,05 a 0,10) | Sí |
| 3. De 20 a 34 años, compatible con lo publicado | −0,31 (−0,89 a 0,27) | Sí, pero solo porque el intervalo es enorme |
| 4. Mitad del intervalo de 35 a 64 años, 0,10 como mucho | 0,17 | **No** |

**Ese 0,18 no se puede usar, aunque su intervalo no toque el cero.** Con un instrumento tan débil, los intervalos normales engañan. El de Anderson-Rubin, que aguanta esa debilidad, solo descarta de −0,59 a −0,08:
caben el cero, un efecto enorme y también lo contrario. De 50 a 64 años sí descarta el cero, pero por los dos lados, así que no dice ni el signo. Y los jóvenes, donde sí hay medidas publicadas, salen con el signo contrario.

### Todas las variantes

Aportación de cada grupo a `formRent`, con su intervalo del 90 %. El detalle por tramos está en `data/formation/es/census_estimates.csv`.

| Variante | F | 20–34 | 35–64 | 65 o más |
|---|---|---|---|---|
| **Principal** | 2,5 | −0,31 (−0,89 a 0,27) | 0,18 (0,01 a 0,35) | 0,02 (−0,05 a 0,10) |
| Por municipio de residencia en 2021 | 2,5 | −0,23 (−0,57 a 0,11) | 0,46 (−0,01 a 0,94) | 0,03 (−0,05 a 0,11) |
| Sin comunidades autónomas | 9,2 | −0,06 (−0,23 a 0,11) | 0,09 (−0,09 a 0,27) | 0,01 (−0,03 a 0,06) |
| Sin Madrid ni Barcelona | 2,9 | −0,26 (−0,73 a 0,22) | 0,23 (0,05 a 0,42) | 0,02 (−0,06 a 0,09) |
| Todos los nacidos, también fuera | 2,5 | −0,25 (−0,74 a 0,24) | 0,12 (−0,05 a 0,28) | 0,06 (−0,02 a 0,13) |
| Sin ponderar | 6,3 | −0,04 (−0,37 a 0,29) | 0,35 (0,16 a 0,53) | −0,01 (−0,07 a 0,05) |
| Sin instrumento | — | 0,00 (−0,04 a 0,05) | 0,06 (0,02 a 0,09) | 0,02 (0,00 a 0,03) |

- **Ninguna con instrumento llega a 10.** La que más se acerca, sin comunidades autónomas, da un intervalo de −0,09 a 0,27 para los de 35 a 64 años: cabe desde nada hasta casi el triple de lo que usa el modelo.
- **Sin instrumento sale una relación pequeña y precisa,** 0,06, pero no es un efecto: también «responden» los mayores de 65 (0,00 a 0,03, sin tocar el cero) y los jóvenes no responden nada, al revés de lo publicado.
- **Después de ver los resultados solo se ha corregido la lectura de los ficheros,** sobre todo los huecos de los términos municipales. Ninguna estimación se mueve más de 0,003.

### Por qué falla el instrumento

**El mapa de suelo está bien.** Con los años y los errores del estudio original (2014–2022 sin 2020, cada municipio por su cuenta), el suelo libre mueve los alquileres con una F de 86; el estudio publica 95. Lo que falla son dos cosas:

- **El periodo.** De 2011 a 2014 los alquileres bajaron y después subieron. Donde queda poco suelo hacen las dos cosas con más fuerza, y entre 2011 y 2021 casi se anulan: solo 4 puntos separan a la cuarta parte de
  municipios con menos suelo libre (+15,5 %) de la que tiene más (+11,5 %).
- **Los municipios vecinos no son pruebas independientes.** Agrupando los errores por provincia, la misma F baja de 86 a 22; en los municipios de esta nota y de 2015 a 2024, a 3,5.

### Contraste con el Atlas de renta

Hogares por adulto de todas las edades, cada año de 2015 a 2024, en los mismos municipios. Tampoco dice nada, por lo mismo:

| Variante | F | `formRent` total |
|---|---|---|
| Con efectos de comunidad por año | 0,5 | 0,7 (−0,6 a 2,1) |
| Con efectos de año | 0,1 | 3,8 (−13,9 a 21,5) |
| La primera, a igual peso de españoles | 0,2 | 0,7 (−1,4 a 2,8) |

## 3. Lo que sí se ve

Nacidos en España que viven con su padre o su madre, según los dos censos:

| Edad | 2011 | 2021 |
|---|---|---|
| 20–34 | 52 % | 65 % |
| 35–49 | 13 % | 18 % |
| 50–64 | 6 % | 8 % |
| 65 o más | 1 % | 1 % |

El retraso ya no es solo cosa de jóvenes. **Esto no dice que la causa sea el alquiler:** en esos años también cambiaron el empleo, las parejas y la forma de hacer el censo (encuesta en 2011, registros en 2021).

## 4. Qué haría falta para medirlo

- **Estos datos no dan para más,** y la regla prohíbe seguir probando variantes con ellos.
- **El Panel de Hogares del Instituto de Estudios Fiscales** tiene cada año el municipio y la composición del hogar (2016–2023), pero es de acceso restringido. Aun con él, el suelo libre se quedaría corto: en esos años y en 753 municipios mueve los
  alquileres con una F de 8,3, agrupando por provincia. Haría falta otro instrumento.
- **Mientras tanto, lo que sabemos es el rango de 0 a 0,2,** y es el que usa la prueba de sensibilidad.

## Preguntas para quien lo revise

1. ¿Hay algún cambio del alquiler en España que no dependa de la demanda y que afecte de golpe a unos municipios y a otros no? El tope catalán de 2020 dura año y medio y coincide con la pandemia.
2. ¿Es razonable que `formRent` mezcle a propietarios e inquilinos, cuando solo estos notan la subida?

## Cómo repetirlo

```
python scripts/fetch_es.py --apply          # alquileres (SERPAVI) e índice nacional
python scripts/land_es.py --apply           # suelo libre en 2000, mapas del IGN
python scripts/census_cells.py --apply      # recuento de los dos censos (1,5 GB)
python scripts/atlas_towns.py --apply       # tamaño del hogar por municipio y año (450 MB)
python scripts/form_rent_census.py --apply  # todas las tablas de esta nota
```

Fuentes: elaboración propia con microdatos de los censos de 2011 y 2021 y del Atlas de distribución de renta de los hogares (INE, www.ine.es); SERPAVI (Ministerio de Vivienda); CORINE Land Cover 2000 y modelo del terreno, © Instituto Geográfico Nacional de España (CC BY 4.0 scne.es).
