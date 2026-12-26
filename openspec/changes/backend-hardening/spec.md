# Spec: backend-hardening

Repo: backend. Base: `origin/develop` `6f9eb0a`. Language of this artifact: English (openspec `artifact_language: en`).
RFC 2119: MUST / SHALL / SHOULD / MAY.

**Context:** CI and several money/auth paths on the Gastos API are not proven or still trust client input / IEEE floats / today's BCV on edits. Actors: API clients (Angular, Telegram) and CI. Outcome: numbered rules S1–S28 that tests can observe over HTTP, CLI, or the public service API, without writing a shared database.

Canonical numbered specs live in this file. Each `S#` is one observable rule. Nested scenarios are the Given/When/Then tests.

---

## S1 — Isolated CI proof of 401 without JWT

**Gap:** 1. Traces: auth on `/api/me` and other JWT routes.

**EARS (event-driven):** WHEN a JWT-protected route is called with a valid `X-API-KEY` and without a JWT (no `Authorization` Bearer and no session cookie), THE SYSTEM SHALL respond HTTP 401.

#### Scenario: Protected GET without JWT
- GIVEN a JWT-protected route such as `GET /api/me` or `GET /api/bcv/oficial-por-dia`
- AND header `X-API-KEY` equals the configured `SECRET_API_KEY`
- AND the request has no JWT
- WHEN the client calls the route
- THEN the status MUST be 401
- AND the handler MUST NOT run

**CI:** This proof MUST run in the Backend CI job (or an additional CI job on the same workflow triggers). It MUST NOT depend on `pnpm test:e2e` as currently defined.

---

## S2 — Isolated CI proof of 401 without X-API-KEY

**Gap:** 1.

**EARS (event-driven):** WHEN a JWT-protected route is called without `X-API-KEY`, THE SYSTEM SHALL respond HTTP 401 with message `Falta X-API-KEY`.

#### Scenario: Missing API key
- GIVEN a JWT-protected route
- WHEN the request omits `X-API-KEY` (and omits `x-api-key`)
- THEN the status MUST be 401
- AND the JSON body message MUST be `Falta X-API-KEY`

---

## S3 — Isolated CI proof of 401 with invalid X-API-KEY

**Gap:** 1.

**EARS (event-driven):** WHEN a JWT-protected route is called with an `X-API-KEY` that is not the configured secret, THE SYSTEM SHALL respond HTTP 401 with message `X-API-KEY inválida`.

#### Scenario: Wrong API key
- GIVEN `SECRET_API_KEY` is configured
- WHEN the request sends `X-API-KEY` with a different value (including a value of different length)
- THEN the status MUST be 401
- AND the JSON body message MUST be `X-API-KEY inválida`

---

## S4 — Auth proofs never write a shared database

**Gap:** 1. Guardrail: agents never write databases; e2e today needs live Postgres/Redis.

**EARS (ubiquitous):** THE SYSTEM SHALL prove S1–S3 with an isolated suite (unit tests of the guards and/or a Nest testing module that does not boot against a shared or production database).

#### Scenario: Isolated suite
- GIVEN CI or a local run of the new auth proofs
- WHEN the suite executes
- THEN it MUST NOT insert, update, delete, or migrate data in any shared, staging, or production database
- AND it MUST NOT require a live production `DATABASE_URL`
- AND Prisma/Redis collaborators MUST be test doubles, or the process MUST use no database at all

**ASSUMPTION:** Keeping the existing `test/app.e2e-spec.ts` out of CI remains allowed **if** S1–S3 run in `pnpm test` (Jest `rootDir: src`) or another isolated CI command. Pointing that live e2e at production is forbidden.

#### Scenario: CI command exists
- WHEN the Backend CI job runs
- THEN the S1–S3 assertions MUST execute as a blocking step
- AND a failure of those assertions MUST fail the job

---

## S5 — Unit spec for ApiKeyGuard

**Gap:** 2. Public surface: `ApiKeyGuard.canActivate`.

**EARS (ubiquitous):** THE SYSTEM SHALL ship automated tests for `src/common/guards/api-key.guard.ts` covering allow, missing key, invalid key, unconfigured secret, and OPTIONS.

#### Scenario: Valid key
- GIVEN `SECRET_API_KEY` is a non-empty configured string
- AND the request method is not `OPTIONS`
- AND `x-api-key` matches the secret after trim
- WHEN `canActivate` runs
- THEN it MUST return `true`

