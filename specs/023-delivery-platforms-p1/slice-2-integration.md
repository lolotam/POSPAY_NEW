# Slice 2 Integration, Rollout and Recovery Brief — Delivery Platforms P1 (Station 5.8 Part 1)

**Scope**: `T001`–`T003`, `T012` and US1 (`T014`–`T023`) of `specs/023-delivery-platforms-p1/tasks.md`
**PR**: number assigned by the PM when it opens — no prospective number (an earlier `#506` reference here was wrong: `#506` is already taken by the deployed 018-2T change). Branch: `T3-CODE/023-s2-platform-settings-and-permissions`.
**Evidence base**: git object and working checkout `b7fbcb6394852c4725aee098daa472b3a4cb0d78` (PR `#504`, Slice 1, merged 2026-12-27). `0192` live per PM. Setup evidence (T001–T003, 2026-12-27) is recorded in `plan.md` §18.
**Tier**: Heavy (`docs/delivery-pipeline.md`). Constitution 1.1.1 applies.
**Status**: planning brief only. No production code, no migration, no test execution, no commits, no behavior activation. No schema/migration tasks (DB schema and `drizzle/*` stay untouched; the only "schema" edits are the two bounded Zod validation files in §12). Every command and result later in the slice must be recorded as actually run in `specs/023-delivery-platforms-p1/verification.md` when that file is created by the executing slice.
**Revision**: adjudicated 2026-12-27 after the two-stage Heavy plan debate (record below). Local base `171e262a5b7e9410683d5a0d3ea4e2d967e60a66` on `b7fbcb639`; compatibility corroborated against main `8ae43a3eb` (022-5B landed there as PR `#517`; `GUARD_034` intact).

## Plan debate record (Heavy — compact)

- **Stage 1**: independent primary review — DeepSeek. **Stage 2**: independent adversarial `--read-only` review — Gemini. **PM adjudication**: accepts the concrete, evidence-backed issues subject to contract corroboration; plan execution was blocked until this revision.
- **Outcome**: all six stage-1 items confirmed (`T023` schema/preserveNull/response-spread/fresh-owner/account-eligibility; `T012` track_storage claim + Verified-paths rule; `scope-coverage` ratchet + branch verification; AC-081 parent revision; `/available` confidentiality at API level; raw rate values) plus three new gaps (A: branch-add impossible under mandatory `expectedRevision`; B: `validateBody` loses `PLATFORM_RATE_INVALID`; C: missing `accounting.json` translations + `lockTenantUsageForGL` ordering with `logActivityTx`).
- **Corroboration performed against `171e262a5` + main `8ae43a3eb`**: `0192` has zero `track_storage` references (nine `guard_*` trigger family only); `updateAccountingSettingsSchema` lacks `platformClearingAccountId`; settings route `preserveNullFields` is `['deliveryRevenueAccountId', 'defaultCostCenterId']` (`route.ts:56`) with `logAndBroadcast` only (`:230`); branch rows force `expectedRevision` (`delivery-platforms.ts:754-755` — missing → `z.NEVER`); `abortPlatformValidation` at `delivery-platform.ts:79`; strictBody precedent `kitchen-stations/route.ts:43`; owner always `COMPANY_SCOPE` (`scope.ts:79`); `roles.ts:143-144`; LOCK_ORDER 2c still "(Phase 5 planned, Station 023)" on main (`LOCK_ORDER.md:27`); `GUARD_034` five test files intact on main; `branch-scope-ratchet.test.ts` fails on unregistered handlers (`:347-349`) while `delivery-areas#GET` is disposition `B` (`scope-coverage.ts:899`); `helpers.ts:140` strips nulls outside strictBody and platform refusal extraction lives only in `validateSearchParams` (`:194`); `parsePlatformCommissionPercent` at `delivery-platforms.ts:222`; `require-fresh-permission.ts:542` encodes `actorRole === 'owner' && !customRoleId`; `messages/{ar,en}/accounting.json:400-401` confirm the `accounting` namespace precedent.

## 1. Verified slice boundaries

| Item | Verified state at `b7fbcb6` |
|---|---|
| Slice 1 merged | PR `#504` as `b7fbcb6` ("Station 5.8 Part 1 (023) Slice 1 — Delivery Platforms Foundation (migration 0192)"), 2026-12-27 07:58 +0300. Files: `drizzle/0192_restaurant_delivery_platforms.sql` (+1285), `drizzle/meta/0192_snapshot.json`, `drizzle/meta/_journal.json` (+7), `src/lib/db/schema.ts` (+235), `src/lib/pos/delivery-platform.ts` (+414), `src/lib/validation/schemas/delivery-platforms.ts` (+901), `restaurant.ts` (+352), `sales.ts` (+491), `src/lib/db/test-support/delivery-platform-fixture.ts` (+828), migration/isolation suites (+2226/+895), plus delete-tenant/scope-coverage/fixture extensions. |
| Slice 1 code-checkpoint tasks | `T004`–`T011` and `T013` are checked in `tasks.md` "for the code only". Note the drift: the `tasks.md` status header still says "pending CI/review" although PR `#504` has since merged. Reconcile that wording under `T112`, not in this brief. |
| Slice 2 definition | Branch name `T3-CODE/023-s2-platform-settings-and-permissions` and the coordinator handoff: `T001`–`T003`, `T012`, US1 `T014`–`T023`. Phase 3 checkpoint after `T023`: "Owner configuration and cashier platform discovery are independently testable. Generic report or settings permissions cannot grant prohibited access." |
| US1 end boundary — verified | US1 is `T014`–`T023` and ends at `T023` (extend `src/app/api/accounting/settings/route.ts` and `src/app/c/[slug]/accounting/settings/page.tsx` with owner-controlled platform clearing mapping). The schema prerequisite already landed in Slice 1: `accounting_settings.platform_clearing_account_id` (nullable, composite FK `(tenant_id, platform_clearing_account_id) → chart_of_accounts (tenant_id, id)`) at `drizzle/0192_restaurant_delivery_platforms.sql:21-24`, mapped at `src/lib/db/schema.ts:8289`, seeded by `delivery-platform-fixture.ts:500-516` (Tenant A set, Tenant B NULL), with the cross-tenant FK refusal (`23503`) asserted in `delivery-platform-isolation.pglite.test.ts:668-671`. What does **not** exist at `b7fbcb6`: any reference to `platformClearing` in `src/app/api/accounting/`, `src/lib/validation/` settings schemas, `src/app/c/` or `src/components/` (grep returned only the server-owned-key denylist in `sales.ts:384`, which forbids clients sending it — correct and untouched). `src/lib/pos/delivery-platform-access.ts` does not exist; `src/app/api/restaurant/delivery-platforms*` routes do not exist. US1 is genuinely unstarted; the end boundary is `T023` wiring, not new schema. |
| Slice 2 has no migration | `0192` is merged and immutable under Constitution IV. Slice 2 adds no SQL, no snapshot, no journal entry, no `schema.ts` change. Migration allocation is out of scope. |
| Binding hold from Slice 1 (owner-approved review round 4, 2026-12-26) | The `T029` scope exception on `tasks.md` binds every slice: the live create route keeps reading `createRestaurantOrderSchema` (fail-closed guard), and `createPlatformAwareRestaurantOrderSchema` must not be adopted by any route until `T029` (Slice 3) strips the commercial platform fields from the two GET projections and `omitInternalDeliveryEvidence`. Slice 2 touches none of those routes; the hold is restated here so reviewers can enforce it on the slice-2 PR. |

