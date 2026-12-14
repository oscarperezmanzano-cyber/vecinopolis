# Revisión económica de F3: el modelo frente a la literatura y a los datos de España (2026-12-14)

> **Qué es.** Oscar pidió que Claude hiciera el análisis económico de F3 y dejara los datos ordenados para que lo
> revise quien sea. **No es una revisión por pares**: la escribe el mismo agente que construye el modelo, así que
> hay conflicto de interés y se declara. Por eso todo lo que dice se puede comprobar con los datos y el código del
> repositorio (§6).
>
> **Estado.** B2 hecho: el estado de 2008, las perturbaciones de 2008 a 2025 y las series objetivo. El veredicto
> sobre el backtest llega con B4. Este documento se amplía en cada bloque; lo que aún no se ha medido lo dice.

## 1. Qué tiene que reproducir el modelo: hechos de España, 2008–2025

Todas las cifras salen de `data/backtest/es/`. El diccionario está en `data/backtest/es/README.md`.

| Hecho | Dato | Fuente |
|---|---|---|
| Caída del precio desde 2008 | Índice de compraventas −36,6 % entre 2008T1 y el mínimo de 2014T1; tasación −30,7 % hasta 2014T3 | INE IPV; MIVAU 35101 |
| Recuperación | El índice de compraventas en máximos de la serie en 2025T4 (103,8; 83,4 en 2008T1). Tasación nacional de 2025T4 un 6 % por encima de 2008T1 | INE IPV; MIVAU |
| Hundimiento de la actividad | Compraventas −58 %, de 162.000 por trimestre en 2008T1 a 67.000 en 2013T4. En 2025T4, 179.000 | INE ETDP |
| Hundimiento de la oferta | Terminaciones: 632.000 (2008), 60.000 (2013), 49.000 (2015), unas 100.000 desde 2022 | MIVAU 32201 y 31306 |
| Alquiler | Mediana provincial (SERPAVI): 393 €/mes en 2011, 354 en 2015 y 476 en 2024. El IPC de alquiler apenas se mueve entre 2012 y 2016 | MIVAU SERPAVI; INE IPC |
| Crédito | Tipo de las hipotecas de vivienda: 5,1 % en 2008 y mínimo por debajo del 2 % en 2021–22. Plazo medio de 27 años en 2008, entre 23 y 25 después | INE, Estadística de Hipotecas |
| Renta | La renta media por hogar cae de 2009 a 2014 y crece con fuerza de 2022 a 2024 | INE ECV |
| Demografía | Emigración neta de 2010 a 2015; desde 2022, más de 600.000 personas al año de saldo exterior | INE EM y EMCR |

La lectura de consenso en la literatura española es esta:
- **Auge financiado con crédito y tasaciones infladas.** El estudio de referencia es Akin et al. (2014), con
  microdatos de transacciones.
- **Estallido con ajuste por cantidades antes que por precios.**
- **Recuperación desde 2014 con poca obra nueva y una demanda empujada por la inmigración y el alquiler** (López-Rodríguez y Matea, 2019).

El reto del juego descansa en esa última fase, así que es la que más debe acertar.

## 2. Los mecanismos del modelo y su respaldo

| Mecanismo (diseño §6) | Respaldo | Reserva |
|---|---|---|
| Stock y flujos: el parque por usos se mueve solo con obra nueva, ruina y cambios de uso | Marco de cuatro cuadrantes de DiPasquale y Wheaton (1992) | Sin demoliciones por provincia (dato inexistente) |
| Elección de tenencia por logit con restricción de asequibilidad (entrada y cuota) | Stein (1995) y Ortalo-Magné y Rady (2006): la entrada de los jóvenes mueve precio y volumen | En el modelo, la restricción que manda depende de la época (§3) |
| Precio por tensión del mercado, con expectativas extrapolativas (`Eg`, `λ`, `ω`) | Case y Shiller (1989), momento de corto plazo; Glaeser y Nathanson (2017), extrapolación; Kaplan, Mitman y Violante (2020): las creencias explican mejor el auge que el crédito | La literatura discute cuánto pesan las creencias frente al crédito. B5 lo muestra en vez de suponerlo |
| Oferta con elasticidad al precio y retraso de obra (`ε`, `L`) | Saiz (2010) y Glaeser, Gyourko y Saiz (2008): la elasticidad local decide si un auge acaba en precios o en viviendas | No hay elasticidades estimadas por provincia en España; se ajustan en B3 por grupos |
| Pisos turísticos que compiten con el alquiler | Garcia-López et al. (2020), Airbnb en Barcelona | Sin serie por provincia antes de 2020 |
| Modelo de agentes calibrado contra un ciclo nacional | Geanakoplos et al. (2012); Baptista et al. (2016); Carro et al. (2023). Para España, Carro (2022), Banco de España, con el ciclo 2000–2020 | Esos modelos simulan hogares individuales; este usa cohortes |

## 3. Lo que el modelo ya ha enseñado