#### Scenario: Missing key
- WHEN the header is absent or blank after trim
- THEN it MUST throw unauthorized with message `Falta X-API-KEY`

#### Scenario: Invalid key
- WHEN the header is present and does not match
- THEN it MUST throw unauthorized with message `X-API-KEY inválida`

#### Scenario: Secret not configured
- GIVEN `SECRET_API_KEY` is missing or blank after trim
- WHEN `canActivate` runs on a non-OPTIONS request
- THEN it MUST throw unauthorized with message `API key no configurada en el servidor`

#### Scenario: OPTIONS
- WHEN the request method is `OPTIONS`
- THEN it MUST return `true` without requiring a key

#### Scenario: Array header
- WHEN `x-api-key` arrives as an array
- THEN the guard MUST use the first element, trimmed, with the same match rules

There is currently no `api-key.guard` spec on `6f9eb0a`. After this change the spec file MUST exist and `pnpm test` MUST run it.

---

## S6 — CI type-checks specs with tsc --noEmit

**Gap:** 3.

**EARS (ubiquitous):** THE CI PIPELINE SHALL run a TypeScript no-emit check that includes `*.spec.ts` files. `nest build` MUST NOT be treated as that check, because `tsconfig.build.json` excludes `**/*spec.ts`.

#### Scenario: CI step
- WHEN the Backend CI job runs
- THEN it MUST execute `tsc --noEmit` (via `pnpm exec tsc --noEmit` or an equivalent package script) against a tsconfig whose `include` covers spec files under `src/` (and `test/` if those files stay in the tree)
- AND a type error in a spec MUST fail CI
- AND `pnpm run build` MAY remain as the Nest emit step

**ASSUMPTION:** `tsconfig.eslint.json` already includes `src/**/*` and `test/**/*`. Using `-p tsconfig.eslint.json` or a dedicated `tsconfig` that includes specs satisfies this spec. Default `tsconfig.json` includes `src/**/*` (specs under `src`) but not `test/`.

---

## S7 — with-receipt trusts magic bytes, not client mimetype

**Gap:** 4. Endpoint: `POST /api/me/expenses/with-receipt`.

**EARS (ubiquitous):** THE SYSTEM SHALL accept or reject the receipt file from the buffer magic bytes (JPEG `FF D8 FF`, PNG signature, RIFF/WEBP), using the same detection approach as `src/ocr/image-magic.util.ts`. Client `Content-Type` / Multer `mimetype` MUST NOT be the trust source.

#### Scenario: Real JPEG declared as JPEG
- GIVEN a valid JWT and `X-API-KEY`
- AND the multipart file bytes are a JPEG
- WHEN the client posts `with-receipt` with allowed form fields
- THEN the request MUST proceed past file validation (auth and body permitting)

#### Scenario: Spoofed mimetype
- GIVEN file bytes that are not JPEG, PNG, or WebP
- AND the client sets `mimetype` to `image/jpeg` (or `image/png` / `image/webp`)
- WHEN the client posts `with-receipt`
- THEN the status MUST be 400
- AND the message MUST be `Solo se aceptan JPG, PNG o WebP`
- AND no expense MUST be created

#### Scenario: Real PNG with wrong client mimetype
- GIVEN file bytes that are a PNG
- AND the client declares a mimetype other than `image/png` (including `application/octet-stream` or `image/jpeg`)
- WHEN the client posts `with-receipt`
- THEN the file MUST be accepted as PNG based on magic bytes
- AND the stored `receiptMime` MUST be `image/png`

#### Scenario: Missing file
- WHEN the multipart request has no file
- THEN the status MUST be 400
- AND the message MUST be `Se requiere imagen`

**Regression of current allow-list:** GIF and HEIC remain rejected on this endpoint (OCR may still accept them). Size limit 5 MB remains.

---

## S8 — Stored receipt MIME is the detected type

**Gap:** 4.

**EARS (event-driven):** WHEN `with-receipt` stores a receipt, THE SYSTEM SHALL persist `receiptMime` as the MIME detected from magic bytes, not the client-supplied mimetype.

#### Scenario: JPEG stored
- GIVEN accepted JPEG bytes
- WHEN the expense is created
- THEN `receiptMime` MUST be `image/jpeg`

---

## S9 — Bs→USD conversion uses decimal arithmetic

**Gap:** 6. Function: `resolveAmountUsd` in `src/common/utils/amount-currency.util.ts`. Callers include create and edit amount patches.

**EARS (ubiquitous):** THE SYSTEM SHALL convert a `BS` amount to canonical USD using decimal arithmetic (Prisma.Decimal or equivalent), never IEEE-754 division of JavaScript `number` values.