## 2. Stale reference resolution (this brief only — no source edits)

`specs/023-delivery-platforms-p1/plan.md` carried pre-assignment migration numbers; the three delivery-platforms labels were corrected in place on 2026-12-27. Resolved values:

| Stale reference (plan.md) | Resolved (merged reality at `b7fbcb6`) |
|---|---|
| `plan.md:8` — Migration `0188_restaurant_delivery_platforms.sql` | `drizzle/0192_restaurant_delivery_platforms.sql` (PM-assigned, merged in PR `#504`; `tasks.md` already carries `0192`) |
| `plan.md:72` — "`0188` intentionally reserved" | Slot `0188` is occupied by `0188_customer_credit_tags_block` (PR `#413`, merged, immutable, its online review objects inert per `specs/031` and `specs/035` records). Nothing is reserved. |
| `plan.md:445-446` — `drizzle/0188_restaurant_delivery_platforms.sql`, `drizzle/meta/0188_snapshot.json` | `drizzle/0192_restaurant_delivery_platforms.sql`, `drizzle/meta/0192_snapshot.json` |

Adjacent drift seen while verifying, **outside this slice's authority**, flagged for the owning leads (do not fix in the slice-2 PR): `specs/034-restaurant-phase5-e2e-closure/plan.md:71-72` still lists provisional `0188_kitchen_stations` / `0189_restaurant_delivery_platforms` — the merged slots are `0191_kitchen_stations` (`specs/022-kitchen-stations/tasks.md` header) and `0192_restaurant_delivery_platforms`. `specs/034 .../tasks.md` `T089` repeats both stale numbers.

## 3. Lock sequence (T012) — against 020 slot 2b, the slice-2 PR, migration 0192, storage tracking

`docs/pospay/LOCK_ORDER.md` at `b7fbcb6` already reserves the position:

> 2c. *(Phase 5 planned, Station 023)* Delivery platform catalogue and branch assignments — the parent platform row first, then the assignments sorted by `(platform_id, branch_id)`. Slots 2b and 2c are mutually exclusive on a saved order.

and states that slots 2b/2c stay "planned/conditional subpositions recorded ahead of the implementation merges" until a station lands and adds its paths to **Verified paths**. `T012` converts 2c from planned to documented. Sequence rules for the slice-2 PR:

1. **Configuration writers** (`POST /api/restaurant/delivery-platforms`, `PUT /api/restaurant/delivery-platforms/[id]`): take slot 2c — parent `restaurant_delivery_platforms` row first, then branch assignments sorted by `(platform_id, branch_id)`. Configuration publication must not lock `restaurant_orders` or take any later order, customer, counter or GL lock (same constraint LOCK_ORDER imposes on slot 2b publication).
2. **Mutual exclusivity**: 2b and 2c are mutually exclusive on a saved order — a platform-sourced order never evaluates the Station 020 delivery policy row, and a direct-delivery order never takes 2c. Verify this discrimination lives in the source-recognition helpers from Slice 1 (`src/lib/pos/delivery-platform.ts`) before `T021` routes exist.
3. **Neighbors are implemented and must not move**: slot 2b is live Station 020 code (`lockDeliveryPolicy`, `src/lib/pos/delivery/locks.ts:37`, FOR SHARE acceptance / FOR UPDATE configuration, parent-branch fallback, re-read after wait); slot 3a is live Station 022 routing. 2c inserts between them without moving anchors 1–13.
4. **Slot-12 source — corrected by adjudication**: migration `0192` attaches **no** `track_storage` trigger (zero matches in the SQL; the nine triggers are the `guard_*` family; the `0096` DO block tracked only tables existing at `0096`, which is why `0175`/`0183`/`0188` added their own). The only slot-12 (`tenant_usage`) touch in slice-2 writers is the `activity_logs` insert performed by `logActivityTx` (`activity_logs` is tracked and was never excluded by `0096`). Configuration writers therefore take `tenants FOR KEY SHARE` first (FK + the 0189 standalone-create pattern), then slot 2c rows, then write, with `logActivityTx` inside the same transaction after the rows it references (AC-080 atomic audit).
5. **Accounting settings writer (`T023`)** preserves the LOCK_ORDER-documented chain for `PUT /api/accounting/settings` (`tenants FOR KEY SHARE` → `accounting_settings FOR UPDATE` → `cost_centers`/`tax_templates FOR KEY SHARE` when set). When `platformClearingAccountId` changes, the route additionally writes `logActivityTx` → `activity_logs` (tracked insert, slot 12) and checks the target account with `chart_of_accounts FOR SHARE` (slot 13): take `lockTenantUsageForGL` (slot 12) **before** the account `FOR SHARE`, keeping the order 12 → 13 and never inverting it. A `PUT` that leaves `platformClearingAccountId` unchanged stays a plain settings-row UPDATE with no `activity_logs` insert and no slot-12 lock. The `!existing` settings insert remains a tracked insert at slot 12.
6. **Read paths** (`GET /api/restaurant/delivery-platforms*`, effective-permission reads): no row locks, mirroring the LOCK_ORDER treatment of `GET /api/restaurant-orders/delivery-areas` and `delivery-quote`.
7. **Exact `T012` edit.** LOCK_ORDER's own rule (`LOCK_ORDER.md:616` at `b7fbcb639`) admits paths to **Verified paths** only after a station lands on `main` and passes its PG18 contention tests (`T027`+, later slices) — slice 2 therefore adds **no** Verified-paths rows. On main `8ae43a3eb` the slot 2c entry still reads "(Phase 5 planned, Station 023)" (`LOCK_ORDER.md:27`), and `git diff b7fbcb639...35283f7f9` (pending 022-5B: three commits, thirteen kitchen-print files) does **not** touch LOCK_ORDER, so 022-5B is unrelated to slice 2 with no rebase. `T012` edits only the planned 2c entry in place: configuration writers take `tenants FOR KEY SHARE` → parent platform row `FOR UPDATE` → branch assignments `FOR UPDATE` sorted by `(platform_id, branch_id)` → `logActivityTx` → `activity_logs` (slot 12); slots 2b and 2c mutually exclusive on a saved order; publication takes no order, customer, counter or GL lock; explicitly recorded: `0192` tables carry no `track_storage`. Order-acceptance 2c rows (locking platform configuration before RO allocation) belong to the order slice (`T028`), not this edit.

