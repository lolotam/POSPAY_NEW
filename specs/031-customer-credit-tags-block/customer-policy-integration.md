# Slice plan v2 — 031 T002–T003 remainder + minimum policy writer (031 T015/T018; wrappers 035 T060, T064, T083–T085, T096, T102 partial)

**Planning baseline:** `d34ec3f11ab5acdf4d91454a0e00b9303bcaf482` (child of `5db1a9a12`, PR #533 (035 T059) merge). Implementation requires a checkout containing `d34ec3f11` — the old `e0ac77c27` checkout lacks every file this slice touches. Authority: 031 spec (D1/D3 Option 1, D2 Option 2 NON-DEFAULT, P1–P4, Q1–Q8), `contracts/api.md`, `contracts/transactions.md`, `data-model.md`, `analysis-round-3.md` §2–§7, `critique.md` finding 19, 035 `contracts/*`, unified delivery policy (G4/G8 2026-12-25). Pre-analysis gate: the coordinator accepts `analysis-round-3.md` as satisfying the D2 Option 2 `/speckit-analyze` obligation; the PM recorded acceptance of this analysis on 2026-12-27 for the present 031 T015/T018 scope (Constitution VII, analysis-round-3 §6).

**Slice claim:** smallest independently green vertical closing the T002–T003 remainder and landing the dedicated policy writer with its mandatory HTTP tests, so T016/T019/T025/T102 integrate against a real writer. No live activation, no schema/migration edit, no task-checkbox edit, no execution claim.

## 0. Decisions and review disposition (coordinator, resolved 2026-12-27)

Resolved decisions binding this revision: **O1/R1** summary is GET-only; POST preview moves to the T017/T102 slice; partial tracking accepted. **O2/R2** archived customers → 404 `CUSTOMER_REFERENCE_NOT_FOUND` on PATCH/history/summary (consistent with active-company customer access); events retained in DB; no new archived reader; DELETE retry after archive keeps the existing 404 `CUSTOMER_NOT_FOUND`. **O3** DELETE applies the strongest existing refusal first and closes the full archival gap (dependencies, retained evidence, open-state commitments, offline exposure, atomic tag unlink) under correct locks; no online review activation. **O4** separate clean `policyFixture()` with own customers and actors. **O5** `companyExposure` keeps `incompatible`/`consumed` diagnostics; existing callers untouched. **R3** history includes `reason` only for fresh-permitted, company-scoped managers; never cashier or generic JSON. **R4** `paginationSchema` (`page`/`pageSize`, bounded 1..200) with version-descending order. **R5** `Idempotency-Key` is mandatory; missing/malformed → 400 `INVALID_CUSTOMER_OPERATION` via `customerRefusal`, checked after auth (vehicle-sales pattern :225–230). **R6** summary requires an existing scoped customer-read authorization OR POS selling authorization with current account/actor, tenant-validated; **no company screen** on summary; PATCH/history require company screen; no new permission invented.

The two reviewers differed on archived records, invalid keys and summary access. Section 7 records the dispositions.

## 1. Scope

**In scope**
- T002 remainder: new `policyFixture()` in `src/lib/db/test-support/customer-credit.ts` — separate clean customers + actors; zero change to existing `customerFixture()` rows or callers.
- T003 remainder: regression-lock negatives in the db suite (event transition no-op, response mismatch, receipt owner-PK duplicate asserted as raw 23505 **without** `on conflict do nothing` — the capacity suite's `on conflict do nothing` probe does not prove the rejection — and duplicate `(tenant,customer,version)` 23505).
- T015: `src/app/api/__tests__/customer-policy.pglite.test.ts` — RED first, covering AC-09a, AC-09b (re-assert), AC-09c (guard part), AC-10a–c, AC-11a, AC-14a, AC-15a (policy surfaces), plus the D2-inertness negatives of §4.
- T018 remainder: PATCH `/api/customers/[id]/credit-policy`, GET `/api/customers/[id]/credit-policy/history`, GET `/api/customers/[id]/credit-summary` (GET only per O1), policy transition/replay/warning helpers in `src/lib/customers/policy.ts`, `companyExposure` in `credit-limit.ts`, and the full DELETE/archival repair (P0-1/O3).

**Out of scope (owned elsewhere, do not touch)**
- POST `/credit-summary` preview (T017/T102). AC-14b source progression (T019/T025/T088), block checks on POS/layaways/booking writers (T016/T019), offline receipts/Q7 (T024–T028/T104), tags management/filtering (T029–T032/T105), UI + translations (T020/T102/T096 UI half), E2E (T033/T106).
- Any edit to `0188_customer_credit_tags_block.sql`, `drizzle/meta/*`, any writer/reader for `customer_source_reviews`/`policy_cursor`, any new PM migration, any online review endpoint.
- `src/app/api/sales/route.ts` (restaurant lead), 018 files, G3, `capacity.pg.test.ts` races (T063), `vehicle-sales` bank writer (T062/T093), `docs/pospay/LOCK_ORDER.md` (no new lock class — customer `FOR UPDATE` is the documented policy lock).

## 2. Current state inventory (at `d34ec3f11`)

**Fixtures — `src/lib/db/test-support/customer-credit.ts`:** `customerFixture()` = tenants `a`/`b` (branches `a1`/`a2`/`b1`), `Buyer` (balance 9, limit 100) with pending sales 40.000+20.000 (D 60.000), SO hold 15.000 + WO hold 10.000, offline grant 10.000 → E 95.000, foreign-tenant customer, `effects()` snapshotting 15 tables (policy events and tag links **not** included), `asActor()` under `withAuthTenantTransaction` asserting `current_user='app_user'`. This E=95.000 state cannot host AC-10b/11a's E=80.000 — hence O4: `policyFixture()` builds its own clean customer and actors.

**Db suite — `src/lib/db/__tests__/customer-policy.pglite.test.ts` (3 tests):** upgrade/rollback/no-backfill, tenant RLS + no synthetic defaults, tag NFC/casefold/bounds, storage delta, duplicate-tag 23505, link FK 23503, event actor FK + reason bounds + delete/update 42501, review/operation uniqueness + branch RLS + `check_customer_source()`, receipt RLS, `policy_grant_key`, `customer_alert_once`, `cascadeDeleteTenant` erasure order, snapshot/journal parity. Missing (T003 remainder, §4): transition no-op, response mismatch, raw receipt duplicate 23505, duplicate version.

**Landed infrastructure (PR #413, verified by analysis-round-3 §1 — reuse, do not rewrite):** `policy.ts` code/status map + `CustomerError` + `customerRefusal` (private, no-store) + `checkBuyer` + `protectedPolicyFields` + `refuseProfilePolicy` + `requireCustomerAuthority(...,'policy')` (fresh `manageCustomerCredit`) + `policyView`; `customerPolicySchema(currency)` in `schemas/customers.ts` (explicit-null limit clear, XOR combination, `(active)≡(displayReason null)`, unknown-key rejection); `credit-limit.ts` `customerUnpaidBalance`/`breaksCreditLimit`/`creditCapacity` (with `reserved.consumed`/`reserved.incompatible` diagnostics :187–188)/`guardReservedInvoice`/lock helpers; schema policy columns + `customerPolicyEvents`; generic-write closure (`customers/route.ts:101`, `customers/[id]/route.ts:76`, `import/preview:171`, `import/execute:158`, entity-config allowlist, modal clean).

**DELETE today (`src/app/api/customers/[id]/route.ts`):** `manageCustomers` + `requireCompanyScreen`, dependency counts computed :234–295 **before** the customer lock :306, devices `no key update`, customer `for('update')`, restaurant-order `CUSTOMER_OPEN_ORDER` :333, archival eligibility = "has an offline allocation" only (:317), archive when `current && history` (:318, :353), else physical delete (:363). **Defect (critique finding 19):** a customer with `customer_policy_events` but no offline allocation physically deletes → FK 23503 → 500.

**Absent (this slice creates):** the three route files, the API test file, `companyExposure`, the transition/replay/warning helpers in `policy.ts`, the DELETE repairs.

## 3. Exact files

| # | File | Action | Task |
|---|---|---|---|
| 1 | `specs/031-customer-credit-tags-block/customer-policy-integration.md` | this plan (v2) | — |
| 2 | `src/lib/db/test-support/customer-credit.ts` | modify, additive: exported `policyFixture()` (own customers, actors, complete `effects`); existing `customerFixture()` untouched | T002 |
| 3 | `src/lib/db/__tests__/customer-policy.pglite.test.ts` | modify, additive green-lock tests (raw 23505 receipt duplicate, no `on conflict`) | T003 |
| 4 | `src/app/api/__tests__/customer-policy.pglite.test.ts` | create, RED first | T015 |
| 5 | `src/app/api/customers/[id]/credit-policy/route.ts` | create (`PATCH`) | T018 |
| 6 | `src/app/api/customers/[id]/credit-policy/history/route.ts` | create (`GET`) | T018 |
| 7 | `src/app/api/customers/[id]/credit-summary/route.ts` | create (`GET` only — O1) | T018 |
| 8 | `src/lib/customers/policy.ts` | modify: pure transition/replay/warning/history-assembly helpers (versioned change, normalized-payload fingerprint, target binding, reduction-only warning predicate) — satisfies "use `policy.ts` for versioned changes and warning" and grounds the T083–T085 mapping | T018/T083–T085 |
| 9 | `src/lib/customers/credit-limit.ts` | modify: export `companyExposure(db,{tenantId,customerId,currency})` from the **same** one-bounded-`withScopeElevated` read as `creditCapacity`, returning `{debt, offline, holds, offlineConsumed, incompatible}` with fail-closed semantics on invalid/incompatible offline rows; `creditCapacity` signatures and behavior byte-identical (ratchet already pins this file, `branch-writers-ratchet.test.ts:1049` — rerun required) | T018 |
| 10 | `src/app/api/customers/[id]/route.ts` | modify DELETE (P0-1/O3, all under the existing customer `for('update')` read, moved before the per-kind dependency refusals): (a) archive eligibility extended to retained `customer_policy_events`/`customer_tag_links`/offline allocation evidence — no physical delete when any retained evidence exists (fixes 23503/500); (b) `customer_tag_links` removed atomically in the same transaction on archive and before physical deletion; (c) open-commitment guard = open-state sales_orders (`confirmed`/`partially_fulfilled`) ∪ work_orders (`confirmed`/`in_progress`/`completed` pre-invoice) **or** Σ`credit_held`>0 **or** active offline allocation exposure → 409 `CUSTOMER_OPEN_ORDER`; (d) `block_status<>'active'` → 409 `CUSTOMER_POLICY_ACTIVE` (even at zero debt); (e) precedence: existing 401/permission/404-archived → `CUSTOMER_POLICY_ACTIVE` → `CUSTOMER_OPEN_ORDER` → existing per-kind dependency refusals (`CUSTOMER_POS_DEFAULT`/restaurant `CUSTOMER_OPEN_ORDER` stay the stronger existing refusals where they already fire); no online review activation | T018 |

No other files. No schema, migration, snapshot, journal, UI, i18n, offline, or task-state edits. File 2 is shared with `customer-capacity.pglite.test.ts` — additive only; rerun that suite.

**`policyFixture()` contents (file 2):** own `policyCustomer` in tenant `a` starting at policy version 0 / limit 100.000 / active; an 80.000 outstanding invoice with a 30.000 allocated payment row and its reversal sibling (AC-11a); one unrelated customer-advance row 7.000 and one standalone AR journal 4.000 (must not enter D); actors: `policyManager` (role `manager`, holds `manageCustomerCredit`), `revokedManager` (same, permission revoked company-side for the revocation case), `policyCashier` (role `cashier`, `manageCustomers` only), a branch-scoped cashier with POS selling scope for the summary cases, and a foreign-tenant actor for isolation. `effects()` for this fixture must include `customer_policy_events` and `customer_tag_links` so refusal assertions catch stray events/links.

## 4. AC coverage map (exact)

| AC | Cases in this slice | Where |
|---|---|---|
| AC-09a | company screen + fresh-permission matrix: cashier and revoked manager PATCH/clear/block/unblock/history/replay → 403 `CUSTOMER_CREDIT_FORBIDDEN` before any lookup or retry resolution; missing/blank reason → 400 `CREDIT_REASON_REQUIRED`; 501-code-point reason, invalid display code, bad combination, no-op fresh key → 400 `INVALID_CUSTOMER_POLICY`; missing or malformed `Idempotency-Key` → 400 `INVALID_CUSTOMER_OPERATION` (checked after auth, per R5) | file 4 |
| AC-09a (revoked) | fresh-read fail-closed: revoke between grant and replay → 403 before replay lookup | file 4 |
| AC-09b | protected fields null/0.000/empty/12.000 on generic POST/PUT/import incl. blank cells → 403 pre-strip; omission creates active null / preserves 5.000 (re-assert, mirrors capacity suite :101–102) | file 4 |
| AC-09c (guard part) | blocked customer DELETE → 409 `CUSTOMER_POLICY_ACTIVE` at zero debt; open-state and held commitments → 409 `CUSTOMER_OPEN_ORDER`; archive of a customer with policy events (no offline allocation) → 200 `{archived:true}`, events retained, tag links removed atomically; DELETE retry after archive → existing 404 `CUSTOMER_NOT_FOUND`; PATCH/history/summary on archived → 404 `CUSTOMER_REFERENCE_NOT_FOUND` | files 4, 10 |
| AC-09c (deferred) | concurrent confirmed-order vs delete race — needs order-writer customer lock (T013/T019); documented deferred RED | — |
| AC-10a | raise 5.000→12.000, set 0.000, profile-edit no-op refusal, explicit clear → three immutable events (actor, occurredAt, reason, before/after), version 0→1→2→3 | files 4, 5, 8 |
| AC-10b + warning predicate | E=80.000, cut 100→50 → warning; **increase 50→90 stays warning-free** (reduction-only, R/finding 4); collect 30.000; identical retry under same key replays original version/50.000/warning; altered payload same key → 409 `CUSTOMER_REQUEST_CONFLICT` | files 4, 5, 8 |
| AC-10c | injected audit-insert failure → 500 `CUSTOMER_COMMIT_FAILED`, limit/version/history unchanged, reason absent from the 500 body and logs, retry succeeds exactly once | files 4, 5 |
| AC-11a | warning after cut; D moves 80→50→80 (allocated payment, collection, reversal); 0.001 debt above cut limit → 409 `CREDIT_LIMIT_EXCEEDED` through the existing adapter; advance 7.000 and standalone AR journal 4.000 never enter D (asserted against the full effects ledger, not just D) | files 4, 9 |
| AC-14a | full→credit_only audited; identical repeat with new key → 400; stale `expectedVersion` fresh key → 409 `CUSTOMER_POLICY_STALE`; explicit release → active + `displayReason` null; the post-release 5.000 cash sale is asserted **as a capacity-only regression with a header note** that POS block enforcement lands in T019/T092 — a passing sale is not D2-resume proof (P2-4) | files 4, 5 |
| Replay target binding | same actor + same key on a **different customer** → 409 `CUSTOMER_REQUEST_CONFLICT` (no cross-customer leak) | files 4, 5 |
| D2 inertness (negative proof, P1-5) | after every PATCH in the suite: zero `customer_source_reviews` rows, unchanged `policy_cursor` on all nine sources, no `CUSTOMER_BLOCK_REVIEW` emitted anywhere, no online review endpoint invoked; `0188` untouched | file 4 |
| AC-15a (policy surfaces) | foreign-tenant customer PATCH/history/summary → 404 `CUSTOMER_REFERENCE_NOT_FOUND`; success and every error carry `Cache-Control: private, no-store`; no other-branch invoice detail in any body | files 4–7 |
| Summary access (R6) | branch-scoped cashier with POS selling authorization → 200 with the five Q5 fields + currency; actor with neither scoped customer-read nor POS selling authorization → existing-convention refusal; no company screen applied to summary | files 4, 7 |
| T003 negatives | transition no-op 23514; response mismatch 23514; receipt owner-PK duplicate **raw 23505 without `on conflict do nothing`** (P3-3); duplicate version 23505 | file 3 |

**Explicitly not covered here:** AC-11b/AC-12a/b/AC-13a–d/AC-14b/AC-15b/AC-16–26; SC-002 UI; concurrency races (T008/T063); E2E.

## 5. Test-first boundaries (RED vs GREEN)

**RED first (file 4):** author the full API suite before any route exists; run and record the RED result in the PR before touching files 5–10. No production change before recorded RED.

**GREEN-lock first (files 2–3):** db-suite negatives test constraints already landed in immutable 0188 — they pass immediately and are regression locks, not RED. A failure here is a baseline defect and stops the slice.

**GREEN (files 5–10):** implement until file 4 passes. Stubs only after RED evidence; stubs throw, never fake-success.

**Deferred RED (documented in file 4 header, not authored):** AC-09c race, AC-14b progression, real-contention key collision (T008/T063 family), AC-12/13/16–26.

**Order:** (1) files 2–3 green-lock + db suite; (2) file 4 RED, recorded; (3) files 5–10 GREEN; (4) rerun db suite, `customer-capacity.pglite.test.ts`, `sales-credit-limit.pglite.test.ts`, `src/__tests__/branch-writers-ratchet.test.ts` (elevation list pins file 9); (5) the four gates.

## 6. Design contracts

**Check order (PATCH/history).** (1) `authWithCompany()` → 401; (2) `requireCompanyScreen(scopeOf(session))` — company-wide authority is required because policy affects every branch and history carries private reasons (matches PUT :71, DELETE :225, store-credit :43/:118); (3) `requireCustomerAuthority(db,{userId,accountId},'policy')` fresh `manageCustomerCredit` — always **before** key parsing, validation, customer lookup and retry resolution; (4) mandatory `Idempotency-Key` UUID — `parseIdempotencyKey` returns `{key:null}` on a missing header, so absence is rejected explicitly: `customerRefusal(request, new CustomerError('INVALID_CUSTOMER_OPERATION'))`, 400 (R5); (5) body validation (below); (6) lookup.

**Body validation vs `stripNullValues` (P0-3).** `validateBody` preprocessed with `stripNullValues` (helpers.ts :140) erases explicit `null` and `""` before `customerPolicySchema` parses, breaking limit-clear and unblock, and its failure envelope is `VALIDATION_FAILED`, not the 031 codes. Therefore the route calls `validateBody(request, customerPolicySchema(currency), { strictBody: true })` and translates Zod issue `params.code` (`CREDIT_REASON_REQUIRED` / `INVALID_CUSTOMER_POLICY`) into `customerRefusal` with the matching `CustomerError`. Raw body is read as-is; no normalization before schema. Every response this slice emits — 200, 400, 403, 404, 409, 500 — carries `Cache-Control: private, no-store`; the route sets it explicitly because `validateBody`/`validateParams` do not.

**Replay (durable, bound, race-safe — P0-2).** Store is `customer_policy_events` unique `(tenant_id, actor_id, request_key)`; never `idempotency/server.ts` reservation ("Return the immutable event response even after later collections or policy changes"; "Never rely on transient key expiry"). Under the customer lock: lookup by (tenant, actor, key); a found event is a candidate replay only if **all four** bindings match — tenant (implicit), `actor_id`, `event.customerId === path customerId`, and normalized payload (`expectedVersion === before->policyVersion`, trimmed `reason === event.reason`, field delta matches before→after). Any mismatch → 409 `CUSTOMER_REQUEST_CONFLICT` (`data-model.md:28`: operation, target, actor and payload). All four match → 200 with the stored `response` verbatim. Fresh key: compare normalized request against current state first — no material change → 400 `INVALID_CUSTOMER_POLICY`; then `expectedVersion` vs current `policy_version` → 409 `CUSTOMER_POLICY_STALE`. **Concurrent same-key collision without 25P02:** the event INSERT runs inside a `SAVEPOINT`; on 23505 roll back **to the savepoint** (the outer transaction stays alive), re-read the durable winner by (tenant, actor, key), re-check target + payload, and replay-or-conflict accordingly. Never let the 23505 abort the outer transaction and never re-read from an aborted transaction. Normalization precedes stale checks on retries.

**Locks.** Customer row `SELECT … FOR UPDATE` (transactions.md step 3). Policy writer locks no source row, no reverse order; no counters/stock/GL/drawer writes. History/summary take no write lock; summary uses the single bounded elevated read with `finally` restoration and abort-on-restore-failure. No `LOCK_ORDER.md` change.

**Money, version, warning (reduction-only).** KWD scale-three minor units; limit decimal string `^[0-9]{1,11}[.][0-9]{3}$`; `null` = unlimited vs `'0.000'` = no new debt, never conflated; `policy_version` bigint +1 per commit, decimal string both ways. Event jsonb exactly `{creditLimit, blockStatus, displayReason, policyVersion}` (jsonb-null limit, string version). **Warning iff:** limit-only request AND `after.creditLimit !== null` AND a reduction (`before.creditLimit === null` OR exact money `after.creditLimit < before.creditLimit`) AND exact money `E > after.creditLimit` — computed from `companyExposure` in the same transaction; a raise below exposure never warns (DB `response_matches` permits warning on any event, so the application enforces the narrower predicate). Response body = `policyView(after)` + optional `warning`, identical to the stored `response`.

**Privacy and history (R3).** `reason` never appears in PATCH responses, error bodies, logs, broadcasts, or idempotency diagnostics. History (`GET /credit-policy/history`), behind company screen + fresh `manageCustomerCredit`, returns per event: `version` desc, `occurredAt`, `actorId`, `reason` (the authorized manager's audit right — AC-10a), `before`, `after` — strict field allowlist, no invoices, no customer-list join, no aggregate projection. Cashiers get 403 `CUSTOMER_CREDIT_FORBIDDEN`; generic JSON surfaces never join events. Pagination: `paginationSchema` (`page`/`pageSize`, bounded 1..200) + version-descending order (R4).

**Summary projection (R6, P1-2).** Access: authenticated session with current account/actor, tenant-validated, holding an **existing** scoped customer-read authorization OR POS selling authorization — verified against the real `requirePermission`/`scopeOf` predicates at implementation and documented in the route comment; no new permission, no company screen. Output exactly per api.md :22–33: `status`, `creditLimit`, `totalOutstanding = D` (company invoice debt only — excludes holds, unapplied store credit, advances, standalone journals), `availableAmount` (`null` active-unlimited; `'0.000'` either block even with null limit; else exact `max(0, L − (D+O+H))`), `displayReason`, `currency`; three-decimal strings via the money helpers; `offlineConsumed`/`incompatible` fail closed instead of silently summing; private, no-store.

**No regression for non-policy updates.** Generic POST/PUT customers, modal, imports keep landed behavior; file 4 re-asserts AC-09b and PUT-preserve. File 2 additive; capacity suite rerun mandatory.

**D2 Option 2 inert online + Q7 unchanged (P1-5).** No reader/writer for `customer_source_reviews`/`policy_cursor`; no online review endpoint; no `CUSTOMER_BLOCK_REVIEW` emission; the suite asserts inertness negatively after every PATCH (§4). No edit under `src/lib/pos/offline/**` or the offline sync/review surfaces; `0188` untouched.

## 7. Resolved review round (both opinions)

**Reviewer A (verdict: HOLD as written; approve slice direction)** — findings 1–9 + 3 minors: all resolved. F1 strictBody/code-mapping/no-store → §6 check-order + body-validation paragraphs. F2 DELETE/archival → §3 file 10(a)–(e), §4 AC-09c. F3 replay target binding → §6 replay paragraph + §4 binding row. F4 warning reduction-only → §6 money/warning paragraph + §4 raise row. F5 history reason → §6 privacy/history paragraph. F6 company scope → §6 check-order + §4 summary row. F7 `companyExposure` diagnostics → §3 file 9 + §6 summary paragraph. F8 fixture conflict + `effects()` gap → §2 inventory + §3 fixture paragraph. F9 `policy.ts` manifest → §3 file 8. Minors (O-count, T064, dependency ordering) → §10 mapping and §3 file 10(e).

**Reviewer B (verdict P0–P3)** — P0-1 DELETE 23503/tag-unlink/open-states → §3 file 10. P0-2 replay binding + 25P02 → §6 savepoint paragraph. P0-3 validateBody → §6 body-validation paragraph. P0-4 scope gates → §6 check-order + summary paragraph. P1-1 reason in history → §6. P1-2 exposure diagnostics + summary formula + no-store → §3 file 9 + §6. P1-3 ledger invariants/effects/AC-11a → §3 fixture paragraph + §4 AC-11a row. P1-4 policy.ts manifest + T059 gate → §3 file 8 + §0. P1-5 D2/Q7 negative proofs → §4 inertness row + §6. P2-1 pagination → §6 history paragraph (`paginationSchema`). P2-2 key handling → §6 check-order. P2-3 check order + 500 reason leak → §6. P2-4 AC-14a false positive → §4 AC-14a row. P2-5 fixture actors → §3 fixture paragraph. P3-1 O-count → §0 (decisions replace options; no phantom O6). P3-2 404 code distinction → §0 O2 + §4 AC-09c row. P3-3 raw 23505 → §1 T003 bullet + §4 T003 row.

R2 follows the active-customer lookup and keeps archived events in storage. R5 follows the vehicle-sales customer refusal code. R6 retains the two access paths in the API contract and excludes unauthenticated reads. The shared pagination schema sets the maximum page size to 200.

## 8. QA and rollback

**Gates (orchestrator-run):** `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`. Focused evidence: db suite, API suite, `customer-capacity.pglite.test.ts`, `sales-credit-limit.pglite.test.ts`, `branch-writers-ratchet.test.ts`. Review tier: money path → heavy (dual independent cross-family `--read-only` review, different families from the implementer; lead alone commits; PM merges). PGlite only; no shared/production DB; no `*.pg.test.ts` provisioning.

**Rollback:** single-PR revert of files 4–10 (files 2–3 optional). No migration to reverse; events exist only through the new PATCH; no client dependency (UI ships in T020/T102); DELETE revert restores current main behavior; db-suite negatives stay true against 0188 regardless.

## 9. Proposed manifest

- **Planning artifact:** this file (v2 amendment of the committed `customer-policy-integration.md` at `d34ec3f11`; the only file modified now).
- **Implementation slice:** files 2–10 of §3 in §5 order → 031 T002/T003 remainder, T015, T018; wrappers 035 T060 (partial), T064 (partial), T083–T085 (via file 8), T096 (partial, generic half already landed), T102 (partial — GET summary only; POST preview and UI remain). Checkbox updates, commits and merges stay with lead/PM; implementers never commit and never edit task state.

## 10. Remaining actions and blockers

**Plan-side blocker: none.** Lead-side actions before implementation:
1. Completed on 2026-12-27. The PM accepted the D2 Option 2 analysis in `5db1a9a12` for this slice. The 035 checklist and remaining implementation gates stay open.
2. Implement on a checkout containing `d34ec3f11` (current session worktree qualifies; the old `e0ac77c27` does not).
3. Record the RED result of file 4 in the PR before any production change (§5).
4. Informational, do not chase: 031 T001's "019 migration 0184" is stale (`0185_restaurant_service_charge.sql` is actual) — analysis-round-3 finding 1. PR #413/QA JOB #36 evidence remains cited-not-reproven (finding 2 discipline). Deferred-concurrency discipline unchanged (AC-09c race, same-key contention → T008/T063).