#### Scenario: USD passthrough
- WHEN `amountCurrency` is `USD` or omitted
- THEN the canonical amount MUST equal the input amount (no BCV divide)

#### Scenario: Known Bs conversion
- GIVEN amount `5150` BS and rate `51.5` ves per USD
- WHEN converted
- THEN the USD result MUST be `100` after the rounding rule in S10

#### Scenario: Invalid rate
- WHEN `amountCurrency` is `BS` and the rate is not finite or is `<= 0`
- THEN conversion MUST fail with `Tasa BCV inválida`

#### Scenario: Float trap
- GIVEN a Bs amount and rate whose IEEE quotient differs from the decimal quotient at the stored scale
- WHEN converted
- THEN the result MUST match the decimal quotient, not the IEEE `number` quotient

---

## S10 — Rounding rule for canonical USD

**Gap:** 6. Schema: `Expense.amount` and `IncomeEntry.amount` are `Decimal(14, 2)`.

**EARS (ubiquitous):** THE SYSTEM SHALL round the decimal Bs→USD quotient to 2 decimal places with half-up (0.005 rounds away from zero / toward +∞ for positive amounts).

**ASSUMPTION:** Half-up to 2 decimals matches `Decimal(14, 2)` and existing UI `toFixed(2)` display. The lead asked for “a defined rounding rule” and did not name the mode.

#### Scenario: Half-up boundary
- GIVEN a decimal quotient whose third decimal digit is 5
- WHEN converted
- THEN the second decimal MUST increase by 1 (example: `1.225` → `1.23`)

#### Scenario: Persistence scale
- WHEN a converted amount is stored on an expense or income
- THEN the stored value MUST be representable as `Decimal(14, 2)` equal to the rounded result

---

## S11 — Expense amount edit uses the movement paymentDate rate

**Gap:** 7. Path: `PATCH /api/me/expenses/:id/fields` (and Telegram updates that call the same amount patch). Today `buildBcvAmountPatch` uses `formatYmdInCaracas()` (today). Create already uses `dto.paymentDate ?? formatYmdInCaracas()`.

**EARS (event-driven):** WHEN an expense amount is edited and `valuationBasis` is not `SELL_RATE`, THE SYSTEM SHALL convert with the BCV rate of that expense’s `paymentDate` (Caracas calendar day). IF `paymentDate` is null, THE SYSTEM SHALL use today in America/Caracas.

#### Scenario: Historical paymentDate
- GIVEN an expense with `paymentDate` `2026-10-04` and `valuationBasis` `BCV` (or null treated as BCV)
- AND today in Caracas is a different day
- WHEN the client patches `amount` (USD or BS)
- THEN `getVesPerUsdForCalendarDay` (or equivalent) MUST be invoked for `2026-10-04`
- AND `bcvRateDate` / `bcvRateApplied` MUST be the rate of that day
- AND the stored `amount` MUST be the S9/S10 conversion of the new input

#### Scenario: Null paymentDate
- GIVEN `paymentDate` is null
- WHEN the amount is edited
- THEN the rate day MUST be today in America/Caracas

#### Scenario: Title-only edit
- WHEN the patch has no `amount`
- THEN BCV MUST NOT be consulted for a new conversion

---

## S12 — Income amount edit uses receivedDate rate

**Gap:** 7. Path: income field updates used by Telegram / API (`updateIncomeFields`). Create already uses `dto.receivedDate ?? formatYmdInCaracas()`.

**EARS (event-driven):** WHEN an income amount is edited, THE SYSTEM SHALL convert with the BCV rate of that income’s `receivedDate`. IF `receivedDate` is null, THE SYSTEM SHALL use today in America/Caracas.

#### Scenario: Historical receivedDate
- GIVEN an income with `receivedDate` `2026-10-04`
- WHEN the amount is edited
- THEN the BCV day MUST be `2026-10-04`, not today

---

## S13 — Create still uses paymentDate / receivedDate (regression)

**Gap:** 7.

**EARS (event-driven):** WHEN an expense is created (JSON or with-receipt), THE SYSTEM SHALL keep using `paymentDate` if present, otherwise today Caracas, as the BCV day. WHEN an income is created, THE SYSTEM SHALL keep using `receivedDate` if present, otherwise today Caracas.

#### Scenario: Create expense with paymentDate
- WHEN `POST /api/me/expenses` includes `paymentDate` `2026-10-04`
- THEN the BCV day MUST be `2026-10-04`

