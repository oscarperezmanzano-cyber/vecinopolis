// Spanish wording of the technical sheet. The pack and the code document themselves in English; every assumption and every
// parameter shown to the public has its text here (test/sheet.test.ts fails if one is missing).

/** Assumptions of the Spain pack (packs/es.json, meta.assumptions). `show`: how the value is written, when it is a number. */
export const ASSUMPTIONS: Record<string, { name: string; why: string; show?: (v: number) => string }> = {
  household_pace: { name: 'Hogares de cada provincia', why: 'Cada provincia gana o pierde hogares al ritmo medio de 2022–2025 durante los ocho años. Es una continuación, no un pronóstico. Nadie cambia de provincia por una política.', show: () => 'ritmo 2022–2025' },
  formation_rent_elasticity: { name: 'Hogares que dejan de formarse si sube el alquiler', why: 'Si el alquiler se come un 10 % más de la renta de los jóvenes, hay un 2 % menos de hogares de los que habría. Sale de ciudades de Estados Unidos (Paciorek, Reserva Federal, 2013: entre 0,09 y 0,26, según nuestras cuentas con sus resultados). No hemos encontrado una estimación para España.' },
  homelessness_rent_elasticity: { name: 'Gente que acaba en la calle si sube el alquiler', why: 'Si el alquiler se come un 10 % más de la renta de los jóvenes, cae en la calle un 10 % más de hogares. El orden de magnitud es el de la Oficina de Auditoría de Estados Unidos (GAO-20-433, 2020). En España no hay una serie que permita medirlo.' },
  behaviour: { name: 'Cómo reaccionan precios, alquileres, obra y caseros', why: 'Con los parámetros del ajuste a 2008–2025, los mismos que se comparan con los datos. El crédito no sale de ahí: la cuota puede llegar al 35 % de la renta, lo que suelen usar los bancos.', show: () => 'ajuste 2008–2025' },
  supply_elasticity: { name: 'Cuánto más se construye si sube el precio', why: 'Un solo valor para todas las provincias, también del ajuste. No hay una estimación por provincias, y seguro que no son iguales.', show: () => 'ajuste 2008–2025' },
  mortgage_rate: { name: 'Tipo de interés de las hipotecas', why: 'El mismo los ocho años.', show: (v) => `${100 * v} %`.replace('.', ',') },
  property_tax_rate: { name: 'Recibo del IBI, frente al precio de la vivienda', why: 'El recargo a las vacías lo multiplica. El recibo medio de 2024 fue de 646 € en la ciudad de Madrid y de 640 € en Barcelona (Catastro, citado por la OCU): un 0,18 % y un 0,22 % de los precios del modelo. El tipo que fija la ley, del 0,4 al 1,1 %, se aplica al valor catastral, que es bastante menor.', show: (v) => `${100 * v} %`.replace('.', ',') },
  upkeep_rate: { name: 'Mantenimiento, comunidad y seguro', why: 'Al año, frente al precio de la vivienda. Lo paga quien tiene una en propiedad.', show: (v) => `${100 * v} %`.replace('.', ',') },
  savings_years_profile: { name: 'Ahorro de los hogares', why: 'Años de renta ahorrados según la edad y el nivel de renta, antes de multiplicar por la escala de abajo. Es un perfil verosímil, no un dato.', show: () => 'perfil por edad y renta' },
  savings_scale: { name: 'Escala del ahorro, con la ayuda familiar', why: 'El valor más bajo con el que las compras que se ven en cada provincia son posibles. Queda por encima del ahorro que declara la gente: buena parte de las primeras compras lleva dinero de la familia.' },
  income_savings_correlation: { name: 'Relación entre renta y ahorro', why: 'Quien gana más suele tener más ahorrado. Centro del intervalo razonable (0,3–0,7).' },
  new_contract_premium: { name: 'Contrato nuevo frente al alquiler medio', why: 'La estadística oficial da la media de todos los contratos en vigor. Un contrato nuevo es más caro; suponemos cuánto.', show: (v) => `×${v}`.replace('.', ',') },
  dwelling_m2: { name: 'Tamaño de la vivienda media', why: 'Para pasar de euros por metro cuadrado a precio de una vivienda.', show: (v) => `${v} m²` },
  rt_over_r: { name: 'Alquiler de temporada o por habitación', why: 'Lo que paga cada hogar, como parte de un alquiler largo.' },
  temp_share_of_market_renters: { name: 'Inquilinos de temporada o por habitación', why: 'Parte de los inquilinos a precio de mercado. No hay serie oficial.' },
  rent_frictional_vacancy: { name: 'Pisos de alquiler entre un inquilino y otro', why: 'Se descuentan de las viviendas vacías del censo.' },
  temp_occupancy: { name: 'Ocupación de la temporada y las habitaciones', why: 'Plazas ocupadas en un momento cualquiera.' },
  soc_occupancy: { name: 'Ocupación de la vivienda pública en alquiler', why: 'Viviendas ocupadas en un momento cualquiera.' },
  nohh_share_of_youth: { name: 'Jóvenes que se irían de casa si pudieran', why: 'Parte de los que tienen entre 18 y 34 años y viven en casa de otros.' },
  homeless_total: { name: 'Hogares sin techo al empezar', why: 'Personas atendidas en centros para gente sin hogar (INE, 2022), repartidas según los hogares de cada provincia. Es un mínimo: no cuenta a quien no pasa por un centro.', show: (v) => String(v).replace(/(\d)(\d{3})$/, '$1.$2') },
  persons_per_migrant_household: { name: 'Personas por hogar que llega de fuera', why: 'Para pasar de personas a hogares.' },
  quintile_income_ratios: { name: 'Renta de cada quinta parte de los hogares', why: 'Frente a la media, de la más pobre a la más rica. La misma en todas las regiones.', show: () => '0,38 · 0,66 · 0,93 · 1,23 · 1,80' },
  income_age: { name: 'Renta según la edad', why: 'Frente a la media: 18–34, 35–49, 50–64 y 65 o más.', show: () => '0,75 · 1,10 · 1,15 · 0,80' },
  head_age_share: { name: 'Hogares según la edad', why: 'Parte de los hogares de cada edad, en el mismo orden.', show: () => '11 % · 27 % · 30 % · 32 %' },
  str_revenue_over_annual_rent: { name: 'Ingresos de un piso turístico', why: 'Al año, frente a un alquiler largo, antes de gastos.', show: (v) => `×${v}`.replace('.', ',') },
  km_per_distance_unit: { name: 'Unidad de distancia', why: 'Para el coste de mudarse entre provincias. Ahora nadie se muda por una política, así que no afecta al juego de España.', show: (v) => `${v} km` },
  sea_crossing: { name: 'Coste añadido de cruzar el mar', why: 'Como el anterior: no afecta al juego de España.' },
  eg_bounds: { name: 'Subida del precio que la gente espera al empezar', why: 'La del último año, con un máximo por trimestre.', show: () => 'de 0 a 2 %' },
  min_vacancy_share: { name: 'Mínimo de viviendas vacías', why: 'Donde al poner al día el censo quedarían demasiado pocas.', show: (v) => `${100 * v} %` },
  completion_years: { name: 'Ritmo de obra al empezar', why: 'Viviendas terminadas en un año normal de los últimos (la mediana), en cada provincia.', show: (v) => `${v} años` },
};

