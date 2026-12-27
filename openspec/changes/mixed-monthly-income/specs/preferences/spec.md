# Ingreso mensual USD, BS o parte y parte

Repos: backend_gastosmobile y frontend_gastosmobile.
Contrato: `PUT /api/me/preferences` y `GET /api/me`.

`CurrencyCode` sigue siendo solo `USD` y `BS`. El modo de cobro es `incomeMode`: `USD`, `BS` o `MIXED`.
`defaultCurrency` es la moneda para registrar gastos e ingresos extra.

## Requisitos

- S1: WHEN el usuario abre `/setup` en web o en viewport movil, THE SYSTEM SHALL mostrar las opciones USD, BS y Parte y parte.
- S2: WHEN el usuario guarda ingreso solo en USD, THE SYSTEM SHALL persistir ese monto y recargarlo al volver a `/setup`.
- S2b: WHEN el usuario guarda ingreso solo en BS, THE SYSTEM SHALL persistir el nominal en bolivares y mostrar el equivalente USD con la tasa BCV.
- S3: WHEN el usuario elige Parte y parte, THE SYSTEM SHALL pedir la parte en USD y la parte en BS, ambas mayores que cero, mostrar el equivalente de los bolivares y el total en USD, y recargar ambos montos al volver a `/setup`.
- S4: IF falta un monto, alguno es cero o negativo, o hay bolivares y no hay tasa BCV, THEN THE SYSTEM SHALL bloquear el guardado con un mensaje en espanol.
- S5: WHILE el ingreso es mixto, THE SYSTEM SHALL mostrar en gastos el total efectivo en USD, la parte USD y los bolivares nominales.
- S6: WHILE el ingreso es mixto, THE SYSTEM SHALL seguir capturando gastos e ingresos extra en USD o BS, segun `defaultCurrency`.
- S7: WHEN un cliente envia `PUT` sin `incomeMode` y con `defaultCurrency` USD o BS, THE SYSTEM SHALL conservar el comportamiento anterior. WHEN se leen preferencias ya guardadas, THE SYSTEM SHALL no cambiar el monto.
- S8: WHEN se calcula el sobrante de cierre, THE SYSTEM SHALL usar el total mixto revaluado, mas ingresos registrados, menos gastos pagados.
- S9: WHEN el usuario vuelve a `/setup` sin `from=expenses`, THE SYSTEM SHALL dejar el formulario visible con los montos cargados.
- S10: THE SYSTEM SHALL exponer la version `2.0.0` en frontend, Android y backend.

## Contrato PUT

- `incomeMode` opcional: `USD | BS | MIXED`. Si falta, se infiere de `defaultCurrency`.
- `defaultCurrency`: `USD | BS`.
- `monthlyIncome`: obligatorio y mayor que cero si el modo es `USD` o `MIXED`. En `MIXED` es solo la parte en dolares.
- `monthlyIncomeBs`: obligatorio y mayor que cero si el modo es `BS` o `MIXED`.
- `applySurplus` y `budgetCycle` no cambian.

## Respuesta

- `incomeMode`
- `monthlyIncomeUsd`: parte fija en dolares cuando el modo es `MIXED`; null en los otros modos.
- `monthlyIncome` y `effectiveMonthlyIncomeUsd`: total revaluado.
- `incomeFixedBs`: nominal en bolivares cuando hay parte en BS.
- `bsIncomeNarrative`: solo la parte en bolivares.

## Datos

Migracion aditiva, sin reescribir montos:

- `UserPreference.incomeMode`, default `USD`. Backfill: `BS` si `defaultCurrency` es `BS`.
- `UserPreference.monthlyIncomeUsd` nullable.
- En `MIXED`, `monthlyIncomeUsd` es la parte en dolares, `incomeFixedBs` la parte en bolivares y `monthlyIncome` el equivalente USD del momento del guardado.

Escribir la migracion no autoriza aplicarla.