#### Scenario: Create income with receivedDate
- WHEN income create includes `receivedDate` `2026-10-04`
- THEN the BCV day MUST be `2026-10-04`

---

## S14 — SELL_RATE amount edit stays 409 (regression)

**Gap:** 7 / EXP-003.

**EARS (unwanted):** IF an expense has `valuationBasis` = `SELL_RATE` and the client edits `amount`, THEN THE SYSTEM SHALL reject with 409 and message `Este gasto viene de una comparación de pago; para cambiar el monto elimínalo y compara de nuevo`, without consulting BCV.

#### Scenario: Comparison expense amount edit
- GIVEN a `SELL_RATE` expense
- WHEN `PATCH /api/me/expenses/:id/fields` sends `amount`
- THEN status MUST be 409
- AND the message MUST be the string above

---

## S15 — DolarAPI HTTP timeout is shorter than 15s

**Gap:** 9. Current: `timeout: 15_000` in `src/bcv/bcv.module.ts`.

**EARS (ubiquitous):** THE SYSTEM SHALL configure the DolarAPI HTTP client timeout to a value strictly less than 15000 ms.

**ASSUMPTION:** Default timeout is **5000 ms** unless a later approved design picks another value still `< 15000`. The lead required “a shorter timeout” and did not name milliseconds. 5000 ms is shorter than 15 s and longer than the Exchange client’s 3000 ms, because BCV sits on expense create.

#### Scenario: Timeout value
- WHEN the BCV HTTP module is configured
- THEN the client timeout MUST be `< 15000`
- AND MUST equal the approved default (5000 ms under this assumption)

---

## S16 — DolarAPI failure still uses last-known-rate fallback

**Gap:** 9.

**EARS (unwanted):** IF DolarAPI times out or otherwise fails, THEN THE SYSTEM SHALL keep the existing fallback: serve the last known official rate, mark the read as fallback/stale, and MUST NOT drop that fallback because the timeout is shorter.

#### Scenario: Live fetch timeout today
- GIVEN no stored row for today
- AND DolarAPI does not respond within the S15 timeout
- WHEN a caller asks for today’s ves per USD
- THEN the service MUST return the last known rate with `usedFallback` true when such a rate exists (same behavior as today’s `bcv-rate.service` fallback)
- AND MUST NOT cache that fallback as today’s official rate for 26 h (F-01 rule already in code)

#### Scenario: No rate anywhere
- WHEN DolarAPI fails and no last known rate exists
- THEN the existing unavailable/error behavior MUST remain (including `Sin tasas en caché ni conexión para cotización oficial` on the latest-prefer-today path)

---

## S17 — Payment comparison stays off by default and fails closed

**Gap:** 10.

**EARS (state-driven):** WHILE `PAYMENT_COMPARISON_ENABLED` is unset or not a truthy value (`true` / `1` / `on` / `yes`), THE SYSTEM SHALL treat payment comparison as disabled. Default MUST remain false.

**EARS (unwanted):** IF comparison is enabled but `EXCHANGE_API_URL` or `EXCHANGE_SERVICE_KEY` is missing or blank, THEN THE SYSTEM SHALL fail closed: Exchange client settings MUST resolve to unavailable; comparison calls MUST NOT proceed as if Exchange were configured.

#### Scenario: Default flag
- GIVEN env without `PAYMENT_COMPARISON_ENABLED`
- WHEN `isPaymentComparisonEnabled` is evaluated
- THEN the result MUST be false

#### Scenario: Flag off HTTP
- WHEN any `/api/me/comparisons*` route is called and the flag is off
- THEN the status MUST be 404

#### Scenario: Flag on, Exchange config missing
- GIVEN `PAYMENT_COMPARISON_ENABLED` is truthy
- AND `EXCHANGE_API_URL` or `EXCHANGE_SERVICE_KEY` is empty
- WHEN a comparison Exchange call is attempted
- THEN settings MUST be null / unavailable
- AND the client MUST receive comparison unavailable (503 `COMPARISON_UNAVAILABLE` on the existing Exchange client path)
- AND this slice MUST NOT set production env, MUST NOT deploy, and MUST NOT invent Exchange keys

---

## S18 — Expense create accepts optional Idempotency-Key

**Gap:** 8. Frontend does not send the header on `POST /api/me/expenses` or `with-receipt`.

**EARS (event-driven):** WHEN `POST /api/me/expenses` or `POST /api/me/expenses/with-receipt` is called without `Idempotency-Key` (or with a blank value after trim), THE SYSTEM SHALL create the expense as today (legacy clients).