## 4. Authorization and permissions contracts (T015, T018, T019, T016)

Server authority matrix (`plan.md` §6.2, `analyze.md` §7.1 — normative for `T018`):

| Action | Eligible effective role | Additional authority |
|---|---|---|
| Configure catalogue, branches, rates | Owner | Genuine owner identity + existing settings authority |
| Configure platform clearing mapping | Owner | Applicable accounting settings authority |
| Select platform, create order | Owner, manager, cashier | `takeRestaurantOrders`, allowed delivery type |
| Confirm collection | Owner, manager, cashier | `takeRestaurantOrders`, delivery eligibility, `createSales` |
| Prepare/serve | Authorized kitchen operator | `manageRestaurantOrders` + kitchen scope |
| Cancel before first send | Eligible order taker | current order-taking authority |
| Cancel after first send | + management authority | `manageRestaurantOrders`, accepted reason |
| Refund / void | Owner, manager | `processReturns` / `voidSales` |
| Commercial reporting | Owner, manager | `viewReports`, permitted branches |

Binding denials for slice 2 (AC-003): manager, cashier, chef, waiter **and system manager** receive `403 PLATFORM_SETTINGS_FORBIDDEN` for configuration changes *and* commercial reads — including when a general settings permission (`manageSettings`) is granted. Custom roles resolve through their base role and grants; a base role never overrides a denial and a generic override never expands the Q1 boundary. Waiter stays under `ORDER_TYPE_NOT_ALLOWED` for platform delivery.

Effective permissions API (`T019`, plan §6.3): `src/app/api/role-permissions/effective/route.ts` keeps `permissions`, `allowedOrderTypes`, `canDispatchDelivery` and adds a server-computed `deliveryPlatformAccess` object — `{ configure, takeOrders, settle, prepare, cancelSubmitted, refund, void, viewCommercialReports }` — eligibility only, no rates, catalogue records or branch commercial data, computed by the same shared server eligibility logic as route admission, preserving the existing `503` behavior while overrides are unavailable.

Client fail-closed (`T016`, plan §6.4): `useDeliveryPlatformAccess()` in `src/hooks/useEffectivePermissions.ts` / `usePermission.ts` returns false during loading, without identity, when the capability object is absent, when stale or after a failed refresh; ignores late responses for a previous tenant/user; gates reads as well as buttons; clears restricted displayed data and invalidates scoped caches on authority loss; intersects with `allowedOrderTypes`; preserves the existing recovery refresh cadence. `usePermission()`'s system-default fallback must never open a platform control or protected read.

`T018` composes `src/lib/pos/delivery-platform-access.ts` from `src/lib/auth/roles.ts`, `src/lib/auth/require-fresh-permission.ts`, `src/lib/pos/restaurant-order-type-access.ts` and `sessionEffectiveRole`/`orderTypeAccess`/`canTakeOrderType`/`canActOnStoredOrderType`; `requireFreshPermission` inside consequential transaction paths; one consistent authority snapshot instead of disagreeing caches. No new freely grantable platform role.

`T023` owner identity is verified fresh, not from the session: inside the tenant transaction, `requireFreshPermission` resolves one SQL snapshot carrying `role: effectiveRole` and `customRoleId` (`require-fresh-permission.ts:542` already encodes `actorRole === 'owner' && !customRoleId`), and the clearing-mapping authority is `decision.kind === 'granted' && decision.role === 'owner' && !decision.customRoleId`, returning the existing `503` when current authority cannot be established — this bars a JWT-stale demoted owner and an owner-based custom role. The route's current session `requirePermission` gates (`roles.ts:143-144`: `viewAccounting`/`manageAccounting` admit owner, manager, `accounts_manager`) keep governing the ordinary accounting fields only; they no longer gate the platform field.

## 5. Settings and route contracts (T014, T020, T021, T022, T023)

Routes (`plan.md` §7.1):

| Route | Purpose |
|---|---|
| `GET /api/restaurant/delivery-platforms` | Owner catalogue and branch configuration |
| `POST /api/restaurant/delivery-platforms` | Create platform and permitted branch assignments |
| `PUT /api/restaurant/delivery-platforms/[id]` | Rename, deactivate or update configuration |
| `GET /api/restaurant/delivery-platforms/available` | Eligible cashier catalogue for a resolved branch |

Write contract: owner create payload `{ name, active, branches: [{ branchId, enabled, commissionPercent: "20.00" }] }` (22.50% stored as `2250` bps — exact decimal text, reject excess precision, never round silently); update requires `expectedRevision` plus applicable branch revisions; reject duplicate branch rows, unknown branches, unauthorized assignments; configuration change + mandatory audit in one transaction; omitted branch rows are **not** implicit deletions. `available` returns eligible platform IDs and display names only — no rates, revisions or commercial metadata (AC-082); branch resolved from the authoritative trading context.

`T020` service (`src/lib/pos/delivery-platform-settings.ts`): exact basis-point parsing, canonical `nameKey` uniqueness (case/trim-normalized, including inactive platforms — AC-005 ` talabat ` → `409 PLATFORM_ALREADY_EXISTS`), sorted configuration locking (slot 2c order above), per-surface revisions, transactional `logActivityTx`.

Behavior pins (US1 ACs, all at `spec.md`): AC-002 per-branch rates (A: both platforms; B: Talabat only); AC-004 rate boundaries — `0%`, `20%`, `22.50%`, `100%` accepted; `−1%`, `100.01%`, `1.001%` → `400 PLATFORM_RATE_INVALID`; AC-006 saved order keeps its captured rate (KWD 10.000 @ 20% keeps KWD 2.000 after a 25% change); AC-007 disabling a platform/branch with an open order → new entry `409 PLATFORM_INACTIVE`, existing orders remain usable for authorized completion, correction, cancellation and reporting; AC-008 non-restaurant owner → `400 PLATFORM_INELIGIBLE`; AC-080 audit rows carry tenant, affected branches, actor, time, previous and accepted values; historical documents keep the saved name; AC-081 concurrent revisions — first writer wins, stale writer `409 CONFLICT`.