1. **En 2024, la entrada de la compra no la explica el ahorro propio.** La calibración del t0 solo cierra con un
   ahorro unas 2,5 veces el perfil base (PR #6). En Málaga, la demanda queda al 97 % de lo que sus hogares pueden
   pagar. Es coherente con la ayuda familiar y las herencias en vida, que la Encuesta Financiera de las Familias
   del Banco de España permite medir. **Pendiente:** contrastar la escala con los microdatos de la EFF.
2. **En 2008 no cuadraba la cuota, no la entrada** (medido en B2). Con los precios de 2008 y el tipo del 5,1 %,
   la demanda de compra supera lo que los compradores pueden pagar en 8 provincias:
   - Bizkaia: −50 % (log);
   - Málaga: −41 %;
   - Gipuzkoa: −39 %.

   Los distintos supuestos de crédito dan resultados muy diferentes:

   | Supuesto de crédito | Provincias que no cierran | Peor error (log) |
   |---|---|---|
   | Valores por defecto (plazo de 25 años) | 8 | 0,50 |
   | Plazo de 27 años (el real de 2008) | 7 | 0,44 |
   | LTV del 90 % | 8 | 0,54 |
   | LTV del 100 % | 14 | 0,74 |
   | Esfuerzo máximo del 40 % | 4 | 0,27 |

   Subir el LTV empeora el ajuste, porque sube la cuota; aflojar el esfuerzo máximo lo arregla casi todo. En
   2008 se compraba con cuotas por encima del 35 % de la renta. Akin et al. (2014) documentan tasaciones por encima
   del precio, que permitían financiar más de lo que la regla aparente dejaba. **Consecuencia para B3:** las
   condiciones de crédito (esfuerzo máximo, y quizá el LTV sobre tasación) tienen que poder cambiar en el tiempo,
   como perturbación, y no ser una constante.
3. **El motor no tenía emigración neta.** España perdió población por migración de 2010 a 2015. Ahora las salidas
   se restan de los hogares que buscan vivienda (commit `80fd04b`).
4. **La cartera de obra empieza en estado estacionario,** y en 2008 no lo estaba: se terminaba lo empezado en el
   auge mientras las iniciaciones se hundían. El pack de 2008 toma como ritmo de inicio las terminaciones de
   2009–2011. Las terminaciones de 2008–2009 saldrán por debajo de las reales; si B3 lo necesita, se añadirá al
   pack una cartera inicial.

## 4. Lo que puede invalidar el backtest

- **Compraventas.** El modelo cuenta solo las entradas en propiedad; la ETDP cuenta todas las compraventas. La
  tolerancia acordada (dirección del ciclo; MAPE ≤ 25 %) lo asume, pero un revisor debe juzgar si basta.
- **Alquiler antes de 2011.** Solo existe el IPC de alquiler, que sigue los contratos vigentes y no los nuevos.
  El tramo 2008–2011 de alquiler es débil.
- **Euros corrientes.** Todo va sin deflactar (supuesto `nominal_terms`): el modelo no tiene inflación propia. El
  periodo 2022–2023 de inflación alta mezcla precios relativos y nivel general de precios.
- **Coste de construcción reconstruido.** Es 0,4 × coste laboral de la construcción más 0,6 × precios de bienes
  intermedios, porque el índice del Ministerio no se pudo descargar.
- **Identificación** (spec §4). Con 72 trimestres y 52 zonas, varios parámetros no se separan entre sí. B5 publica
  cuáles.

## 5. Preguntas para quien revise

1. ¿Es razonable que el esfuerzo máximo varíe en el tiempo, como perturbación, o debería salir de un
   mecanismo, por ejemplo una oferta de crédito que dependa del precio de tasación?
2. ¿Es aceptable comparar las entradas en propiedad del modelo con todas las compraventas de la ETDP, o hay que
   reconstruir las compras de primera vivienda?
3. ¿Qué peso debe tener la fase de 2014–2025 frente a la de 2008–2013, si el uso principal es el reto de 2025?
4. ¿Las tolerancias de la spec (§3) son exigentes, laxas o adecuadas frente a modelos publicados (Carro, 2022;
   Baptista et al., 2016)?

## 6. Cómo comprobarlo todo

| Qué | Dónde |
|---|---|
| Datos observados | `data/backtest/es/*.csv`, con su `README.md` |
| Estado inicial | `packs/es-2008.json`. Sus supuestos van en `meta.assumptions`: las claves de `ASSUMPTIONS_2008` y las del pack de t0 |
| Perturbaciones | `packs/es-shocks-2008.json` (con `meta`) y `data/backtest/es/shocks.csv` |
| Regenerarlo | `python scripts/fetch_es.py --apply` y luego `python scripts/build_history_es.py --apply` |
| Correr el modelo | `npm run sim -- --pack packs/es-2008.json --shocks packs/es-shocks-2008.json --fields price,transactions,completions --json` |
| Diseño y plan | `docs/specs/2026-12-12-vecinopolis-design.md` y `docs/specs/2026-12-14-f3-calibracion.md` |

## Bibliografía

**Mercado de la vivienda: teoría y evidencia**

- Case, K. E. y Shiller, R. J. (1989). The efficiency of the market for single-family homes. *American Economic Review*, 79(1), 125–137.
- DiPasquale, D. y Wheaton, W. C. (1992). The markets for real estate assets and space: a conceptual framework. *Real Estate Economics*, 20(2), 181–197.
- Glaeser, E. L., Gyourko, J. y Saiz, A. (2008). Housing supply and housing bubbles. *Journal of Urban Economics*, 64(2), 198–217.
- Glaeser, E. L. y Nathanson, C. G. (2017). An extrapolative model of house price dynamics. *Journal of Financial Economics*, 126(1), 147–170.
- Head, A., Lloyd-Ellis, H. y Sun, H. (2014). Search, liquidity, and the dynamics of house prices and construction. *American Economic Review*, 104(4), 1172–1210.
- Kaplan, G., Mitman, K. y Violante, G. L. (2020). The housing boom and bust: model meets evidence. *Journal of Political Economy*, 128(9), 3285–3345.
- Ortalo-Magné, F. y Rady, S. (2006). Housing market dynamics: on the contribution of income shocks and credit constraints. *Review of Economic Studies*, 73(2), 459–485.
- Piazzesi, M. y Schneider, M. (2016). Housing and macroeconomics. En J. B. Taylor y H. Uhlig (eds.), *Handbook of Macroeconomics*, vol. 2, 1547–1640. Elsevier.
- Saiz, A. (2010). The geographic determinants of housing supply. *Quarterly Journal of Economics*, 125(3), 1253–1296.
- Stein, J. C. (1995). Prices and trading volume in the housing market: a model with down-payment effects. *Quarterly Journal of Economics*, 110(2), 379–406.

**España**

- Akin, O., García Montalvo, J., García Villar, J., Peydró, J.-L. y Raya, J. M. (2014). The real estate and credit bubble: evidence from Spain. *SERIEs*, 5, 223–243.
- García Montalvo, J. (2008). *De la quimera inmobiliaria al colapso financiero*. Antoni Bosch.
- Garcia-López, M.-À., Jofre-Monseny, J., Martínez-Mazza, R. y Segú, M. (2020). Do short-term rental platforms affect housing markets? Evidence from Airbnb in Barcelona. *Journal of Urban Economics*, 119, 103278.
- López-Rodríguez, D. y Matea, M. de los Llanos (2019). Evolución reciente del mercado del alquiler de vivienda en España. *Boletín Económico* 3/2019, Banco de España.
- Banco de España. *Encuesta Financiera de las Familias* (EFF). Microdatos de riqueza y transferencias familiares.

**Modelos de agentes del mercado de la vivienda**

- Baptista, R., Farmer, J. D., Hinterschweiger, M., Low, K., Tang, D. y Uluc, A. (2016). Macroprudential policy in an agent-based model of the UK housing market. *Bank of England Staff Working Paper* 619.
- Borsos, A., Carro, A., Glielmo, A., Hinterschweiger, M., Kaszowska-Mojsa, J. y Uluc, A. (2025). Agent-based modeling at central banks: recent developments and new challenges. *Documentos Ocasionales* 2503, Banco de España.
- Carro, A. (2022). Could Spain be less different? Exploring the effects of macroprudential policy on the house price cycle. *Documentos de Trabajo* 2230, Banco de España.
- Carro, A., Hinterschweiger, M., Uluc, A. y Farmer, J. D. (2023). Heterogeneous effects and spillovers of macroprudential policy in an agent-based model of the UK housing market. *Industrial and Corporate Change*, 32(2), 386–432.
- Geanakoplos, J., Axtell, R., Farmer, J. D., Howitt, P., Conlee, B., Goldstein, J., Hendrey, M., Palmer, N. M. y Yang, C.-Y. (2012). Getting at systemic risk via an agent-based model of the housing market. *American Economic Review*, 102(3), 53–58.

**Calibración, validación y sensibilidad**

- Fagiolo, G., Guerini, M., Lamperti, F., Moneta, A. y Roventini, A. (2019). Validation of agent-based models in economics and finance. En C. Beisbart y N. J. Saam (eds.), *Computer Simulation Validation*, 763–787. Springer.
- Grazzini, J., Richiardi, M. G. y Tsionas, M. (2017). Bayesian estimation of agent-based models. *Journal of Economic Dynamics and Control*, 77, 26–47.
- Platt, D. (2020). A comparison of economic agent-based model calibration methods. *Journal of Economic Dynamics and Control*, 113, 103859.
- Saltelli, A., Ratto, M., Andres, T., Campolongo, F., Cariboni, J., Gatelli, D., Saisana, M. y Tarantola, S. (2008). *Global Sensitivity Analysis: The Primer*. Wiley.
- Sobol', I. M. (2001). Global sensitivity indices for nonlinear mathematical models and their Monte Carlo estimates. *Mathematics and Computers in Simulation*, 55(1–3), 271–280.

> **Verificación de citas:** Carro (2022), Carro et al. (2023), Borsos et al. (2025) y Akin et al. (2014) se
> comprobaron en RePEc y Springer el 2026-12-14. Las demás son referencias clásicas citadas de memoria, sin
> comprobar volumen y páginas uno por uno: quien revise, que las contraste antes de publicar.