**EARS (event-driven):** WHEN the same endpoints are called with a non-empty `Idempotency-Key`, THE SYSTEM SHALL honor S19–S21.

Comparison convert MUST still require the header (`Header Idempotency-Key es obligatorio`). That contract MUST NOT change.

#### Scenario: Old client, no header
- GIVEN a valid create body and auth
- WHEN the POST has no `Idempotency-Key`
- THEN the expense MUST be created
- AND the status MUST be the current success status (201 if that is current Nest default for POST)

#### Scenario: Comparison convert still requires key
- WHEN `POST /api/me/comparisons/:id/expense` omits `Idempotency-Key`
- THEN the status MUST be 400
- AND the message MUST be `Header Idempotency-Key es obligatorio`

---

## S19 — Same Idempotency-Key and same body replays the original expense

**Gap:** 8.

**EARS (unwanted):** IF a create request repeats an `Idempotency-Key` already used by the same user on the same endpoint with an equivalent body, THEN THE SYSTEM SHALL return the original expense and MUST NOT create a second expense.

**ASSUMPTION:** Equivalence is a stable hash of the create fields (and, for with-receipt, a hash of the file bytes plus form fields). Scope is the authenticated user + endpoint + key. Replay HTTP status SHOULD be 200 with the original expense body, matching comparison convert’s `created: false` → 200 pattern.

#### Scenario: Replay
- GIVEN user U created an expense with key `K` and body `B`
- WHEN U repeats the same endpoint with key `K` and equivalent body `B`
- THEN the response expense id MUST equal the original
- AND the expense count for that create MUST stay 1

---

## S20 — Same Idempotency-Key and different body is rejected

**Gap:** 8.

**EARS (unwanted):** IF a create request reuses an `Idempotency-Key` already used by the same user on the same endpoint with a different body, THEN THE SYSTEM SHALL reject with 409 and message `Idempotency-Key reutilizada con un cuerpo distinto al original`.

#### Scenario: Key reuse mismatch
- GIVEN user U created an expense with key `K` and body `B1`
- WHEN U posts again with key `K` and body `B2` ≠ `B1`
- THEN the status MUST be 409
- AND the message MUST be `Idempotency-Key reutilizada con un cuerpo distinto al original`
- AND a second expense MUST NOT be created

---

## S21 — Concurrent creates with the same key create one expense

**Gap:** 8.

**EARS (unwanted):** IF two in-flight creates from the same user share one `Idempotency-Key` and equivalent bodies, THEN THE SYSTEM SHALL persist exactly one expense.

#### Scenario: Double submit
- GIVEN two overlapping requests with the same user, endpoint, key, and body
- WHEN both complete
- THEN exactly one expense MUST exist for that key
- AND both responses MUST refer to that same expense id (one may be the replay)

**ASSUMPTION:** Persistence of the key MAY use Redis or an in-process+DB unique constraint. A new Prisma table is NOT required by this spec. If an implementer adds a table, the user applies the migration.

**ASSUMPTION (CORS):** `main.ts` CORS `allowedHeaders` today lists `X-API-KEY` and not `Idempotency-Key`. Browser clients that start sending the optional header need `Idempotency-Key` allowed. This slice MAY add that header to CORS because it is required for the optional header to work from the Angular origin. Frontend code is not edited here.

---

## S22 — Bounded extraction of touched MeService flows

**Gap:** 14. `MeService` is 1879 lines.

**EARS (ubiquitous):** THE SYSTEM SHALL extract the expense create, with-receipt, amount conversion, and amount-edit paths that this change touches into dedicated units so that every **new or edited** function in those flows has ESLint cyclomatic `complexity` ≤ 10. A full rewrite of `MeService` is NOT required if the bounded extraction covers the changed flows.

#### Scenario: Touched functions
- WHEN implementation edits create expense, with-receipt, `resolveAmountUsd` callers, or amount-edit BCV day selection
- THEN those edited functions MUST live in files that ESLint complexity rules actually run on
- AND each such function MUST report complexity ≤ 10

Untouched `MeService` methods MAY remain until a later split.

---

## S23 — Cognitive complexity ≤ 12; no new ESLint exclusions; thresholds unchanged

**Gap:** 14 and 16. User: “validar con sonarqube para no tener una complejidad ciclomatica”.

