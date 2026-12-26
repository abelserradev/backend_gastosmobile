# Proposal: backend-hardening

| Field | Value |
|---|---|
| Status | `DRAFT` (spec only; no product code in this stage) |
| Date | 2026-12-25 |
| Repos affected | **backend** (`backend_gastosmobile` worktree `fix/backend-plan-hardening`, base `origin/develop` `6f9eb0a`) |
| Frontend | Read-only check of `frontend_gastosmobile`. This slice MUST NOT edit the frontend. |
| API contract impact | Additive on `POST /api/me/expenses` and `POST /api/me/expenses/with-receipt` (`Idempotency-Key` optional). Auth 401 behavior on JWT-protected routes is unchanged and becomes CI-proven. Receipt upload trust source changes from client `mimetype` to magic bytes. Amount conversion and amount-edit BCV date change stored money values. |

## 1. Summary

Harden the Gastos backend after the payment-comparison delivery: CI must prove auth rejection without a live database, type-check specs, and keep complexity gates. Close money, receipt, idempotency, BCV timeout, and MeService extraction gaps listed by the lead. Leave production flags, deploy, GitHub settings, browser QA, and D15 (BCV via Exchange) out of this slice.

## 2. Problem

Observed on `6f9eb0a`:

1. `openspec/config.yaml` records e2e `in_ci: false` because `test/app.e2e-spec.ts` boots `AppModule` and needs live PostgreSQL/Redis. CI (`pnpm test`) uses Jest `rootDir: src`, so `test/*.e2e-spec.ts` never runs.
2. `src/common/guards/api-key.guard.ts` has no spec.
3. CI runs `pnpm run build` (`nest build` + `tsconfig.build.json` excludes `**/*spec.ts`). There is no `tsc --noEmit`.
4. `POST /api/me/expenses/with-receipt` accepts files by client `file.mimetype`. OCR already uses `detectarMimeImagen` / magic bytes.
5. Branch protection is documented in `docs/ci-seguridad-github.md` and is not a repo-file change.
6. `resolveAmountUsd` divides IEEE floats (`amount / vesPerUsd`).
7. Amount edits call `buildBcvAmountPatch`, which uses today's Caracas date. Create already uses `paymentDate` / `receivedDate`.
8. `POST /api/me/expenses` and `with-receipt` ignore `Idempotency-Key`. Comparison convert already requires it. Frontend `me-api.service.ts` does **not** send `Idempotency-Key` on those two create calls (only comparison convert does).
9. DolarAPI `HttpModule` timeout is `15_000` ms. Existing fallback to last known rate must stay.
10. `PAYMENT_COMPARISON_ENABLED` defaults false. Missing `EXCHANGE_API_URL` / `EXCHANGE_SERVICE_KEY` already fail closed. Production must stay disabled in this slice.
11. T6.1b browser checklist and payment-comparison archive need a logged-in browser / ops stack.
12. Decision D15: Gastos BCV later consumes Exchange `/api/v1/tasas`. Current BCV code still calls DolarAPI; no Exchange rates adapter exists under `src/bcv`.
13. Production deploy of `main` `64b575b` is out of scope (no Coolify).
14. `MeService` is 1879 lines. ESLint complexity/sonarjs rules apply only to a payment-comparison allow-list; `src/me/me.service.ts` is not in that list.
15. `src/telegram/telegram-mutation.service.ts` has no spec.
16. User asked to validate with Sonar/complexity: cyclomatic `complexity` ≤ 10 and `sonarjs/cognitive-complexity` ≤ 12. Thresholds MUST NOT be raised. New ESLint exclusions MUST NOT be added.

## 3. Scope

### In scope

Specs S1–S28 in `spec.md`. Implementation later on this branch only after spec approval. Tests use doubles or an isolated process. Agents MUST NOT write any database, run migrations, commit, push, or deploy.

### Out of scope / deferred

See `spec.md` section **Deferred**. Includes GitHub branch-protection settings, T6.1b, archive, D15, production enablement of payment comparison, Coolify deploy, and `SONAR_TOKEN` / `sonarcloud.yml` (token already configured; GitHub Actions rejects `secrets.*` inside `if`).

## 4. Frontend observation (read-only)

| Call | `Idempotency-Key` today |
|---|---|
| `POST /api/me/expenses` (`MeApiService.createExpense`) | Not sent |
| `POST /api/me/expenses/with-receipt` (`createExpenseWithReceipt`) | Not sent |
| `POST /api/me/comparisons/:id/expense` | Sent (required) |

Therefore S18–S21 keep the header **optional** on expense create. Requiring it would break the current Angular client.

## 5. Rollback

All items are code/CI/test changes. No Prisma migration is required by the preferred idempotency store (see ASSUMPTION in S19). If a later implementer chooses a new table, the user applies the migration; agents still never write the database.