/** Parameters the sheet lists with their value, and those of the sensitivity analysis. */
export const PARAMS: Record<string, { name: string; source: string }> = {
  kappaR: { name: 'Rapidez con que el alquiler sigue a la cola', source: 'Ajuste 2008–2025' },
  kappaP: { name: 'Rapidez con que el precio sigue a los compradores', source: 'Ajuste 2008–2025' },
  lambda: { name: 'Cuánto pesa lo último en lo que la gente espera del precio', source: 'Ajuste 2008–2025' },
  omega: { name: 'Cuánto mueve al precio lo que se espera de él', source: 'Ajuste 2008–2025' },
  eps: { name: 'Cuánto más se construye si sube el precio', source: 'Ajuste 2008–2025' },
  startsTheta: { name: 'Cuánto más se construye si se vende deprisa', source: 'Ajuste 2008–2025' },
  thetaL: { name: 'Cuánto persigue un casero la rentabilidad', source: 'Ajuste 2008–2025' },
  anchor: { name: 'Rapidez con que el precio vuelve a lo que sostienen la renta, los tipos y las viviendas que hay', source: 'Ajuste 2008–2025' },
  anchorStock: { name: 'Cuánto baja el precio a la larga si hay más viviendas', source: 'DiPasquale y Wheaton (1996), su ejemplo; los datos no permiten medirlo' },
  anchorRate: { name: 'Cuánto baja el precio a la larga si suben los tipos', source: 'Martínez Pagés y Maza, Banco de España (2003)' },
  formRent: { name: 'Hogares que dejan de formarse si sube el alquiler', source: 'Paciorek, Reserva Federal (2013)' },
  homelessRent: { name: 'Gente que acaba en la calle si sube el alquiler', source: 'GAO (2020), Estados Unidos' },
  rhoYS: { name: 'Relación entre renta y ahorro', source: 'Supuesto' },
  betaC: { name: 'Cuánto pesa el coste al elegir casa', source: 'Supuesto' },
  hR: { name: 'Contratos de alquiler que acaban cada trimestre', source: 'Ley de Arrendamientos Urbanos: prórroga hasta 5 años, o 7' },
  forSaleShare: { name: 'Viviendas vacías que están en venta', source: 'Supuesto' },
  reallocShare: { name: 'Caseros que se replantean el uso cada trimestre', source: 'Supuesto' },
  alpha: { name: 'Cuánto cuenta la cola para encontrar casa', source: 'Petrongolo y Pissarides (2001)' },
  dstiMax: { name: 'Parte de la renta que puede llevarse la hipoteca', source: 'Lo que suelen usar los bancos' },
  LTV: { name: 'Parte del precio que presta el banco', source: 'Lo que suelen usar los bancos' },
  ibiRate: { name: 'Recibo del IBI, que multiplica el recargo a las vacías', source: 'Catastro, recibos medios de 2024' },
  rate: { name: 'Tipo de interés de las hipotecas', source: 'Supuesto del escenario' },
  pace: { name: 'Hogares nuevos, frente al ritmo de 2022–2025', source: 'Supuesto del escenario' },
};

/** Outputs of the sensitivity analysis (scripts/sensitivity.ts). `log`: a change in logs, written as a percentage. */
export const OUTPUTS: Record<string, { name: string; unit: 'log' | 'bn' }> = {
  rent_growth: { name: 'Subida del alquiler en 8 años sin hacer nada', unit: 'log' },
  supply_effort: { name: 'Esfuerzo de los jóvenes con más suelo y licencias', unit: 'log' },
  regulation_effort: { name: 'Esfuerzo de los jóvenes con cupo turístico y recargo a vacías', unit: 'log' },
  cap_effort: { name: 'Esfuerzo de los jóvenes con un tope un 15 % por debajo', unit: 'log' },
  cap_rent_stock: { name: 'Pisos privados de alquiler largo con ese tope', unit: 'log' },
  bono_effort: { name: 'Esfuerzo de los jóvenes con un bono de 300 €', unit: 'log' },
  bono_cost: { name: 'Coste público de ese bono', unit: 'bn' },
};