**EARS (ubiquitous):** THE SYSTEM SHALL keep `complexity` at error level 10 and `sonarjs/cognitive-complexity` at error level 12. New or modified functions in this change MUST pass `pnpm exec eslint` (same as `lint:ci`) for those rules. Cognitive complexity of those functions MUST be ≤ 12.

#### Scenario: Lint gate
- WHEN `pnpm run lint:ci` runs on the implementation
- THEN it MUST exit 0
- AND `eslint.config.mjs` MUST still set `complexity` to 10 and `sonarjs/cognitive-complexity` to 12
- AND the change MUST NOT add a new ignore/exclusion for `src/me/me.service.ts` or for any new extracted file
- AND every file that contains a new or modified function of this change MUST be included in the ESLint fileset that applies those two rules (today those rules apply only to a payment-comparison allow-list; that allow-list MUST be extended to the touched files, or the rules MUST apply to the touched files by another non-excluding configuration)

#### Scenario: Touched files not excluded
- AFTER extraction
- THEN files that hold the extracted expense/receipt/amount functions MUST NOT be listed in ESLint `ignores`
- AND MUST be subject to the complexity rules above

`SONAR_TOKEN` and `sonarcloud.yml` are not part of this code change (token already configured; Actions rejects `secrets.*` inside `if`).

---

## S24 — Unit tests for TelegramMutationService

**Gap:** 15. `src/telegram/telegram-mutation.service.ts` has no spec on `6f9eb0a`.

**EARS (ubiquitous):** THE SYSTEM SHALL add a unit spec for `TelegramMutationService` that exercises the public methods with test doubles (no live Telegram API, no database writes).

#### Scenario: Public surface
- WHEN `pnpm test` runs
- THEN a spec for `TelegramMutationService` MUST run
- AND it MUST cover at least: `isMutationIntent` true/false; `dispatchMutation` routing for a mutation intent and the default no-op; `handleEntityCallback` returning false for unrelated callback data; `tryCompletePendingAmount` returning false when there is no pending update

#### Scenario: Amount update uses MeService
- WHEN a pending expense amount update is completed
- THEN the spec MUST assert `updateExpenseFields` (or the extracted equivalent) is called with the parsed amount
- AND MUST NOT open a real database

---

## S25 — Public health stays reachable as today (regression)

**Gap:** 1 (do not expand into changing `@Public()` semantics unless required to prove S1–S3).

**EARS (ubiquitous):** THE SYSTEM SHALL keep `GET /api/auth/health` public with respect to JWT as today.

#### Scenario: Health without JWT
- WHEN `GET /api/auth/health` is called without a JWT
- THEN the handler MAY run (current `@Public()` path returns before API-key and JWT checks)
- AND this slice MUST NOT require health to start demanding JWT

**Note:** `Public()` comments say health requires `X-API-KEY`, but `JwtAuthGuard` currently returns `true` for public routes before `ApiKeyGuard`. S1–S3 apply to JWT-protected routes. Changing public-route API-key enforcement is out of this slice unless a later decision asks for it.

---

## S26 — Comparison Idempotency-Key contract unchanged (regression)

**EARS (ubiquitous):** THE SYSTEM SHALL keep comparison convert idempotency as specified in GC-005: key required; same key + same body → 200 existing expense; same key + different body → 409.

#### Scenario: Existing comparison tests
- WHEN the payment-comparison unit specs run
- THEN convert without key MUST still fail
- AND replay / mismatch behavior MUST stay as today

---

## S27 — Create expense JSON contract otherwise unchanged (regression)

**EARS (ubiquitous):** THE SYSTEM SHALL keep `POST /api/me/expenses` request fields (`title`, `amount`, `amountCurrency`, `categoryName` / `categoryId`, `paymentDate`, `profileId`, `referenceMonth`) and the expense response mapping, except for S9/S10 numeric conversion and S18–S21 optional idempotency.

#### Scenario: Create without new header
- WHEN a current Angular client posts the same JSON as today
- THEN the expense MUST still be created

---

## S28 — with-receipt form fields otherwise unchanged (regression)

**EARS (ubiquitous):** THE SYSTEM SHALL keep with-receipt form fields (`file`, `amount`, `amountCurrency`, `categoryName`, optional `title`, optional `paymentDate`) and the 5 MB limit. Only file-type trust (S7–S8) and optional idempotency (S18–S21) change on that route.

---

## Contract

Global prefix: `/api`. Auth on `/me/*`: JWT (cookie or Bearer) **and** `X-API-KEY`, except documented `@Public()` routes.