`T022` UI: `src/components/restaurant/DeliveryPlatformSettings.tsx`, `DeliveryPlatformBranchTable.tsx`, hosted in `src/app/c/[slug]/settings/page.tsx`; percentage displayed as a percentage with exact bps conversion; Arabic and English settings translations (`messages/{ar,en}/settings.json`; `restaurant.json` per plan §13.6 where shared strings apply). `T023` wiring: owner-only update authority for the `platformClearingAccountId` field specifically (other accounting settings keep their existing authorities), valid tenant-owned posting references, section in `src/app/c/[slug]/accounting/settings/page.tsx`. A missing mapping must prevent platform financial completion later (US5/US6 concern, not slice 2) — slice 2 only manages the mapping.

**Adjudicated contracts (2026-12-27 — both review stages corroborated on `8ae43a3eb`):**

1. **Write-body handling (`T021`)**: every platform settings route reads the raw body first — `validateBody(request, z.unknown(), { strictBody: true })`, then `schema.safeParse(raw.data)`, then `abortPlatformValidation(parsed.error, request)` (`delivery-platform.ts:79`), following `kitchen-stations/route.ts:43`. `validateBody` alone strips `null`/blank values (`helpers.ts:140`) and never maps platform errors (`extractPlatformValidationRefusal` is wired only in `validateSearchParams`, `helpers.ts:194`), so a direct `validateBody(request, createDeliveryPlatformSchema)` would return `VALIDATION_FAILED` instead of `PLATFORM_RATE_INVALID` (adjudication B). Money precision preserved: `parsePlatformCommissionPercent` (`delivery-platforms.ts:222`) keeps rejecting `'-1'`, `'100.01'`, `'1.001'`, `''`, `null` and the JSON number `100.01` — no clamping, no rounding, exact basis points only.
2. **Branch verification (`T021`)**: all four handlers resolve every referenced branch within the caller's scope (`requireBranchAccess`) and verify it exists, is active, carries an active activity, and is a restaurant (`branches.isActive = true AND activities.isActive = true AND activities.businessType = 'restaurant'`) — `/available` for the resolved branch, `POST`/`PUT` for each `branchId` in the payload. Foreign, missing, disabled and non-restaurant branches are refused; a branch-scoped cashier is confined to its own branch.
3. **Revision rules (`T020`, AC-081)**: every accepted `PUT /api/restaurant/delivery-platforms/[id]` — including branch-only changes (rate, enable/disable, added branch) — locks the parent platform row (`FOR UPDATE`, slot 2c), checks `platform.revision === expectedRevision` (`409 CONFLICT` otherwise) and each targeted branch's `expectedRevision`, bumps every modified branch `revision` by +1, **and bumps `restaurant_delivery_platforms.revision` by +1 atomically** with `updated_by`/`updated_at` and `logActivityTx` in the same transaction (the `0192` triggers enforce +1-only increments on both tables).
4. **Branch-row input (`T021`)**: bounded edit to `updateDeliveryPlatformSchema` — a branch entry's `expectedRevision` is accepted as absent/`null`/`0` **only** when that branch row does not exist yet (insert: `commissionPercent` required; row created with `revision = 1`); an existing branch row submitted without the matching `expectedRevision` is refused `409 CONFLICT`. Without this, a platform enabled on branch A can never gain branch B (`delivery-platforms.ts:754-755` turns a missing `expectedRevision` into `z.NEVER` — adjudication A).
5. **`T023` controls**: add `platformClearingAccountId: optionalUuid` to `updateAccountingSettingsSchema` (`accounting.ts:717-747` lacks it — Zod silently drops the field on every PUT); add `'platformClearingAccountId'` to the route's `preserveNullFields` (currently `['deliveryRevenueAccountId', 'defaultCostCenterId']`, `route.ts:56`) so explicit `null` clears the mapping in the DB; omit `platformClearingAccountId` from `GET`/`PUT` responses for non-owners and non-restaurants; refuse a `PUT` carrying the field from a non-owner with `403 PLATFORM_SETTINGS_FORBIDDEN` and from a non-restaurant owner with `400 PLATFORM_INELIGIBLE`; verify account eligibility under `chart_of_accounts FOR SHARE` — tenant-owned, `rootType = 'asset'`, `isActive = true`, `isGroup = false`, account type in the adjudicated allow-list (`current_asset`, `receivable`, `temporary`), cash/bank/inventory/fixed-asset accounts excluded — with a clear `400` refusal when ineligible (protects AC-058/AC-060/FR-065 zero drawer/bank impact); write `logActivityTx` on change under §3 item 5's lock order.
6. **Accounting settings page (`T023`) and settings card (`T022`)**: the page's `handleSave` spreads `{ ...settings, deliveryRevenueAccountId: ... }` — remove `platformClearingAccountId` from the spread for non-owners and whenever unchanged (same pattern as `deliveryRevenueAccountId`); the platform section renders only when `useDeliveryPlatformAccess().configure === true` — never gated on `hasPermission`, `session.user.role === 'owner'` or generic settings permissions. Translations land in `messages/{ar,en}/accounting.json` (the page uses `useTranslations('accounting')`; precedent `deliveryRevenueAccount` at `:400-401`).
7. **Scope dispositions (`scope-coverage.ts`)**: the four new handlers must register in `HANDLER_DISPOSITIONS` or `branch-scope-ratchet.test.ts` fails CI (Rule 1, `:347-349`). Adjudicated: `GET /api/restaurant/delivery-platforms` → `F` (branch-filtered reads on `restaurant_delivery_platform_branches`); `POST` and `PUT /[id]` → `B` (`requireBranchAccess` per submitted `branchId`); `GET /available` → `B` (matching `delivery-areas/route.ts#GET`, `scope-coverage.ts:899`). Owners are always `COMPANY_SCOPE` (`scope.ts:79`), so any non-owner gets `403 PLATFORM_SETTINGS_FORBIDDEN` from the capability check before scope evaluation — never `COMPANY_SCOPE_REQUIRED`; the `C` disposition is avoided because `company-only-403.pglite.test.ts` would then demand `403 COMPANY_SCOPE_REQUIRED` from a branch-scoped manager, colliding with AC-003. With these dispositions no `company-only.ts` or `company-only-ratchet.test.ts` change is required.

