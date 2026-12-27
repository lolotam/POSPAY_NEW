# Slice plan — 031 T002–T003 remainder + minimum policy writer (031 T015/T018; wrappers 035 T060, T083–T085, T096, T102 partial)

**Planning baseline:** git object `5db1a9a1249acd8cb27c92fe6eab1c54d26b124b` (merge of PR #533, "docs(035): reconcile 031 customer credit decisions and coverage for T059"). The session checkout `e0ac77c27` is a strict ancestor (530 commits behind); every file below is commit-qualified against `5db1a9a` and must be implemented on a checkout that contains it. Authority: 031 spec (D1/D3 Option 1, D2 Option 2 NON-DEFAULT, P1–P4, Q1–Q8), `contracts/api.md`, `contracts/transactions.md`, `data-model.md`, `analysis-round-3.md` §2–§7, 035 `contracts/*`, `docs/pospay/PIPELINE.md` (historical) + unified delivery policy (G4/G8 2026-12-25).

**Slice claim:** the smallest independently green vertical that (a) closes the T002–T003 remainder, and (b) lands the dedicated policy writer with its mandatory HTTP tests, so downstream tasks (T016 block tests, T019 source integration, T025 offline reviews, T102 UI) have a real writer to integrate against. No live activation, no schema/migration edit, no task-checkbox edit, no execution claim.

## 1. Scope

**In scope**
- T002 remainder: additive policy fixtures on the existing two-tenant PGlite fixture.
- T003 remainder: regression-lock negatives in the db suite (event transition/response checks, notice uniqueness, duplicate version).
- T015: `src/app/api/__tests__/customer-policy.pglite.test.ts` — RED first, covering AC-09a, AC-09b (re-assert), AC-09c (guard part), AC-10a–c, AC-11a, AC-14a, AC-15a (policy surfaces).
- T018 remainder: PATCH `/api/customers/[id]/credit-policy`, GET `/api/customers/[id]/credit-policy/history`, GET `/api/customers/[id]/credit-summary`, DELETE guard additions (`CUSTOMER_POLICY_ACTIVE`, `CUSTOMER_OPEN_ORDER` for 0188 commitments). Generic-write closure already landed (see §2) — verify, do not redo.

**Out of scope (owned elsewhere, do not touch)**
- POST `/credit-summary` preview — recommend deferring to the T017/T102 slice (Option O1 below); its tests live in 031 T017.
- AC-14b source progression (T019/T025/T088), block checks on POS/layaways/booking writers (T016/T019), offline receipts/Q7 (T024–T028/T104), tags (T029–T032/T105), UI + translations (T020/T102/T096 UI half), E2E (T033/T106).
- Any edit to `0188_customer_credit_tags_block.sql`, `drizzle/meta/*`, `customer_source_reviews`, `policy_cursor` (inert under D2 Option 2), any new PM migration.
- `src/app/api/sales/route.ts` (restaurant lead), 018 files, G3, `capacity.pg.test.ts` races (T063), `vehicle-sales` bank writer (T062/T093).
- `docs/pospay/LOCK_ORDER.md` (integration lead reconciles; this slice adds no new lock class — customer `FOR UPDATE` is already the documented policy lock).

## 2. Current state inventory (at `5db1a9a`)

**Fixtures — `src/lib/db/test-support/customer-credit.ts` (exists, PR #413 `6d9d6c60d`):** `customerFixture()` builds tenants `a`/`b` (branches `a1`, `a2`, `b1`), customer `Buyer` (balance 9, credit_limit 100) + foreign tenant customer, pending sales A1 40/A2 20/B1 8, confirmed sales_order SO hold 15.000 KWD and work_order WO hold 10.000 KWD, warehouse_stock 6, vehicle_inventory 30, offline grant 10 on device with cap 10; `effects()` snapshots 15 tables for refusal assertions; `asActor()` runs inside `withAuthTenantTransaction` asserting `current_user='app_user'`. Harness pattern for API tests: `src/app/api/__tests__/customer-capacity.pglite.test.ts` (direct handler import, `login(userId, tenantId, role, extra)` from `offline-fixture`, `NextRequest` construction, `errorContractHeaders()`).

**Db suite — `src/lib/db/__tests__/customer-policy.pglite.test.ts` (exists, 3 tests):** upgrade/rollback/no-backfill, tenant RLS + no synthetic defaults, tag NFC/casefold/bounds, storage delta (+300 B), duplicate-tag 23505, link FK 23503, policy-event actor FK + reason bounds + delete/update 42501 (immutability), review/operation uniqueness + branch RLS + `check_customer_source()`, receipt RLS, `policy_grant_key`, `customer_alert_once`, `cascadeDeleteTenant` erasure order, `0187→0188` snapshot parity + journal. Missing (T003 remainder): `customer_policy_events_valid_transition` no-op rejection, `customer_policy_events_response_matches` violation, `pos_offline_policy_receipts` owner-PK duplicate (notice uniqueness), duplicate `(tenant,customer,version)` 23505.

**Landed policy infrastructure (PR #413, verified by analysis-round-3 §1 — reuse, do not rewrite):**
- `src/lib/customers/policy.ts`: code/status map (`CUSTOMER_CREDIT_FORBIDDEN:403`, `CUSTOMER_POLICY_STALE:409`, `CUSTOMER_REQUEST_CONFLICT:409`, `INVALID_CUSTOMER_POLICY:400`, `CREDIT_REASON_REQUIRED:400`, `CUSTOMER_REFERENCE_NOT_FOUND:404`, `CUSTOMER_COMMIT_FAILED:500`, …), `CustomerError`, `customerRefusal` (private, no-store, `issue.code`), `checkBuyer`, `protectedPolicyFields`, `refuseProfilePolicy`, `requireCustomerAuthority(db, actor, 'policy')` → fresh `manageCustomerCredit`, `policyView`.
- `src/lib/validation/schemas/customers.ts`: `customerPolicySchema(currency)` — full PATCH validation (trimmed reason 1–500 code points, `expectedVersion` decimal string < 2^63, explicit-null limit clear, creditLimit XOR blockStatus+displayReason, `(active)≡(displayReason null)`, unknown-key rejection, money via `minorFromAmount`/`toDbAmount`). `customerTagSchema` also present.
- `src/lib/customers/credit-limit.ts`: `customerUnpaidBalance` (D, one bounded `withScopeElevated` read), `breaksCreditLimit` (strict `>`), `creditCapacity` (D/O/H totals, null-limit semantics, hold transitions), `guardReservedInvoice`, lock helpers.
- `src/lib/db/schema.ts`: `customers.block_status/display_reason/policy_version`, `customerPolicyEvents` (PK tenant+customer+version, unique tenant+actor+requestKey, transition/response checks), orders `credit_held/credit_currency/credit_revision/policy_cursor`.
- Generic-write closure (T018's generic half, T096, T098): `refuseProfilePolicy` in `customers/route.ts:101` and `customers/[id]/route.ts:76`; `protectedPolicyFields` in `import/preview:171`, `import/execute:158` (whole-import abort); `entity-config.ts` allowlist comment block; `CustomerFormModal.tsx` has no policy fields.
- `src/app/api/customers/[id]/route.ts` DELETE: `manageCustomers` + company screen, per-kind dependency checks, devices `no key update`, customer `for('update')`, restaurant-order `CUSTOMER_OPEN_ORDER` (line ~333), archive (`archivedAt/By`, 200 `{archived:true}`), 404 after archive. Missing: block refusal and 0188 open-commitment/unsettled checks.
- Absent (this slice creates): the three route files, the API test file, `companyExposure` helper.

## 3. Exact files

| # | File | Action | Task |
|---|---|---|---|
| 1 | `specs/031-customer-credit-tags-block/customer-policy-integration.md` | create (this plan) | — |
| 2 | `src/lib/db/test-support/customer-credit.ts` | modify, additive only | T002 |
| 3 | `src/lib/db/__tests__/customer-policy.pglite.test.ts` | modify, additive tests | T003 |
| 4 | `src/app/api/__tests__/customer-policy.pglite.test.ts` | create (RED first) | T015 |
| 5 | `src/app/api/customers/[id]/credit-policy/route.ts` | create (`PATCH`) | T018 |
| 6 | `src/app/api/customers/[id]/credit-policy/history/route.ts` | create (`GET`) | T018 |
| 7 | `src/app/api/customers/[id]/credit-summary/route.ts` | create (`GET` only, Option O1) | T018 |
| 8 | `src/lib/customers/credit-limit.ts` | modify: export `companyExposure(db,{tenantId,customerId,currency})` returning `{debt,offline,holds}` from one bounded elevated read (refactor `creditCapacity` internals; keep existing exports/signatures byte-compatible) | T018 |
| 9 | `src/app/api/customers/[id]/route.ts` | modify DELETE: under the existing `for('update')` read, refuse `block_status<>'active'` with 409 `CUSTOMER_POLICY_ACTIVE` and Σ`credit_held`>0 (sales_orders ∪ work_orders) or active offline allocation with 409 `CUSTOMER_OPEN_ORDER`, before existing dependency refusals | T018 |

No other files. No schema, migration, snapshot, journal, UI, i18n, offline, or task-state edits. File 2 is shared with `customer-capacity.pglite.test.ts` — additive rows only; rerun that suite after editing.

**Fixture additions (file 2):** a `policyFixture()` (or additive options on `customerFixture`) adding: a manager user holding `manageCustomerCredit` (role `manager`) and a plain cashier (role `cashier`, `manageCustomers` only), an 80.000 outstanding invoice with a 30.000 allocated payment row and its reversal sibling (AC-11a), one unrelated customer-advance row 7.000 and one standalone AR journal 4.000 (AC-11a exclusion), and zero policy events initially. Do not change existing rows or `effects()` table list semantics (extend the snapshot list only if a new table is inserted).

## 4. AC coverage map (exact)

| AC | Cases in this slice | Where |
|---|---|---|
| AC-09a | cashier PATCH/clear/block/unblock/history/replay → 403 `CUSTOMER_CREDIT_FORBIDDEN` before any lookup; blank reason → 400 `CREDIT_REASON_REQUIRED`; 501-code-point reason and invalid display code → 400 `INVALID_CUSTOMER_POLICY`; malformed/missing Idempotency-Key → 400 | file 4 |
| AC-09a (revoked) | manager whose `manageCustomerCredit` is revoked after grant → 403 (fresh read, fail-closed) | file 4 |
| AC-09b | protected fields null/0.000/empty/12.000 on generic POST/PUT/import incl. blank cells → 403 pre-strip; omission creates active null / preserves 5.000 (re-assert, mirrors capacity suite :101–102) | file 4 |
| AC-09c (guard part) | blocked customer DELETE → 409 `CUSTOMER_POLICY_ACTIVE` at zero debt; open 0188 commitment → 409 `CUSTOMER_OPEN_ORDER`; archive once → 200 `{archived:true}` with events retained; retry after archive → 404 | files 4, 9 |
| AC-09c (deferred) | concurrent confirmed-order vs delete race — needs order-writer customer lock (T013/T019); listed as deferred RED in §5 | — |
| AC-10a | raise 5.000→12.000, set 0.000, profile-edit no-op refusal, explicit clear → three immutable events (actor, occurredAt, reason, before/after snapshots), version 0→1→2→3; no-op fresh key → 400 `INVALID_CUSTOMER_POLICY` | files 4, 5 |
| AC-10b | E=80.000, cut 100→50 warns `CREDIT_EXPOSURE_ABOVE_LIMIT`; collect 30.000; raise to 90; identical retry under same key replays original version/50.000/warning; altered payload same key → 409 `CUSTOMER_REQUEST_CONFLICT` | files 4, 5 |
| AC-10c | injected audit-insert failure → 500 `CUSTOMER_COMMIT_FAILED`, limit/version/history unchanged, retry succeeds exactly once | files 4, 5 |
| AC-11a | warning after cut; D moves 80→50→80 (allocated payment, collection, reversal); 0.001 debt above cut limit → 409 `CREDIT_LIMIT_EXCEEDED` through the existing adapter; advance 7.000 and standalone AR journal 4.000 never enter D | files 4, 8 |
| AC-14a | full→credit_only transition audited; identical repeat with new key → 400; stale `expectedVersion` fresh key → 409 `CUSTOMER_POLICY_STALE`; explicit release → active + displayReason null + cash sale succeeds | files 4, 5, 9-adjacent (sale via existing route) |
| AC-15a (policy surfaces) | foreign-tenant customer PATCH/history/summary → 404 `CUSTOMER_REFERENCE_NOT_FOUND`; no `reason`, no other-branch invoice detail, no event rows in any 200 body; `Cache-Control: private, no-store` on success and refusal | files 4, 5, 6, 7 |
| T003 negatives | transition no-op 23514; response mismatch 23514; receipt owner-PK duplicate; duplicate version 23505 | file 3 |

**Explicitly not covered here (stays open elsewhere):** AC-11b/AC-12a/b/AC-13a–d/AC-14b/AC-15b/AC-16–26; SC-002 UI; concurrency races (T008/T063); E2E.

## 5. Test-first boundaries (RED vs GREEN)

**RED first (file 4):** author the full API suite before any route exists. Run → import/route-absent failure is the RED evidence; record it in the PR. No production change before RED.

**GREEN-lock first (files 2–3, before file 4):** the db-suite negatives test constraints already landed in immutable 0188 — they pass immediately and are regression locks, not RED. Write them first; a failure here is a baseline defect and stops the slice.

**GREEN (files 5–9):** implement until file 4 passes. The route skeleton may be stubbed only after RED evidence; stubs must throw, not fake-success.

**Deferred RED (documented in file 4 header, not authored):** AC-09c race, AC-14b progression, concurrent key collision under real contention (belongs to `*.pg.test.ts` family / T063), AC-12/13/16–26.

**Order of operations:** (1) files 2–3 green-lock, run db suite; (2) file 4 RED; (3) files 5–9 GREEN; (4) rerun db suite + `customer-capacity.pglite.test.ts` + `sales-credit-limit.pglite.test.ts` (fixture file regression); (5) the four gates.

## 6. Design contracts

**Authorization and tenant scoping.** Session via `authWithCompany()`; tenant from session, never from the body. PATCH/history: `requireCustomerAuthority(db, {userId, accountId}, 'policy')` (fresh `manageCustomerCredit`) **before** any customer or retry lookup (api.md line: "Check fresh permission before retry lookup"). Summary GET: same access predicate as existing GET `/customers/[id]` (authenticated session; RLS scopes rows; company totals computed inside elevation — Q5 requires company-wide figures for branch-scoped cashiers). Customer lookup always `eq(customers.tenantId, …) and eq(customers.id, id) and isNull(customers.archivedAt)`; foreign or archived → 404 `CUSTOMER_REFERENCE_NOT_FOUND`. RLS stays the second wall; never widen `branch-writers-ratchet` access.

**Idempotency and replay (durable, not the 7-day table).** `Idempotency-Key` must be a UUID (`parseIdempotencyKey`; invalid → 400). Durable replay store is `customer_policy_events` unique `(tenant_id, actor_id, request_key)` + stored `response` — never `idempotency/server.ts` reservation for this route (contract: "Return the immutable event response … even after later collections or policy changes"; "Never rely on transient key expiry"). Flow under the customer lock: (1) lookup event by (tenant, actor, key); (2) if found, compare normalized request — `expectedVersion === event.before->policyVersion`, trimmed `reason === event.reason`, requested field delta matches `before→after` — equal ⇒ 200 with stored `response` verbatim; different ⇒ 409 `CUSTOMER_REQUEST_CONFLICT`; (3) else validate `expectedVersion` vs current `policy_version` → mismatch 409 `CUSTOMER_POLICY_STALE`; (4) no material change (`before` equals `after`) ⇒ 400 `INVALID_CUSTOMER_POLICY` (DB transition check backstops); (5) compute `after`, warning, update customer row, insert event, one commit. Concurrent same-key insert loser gets 23505 → rollback → re-read winner → replay-or-conflict per step 2 (transactions.md step 4). Normalization first, stale check second, on retries.

**Locks.** Customer row `SELECT … FOR UPDATE` (transactions.md step 3 lists policy under FOR UPDATE). Policy writer locks no source row, no reverse order; no counters, stock, GL, drawer writes. History/summary take no write lock (`FOR SHARE`-free plain reads; summary uses the bounded elevated read with `finally` restoration and abort-on-restore-failure). No `LOCK_ORDER.md` change — customer lock position is already documented.

**Money and version.** Company currency (KWD) scale-three minor units; limit transport/storage as decimal string matching `^[0-9]{1,11}[.][0-9]{3}$` (schema normalizes; overflow/precision → 400 `INVALID_CUSTOMER_POLICY`). `null` = unlimited, `'0.000'` = no new debt — never conflated. `policy_version` bigint, +1 per committed change, transport as decimal string both directions (`expectedVersion` in, `policyVersion` out). Event jsonb shape is fixed by `customer_policy_valid`: keys exactly `{creditLimit, blockStatus, displayReason, policyVersion}`, `creditLimit` string or jsonb `null`, `policyVersion` string. Warning iff limit-only patch, `after.creditLimit !== null`, and `E > after.creditLimit`, with `E = debt + offline + holds` from `companyExposure` inside the same transaction (policy change itself never moves E). Response body = `policyView(after)` plus optional `warning:'CREDIT_EXPOSURE_ABOVE_LIMIT'` — identical to the stored `response` (DB constraint `response = after` or `after||warning`).

**Private history vs safe codes.** `reason` is private: persisted only in the event row, never echoed in any 200/4xx body, never logged, never in idempotency diagnostics or notifications. Cashier-visible surface is limited to the five Q5 fields (`status`, `creditLimit`, `totalOutstanding`, `availableAmount`, `displayReason`) + `currency`, with D3 codes `contact_management`/`payment_review` only, translated client-side (no UI in this slice). History body: version, occurredAt, actorId, reason? **No — reason excluded** from history list bodies too (it is private; AC-15a forbids private reasons outside the fresh-permitted audit surface — recommend omitting `reason` from list responses; the audit need is served by before/after + actor + time. See reviewer question R3.) History is newest-version-first, paginated with the existing paginated pattern, never joined to invoices or customer lists.

**No regression for non-policy updates.** Generic POST/PUT customers, modal, imports keep landed behavior (protected-field refusal pre-strip, omission semantics). This slice adds no field to those paths; file 4 re-asserts AC-09b and the PUT-preserve case. File 2 edits are additive; run `customer-capacity.pglite.test.ts` after.

**D2 Option 2 stays inert online.** No reader or writer for `customer_source_reviews`/`policy_cursor` is added. No `POST /customer-credit-reviews/[kind]/[id]`. No `CUSTOMER_BLOCK_REVIEW` throw is introduced. PATCH `full→active` changes only the policy row + event; automatic online resume happens later at source writers (T019/T088) via fresh checks — nothing resumes in this slice. `0188` objects untouched.

**Offline Q7 unchanged.** No edit under `src/lib/pos/offline/**`, `pos_offline_policy_receipts` application use, sync/replay/settlement, or device routes. Existing offline suites are untouched by the manifest.

## 7. Unresolved options (with recommendation)

- **O1 — POST `/credit-summary` preview in this slice?** Recommend **defer** to the T017/T102 slice: its acceptance lives in AC-13 (T017), it needs cart-line server pricing + replacement-share math (R/H′ rules) that T014/T019 writers own, and including it breaks "smallest green slice". Consequence: 031 T018 and 035 T102 remain partial after this slice — acceptable; Neon 5 closes only jointly anyway (T096+T102).
- **O2 — history/summary on archived customers.** Recommend 404 `CUSTOMER_REFERENCE_NOT_FOUND` for all three GET/PATCH surfaces (archived rows are excluded from trade; events remain retained per data-model). Alternative: history readable for archived. Reviewer to confirm.
- **O3 — DELETE refusal precedence.** Contract says block/open-commitment refusals apply "unless a stronger existing refusal applies". Recommend: keep existing 401/permission/404 checks first, then `CUSTOMER_POLICY_ACTIVE`, then `CUSTOMER_OPEN_ORDER`, then the existing per-kind dependency refusals. No reordering of existing checks.
- **O4 — fixture extension shape.** Recommend a separate exported `policyFixture()` in file 2 that internally reuses `customerFixture` state (additive rows), so existing callers see zero delta. Alternative: options object on `customerFixture` — rejected (signature churn on a shared file).
- **O5 — `companyExposure` export vs inline.** Recommend the small export (file 8) so summary, warning, and later T017 previews share one D/O/H read implementation. `credit-limit.ts` is 031-owned (shared-surface-coordination.md) — allowed; keep existing signatures intact.

## 8. Reviewer questions

1. R1: Is deferring POST `/credit-summary` (O1) acceptable for T018/T102 bookkeeping, or must the slice carry a minimal preview?
2. R2: Archived-customer surfaces 404 (O2) — confirm against AC-09c "retry after archive uses existing 404".
3. R3: Should `GET /credit-policy/history` include `reason` for the fresh-permitted manager, or stay reason-free? Contract says private reason never echoed; data-model calls history the decision record. Recommendation: reason-free bodies.
4. R4: History pagination shape — reuse `paginatedSearchSchema` (limit/offset) vs cursor. Recommendation: existing paginated pattern only; no new convention.
5. R5: Malformed `Idempotency-Key` code — 400 with the vehicle-route message ("A valid Idempotency-Key header is required") vs `INVALID_CUSTOMER_POLICY`. Recommendation: mirror vehicle message for consistency.
6. R6: Summary access predicate — exact reuse of GET `/customers/[id]` session check, or does "POS selling access" additionally require a selling-scope flag? Recommendation: reuse, since RLS already gates rows and totals are company-level by Q5.

## 9. QA and rollback

**Gates (orchestrator-run, per verification-review-and-qa-gates.md):** `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`. Focused evidence: `src/lib/db/__tests__/customer-policy.pglite.test.ts`, `src/app/api/__tests__/customer-policy.pglite.test.ts`, `src/app/api/__tests__/customer-capacity.pglite.test.ts`, `src/app/api/__tests__/sales-credit-limit.pglite.test.ts`. Review tier: money path → heavy (first review + debate, dual cross-family read-only reviewers, different family from implementer; lead alone commits; PM merges). No DB operations against shared/production; PGlite only; no `*.pg.test.ts` provisioning.

**Rollback:** single-PR revert of files 4–9 (plus files 2–3 test additions if desired). No migration to reverse (none authored), no data written by reverted code paths (events only ever written through the new PATCH), no client dependency (UI ships later in T020/T102), DELETE guard revert restores current main behavior exactly. The db-suite negatives remain true against 0188 regardless.

## 10. Proposed manifest

- **This planning PR/file:** `specs/031-customer-credit-tags-block/customer-policy-integration.md` (new, English, this document; the only file created now).
- **Implementation slice (after approval):** files 2–9 of §3, in the §5 order, mapped to 031 T002/T003 remainder, T015, T018 and wrappers 035 T060 (partial), T083 (partial), T084, T085, T096 (partial), T102 (partial). Checkbox updates and commit/merge remain with the lead/PM; implementers do not commit and do not edit task state.

## 11. Blockers and notes for the coordinator

1. **Checkout age:** the session worktree is at `e0ac77c27` (530 commits behind the planning object). Implementation must run on a checkout containing `5db1a9a`; otherwise file paths (e.g. `customerPolicySchema`, `customerFixture`) do not exist. No checkout was performed here (read-only mandate).
2. **PR #413 baseline:** schema, fixtures, db suite, policy.ts, schema validation, generic-write closure all landed there; evidence (QA JOB #36, 15/15 suites 124/124) is cited from task annotations, not re-executed (analysis-round-3 finding 2 discipline).
3. **analysis-round-3 finding 1 (informational):** 031 T001's "019 migration 0184" is stale — actual is `0185_restaurant_service_charge.sql`. Irrelevant to this slice; do not chase 0184.
4. **Deferred concurrency proof:** AC-09c race and same-key concurrent collision need real handler contention (`*.pg.test.ts` family, T008/T063 restrictions); PGlite serializes connections, so they are documented as deferred RED, not silently skipped.
5. **No option selected yet** on O1–O6/R1–R6; the recommended defaults are stated and safe to proceed on unless the lead overrides.
