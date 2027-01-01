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