## 6. Isolation requirements (two-tenant PGlite, RLS, confidentiality)

- Every slice-2 persistence test uses the shared two-tenant, two-branch fixtures from Slice 1 (`src/lib/db/test-support/delivery-platform-fixture.ts`), real schema/RLS/grants/FK/constraints — no persistence mocks (plan §14.2, tasks header).
- Cross-tenant proofs already in place and to be reused, not rewritten: `delivery-platform-isolation.pglite.test.ts` (895 lines) covers catalogue, branch configuration, composite references and the `accounting_settings.platform_clearing_account_id` FK refusal across tenants (`:668-671`).
- Route-level scope: `available` resolves branch from the trading context and returns only in-scope, enabled platforms; catalogue writes reject unknown/out-of-scope branches; duplicate-identity disclosure is authorization-gated (spec refusal contract: authorization precedes disclosure).
- Commercial confidentiality at the data boundary (plan §12.3 applies to slice-2 surfaces): commission rates live in owner configuration and authorized commercial reports only — never in cashier `available` options, generic activity text, notification messages or cached replay responses (F03/F17 in `analyze.md`). Proven at the API boundary by `T014`/`T015` (adjudication 5): real PGlite calls to `GET /api/restaurant/delivery-platforms/available` as cashier, manager and owner asserting each item's keys are exactly `['id', 'name']` (no `commissionBps`, `commissionPercent`, `revision`, `nameKey` or audit fields), a `Cache-Control: private, no-store` header, only the current branch's enabled platforms, `waiter` refused `403 ORDER_TYPE_NOT_ALLOWED`, `chef` refused `403`; plus `403 PLATFORM_SETTINGS_FORBIDDEN` on `GET /api/restaurant/delivery-platforms` for manager/cashier/chef/waiter/system manager even when `manageSettings` is granted, and no commission percentage anywhere in unrestricted `activity_logs.description` text. `T017` asserts the same confidentiality from the UI side; `T099` re-proves it cross-surface later.
- **GUARD_034 stays closed.** GUARD_034 is the Station 022 guard asserted at `b7fbcb6` by `src/app/api/__tests__/kitchen-stations-lifecycle.pglite.test.ts:316` (activation on a disabled branch → `409 KITCHEN_STATION_ACTIVATION_DISABLED`, zero revision bump, zero audit rows) and by the direct SQL/Drizzle station-seeding rule in the kitchen-stations concurrency suites (`kitchen-stations-config-concurrency.pg.test.ts`, `kitchen-stations-settlement-concurrency.pg.test.ts`, `kitchen-stations-split.pglite.test.ts`, `KitchenStationLifecycle.test.tsx`). Slice 2 neither reopens nor weakens it: no platform test seeds or mutates kitchen-station config through live routes, and 023 fixture extensions keep station seeding on the direct-SQL path. No GUARD_034-related change belongs in the slice-2 PR.

## 7. Offline and recovery boundaries for slice 2

Slice 2 changes no offline behavior — that is US8 (`T088`–`T098`) in a later slice. What slice 2 must preserve and prove:

- Q8/FR-097–102 stay intact: platform trading is online-only; ordinary offline eligibility unchanged. The permission hooks must not alter ordinary offline UI gating; `deliveryPlatformAccess` absent or false only fails closed platform controls.
- An offline client may show the translated online-required message without a request (spec refusal contract); no slice-2 surface generates a platform command while disconnected.
- Recovery semantics owned by slice 2's surfaces: `503` permission-unavailability preserved end-to-end (route + hooks); stale revision → `409 CONFLICT` with first-writer-wins; failed audit rolls the configuration change back (transactional `AbortWrite`/`logActivityTx`, AC-080); late permission responses for a previous identity ignored; deactivation never strands an open order (AC-007). Full interrupted-command recovery (operation keys, intents, replay) is US8 scope — do not pull it forward.

## 8. Negative test matrix (T014–T017)

| File (new) | Required negative/positive cases |
|---|---|
| `src/app/api/__tests__/delivery-platform-settings.pglite.test.ts` (T014) | Restaurant eligibility (`PLATFORM_INELIGIBLE`), owner-only access incl. system manager with `manageSettings` (`PLATFORM_SETTINGS_FORBIDDEN`), arbitrary names, duplicate names after trim/case (`PLATFORM_ALREADY_EXISTS`), percentage boundaries (`PLATFORM_RATE_INVALID` for −1/100.01/1.001), branch scope, stale `expectedRevision` (`CONFLICT`), rate change vs saved orders (AC-006), deactivation with open order (`PLATFORM_INACTIVE`, orders stay usable), atomic audit (AC-080), absent/foreign platform (`PLATFORM_NOT_FOUND`). |
| `src/lib/pos/__tests__/delivery-platform-access.test.ts` + `src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts` (T015) | Base roles (owner/manager/cashier/chef/waiter/system manager), custom roles via resolved base, overrides, revoked grants, disabled modules, tenant/user identity changes — every cell of §4's matrix, plus `503` while authority cannot be established. |
| `src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx` (T016) | Loading, omitted capability object, stale maps, failed refresh, `503`, identity changes, late responses, commercial-value removal on authority loss. |
| `src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx` (T017) | Branch availability, exact rate entry, disabled states, revision conflict, cashier catalogue confidentiality. |

Coverage anchors: US1 acceptance = AC-001–008 + AC-080–082 (11/11 mapped in `analyze.md` §4.1, test tasks T014/T015/T016/T017). Manifest note for reviewers: `T023` has no dedicated test task; its acceptance rides on `T014`/`T015` (clearing-mapping authority and persistence cases belong in those suites) and `T017` (clearing-account selection in the settings UI), with cross-surface proof deferred to `T099`. If reviewers judge that thin, extend T014/T015 rather than opening a new file outside the task list.