Error shape (existing `AllExceptionsFilter`): Nest `HttpException.getResponse()` JSON. Typical unauthorized body includes `statusCode: 401` and `message`.

### Auth (S1–S5) — existing contract, newly proven

| Call | Missing JWT (valid API key) | Missing `X-API-KEY` | Invalid `X-API-KEY` |
|---|---|---|---|
| JWT-protected, e.g. `GET /api/me` | 401 | 401 `Falta X-API-KEY` | 401 `X-API-KEY inválida` |

Does **not** change the public contract. High-risk only if someone “fixes” public routes in the same slice (forbidden by S25).

### `POST /api/me/expenses` — additive, compatible

- Method/path: `POST /api/me/expenses`
- Headers: existing auth. Optional `Idempotency-Key` (S18). Current frontend omits it.
- Body: unchanged create DTO.
- Success: create → current success status + expense JSON. Replay same key+body → 200 + original expense (ASSUMPTION S19).
- Errors: 401 auth; 400 validation; 409 key reuse with different body (`Idempotency-Key reutilizada con un cuerpo distinto al original`).

Changing this from “ignore unknown header” to “honor optional header” is additive. Making the header required would be a **breaking** change and is rejected because the frontend does not send it.

### `POST /api/me/expenses/with-receipt` — compatible with stricter file check

- Multipart field `file` plus existing form fields.
- File type decided by magic bytes (S7). Spoofed types → 400 `Solo se aceptan JPG, PNG o WebP`.
- Optional `Idempotency-Key` as above.
- This **tightens** acceptance (spoofed client MIME no longer passes). Legitimate JPEG/PNG/WebP still pass.

### `PATCH /api/me/expenses/:id/fields` — behavior change on amount

- Body unchanged (`title`, `amount`, `amountCurrency`, `categoryName`).
- Amount conversion day becomes the expense `paymentDate` (S11).
- `SELL_RATE` amount edit remains 409 (S14).

### Income amount update — behavior change on amount

- Same DTO family; BCV day becomes `receivedDate` (S12).

### `POST /api/me/comparisons/:id/expense` — unchanged

- `Idempotency-Key` remains required.

### BCV

- No new public BCV fields. Timeout is internal (S15). Response `stale` / fallback behavior stays (S16).

---

## Edge cases

| Area | Case | Expected |
|---|---|---|
| Auth | Empty `X-API-KEY` | 401 `Falta X-API-KEY` |
| Auth | Key length mismatch | 401 `X-API-KEY inválida` |
| Auth | `SECRET_API_KEY` blank | 401 `API key no configurada en el servidor` |
| Auth | OPTIONS | Guard allows (CORS preflight) |
| Receipt | Empty file buffer | 400 (not a real JPEG/PNG/WebP) |
| Receipt | Truncated PNG signature | 400 |
| Receipt | File > 5 MB | rejected by existing Multer limit |
| Money | Rate `0` or `NaN` with BS | `Tasa BCV inválida` |
| Money | Amount `0` | allowed by DTO `Min(0)`; USD stays 0 |
| Edit | Expense not owned | 404 `Gasto no encontrado` |
| Edit | Income not owned | 404 `Ingreso no encontrado` |
| Edit | Empty patch | 400 `Indica qué cambiar (monto, título o categoría)` |
| Idempotency | Whitespace-only key | treat as absent (S18) |
| Idempotency | Same key, different user | keys are per user; no cross-user replay |
| Idempotency | with-receipt same key, different file bytes | 409 (different body) |
| BCV | Timeout with cached last rate | fallback, `usedFallback` true |
| Comparison | Flag default | disabled |
| Comparison | Flag on, blank Exchange URL | fail closed |
| CI | Live e2e against shared DB | MUST NOT be the S1–S3 vehicle |

Unauthorized, invalid, duplicate, and boundary cases above are the ones these rules imply. Concurrent idempotent creates: S21.

---

## Test map

`be-testing` writes one primary test name per spec (more cases allowed under the same file).