**Adjudicated fixture expectations (exact, `T014`/`T015`/`T017`):**
- **AC-081 pair**: two sessions read `platform.revision = 1`. Session 1 changes branch A's commission only → succeeds; `platform.revision = 2` **and** `branchA.revision = 2`. Session 2 submits `expectedRevision = 1` changing branch B only (or renaming/disabling the parent) → `409 CONFLICT` with zero writes and zero audit rows.
- **New branch vs stale update (adjudication A)**: `PUT` adding branch B, which has no row yet, with `commissionPercent` and no `expectedRevision` → succeeds; `branchB.revision = 1`; parent bumped. `PUT` sending existing branch A with `expectedRevision` absent/`null`/`0` → `409 CONFLICT`. Any existing row with a wrong `expectedRevision` → `409 CONFLICT`.
- **Raw rate values**: `POST`/`PUT` submit `'-1'`, `'100.01'`, `'1.001'`, `''`, `null` and the JSON number `100.01` → each `400` with `code: 'PLATFORM_RATE_INVALID'` (strictBody + `abortPlatformValidation`; never `VALIDATION_FAILED`). `T017` types `100.01`, `1.001` and `-1` into the Input-based rate field and commits: raw text preserved, refusal rendered, no clamped `100.00`/`1.00` ever sent.
- **Clearing mapping (`T014`)**: set a valid account → persisted; clear with explicit `null` → DB column ends `NULL` (`preserveNullFields` proof); refuse non-asset, cash/bank, inventory, fixed-asset, group, inactive and cross-tenant accounts with a clear `400` refusal; non-restaurant owner → `400 PLATFORM_INELIGIBLE`; manager, `accounts_manager`, owner-based custom role and DB-revoked owner → `403 PLATFORM_SETTINGS_FORBIDDEN`; `GET`/`PUT` responses omit `platformClearingAccountId` for non-owners; a manager saving another accounting field succeeds without touching or leaking the mapping; `503` when fresh permission is unreadable.
- **Branch verification (`T014`)**: foreign, missing, disabled and non-restaurant `branchId` refused in `POST`/`PUT` and `GET /available`; a branch-scoped cashier sees only its own branch.
- **`/available` confidentiality (`T015`)**: per-item keys exactly `['id', 'name']`; `Cache-Control: private, no-store`; only the current branch's enabled platforms; `waiter` → `403 ORDER_TYPE_NOT_ALLOWED`, `chef` → `403`; owner catalogue `GET` refuses manager/cashier/chef/waiter/system manager with `403 PLATFORM_SETTINGS_FORBIDDEN` even with `manageSettings`.

## 9. What can be safely isolated while 022-5B is pending

"022-5B" is Station 022 slice 5b: pending, unmerged, and unrelated to slice 2 — `git diff b7fbcb639...35283f7f9` touches only kitchen-print hooks, components, translations and their tests (§3 item 7), with zero overlap on any slice-2 file and no rebase requirement. Its remaining pre-activation surface is: 034 `T045`/`T080`/`T089` (022 routing in `src/lib/pos/delivery/confirm-draft.ts`, `src/app/api/restaurant-orders/[id]/send/route.ts`, `src/lib/pos/restaurant-open-orders.ts`, `src/app/api/restaurant-orders/[id]/route.ts`, `src/app/c/[slug]/pos/page.tsx`), the 022 activation hold ("Before activation verify US7 direct payment and Send then Pay with routing" — `docs/pospay/handoff/05-RESTAURANT.md:28`), the LOCK_ORDER slot-3a reconciliation, and the supervised PG18 races that require Ops sign-off plus owner authorization OD-2 (`034` `T004`/`T007`/`T008`; 034 line 236: "Protect the unmerged 022 activation path first"). If 022-5B lands before the slice-2 PR merges, the only interaction is merge order through the PM — no shared file, and no translation conflict (slice 2 edits `messages/{ar,en}/settings.json`; 5b touches `restaurant.json` and `print.json` only).

Safe to isolate in the slice-2 PR — zero file overlap with that surface:

- All new files: the three platform routes, `delivery-platform-access.ts`, `delivery-platform-settings.ts`, the four test files, `DeliveryPlatformSettings.tsx`, `DeliveryPlatformBranchTable.tsx`.
- Host edits with no 022-5B collision: `src/app/c/[slug]/settings/page.tsx`, `src/app/c/[slug]/accounting/settings/page.tsx`, `src/app/api/accounting/settings/route.ts`, `src/app/api/role-permissions/effective/route.ts`, `src/hooks/useEffectivePermissions.ts`, `src/hooks/usePermission.ts`, `messages/{ar,en}/settings.json`, plus the adjudicated §12 additions — `src/lib/validation/schemas/{accounting,delivery-platforms}.ts` (bounded), `src/lib/branches/scope-coverage.ts` and `messages/{ar,en}/accounting.json` — none of which the 022-5B diff touches.
- Explicitly untouched by slice 2 (so 022-5B can proceed in parallel): `schema.ts`, `drizzle/*`, `restaurant-orders/*` routes, `restaurant-open-orders.ts`, `pos/page.tsx`, `confirm-draft.ts`, `send/route.ts`, `src/lib/pos/delivery-platform.ts` (consumed, not modified — it is `T028`/Slice 3 territory), all `src/lib/pos/offline/*`.
- The single shared touchpoint is `docs/pospay/LOCK_ORDER.md` (T012, 2c publication). Sequence it through the PM against the 022-5B LOCK_ORDER reconciliation; never combine both in one PR. No OD-2 or supervised-PG18 authorization is consumed by slice 2: `T014`–`T017` are PGlite/Jest only; real races (`T027`, `T054`, …) belong to later slices.

## 10. Execution order, rollout and gates

Rollout order (respecting the `tasks.md` dependency graph — US1 needs only the foundational schema and scope helpers, both merged):

1. `T001` — verify this integration head (`b7fbcb6` or the PM's current head at execution time), Q1–Q8, and the boundaries of `019`/`020`/`023` plans (PM-03 from `analyze.md`; 019 is integrated as migration `0185`, 020 as `0187` with slot 2b live, per LOCK_ORDER).
2. `T002`, `T003` (`[P]`) — **done 2026-12-27**: T001/T002 evidence and the consumer inventory are in `plan.md` §18; the stale `0188` labels in `plan.md` are corrected in the same pass; `T003` completed read-only against the locked `next@16.4.6` and `@ui-sdk/react@0.1.0-beta.23` docs (§15).
3. `T003` — `AGENTS.md`, `.agents/skills/ui-sdk/SKILL.md`, `node_modules/next/dist/docs/`, `@ui-sdk/react` docs (`llms.txt`, `core.md`, `rendering.md`) before any UI code; per the project rule, new components come from ui-sdk where available.
4. `T012` — publish slot 2c per §3 before adding business writers.
5. `T014`–`T017` (`[P]`, separate files) — failing tests first, with expected-failure proof; no execution is claimed by this brief.
6. `T018` → `T019`/`T020` → `T021` → `T022` → `T023` — implementation, integrated sequentially where shared routes/hooks are touched.
7. Gates before review (PIPELINE stage 6, all four must pass): `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations`, `npx jest --ci`. Per the G4/CI note, docs-only PRs skip the code jobs while `ci-gate` still runs and must pass; the slice-2 PR is a code PR, so all four apply.
8. Review (delivery-pipeline G4): dual independent cross-family `--read-only` review (default `GPT-6.2 Sol High` + `Gemini 4 Neon High`, both outside the implementer family), optional `@codex review`, max three shared rounds, P0/P1 block. Guards: `clean-code-guard`, `test-guard`, `docs-guard`, `waleed-security-reviewer` lenses per PIPELINE stage 7. Real PostgreSQL 18.7 QA where applicable (no new migration → the migration-validation gate covers `0192` continuity; no supervised race is in scope).
9. **G8**: the one merge-time touchpoint — if opening or merging the slice-2 PR would trigger the active `autoDeploy` production deployment, explicit owner approval (G8) is required first. Otherwise G8 is not triggered by slice 2 (no manual production deployment, no production migration application, no production settings/env changes). Applying `0192` to production remains a future owner-gated (G8) act, recorded here so nobody mistakes a merge for a deployment.

**Reviewed gates (evidence exists at `b7fbcb6`)**: `0192` SQL + snapshot + journal landed and are asserted by the merged migration suite (`delivery-platform-migration.pglite.test.ts`); grant expectations updated (`app-user-grant-expectations.ts`); slice-1 schema/contract suites exist in-tree; the `T029` exception is owner-approved in writing; PR `#504` merged (merge implies its CI and dual review passed under G4 — the merge commit is the record).

**Missing gates (must not be claimed by the slice-2 PR until actually run)**: every slice-2 test file is unwritten; the four stage-6 commands have not run on any slice-2 revision; no `verification.md` exists (not in the `b7fbcb6` tree); `tasks.md` US1 boxes are open; `@codex review` availability unknown; no PG 18.7 run for slice 2. The brief itself claims nothing executed.

## 11. Test manifest (exact, new files only)

| Task | File | Type |
|---|---|---|
| T014 | `src/app/api/__tests__/delivery-platform-settings.pglite.test.ts` | PGlite (two-tenant) |
| T015a | `src/lib/pos/__tests__/delivery-platform-access.test.ts` | Pure Jest |
| T015b | `src/app/api/__tests__/delivery-platform-permissions.pglite.test.ts` | PGlite (two-tenant) |
| T016 | `src/hooks/__tests__/useDeliveryPlatformAccess.test.tsx` | Testing Library |
| T017 | `src/components/restaurant/__tests__/DeliveryPlatformSettings.test.tsx` | Testing Library |

Extensions of existing suites caused by `T019` (effective route/hooks) and `T023` (accounting settings) land inside the T014/T015/T017 files per §8 — no additional files in this slice. Existing suites must keep passing unchanged except where a US1 behavior legitimately extends them (`analyze.md` Constitution III: no weakened existing tests).

## 12. Production manifest (exact)

**New files**
- `src/lib/pos/delivery-platform-access.ts` (T018)
- `src/lib/pos/delivery-platform-settings.ts` (T020)
- `src/app/api/restaurant/delivery-platforms/route.ts` (T021)
- `src/app/api/restaurant/delivery-platforms/[id]/route.ts` (T021)
- `src/app/api/restaurant/delivery-platforms/available/route.ts` (T021)
- `src/components/restaurant/DeliveryPlatformSettings.tsx` (T022)
- `src/components/restaurant/DeliveryPlatformBranchTable.tsx` (T022)

**Modified files**
- `src/app/api/role-permissions/effective/route.ts` (T019)
- `src/hooks/useEffectivePermissions.ts` (T019)
- `src/hooks/usePermission.ts` (T019)
- `src/app/c/[slug]/settings/page.tsx` (T022)
- `src/app/api/accounting/settings/route.ts` (T023)
- `src/app/c/[slug]/accounting/settings/page.tsx` (T023)
- `messages/ar/settings.json`, `messages/en/settings.json` (T022; `messages/{ar,en}/restaurant.json` where shared strings apply, plan §13.6)
- `src/app/api/activity-logs/route.ts` (T023 — the minimum-scope confidentiality extension ratified for R1: server-side projection of `delivery_platform` metadata, withheld from every reader without the fresh commercial reporting authority; plan §5.9 / §12.3. The authority is read only when the page actually contains a `delivery_platform` row, and the answer is `Cache-Control: private, no-store`)
- `src/app/api/document-activity/route.ts` (T023 — the SAME projection for the document-history reader. R1 correction: the earlier note that this reader showed only descriptions was wrong — it selects `metadata` verbatim, and `documentInScope` answers true for a company caller even when the document's branches cannot be read (`document-scope.ts:244`), so a `delivery_platform` row leaked its rates. Fixed identically: metadata withheld per fresh `viewCommercialReports`, read lazily only when the page has a platform row, `Cache-Control: private, no-store`, with every auth/scope/tenant check preserved and the answer failing closed)
- `src/lib/validation/schemas/accounting.ts` (T023 — add `platformClearingAccountId: optionalUuid`; adjudication 1)
- `src/lib/validation/schemas/delivery-platforms.ts` (T021 — bounded: branch-row `expectedRevision` accepted for new-branch inserts only; `parsePlatformCommissionPercent` semantics untouched; adjudication A)
- `src/lib/branches/scope-coverage.ts` (four handler dispositions `F`/`B`/`B`/`B` — §5 item 7; adjudication 3)
- `messages/ar/accounting.json`, `messages/en/accounting.json` (T023 — clearing-account section; adjudication C)
- `docs/pospay/LOCK_ORDER.md` (T012 — planned-2c entry documentation only; no Verified-paths rows before main + PG18 contention tests, per LOCK_ORDER's own rule)

**Never touched in the slice-2 PR**: `schema.ts`, `drizzle/*`, `src/lib/pos/delivery-platform.ts`, any `restaurant-orders/*` route, `src/lib/pos/offline/*`, every `src/lib/validation/schemas/*` file beyond the two bounded files above (Slice 1 landed the rest; slice 2 consumes it), `src/lib/navigation/company-only.ts` and `company-only-ratchet.test.ts` (unneeded under the `F`/`B`/`B`/`B` dispositions), shared checkout, sales/route surfaces. No migration allocation, no DB schema tasks.

## 13. Owner decisions — status against Q1–Q8

Q1–Q8 are all answered (Option 1 each, dated 2026-12-19, `spec.md` Clarifications) and `analyze.md` §13.1 records: "No additional owner decision is required to establish the Phase 1 business model." Slice 2 introduces no behavior outside those answers. Accordingly:

- **Required owner decisions for slice 2: none — including setup.** Setup write targets and sequencing are engineering/PM resolutions recorded in §3 and `plan.md` §18; 022-5B is pending and unrelated, with no rebase dependency (§9). No G8 act, no OD-2 supervised race, no hold lift and no business-model change is inside the slice-2 PR; the only G8 touchpoint is the merge-time `autoDeploy` check (§10 item 9, §15).
- Only a change to a Q1–Q8 answer or to the AC-003 denial boundary would create a new owner decision; nothing in slice 2 proposes one.
- Exclusions reaffirmed (stay out unless a later station explicitly introduces them, `analyze.md` §13.1): live platform APIs, remote refund initiation, payout reconciliation, restaurant-collected COD, offline platform trading.

## 14. Rollback and recovery plan

- Slice 2 is additive-only application code plus docs: rollback = revert the slice-2 PR; no data migration, no backfill, no destructive cleanup anywhere in the slice (Constitution IV preserved — `0192` untouched).
- Feature exposure is gated by data, not flags: with no configured platform rows the cashier surface is unchanged (AC-001 — direct delivery stays available with no extra mandatory selection), so a reverted PR leaves no orphan state. No settings row written by slice 2 requires cleanup beyond the rows themselves.
- Failure containment rules for the slice: any refusal leaves the previously committed state intact (spec: no partial audit, no partial configuration); audit and configuration commit atomically; `503` fails closed rather than open; stale-revision writers never overwrite accepted values; deactivation keeps open orders recoverable (AC-007).
- If `0192` ever needs production attention, that is a G8 owner-gated operation with backup/staging/recovery procedures preserved under the delivery pipeline — outside slice 2.

## 15. Setup status, gates and unresolved plan risks (2026-12-27)

| Item | State |
|---|---|
| T001 | Done — evidence in `plan.md` §18.1. |
| T002 | Done — consumer inventory in `plan.md` §18.2 (write target: `plan.md`, per `tasks.md`). |
| T003 | Done — read-only against the locked dependencies in the QA checkout `T3-CODE-a80e6746-f594e00e418721a7` (nothing installed, touched or run there): `next@16.4.6/dist/docs/01-app/01-getting-started/15-route-handlers.md` and `@ui-sdk/react@0.1.0-beta.23/docs/llms.txt` + `components/number-input.md`, versions verified from `package.json` (`@ui-sdk/core` also `0.1.0-beta.23`). Remaining component pages are named implementation-time reads in `plan.md` §18.3. |
| Gates | None executed. Gates run when the lead schedules an installed tree; no install was mandated for this task. Outstanding for the slice-2 PR: the four stage-6 commands, dual independent cross-family `--read-only` review, and PG 18.7 QA where applicable. |
| `0192` live | Per PM. |
| Merge-time G8 check | If the slice-2 PR would trigger the active `autoDeploy` production deployment, obtain explicit owner approval (G8) before merge. |

### Unresolved plan risks (slice-2 lens)

| ID | Risk | Required treatment |
|---|---|---|
| UR-1 | `NumberInput` commit parses, clamps, snaps to step and formats (`number-input.md`, 0.1.0-beta.23): a `100.01` or `1.001` percent entry could be silently coerced client-side before the server sees it. | **Closed 2026-12-27 (adjudication 6)**: the rate field uses `@ui-sdk/react/input` (`type="text"`, `inputMode="decimal"`, `dir="ltr"`) inside `Field` — never `NumberInput`; raw text is preserved to the server and validated by `parsePlatformCommissionPercent`, and `T017` fixtures prove no clamped value is ever sent (§8). |
| UR-2 | `T029` hold (binding): whole-row order spreads would carry `platformCommissionBps` and other commercial fields until Slice 3 strips them. | Slice 2 adopts `createPlatformAwareRestaurantOrderSchema` nowhere; live routes keep `createRestaurantOrderSchema`. Restate as a PR review criterion. |
| UR-3 | 022-5B pending; its later LOCK_ORDER slot-3a reconciliation may reword neighboring entries. | Keep the `T012` 2c edit self-contained (§3 item 7); no dependency on 5b content, no rebase. |
| UR-4 | ui-sdk `0.1.0-beta.23` is a beta. | Pin the exact version; use the stable component set (`field`, `select`, `input`, `switch`, `dialog`, `table`); re-read component pages at implementation. |
| UR-5 | Next 16.4.6 defaults (confirmed from its docs): route handlers uncached by default; `route.ts` cannot coexist with `page.js` at one segment. | Platform routes stay dynamic (request headers + DB) with no caching opt-in and no `dynamic = 'force-static'`; hosts `src/app/c/[slug]/settings/page.tsx` and the accounting settings page stay pages with no sibling `route.ts`. |

**Adjudication outcome (2026-12-27).** All six confirmed stage-1 items and the three additional gaps (A, B, C) are resolved in this revision: §3 item 5 (slot-12 via `activity_logs`/`logActivityTx` only; `lockTenantUsageForGL` before `chart_of_accounts FOR SHARE` on change), §3 item 7 (no Verified-paths rows before main + PG18 contention tests), §4 (fresh owner identity), §5 items 1–7 (strictBody + `abortPlatformValidation`, branch verification, AC-081 parent bump, branch-row add-vs-stale contract, `T023` control set, page/card gating, `F`/`B`/`B`/`B` dispositions), §6/§8 (`/available` confidentiality at API level, exact fixtures), §12 (manifest + five added files), UR-1 closed. **Unresolved critical item: none.** Remaining binding implementation conditions are exactly the adjudicated contracts above; holds intact — `GUARD_034` closed (its five test files intact on main `8ae43a3eb`) and `T029` binding (no `createPlatformAwareRestaurantOrderSchema` adoption anywhere in slice 2). Activation stays out of slice 2: owner configuration and cashier discovery only, per the Phase 3 checkpoint.

**R1 activation dependency — #538 (2026-12-27, PM-registered).** Before the station activation turns `settle` and post-send `cancelSubmitted` live, **#538** must land: a minimal additive helper in `require-fresh-permission.ts` that reuses the existing `readSnapshot` + `decide` once for several permissions, so the entry decision of those actions and their `createSales` / `manageRestaurantOrders` checks share ONE snapshot. Until then the fresh engine calls `requireFreshPermission` per permission (documented READ-COMMITTED inconsistency between the two calls of one request); the routes, the capability API and this slice keep their fail-closed behavior either way. The proposal was left for the separate PM decision and #538 is the tracking ticket for it.