| Spec | Test name |
|---|---|
| S1 | `test_s1_jwt_protected_route_without_jwt_returns_401` |
| S2 | `test_s2_jwt_protected_route_without_api_key_returns_401_falta_x_api_key` |
| S3 | `test_s3_jwt_protected_route_with_invalid_api_key_returns_401` |
| S4 | `test_s4_auth_proofs_do_not_write_shared_database` |
| S5 | `test_s5_api_key_guard_covers_allow_missing_invalid_unconfigured_options` |
| S6 | `test_s6_ci_workflow_runs_tsc_no_emit_including_specs` |
| S7 | `test_s7_with_receipt_rejects_spoofed_mimetype_and_accepts_magic_bytes` |
| S8 | `test_s8_with_receipt_stores_detected_receipt_mime` |
| S9 | `test_s9_resolve_amount_usd_uses_decimal_division` |
| S10 | `test_s10_bs_to_usd_rounds_half_up_to_two_decimals` |
| S11 | `test_s11_expense_amount_edit_uses_payment_date_bcv_day` |
| S12 | `test_s12_income_amount_edit_uses_received_date_bcv_day` |
| S13 | `test_s13_create_expense_and_income_still_use_movement_dates` |
| S14 | `test_s14_sell_rate_amount_edit_still_returns_409` |
| S15 | `test_s15_dolarapi_http_timeout_is_less_than_15000` |
| S16 | `test_s16_dolarapi_timeout_still_falls_back_to_last_known_rate` |
| S17 | `test_s17_payment_comparison_defaults_off_and_missing_exchange_fails_closed` |
| S18 | `test_s18_expense_create_without_idempotency_key_still_creates` |
| S19 | `test_s19_same_idempotency_key_and_body_replays_original_expense` |
| S20 | `test_s20_same_idempotency_key_different_body_returns_409` |
| S21 | `test_s21_concurrent_same_idempotency_key_creates_one_expense` |
| S22 | `test_s22_extracted_expense_receipt_amount_functions_complexity_at_most_10` |
| S23 | `test_s23_lint_ci_cognitive_complexity_at_most_12_without_new_exclusions` |
| S24 | `test_s24_telegram_mutation_service_public_methods` |
| S25 | `test_s25_auth_health_remains_public_without_jwt` |
| S26 | `test_s26_comparison_convert_still_requires_idempotency_key` |
| S27 | `test_s27_post_me_expenses_without_new_header_still_creates` |
| S28 | `test_s28_with_receipt_form_fields_and_5mb_limit_unchanged` |

S6, S22, and S23 are also verified by CI/lint commands, not only Jest.

---

## Deferred (not this implementation slice)

| ID | Item | Why deferred |
|---|---|---|
| DEF-1 | Branch protection / required GitHub checks | Gap 5. Cannot be done in repo files alone. Document only (`docs/ci-seguridad-github.md`). Do **not** change GitHub settings. |
| DEF-2 | T6.1b browser checklist | Gap 11. Needs logged-in browser (Gastos API + Angular + login). Verification, not this backend code change. |
| DEF-3 | Archive of `payment-comparison` | Gap 11. state.yaml: archive after T6.1b. |
| DEF-4 | BCV consuming Exchange `/api/v1/tasas` | Gap 12. Decision D15 is “later”. Current `src/bcv` calls DolarAPI only; no safe Exchange rates adapter is present. Do not change the BCV source in this slice. |
| DEF-5 | Production deploy of `main` `64b575b` | Gap 13. No Coolify in this slice. |
| DEF-6 | Enable payment comparison in production | Gap 10. Code keeps flag default false; this slice does not set production env or invent Exchange keys. |
| DEF-7 | Live `pnpm test:e2e` in CI against real Postgres/Redis | Replaced by isolated S1–S4 proofs. Live e2e stays out of CI unless an isolated DB is provided later. |
| DEF-8 | Frontend sending `Idempotency-Key` on expense create | Frontend is read-only here; current client omits the header, so the backend keeps it optional. |
| DEF-9 | Require `X-API-KEY` on `@Public()` routes | Comment/docs disagree with `JwtAuthGuard` short-circuit. Not requested as a behavior change; S1–S3 target JWT-protected routes. |
| DEF-10 | Full `MeService` rewrite | Gap 14. Bounded extraction of touched flows is enough. |
| DEF-11 | `sonarcloud.yml` / `SONAR_TOKEN` | Already configured; not this code change. |

---

## Open questions

1. DolarAPI timeout default: this spec assumes **5000 ms** (S15). Confirm or replace with another value `< 15000`.
2. Rounding mode: this spec assumes **half-up to 2 decimal places** (S10). Confirm or replace.
3. Idempotency replay status: this spec assumes **200** + original expense (S19). Confirm vs always 201.
4. Whether CORS must add `Idempotency-Key` in this same backend slice (ASSUMPTION S21). Needed only when a browser client sends the optional header.

These are product/ops choices. Implementation MUST NOT start those disputed details until the lead records the answers; the rest of S1–S28 can proceed with the ASSUMPTION values if the lead accepts them.
