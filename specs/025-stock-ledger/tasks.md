# Tasks: Stock Ledger with Running Balance

**Feature**: 025-stock-ledger  
**Station**: 6.2 — Inventory  
**Tier**: Heavy  
**Branch**: `inv/6.2-ledger-spec`  
**Input**: `specs/025-stock-ledger/spec.md`, `specs/025-stock-ledger/plan.md`  
**Dependency**: Station 6.1 — `specs/018-units-of-measure/spec.md`  
**Migration**: `drizzle/NNNN_stock_ledger.sql`  
**Status**: Q7 option B resolves I02. Critique corrections await T001 re-review and 6.1 alignment.

## Execution rules

- All five user stories have priority P1. Their execution order follows the technical dependencies in the implementation plan.
- `[P]` identifies tasks that can run concurrently after their stated prerequisites, with separate file ownership.
- Write and run each applicable regression test before implementing its corresponding change. Demonstrate the existing defect or missing behaviour, then make the test pass.
- Keep implementation and test authorship separate under `docs/pospay/PIPELINE.md`.
- Use real PGlite persistence with `/** @jest-environment node */` for database-backed tests.
- Use independent connections to isolated local PostgreSQL 18 only for genuine concurrency races.
- Assert exact decimal quantities, monetary amounts, movement counts, posting positions, HTTP statuses, stable codes and rollback effects from `spec.md`.
- Each mapped FR includes every numbered acceptance check under that FR. Each mapped writer includes its complete acceptance example.
- Preserve existing branch `reason` values and structured import issue codes.
- Use explicit tenant predicates and the existing tenant transaction context throughout.
- Keep all application ledger writes inside the shared posting contract, subject to the documented exceptions.
- Replace `NNNN` only with the contiguous migration number assigned by the PM after 6.1 integration.
- Never edit applied migrations or execute migrations against shared or production databases.
- Implementers do not commit or push. The lead owns commits and gates. The PM owns migration numbering and merge coordination.

## Final owner decisions

| Decision | Required implementation |
|---|---|
| Historical balances | Preserve all historical movements with unavailable balances. Establish one cutover opening from each actual warehouse-stock quantity. |
| Insufficient stock | Refuse unauthorized insufficient decrements. Apply the full quantity when existing applicable server-verified authority permits negative stock. Never clamp. |
| Purchase deletion | Preserve existing eligibility, compensate outstanding received quantities and retain immutable invoice ID and number evidence. |
| Q7 — Stock rounding (B) | From 6.2, post each non-zero movement difference to Stock rounding differences. Keep the original invoice exact. |

## Phase 1 — Setup

**Purpose**: Confirm the integrated design and establish implementation boundaries.

- [ ] T001 Complete the independent heavy plan critique against `specs/025-stock-ledger/plan.md`, FR-080–FR-082 and `.specify/memory/constitution.md`. Verify Q7 and the 6.1 boundary. Resolve material findings and repeat `/speckit-analyze` if the design changes before T002. Keep open for independent re-review of F01–F18 and confirmation that 018 §3.7 and `025-AC-4` match FR-081. Require one `5910 Stock rounding differences` system leaf, `defaultStockRoundingDifferencesAccountId`, composite tenant FK, additive backfill and `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE`. No substitution or posting in 6.1.
- [ ] T002 After T001, integrate the accepted station 6.1 implementation and confirm the base-unit, exact conversion, document snapshot and normalized sale-line contracts against `specs/018-units-of-measure/spec.md`, `src/lib/db/schema.ts` and `src/app/api/sales/route.ts`. Verify actual migrated `purchase_items` PO, receipt and original-line IDs, `stock_posted`, scoped FKs, accepted quantity/value allocations, idempotency, deletion dependencies and exact weighted basis against 018. Record gaps and coordinate missing 018 prerequisites before consumers. Never infer persisted fields from W13's insert object.
- [ ] T003 Refresh the runtime writer inventory in `specs/025-stock-ledger/plan.md` against the integrated head. Search direct, aliased, indirect and raw SQL stock mutations, imports, replacements, deletes and movement writes. Record each additional writer, exact path and assigned regression test. For each decrement record the existing applicable server authority and its scope or explicitly record none. Verify W06 POS profile binding independently of W14–W16. Record each valuation basis, stage 13 plan, replay key and movement-to-voucher link, including writers with no ordinary GL posting. Include all W05 transitions, both `partReservationIssue` callers, reservation writers, independent parsers, whole-row stock responses, alternate audit consumers and both privileged erasure paths.
- [ ] T004 Confirm the PM-assigned migration number against `drizzle/meta/_journal.json`. Record the coordinated implementation boundaries, writer ownership and required lock-order corrections in `specs/025-stock-ledger/plan.md` and check them against `docs/pospay/LOCK_ORDER.md`.

**Checkpoint**: Integrated conversion contract, complete writer inventory, migration assignment and implementation boundaries confirmed.

## Phase 2 — Foundational testing infrastructure

**Purpose**: Establish the shared acceptance fixtures and regression controls before changing production behaviour.

- [ ] T005 Create reusable isolated fixtures in `src/lib/inventory/testing/stock-ledger-fixtures.ts` for two tenants, multiple branches and warehouses, tracked items, services, reservations, serials, 6.1 units, actors, documents, money snapshots, historical data, controlled corruption and transaction failure injection. Include two scoped charts, open fiscal years, independent account overrides and the `10.000 KWD` carton fixture.
- [ ] T006 [P] Create `src/app/api/__tests__/stock-ledger-writers.pglite.test.ts` with a parameterized W01–W20 acceptance matrix and every additional T003 writer. Compare exact stock and movement effects, legitimate exceptions, business amounts and the absence of unmatched changes as small as `0.001`. Assert FR-080 classification, signed D and zero or one balanced voucher per movement. Include zero openings, reservations, unposted lines and legacy operations.
- [ ] T007 [P] Create `src/app/api/__tests__/stock-ledger-refusals.pglite.test.ts` covering all 45 normative HTTP refusal rows in `specs/025-stock-ledger/spec.md`. Exercise applicable real handlers, verify status and machine-readable field, and compare complete before/after business snapshots. Use database-only assertions where the specification requires them.
- [ ] T008 [P] Create `src/app/api/__tests__/stock-ledger-money.pglite.test.ts` covering server totals, `1.500 × 2.500 = 3.750 KWD`, rejection of `3.749`, `0.125 × 1.004 = 0.126 KWD`, currency minor units, auto-post on/off, cash, receivables, supplier reversals, GL failures and exact source amounts.
  - Create `src/app/api/__tests__/stock-ledger-rounding.pglite.test.ts` for every FR-080 and FR-082 assertion. First reproduce the missing `0.008 KWD` pair for `24.000 × 0.417 = 10.008` against `10.000 KWD`. Check debit, credit, movement ID, original invoice and supplier amounts, both auto-post modes, `400 UOM_TOTAL_MISMATCH`, opposite `0.001` differences without netting, zero, half-up boundaries, all GCC minor units and unchanged quantity. Exercise issues, signed counts, carried transfers and loss at the contract boundary. Test missing required cost versus known zero and cumulative shares for both signs down to a single fils. Re-run real writer cases as adapters land. Run FR-080.7–8 through real purchase, sale and return routes. Reproduce double counting if stored-rate COGS receives an extra residual. Assert per-voucher amounts and final Inventory/COGS/rounding balances for full, 1+23, return, retry and changed basis.
  - In `src/app/api/__tests__/stock-ledger-rounding-accounts.pglite.test.ts` exercise FR-081 across all chart templates, both seed paths, reruns, preserved custom settings, explicit null refusal with valid 5910 and 5900, collisions, unavailable inventory, invalid explicit and foreign mappings, no substitution of `5900`, `5500` or COGS, conflicting edits from each direction, null versus omission, validated overrides, SAR/AED currency and setup retries, zero bypass and protected inputs. Test settings permission, `400 VALIDATION_FAILED` on an invalid save, and atomic `409 STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` at posting. Where a tenant-safe foreign key precludes storing the invalid mapping, prove the constraint with SQLSTATE `23503` and exercise the real account resolver inside a tenant transaction with the foreign candidate. Compare both tenants before and after.
- [ ] T009 [P] Create `src/lib/inventory/__tests__/stock-ledger-writer-guard.test.ts` to detect unauthorized runtime mutations of `current_stock`, ledger positions and movement rows, including aliases and raw SQL. Allow only documented migration, fixture, initialization, reservation, metadata and privileged-erasure boundaries.
- [ ] T010 [P] Create `e2e/tests/stock-ledger.spec.ts` covering existing movement screens, reporting, stale-count resolution and audit results in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, including loading, empty, refusal, negative, deleted-reference and unavailable states. Include the accounting settings selector and translated refusal states.

**Checkpoint**: Shared fixtures and acceptance suites exist. Confirm meaningful failing cases against the existing implementation. Cross-story suites remain active throughout implementation.

## Phase 3 — User Story 5: Preserve existing inventory history (P1)

**Goal**: Establish the authoritative cutover boundary without changing historical evidence, physical quantities or existing financial balances or vouchers.

**Independent test**: Migrate positive, fractional, zero, negative, missing-history, ambiguous and null-warehouse fixtures. Repeat the data operation after subsequent postings and verify complete preservation.

### Tests first

- [ ] T011 [P] [US5] Create `src/lib/inventory/__tests__/stock-ledger-migration.pglite.test.ts` covering FR-036–FR-044, FR-046 and FR-047. Verify historical business fields by ID, exact opening quantities, origin, branch and unit, reruns after sales, later implicit-zero keys, invalid relationships, journal order and full rollback after a later migration failure. Include FR-044 as the no-history fixture under FR-036. Verify one opening of `8.000` and the subsequent sale balance `6.750` after writer integration. Include Q7 account backfill, collision and rerun controls. Assert no historic GL change or new opening voucher. Apply the actual cumulative journal including 0073, 0130, 0138, 0179, integrated 018 and the new migration. Exercise SAR/AED, populated custom mappings, previously posted entries, duplicate numbers, ambiguous parents and both T015 erasure paths on that schema.
- [ ] T012 [P] [US5] Create `src/lib/inventory/__tests__/stock-ledger-access.pglite.test.ts` applying the broad-grant behaviour from `drizzle/0073_rls_app_role.sql`. Verify effective inherited grants, forced RLS, scoped SELECT/INSERT, two-tenant isolation and SQLSTATE `42501` for forbidden movement and evidence mutations. Attempt `UPDATE`, `DELETE` and `TRUNCATE` in separate transactions. Verify unchanged rows after each rollback. T064 verifies the GET response after T073. No mutation route is required. Use T011's cumulative grants. After committing a valid pair, independently attempt amount, account, voucher ID, type changes in both directions, deletion and truncate as `app_user`. Expect `42501`, unchanged legs and unaffected permitted ordinary GL operations.
- [ ] T013 [P] [US5] Create `src/lib/inventory/__tests__/stock-ledger-integrity.pglite.test.ts` covering malformed authoritative rows, invalid signs, arithmetic, duplicate positions/openings, unauthorized legacy or cutover classifications, unpaired stock changes, initial non-zero inserts and history replacement. Assert applicable SQLSTATEs `23502`, `23514`, `23505` and `42501`. Isolate duplicate ordinary position and repeated valid opening (`23505` each) with fresh IDs and posting keys. Separately try a fresh next position with wrong arithmetic (`23514`). Verify rollback after each case. Attempt missing, wrong-side, orphan and excess rounding legs (`23514` at commit) and a duplicate account leg (`23505`). Verify tenant composite source FKs (`23503`), one physical owner, allocated quantity agreement and rejected duplicate invoice/receipt ownership.
- [ ] T014 [P] [US5] Create `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` with the isolated `TEST_PG_URL` harness, independent connections and deterministic barriers. Race migration against a `2.000` receipt from `10.000`, proving both permitted boundaries finish at `12.000` with one receipt effect.
- [ ] T015 [P] [US5] Create `src/app/api/__tests__/stock-ledger-deletion.pglite.test.ts` covering W19, W20, ordinary item and warehouse deletion at zero stock, permitted deactivation, denied ordinary erasure, authorized tenant erasure and preservation of the second tenant's ledger and deletion references. Extend `src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts` and `src/app/api/__tests__/account-companies-delete.pglite.test.ts` with the complete receipt-to-voucher and reversal graph, summaries, second tenant and injected rollback.

### Implementation

- [ ] T016 [US5] Extend `src/lib/db/schema.ts` with `warehouse_stock.ledger_position`, the planned movement metadata, `stock_take_items.expected_ledger_position` and `stock_purchase_deletion_refs`. Reuse integrated 6.1 fields and model tenant-safe relationships, checks and indexes. Include receipt identity, scoped receipt-line links and `purchase_receipt_items.posted_base_quantity` with explicit zero for unposted lines and null for unknown historical evidence. Model the Q7 fields in plan §2 and §7, `accountingSettings.defaultStockRoundingDifferencesAccountId` and the composite tenant chart FK. Include plan §2 source snapshots, §5 outgoing evidence, §7 basis version and allocation cursor, and §8 `stock_audit_runs`. Verify live FK retention on deletion, including tenant-scoped snapshots for cost-history and dependent return references where needed.
  - Add system `5910` under `5000` and its `SYSTEM_ACCOUNT_DEFAULTS` entry in `src/lib/accounting/default-coa.ts`. Wire `src/lib/setup/create-seed-data.ts` and `src/app/api/accounting/setup/route.ts`. Validate and persist dedicated tenant accounts in `src/lib/validation/schemas/accounting.ts` and `src/app/api/accounting/settings/route.ts`. Remove retry deletes, scope all reads and writes, pass company currency and validate overrides. Merge effective settings, preserve explicit nulls in `preserveNullFields` and reject conflicts from any affected setting.
  - Extend `src/app/c/[slug]/accounting/settings/page.tsx` and `messages/{ar,en}/accounting.json` with the scoped selector under UI prerequisites.
- [ ] T017 [US5] Implement the exclusive cutover and backfill in `drizzle/NNNN_stock_ledger.sql`. Validate relationships, preserve historical business fields, classify legacy rows, identify uninitialized stock keys, create exactly one signed `opening_balance` per existing key and finalize migrated positions at 1 and new positions at 0. Add scale-three valuation evidence, nullable settings mapping and idempotent tenant-by-tenant chart backfill per plan §7. Preserve collisions, custom mappings and legacy amounts. Implement T016 lineage, cursor and scoped audit summary DDL. Use `default_stock_rounding_differences_account_id` and its composite tenant FK. No destructive setup or historical vouchers.
- [ ] T018 [US5] Add authoritative position, opening and posting-identity uniqueness, source and reversal indexes, completeness checks, arithmetic insertion validation and deferred stock-to-movement pairing in `drizzle/NNNN_stock_ledger.sql`. Preserve multiple legitimate transitions in one transaction. Use immediate unique indexes before `AFTER INSERT` arithmetic validation. Enforce the tenant-safe receipt line relationship, one W12 incoming movement per posted line and agreement with the recorded base quantity. Enforce FR-080–FR-082 snapshot checks, deferred tenant account references, unique `stock_rounding` legs and deferred movement-to-GL pairing on both insert paths. Enforce T013 source and ownership constraints.
- [ ] T019 [US5] Enforce forced RLS, effective append-only privileges, mutation-denial triggers and protected erasure semantics in `drizzle/NNNN_stock_ledger.sql`. Reject application-created legacy or cutover exceptions and fail validation when forbidden effective grants remain. Protect OLD and NEW `stock_rounding` legs as in T012, restrict truncate and include audit summaries in forced RLS.
- [ ] T020 [US5] Register `drizzle/NNNN_stock_ledger.sql` in `drizzle/meta/_journal.json` with the contiguous PM-assigned number and strictly newer `when`. Keep the migration compatible with the existing enclosing startup transaction.
- [ ] T021 [P] [US5] Implement W19 and item deletion integrity in `src/app/api/warehouses/[id]/route.ts` and `src/app/api/items/[id]/route.ts`. Return `409 RESOURCE_HAS_HISTORY` when deletion would invalidate retained identities and preserve permitted deactivation.
- [ ] T022 [P] [US5] Integrate W20 in `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`. Replace premature receipt cleanup with plan W20 ordering. Delete scoped summaries, dependent evidence and GL before movements, then dependent invoice lines before receipt and PO lines, settings before accounts. Preserve privileged boundaries. Pass T015 on both paths.

**Checkpoint**: Migration, privilege, integrity and deletion fixtures pass. Revalidate post-cutover application scenarios after the shared posting contract is available.

**Activation restriction**: Keep the enforcing migration coordinated with the complete compatible writer set.

## Phase 4 — User Story 2: Trust stock during simultaneous transactions (P1)

**Goal**: Establish exact, serialized, transaction-bound posting and prevent stale counts, duplicate effects and partial commits.

**Independent test**: Exercise competing sales, first receipts, locked availability, stale counts, repeated lines, replay and forced failures using real persistence.

### Tests first

- [ ] T023 [P] [US2] Create `src/lib/inventory/__tests__/stock-ledger-posting.pglite.test.ts` covering stored balances, canonical signs, signed corrections, implicit zero, equal timestamps, sequential positions, repeated effects, no-op changes, missing keys, undeclared keys and `409 STOCK_LEDGER_INCONSISTENT`.
- [ ] T024 [P] [US2] Create `src/lib/inventory/__tests__/stock-ledger-quantity.pglite.test.ts` covering exact thousandths, ten `0.100` deductions, positive magnitudes, quantity and variance overflow, `1.0001`, converted `0.0005`, missing conversions, two boxes of six, immutable unit snapshots and independence from currency rounding. Verify FR-012.3 and .6 error precedence and all five grouping boundaries including opposite signs, yield/waste and distinct returnable lines.
- [ ] T025 [P] [US2] Create `src/app/api/__tests__/stock-ledger-scope.pglite.test.ts` covering independent tenant/warehouse/item balances, foreign body references, inaccessible IDs, actor and cost-centre validation, explicit branch refusals, contradictory branch stamps and unchanged data in both tenants.
- [ ] T026 [P] [US2] Create `src/app/api/__tests__/stock-ledger-negative.pglite.test.ts` from the T003 operation matrix. Test refusal for every unauthorised decrement, including a POS profile on a purchase. Exercise `2.000` to `-3.000` only with a verified applicable source. Test already-negative stock, client flags, unrelated profiles, outages, reservations, holds and serial validation. Exercise FR-077.8 through early and locked checks with concurrent changes, serial and non-serial lines, orders, transfers, split shares and application reservations.
- [ ] T027 [P] [US2] Create `src/app/api/__tests__/stock-ledger-replay.pglite.test.ts` covering repeated sale lines `1.250` and `2.750`, distinct movement identities, balances `8.750` and `6.000`, identical replay, changed-content conflict and invalid repeated transitions. Cover FR-082.3 at the shared helper with a stable receipt posting key and assert one voucher. Check HTTP conflict on an existing replay-capable handler.
- [ ] T028 [P] [US2] Create `src/app/api/__tests__/stock-ledger-rollback.pglite.test.ts` covering failed stock persistence, failed movement insertion, required GL failure, transaction abort, authoritative position collision and exhausted `40P01`, `40001` and `55P03` handling. Verify complete financial and physical rollback. Inject second-leg failure and reversal failure. Compare document, stock, position, movement, account balances and both GL legs, then retry.
- [ ] T029 [P] [US2] Create `src/app/api/__tests__/stock-ledger-counts.pglite.test.ts` covering W04, shortages, surpluses, unchanged counts, untrusted pre-cutover references, intervening sale, sale followed by return restoring the same quantity, explicit recount and resolved signed variance.
- [ ] T030 [US2] Extend `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` with ordinary competing sales, POS sales with proven authority (otherwise assert refusal as in US2.2), held receipt versus sale, locked depletion versus sale and sale versus stock take. Verify actual waits, accepted totals, continuous positions and stale refusals.
- [ ] T031 [US2] Extend `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` with both first-receipt fixtures, opposite item and warehouse orders, mixed missing/existing keys, tracked insertion ordering, unrelated-tenant progress, stock before GL, competing GL refusal and real lock timeout. Assert successful races never produce `40P01`. Race two identical `10.000 KWD` receipt postings under the same key. Verify stage 11, 12 and 13 waits with barriers, one `24.000` movement, one `0.008 KWD` pair and one supplier effect. Prove the full declared fiscal/account set and one handle for multiple vouchers. Race fiscal-year edit and period closing against posting in both orders. Repeat with W05 loss and transfer after T059.

### Implementation

- [ ] T032 [P] [US2] Implement `src/lib/inventory/stock-quantity.ts` using exact integer thousandths and integrated 6.1 conversion utilities. Validate range, divisibility, magnitude and precision before persistence and preserve immutable base-unit snapshots. Keep eligible 018 ingredient intermediates exact until FR-019 grouping. Preserve `400 UOM_QTY_NOT_REPRESENTABLE` before direct ledger precision checks.
- [ ] T033 [P] [US2] Implement `src/lib/inventory/stock-errors.ts` and extend `src/lib/errors/catalogue.ts` and `src/lib/errors/message-keys.ts` with the stable refusal contract, preserving existing compatible codes, branch reasons, import issues and retry semantics. Distinguish 6.1 `UOM_TOTAL_MISMATCH` from `TOTAL_MISMATCH`. Map missing accounts, missing valuation evidence and unexpected GL failures per plan.
- [ ] T034 [US2] Integrate protected-field detection with `src/lib/validation/helpers.ts`, `src/lib/validation/schemas/stock.ts`, `src/lib/validation/schemas/items.ts`, `src/lib/validation/schemas/sales.ts` and `src/lib/validation/schemas/purchases.ts`. Detect ledger fields before schema stripping and preserve exact quantity inputs through validation. Protect every stock valuation and account field. Keep the authorised accounting settings schema separate. Inspect raw nested and null keys in `src/app/api/layaways/[id]/complete/route.ts` before stripping or catch-and-ignore and in all T070–T071 parsers before mapping. Reuse the guard at each independent boundary.
- [ ] T035 [US2] Implement `src/lib/inventory/stock-locks.ts`. Collect the complete key set, lock sorted items, acquire deduplicated transaction advisory keys in deterministic actual-key order, lock existing stock `FOR UPDATE` by item then warehouse, and initialize missing keys at zero only after the complete lock pass. Include 018 vocabulary, mappings and serial suborder, all W05 reservation and physical transitions and terminal/checkout `partReservationIssue` validation. No per-line lock discovery.
- [ ] T036 [US2] Implement `prepareStockPosting` in `src/lib/inventory/stock-posting.ts` using the caller's tenant transaction. Resolve scoped references, tracking, unit conversion, entitlement, reservations, serial context, aggregate demand, replay identities and consistency against the latest authoritative movement. Use the T003 operation matrix. Reject insufficient stock by default and never propagate POS authority to purchases. Resolve the scoped eligible line basis and original movement allocations under lock. Check replay before recalculating amounts.
- [ ] T037 [US2] Implement `postStockMovement` in `src/lib/inventory/stock-posting.ts` and extend `stockMovementInsert` in `src/lib/branches/inserts.ts`. Compute exact signed effects from locked state, validate availability, advance stock and position atomically, append immutable branch-stamped evidence and update prepared state for subsequent lines.
  - Implement `src/lib/inventory/stock-rounding.ts` using the plan's bigint formulas, carried transfer basis, cumulative partial compensation, exhaustion and original-account rules. Persist the immutable valuation snapshot alongside each movement. Return the non-zero posting instructions. Persist exact 018 basis changes, cumulative issue allocation and compensation releases under the item lock. Supply A to ordinary costing once.
  - Implement `src/lib/accounting/stock-rounding.ts` with explicit scoped settings, no fallback, locked expectations, `planGLPosting`, `planGLReversals` and `createGLEntries` from `src/lib/accounting/gl.ts`. Plan all source and stock vouchers together after the full stock and storage pass. Post one independent `stock_rounding` pair per non-zero movement ID even without document auto-post. Propagate all failures. Never reverse this pair through generic document reversal.
  - Refactor affected `src/lib/accounting/auto-post.ts` helpers and `src/lib/sales/sale-finalisation.ts` to prepare immutable inputs for sale, tender, refund, purchase, stock adjustment, transfer, WIP and reversal vouchers. Resolve every account and fiscal year up front, reuse one transaction handle and reject undeclared additions. Extend `GLAccountRow` and locked projections in `src/lib/accounting/gl.ts` with number, parent, currency and system identity. Validate FR-081 and saved accounts before writing. Take scoped `FOR UPDATE` on direct fiscal changes in `src/app/api/accounting/fiscal-years/[id]/route.ts` and verify `src/app/api/accounting/period-closing/[id]/submit/route.ts`.
  - Every physical adapter in T038, T040, T049–T060 and T067–T071 must supply FR-080 inputs and finalise T037 before commit. Assert zero for openings and no instructions on non-physical paths. Run T008 against each integrated adapter.
- [ ] T038 [US2] Integrate W06 and sale preparation in `src/app/api/sales/route.ts` and `src/lib/sales/sale-finalisation.ts`. Preserve 6.1 normalized quantities, repeated-line identity, replay, source fields and money. Gather all sale and ingredient keys before tracked inserts and propagate required posting failures. Replace both shortage gates with FR-077 aggregate checks using `src/lib/sales/stock-reservations.ts`. Preserve source and ownership IDs, subtract materialised and distinct application reservations once and refresh under lock. Resolve the register exception before refusing. Feed `saleLineCost` from A into both sale voucher paths, preserving existing split and return shares.
- [ ] T039 [P] [US2] Capture expected quantity and position together in `src/app/api/stock-takes/route.ts`. Implement explicit refresh and recount handling in `src/app/api/stock-takes/[id]/items/route.ts` and expose authorized reference state in `src/app/api/stock-takes/[id]/route.ts`.
- [ ] T040 [US2] Implement W04 in `src/app/api/stock-takes/[id]/complete/route.ts`. Compare captured positions against all locked keys before posting, refuse stale or unreliable references with `409 STALE_STOCK_COUNT`, and calculate signed resolved variances with existing accounting effects.
- [ ] T041 [US2] Implement translated stale-count resolution and explicit recount controls in `src/app/c/[slug]/stock-takes/[id]/page.tsx`, `messages/ar/inventory.json` and `messages/en/inventory.json` using the required ui-sdk and responsive procedures.

**Checkpoint**: Shared posting, exact quantities, sales, replay and count tests pass. Re-run writer-specific race cases as their corresponding adapters become available.

## Phase 5 — User Story 3: Explain transfers, returns and reversals (P1)

**Goal**: Preserve every physical document effect, compensation and durable source reference across the affected workflows.

**Independent test**: Complete transfers with and without loss, customer and supplier returns, sale void, purchase deletion, work-order cancellation and reservation fulfilment. Verify original evidence remains unchanged.

### Tests first

- [ ] T042 [P] [US3] Create `src/app/api/__tests__/stock-ledger-transfers.pglite.test.ts` covering W05, approval, release, shipment, full receipt, short receipt, ordered loss, equal timestamps, serial shortfalls, branch stamping, in-transit cancellation, insufficient reversal stock and completed reverse transfers. Assert both transfer pairs, signed loss, in-transit compensation and no reservation GL under FR-080.5. Check conditional shipment claim, all reservation transitions and a single-handle multi-loss receipt including normal transfer, Q7 and rollback.
- [ ] T043 [P] [US3] Create `src/app/api/__tests__/stock-ledger-purchases.pglite.test.ts` covering W12–W16, exact base conversion, receipt, optional PO invoice updates, already-received quantities, receipt cancellation, purchase submission/cancellation and supplier returns with existing accounting effects. Run the shared PO-line fixture A/B/C in the writer inventory. Verify receipt and line IDs, zero posted for B, cancellation balances `11.000` then `8.000`, exact reversal links, repeat protection, W13 independence and atomic refusal for ambiguous legacy evidence. Assert the carton receipt posts once across W12/W13, in separate fixtures W14 reverses it and W16 returns `1.000` then `23.000` reversing zero then `0.008 KWD`. Run FR-011.5–6 with repeated SKU PO lines, mixed owners, malformed and excess claims, explicit duplicate refusal, billing-only cancellation and simultaneous receipt. Cancel dependent billing before W14 in its fixture.
- [ ] T044 [P] [US3] Create `src/app/api/__tests__/stock-ledger-purchase-deletion.pglite.test.ts` covering all twelve FR-061 checks including partial W16 return, its deletion or cancellation, restored allowance and subsequent original deletion, repeated deletion, multiple receipts, previous compensation, partial receipt of `6.000` against `10.000`, unresolved historical evidence, retained `P1` and `PUR-0001`, supplier reversal once and failures during evidence insertion. Check FR-061.8 with an enabled POS profile and expect `400 INSUFFICIENT_STOCK` at baseline. Require T003 proof before any purchase-specific negative success. Include one `10.000` receipt compensated in two parts (`4.000` and `6.000`) with both associations retained for T064. Include Q7 full reversal against the original accounts after remapping, and verify both pairs survive invoice deletion.
- [ ] T045 [P] [US3] Create `src/app/api/__tests__/stock-ledger-sale-reversals.pglite.test.ts` covering W06–W08, partial customer returns, sale voids, immutable originals, actor and cost-centre linkage, repeated void, recipe consumption across split payments and reservation-only serial sharing. Verify linked issue rounding unwinds only once through partial return and void. Test FR-012.6 in recipe issuance. Exercise both `partReservationIssue` callers on repeated serial keys. Recheck FR-080.7–8 using T008 fixtures.
- [ ] T046 [P] [US3] Create `src/app/api/__tests__/stock-ledger-orders.pglite.test.ts` covering W09–W11, layaway completion, reservation creation/release, owned-reservation fulfilment and exactly one physical deduction without duplicate financial effects. Verify W10 preserves physical quantities, positions and movement counts during both reserve and release. Confirm while editing warehouse and lines together. Verify only the final composition reserves. Fail the last line and compare all original data. Reject protected null and nested fields in the independent layaway parser.
- [ ] T047 [P] [US3] Create `src/app/api/__tests__/stock-ledger-work-orders.pglite.test.ts` covering W17–W18, actual invoiced parts, single compensation, unchanged unrelated stock and the existing `8.000 KWD` reversal exactly once.
- [ ] T048 [US3] Extend `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` with opposing transfers ending at A `19.000` and B `11.000`, purchase deletion versus sale, PO invoicing versus sale and receipt cancellation contention. Verify serialized outcomes, complete rollback and absence of successful-path deadlocks.

  - Race W10 orders X/Y and Y/X through reserve, then release. Use independent connections and barriers to observe waits on the same first sorted key. Verify `4.000` then `0.000` reserved per item, physical `10.000`, unchanged positions and zero movements.
  - For W12 use a two-line GRN. Block the GRN counter and verify another connection can acquire the affected item, advisory and stock locks. Separately block the last sorted stock row. Verify the receipt holds the counter and preceding stock locks while a probe can still lock `tenant_usage`. In a third run block `tenant_usage` and verify the receipt holds the counter and both stock rows when it waits. Confirm actual waits, release blockers, and verify exactly one movement per posted line, no duplicate GRN and no `40P01`.
  - Race separate W16 returns and W15 cancellations sharing a supplier, two W14 cancellations sharing a PO, duplicate ship and ship versus cancel. Prove the first conflicting write lock, legitimate transitions, one release, exact net balances and no upgrades. Race opposite transfer approvals/releases with W10 and terminal serial checks. Re-run T031 with multi-voucher receipt and closure.

### Implementation

- [ ] T049 [US3] Integrate W07 in `src/app/api/sales/[id]/route.ts`. Prepare the full stock set before tracked inserts, compensate only outstanding physical effects and preserve original movements, serials, reservations, source references and existing financial reversals.
- [ ] T050 [US3] Integrate W08 in `src/lib/pos/split-issuance.ts`, `src/app/api/restaurant-orders/[id]/route.ts` and `src/app/api/sales/route.ts`. Include ingredient demand in shared preparation, consume recipes once across issuance and keep `reserveSerialShare` reservation-only. Include `src/lib/pos/split-terminal.ts`. Replace interleaved `partReservationIssue` locks with T035 prepared rows, defer checkout locks to stage 11 and aggregate eligible ingredients per T032.
- [ ] T051 [P] [US3] Integrate W09 in `src/app/api/layaways/[id]/complete/route.ts`. Prepare all stock before tracked inserts and GL operations and apply the completion deduction exactly once.
- [ ] T052 [P] [US3] Integrate W10–W11 in `src/app/api/sales-orders/[id]/route.ts` and `src/app/api/sales-orders/[id]/create-invoice/route.ts`. Preserve reservation-only changes and release only owned reservations during physical fulfilment. For reserve and release, lock the order, collect every line and use T035 sorted item, advisory and stock locks before the first write. Do not post movements or advance positions for W10. Merge draft edits before confirmation, validate all effective lines under lock before mutation and throw to roll back any subsequent error.
- [ ] T053 [P] [US3] Integrate W12 in `src/app/api/purchase-orders/[id]/receive/route.ts`. Validate all lines, call `nextDocumentNumber` for GRN before T035, then complete stock locking before any tracked insert or `tenant_usage` lock. Persist receipt and line IDs, actual posted base quantities and PO references atomically with movements. Preserve amounts and record explicit zero with no posting for `updateStock=false`. Across T053–T058 lock PO then receipt, purchases and active allocations, actors, supplier, counters, full stock and serial set, storage then GL per plan. Revalidate discovery under the strongest initial locks. Use `FOR UPDATE` on every mutable parent at first access.
- [ ] T054 [US3] Integrate W13 in `src/app/api/purchase-orders/[id]/create-invoice/route.ts`. Implement plan W13 replay, per-source caps and cumulative values. Persist separate invoice-line allocations and movement snapshots. Reject explicit duplication. Distinguish posted, unposted and invoice-owned accepted quantities, creating simultaneous sources atomically. Prepare all keys before tracked inserts and GL.
- [ ] T055 [P] [US3] Integrate W14 in `src/app/api/purchase-receipts/[id]/route.ts`. Take PO `FOR UPDATE` before locking the receipt. Revalidate active dependencies and distinguish invoice-owned effects. Under the full stock lock set reverse only line-linked posted quantities less prior compensation, linking each original movement. Cancel proven unposted lines without physical effects. Preserve PO bookkeeping, apply FR-077 and refuse ambiguous evidence atomically with `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED`. Coordinate the reversal interface with T056 before implementation.
- [ ] T056 [US3] Implement `src/lib/inventory/purchase-stock-reversal.ts` to resolve actual receipts and previous compensations per tenant, item, warehouse and receipt. Refuse ambiguous evidence with `409 PURCHASE_STOCK_REVERSAL_UNRESOLVED` and construct immutable purchase-deletion references. Include outgoing supplier returns, linked compensation of compensation, restored A/V/D shares and signed supplier effects. Distinguish 018 validation errors from historical ambiguity. Preserve dependent source UUIDs before unlinking live FKs as specified in plan §2.
- [ ] T057 [US3] Integrate W15 in `src/app/api/purchases/[id]/route.ts`. Preserve submission, cancellation, draft/pending eligibility and payment checks. Append required compensation and durable evidence, apply existing supplier reversal once, remove eligible invoice records and retain all movements atomically. Branch on `isReturn` before positive-total or incoming-only checks. For cancellation or deletion restore stock, entitlement, supplier and saved GL allocation exactly once per FR-061.12. Keep independent GRN stock intact.
- [ ] T058 [P] [US3] Integrate W16 in `src/app/api/purchases/[id]/return/route.ts` using the exact accepted supplier-return quantity, existing monetary policy and source linkage. Persist original invoice-line and movement associations, enforce both caps and persist exact active shares for later release by T056.
- [ ] T059 [P] [US3] Integrate W05 in `src/app/api/stock-transfers/[id]/route.ts`, `src/app/api/stock-transfers/route.ts` and `src/lib/inventory/transit-loss.ts`. Prepare every applicable leg, stamp each warehouse branch independently, post full receipt followed by signed loss, retain serial validation and compensate in-transit effects atomically. Reload the scoped transfer under lock, prelock every reservation set and conditionally claim approved shipment before stock writes. Keep loss and ordinary transfer preparation and execution on one T037 transaction object.
- [ ] T060 [P] [US3] Integrate W17–W18 in `src/app/api/work-orders/[id]/invoice/route.ts` and `src/app/api/work-orders/[id]/route.ts`. Post physical parts once, compensate only previous deductions and preserve the documented stock-before-GL order.

**Checkpoint**: All document-specific writer tests and corresponding real races pass. Original movements remain immutable and financial effects occur exactly once.

## Phase 6 — User Story 1: Follow an item's stock history (P1)

**Goal**: Deliver opening stock, adjustments and consistent running balances across history, reports and exports.

**Independent test**: Create `10.000`, receive `5.250`, sell `2.125` and count `12.000`. Verify balances `10.000`, `15.250`, `13.125` and `12.000`, including the filtered sale on every reader.

### Tests first

- [ ] T061 [P] [US1] Create `src/app/api/__tests__/stock-ledger-adjustments.pglite.test.ts` covering W01–W02, zero and non-zero initial stock, add/subtract/set, signed shortages and surpluses, metadata-only updates, no-ops, protected fields, services and non-tracked items.
- [ ] T062 [P] [US1] Create `src/app/api/__tests__/stock-ledger-import.pglite.test.ts` covering movement import prohibition at parse, preview and execution, valid item-import openings, exact precision refusal, transactional row creation and absence of additional accounting. Test long decimal text, raw protected headers and nested fields, failed batch rollback, compatibility and opening failure among valid neighbours, stable IDs and accurate counts.
- [ ] T063 [P] [US1] Create `src/app/api/__tests__/stock-ledger-bulk.pglite.test.ts` covering W03, mixed signed adjustments, independent invalid lines, HTTP `200` line results, unauthorized branch rollback and persistence failure rollback.
- [ ] T064 [P] [US1] Create `src/app/api/__tests__/stock-ledger-readers.pglite.test.ts` covering API, report and export field parity, opening origin, signed direction, unit snapshots, deleted invoice evidence, equal timestamps, stable pagination, search, filters, legacy nulls and opening exclusion from turnover, waste and valuation. After T073 verify the T012 post-refusal history through GET. Use the T044 two-compensation fixture. Assert three unique IDs across pages of size two, no inflated counts, matching invoice identity, incoming and outgoing `10.000` each and zero net on all three readers. Exercise FR-074.4 across AI totals, scoped workspace existence and every warehouse stock response with a bigint above JS safe range.
- [ ] T065 [P] [US1] Create `src/app/api/__tests__/stock-ledger-reader-access.pglite.test.ts` covering authentication, `manageInventory`, independent report/export permissions, permission outages, branch and warehouse selection, cross-tenant joins, hidden identifiers, search, totals and pagination.
- [ ] T066 [P] [US1] Create `src/app/api/__tests__/stock-ledger-journey.pglite.test.ts` implementing all six US1 scenarios and only the posting and reader steps of the Quickstart (reconciliation belongs to T091), including `10.500 KWD`, `8.500 KWD`, `2.250 KWD`, filtered balance `13.125` and rejection of the forged `100.000` balance.

### Implementation

- [ ] T067 [US1] Implement W01 in `src/app/api/items/route.ts` and `src/lib/validation/schemas/items.ts`. Preallocate identities, prepare intended keys before tracked insertion, initialize at zero and append exactly one non-zero `item_creation` opening where applicable.
- [ ] T068 [P] [US1] Implement W02 in `src/app/api/warehouses/[id]/stock/route.ts`. Route add, subtract and absolute set through locked posting, retain metadata-only updates and reject protected fields and invalid tracking targets.
- [ ] T069 [P] [US1] Implement W03 in `src/app/api/stock-adjustments/bulk/preview/route.ts` and `src/app/api/stock-adjustments/bulk/route.ts`. Share exact validation, derive signed differences at execution, preserve valid per-line outcomes and abort transaction-level failures.
- [ ] T070 [US1] Update `src/lib/import-export/entity-config.ts`, `src/app/api/import/parse-headers/route.ts`, `src/app/api/import/preview/route.ts` and `src/app/api/import/execute/route.ts` to support validated item openings and consistently reject direct movement imports. In `src/lib/import-export/import-utils.ts` bypass `parseFloat` for stock quantities. Keep text through preview, validation and queued execution.
- [ ] T071 [US1] Integrate item opening creation in `src/lib/import-export/run-import-job.ts` at the actual insertion boundary. Atomically create the item, stock key and `item_import` opening while preserving structured line failures. Preallocate IDs and acquire the complete key set before inserts. Roll back each failed opening row to its savepoint before recording errors. Never retry a failed batch without rolling it back first.
- [ ] T072 [US1] Implement the shared projection in `src/lib/inventory/stock-history.ts` using explicit tenant-safe joins, posting-time branch stamps, exact decimal strings, bigint position strings, immutable unit snapshots, null legacy values, reversal links and durable deleted-purchase references. Group scoped evidence by tenant and movement ID before joining. Preserve one row per movement for searches, totals, pagination and exports.
- [ ] T073 [US1] Update `src/app/api/stock-movements/route.ts` and `src/lib/validation/schemas/stock.ts` to use the shared projection, `manageInventory`, scoped warehouse and branch validation, deterministic ordering, unique pagination tie-breakers and filter-independent balances.
- [ ] T074 [P] [US1] Update `src/lib/reports/inventory.ts`, `src/app/api/reports/stock-movement/route.ts` and `src/app/api/reports/waste-analysis/route.ts` to consume authoritative movement information and exclude openings from operational totals. Scope and filter operational reads in `src/lib/ai/chat-tools.ts` and `src/lib/workspace/metrics.ts`. After T068 project bigint-safe DTOs throughout `src/app/api/warehouses/[id]/stock/route.ts`.
- [ ] T075 [P] [US1] Update `src/app/api/export/route.ts` and `src/lib/import-export/entity-config.ts` to expose consistent movement fields, scoped references, deleted invoice identity and explicit unavailable historical balances while retaining independent export permissions.
- [ ] T076 [P] [US1] Implement bilingual ledger presentation in `src/app/c/[slug]/stock-movements/page.tsx`, `src/app/c/[slug]/stock-movements/movement-notes.ts` and `src/app/(dashboard)/stock-movements/page.tsx`. Display all planned columns, signed quantities, openings, reversals, negative balances and unavailable history. Disable invalid deleted-document links.
- [ ] T077 [P] [US1] Align `src/app/c/[slug]/accounting/reports/stock-movement/page.tsx` with the shared movement contract, exact quantities, stored balances, scoped filters, reference presentation and report export behaviour.

**Checkpoint**: All six US1 scenarios pass. The filtered `8.500 KWD` sale displays `13.125` across history, report and export. Reconciliation is verified separately in T091 after US4.

## Phase 7 — User Story 4: Reconcile stock and investigate discrepancies (P1)

**Goal**: Detect every required inconsistency independently without modifying stock or ledger evidence.

**Independent test**: Run reconciliation against correct, corrupt, missing, negative, legacy and deleted-source fixtures. Confirm exact intermediate findings and complete counts beyond 500 records.

### Tests first

- [ ] T078 [P] [US4] Create `src/lib/inventory/__tests__/stock-ledger-audit.pglite.test.ts` covering FR-048–FR-055 and FR-057. Seed all ten FR-051 fixtures including isolated positions `1,3,4` ending at correct stock `13.000` and position 4 (one `STOCK_POSITION_GAP`, expected 2, observed 3, no balance mismatch), independent negative findings, correct final balances with corrupt intermediate balances, differences of `±0.001`, repeated read-only runs and 501 scoped discrepancies.
- [ ] T079 [P] [US4] Create `src/lib/inventory/__tests__/stock-ledger-audit-references.pglite.test.ts` covering sale voids, receipt cancellation, purchase deletion evidence, genuine orphan references, ordinary corrections, financial neutrality and opening compatibility across stock, sale, purchase and accounting audits. Include FR-082.5 scoped rounding vouchers after invoice deletion. Run the complete accounting module on migrated PGlite with every valid and corrupt FR-056.6 case.
- [ ] T080 [P] [US4] Create `src/app/api/__tests__/stock-ledger-audit-access.pglite.test.ts` covering branch-specific refusal, company-wide authority, cross-tenant results, progress and stored finding access, scoped metadata, total versus displayed counts and explicit truncation. For start, results and progress, give the BA-only actor route permission. Test `?branchId=<BB>` (`403 BRANCH_OUT_OF_SCOPE`), BA and no selector separately (`403 COMPANY_SCOPE_REQUIRED`). Verify no job or data disclosure. Test a company user with a selector (`400 VALIDATION_FAILED`) and successful unfiltered access. Cover socket suppression, AI lists, unread counts, filters and mutation paths, permission loss, reload with 501/500 counts, dismissal and module or persistence failure.
- [ ] T081 [US4] Extend `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` with reconciliation during a paused `3.000` receipt from `10.000`. Verify complete `10.000` or `13.000` snapshots, rollback visibility and zero false mismatches.

### Implementation

- [ ] T082 [US4] Replace inconsistent signed-sum logic in `src/lib/audit/stock-audit.ts` with consistent-snapshot, set-based authoritative replay. Partition by tenant, warehouse and item, calculate expected intermediate balances cumulatively and compare final balances and positions with zero tolerance. Compare each distinct authoritative position with its predecessor plus one starting at 1, independently of duplicate detection and arithmetic. Report each missing range once.
- [ ] T083 [US4] Extend `src/lib/audit/types.ts` and `src/lib/audit/runner.ts` for structured findings, scoped identities, expected and actual balances, signed differences, relevant movements, informational legacy states and complete counts before detail limits. Include `STOCK_POSITION_GAP`, expected and observed positions and the first affected movement. Publish T016 run summaries and scoped details atomically. Suppress generic audit and alert broadcasts. Report failures and restore completed totals after restart.
- [ ] T084 [P] [US4] Update `src/lib/audit/sale-audit.ts`, `src/lib/audit/purchase-audit.ts` and `src/lib/audit/accounting-audit.ts` to recognize legitimate openings, compensating movements and durable deleted-purchase evidence while retaining genuine orphan detection. Resolve `stock_rounding` by tenant and movement ID without joining amounts into quantity replay. Replace check 16 including the invalid `items.inventory_account_id` reference. Compare grouped saved signed legs exactly per FR-056.6, including unexpected pairs.
- [ ] T085 [US4] Enforce authorized result and progress access in `src/app/api/audit/route.ts` and `src/app/api/audit/progress/route.ts`. Preserve company-wide audit requirements and expose complete totals, displayed counts and truncation without unauthorized disclosure. After authentication and route permissions validate `branchId` scope before `requireCompanyScreen`. Enforce FR-067 selector refusal before starting jobs, checking status or reading results. Serve persisted totals separately from visible detail counts. Enforce plan permissions and explicit tenant predicates. Exclude audit metadata in every `src/app/api/ai/alerts/route.ts` query and mutation and suppress generic audit delivery in `src/lib/websocket/server.ts`. Use authorised polling.
- [ ] T086 [US4] Update `src/app/c/[slug]/settings/system-audit/page.tsx` to present actionable discrepancy details, separate negative and legacy findings, explicit truncation and unavailable values using existing permissions and bilingual responsive controls.

**Checkpoint**: All eight US4 scenarios pass. A correct final quantity cannot conceal broken intermediate continuity. All 501 seeded discrepancies are counted.

## Phase 8 — Polish, integration and delivery

**Purpose**: Complete cross-story validation and the heavy delivery pipeline.

- [ ] T087 [P] Complete Arabic and English translation parity in `messages/ar/inventory.json`, `messages/en/inventory.json`, `messages/ar/reports.json`, `messages/en/reports.json`, `messages/ar/importExport.json`, `messages/en/importExport.json`, `messages/ar/errors.json`, `messages/en/errors.json`, `messages/ar/auditChecks.json`, `messages/en/auditChecks.json`, `messages/ar/settings.json` and `messages/en/settings.json`.
- [ ] T088 [P] Migrate affected existing fixtures in `src/app/api/__tests__/branch-stamps-stock.pglite.test.ts`, `src/app/api/__tests__/sale-void-stock-lock-order.pglite.test.ts`, `src/app/api/__tests__/serial-reserved-stock.pglite.test.ts`, `src/app/api/__tests__/service-stock-guards.pglite.test.ts`, `src/app/api/__tests__/stock-transfer-receive.pglite.test.ts` and `src/app/api/__tests__/stock-transfer-transit-loss.pglite.test.ts`. Preserve regression assertions and reconcile additional affected fixtures identified by T003.
- [ ] T089 Re-run the integrated writer search and execute `src/lib/inventory/__tests__/stock-ledger-writer-guard.test.ts` and `src/app/api/__tests__/stock-ledger-writers.pglite.test.ts`. Record the final path-to-test inventory in `specs/025-stock-ledger/plan.md` and require zero unexplained runtime writers. Re-run T008 and require SC-021 evidence across the completed writer inventory.
- [ ] T090 Update `docs/pospay/LOCK_ORDER.md` with verified integrated paths, sorted item/advisory/stock locking, missing-row creation, tracked inserts, PO invoicing, sales, work orders, transfers and GL ordering. Keep the corresponding order comment in `src/lib/validation/tenant-references.ts` aligned. Include W10 reserve/release and W12 GRN before stock before `tenant_usage`. Document purchase parents and supplier order, W05, terminal reservation checks, 018 suborder and fiscal closure.
- [ ] T091 After US4 (including T082), extend T066 in `src/app/api/__tests__/stock-ledger-journey.pglite.test.ts` with the remaining Quickstart checks. Run `npx jest --runInBand stock-ledger`. Verify zero discrepancies at `12.000`, then physical `12.001` yields exactly `+0.001`. Verify deleted-purchase traceability in a clean fixture.
- [ ] T092 Run `npx jest --runInBand stock-ledger-concurrency.pg.test.ts` against isolated local PostgreSQL 18. Verify every race in `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts` participates through barriers, produces expected serialized outcomes and retains all existing deadlock regression coverage. A skipped race suite is insufficient.
- [ ] T093 Run `e2e/tests/stock-ledger.spec.ts` using `playwright.config.ts` against isolated test infrastructure. Verify all eight viewport/direction combinations per changed screen, Latin digits, Gregorian tenant dates, exact quantities, currency precision, keyboard access, visible focus, 44 px phone/tablet targets, retained table columns, internal scrolling and zero page overflow.
- [ ] T094 Measure representative isolated migration and reconciliation fixtures using `src/lib/inventory/__tests__/stock-ledger-migration.pglite.test.ts` and `src/lib/inventory/__tests__/stock-ledger-audit.pglite.test.ts`. Use a fixed fixture of 501 keys with ten legacy movements per key and a no-history control. Record row counts, timings and query plans. Verify exactly 501 openings, indexed latest-movement access, complete audit counting and absence of historical replay during ordinary posting.
- [ ] T095 Run all four gates defined in `docs/pospay/PIPELINE.md` and `.github/workflows/ci.yml`. Verify `drizzle/meta/_journal.json`, migration numbering, zero lint errors and the complete Jest suite before implementation review.
- [ ] T096 Complete independent cross-family read-only heavy review and debate under `docs/pospay/PIPELINE.md` and `.specify/memory/constitution.md`. Resolve accepted findings, retain regression tests and rerun all four gates after every fix round. Respect the three-round local limit unless additional authorization is granted.
- [ ] T097 Verify the PR against `specs/025-stock-ledger/spec.md`, `specs/025-stock-ledger/plan.md` and `drizzle/NNNN_stock_ledger.sql`. Include the required Data change disclosure, exact evidence for acceptance coverage, compatible writer rollout and legacy-writer drain requirements. Complete GitHub Codex bot review and obtain PM-coordinated merge ordering.

**Checkpoint**: All acceptance tests, four gates, migration evidence, responsive checks and applicable heavy reviews pass. Production operations remain outside this task list.

## UI implementation prerequisites

Before T016, T041, T076, T077 and T086:

1. Follow `.agents/skills/ui-sdk/SKILL.md` and the installed `responsive-design` skill.
2. Read `node_modules/@ui-sdk/react/docs/llms.txt`.
3. For new components, inspect relevant headings in `node_modules/@ui-sdk/react/docs/core.md` and read `node_modules/@ui-sdk/react/docs/rendering.md`.
4. Read applicable guides in `node_modules/next/dist/docs/` before changing Next.js code.
5. Migrate touched interactive controls to ui-sdk while preserving public props and exports. Retain semantic tables where no suitable SDK component exists.
6. Use translated labels, logical CSS properties and tenant-aware formatting. Missing information must remain explicitly unavailable.

## Dependencies and execution order

### Phase dependencies

| Phase | Tasks | Prerequisites |
|---|---|---|
| Setup | T001–T004 | T001 plan critique before T002 integration |
| Foundation | T005–T010 | T001–T004 |
| US5 | T011–T022 | Foundation and PM migration assignment |
| US2 | T023–T041 | US5 schema and persistence protections |
| US3 | T042–T060 | US2 shared posting contract and sale preparation |
| US1 | T061–T077 | Shared posting and applicable document writers |
| US4 | T078–T086 | Authoritative ledger, document compensation and deletion evidence |
| Polish | T087–T097 | All five stories |

### Dependency graph

```text
Q7 plan critique (T001) before 6.1 integration (T002)
        |
        v
Setup and shared acceptance infrastructure
        |
        v
US5 — Cutover, schema and immutable evidence
        |
        v
US2 — Exact posting, locking and stale counts
        |
        +----------------------------+
        |                            |
        v                            v
US3 — Document compensation      US1 — Item and adjustment writers
        |                            |
        +-------------+--------------+
                      |
                      v
         US1 — History, report and export
                      |
                      v
         US4 — Independent reconciliation
                      |
                      v
         T091 complete Quickstart, gates and heavy review
```

### Parallel execution examples

| Story | Parallel tasks | Condition |
|---|---|---|
| Foundation | T006, T007, T008, T009, T010 | T005 complete |
| US5 | T011, T012, T013, T014, T015 | Shared fixtures available |
| US5 | T021, T022 | Migration contract established |
| US2 | T023–T029 | Schema and fixture contracts available |
| US2 | T032, T033 | Corresponding failing tests established |
| US3 | T042–T047 | Shared posting contract available |
| US3 | T051, T052, T053, T055, T058, T059, T060 | Relevant tests written and shared interfaces stable |
| US1 | T061–T066 | Shared posting contract available |
| US1 | T068, T069 | Shared validation contract stable |
| US1 | T074, T075 | T072 complete |
| US1 | T076, T077 | Reader contract stable |
| US4 | T078, T079, T080 | Ledger and evidence fixtures available |
| US4 | T084 with T083 | Finding contract agreed |
| Polish | T087, T088 | All production interfaces stable |

### Shared-file sequencing

- Serialize T017–T019 on `drizzle/NNNN_stock_ledger.sql`.
- Serialize T014, T030, T031, T048 and T081 on `src/app/api/__tests__/stock-ledger-concurrency.pg.test.ts`.
- Serialize T036–T037 on `src/lib/inventory/stock-posting.ts`.
- Coordinate T038 and T050 on `src/app/api/sales/route.ts`.
- Coordinate T034, T067 and T073 with the integrated validation schemas.
- Serialize T070 and T075 on `src/lib/import-export/entity-config.ts`.
- Coordinate T034 with T051 and T070–T071, T037 with T038, and T068 before T074. Establish T056's shared reversal contract before W14–W16 consumers.
- Coordinate translation changes with T087.

## Acceptance traceability

Each row maps the complete acceptance criteria of its original identifier to executable test tasks. Multiple tasks collectively cover the specified cases.

### Functional requirements — Ledger identity and quantity

| Acceptance ID | Test tasks |
|---|---|
| FR-001 | T025 |
| FR-002 | T013, T023, T028 |
| FR-003 | T024, T043 |
| FR-004 | T007, T061, T066 |
| FR-005 | T008, T024 |
| FR-006 | T023, T061 |
| FR-007 | T061 |
| FR-008 | T023, T066 |
| FR-009 | T061, T066 |
| FR-010 | T013, T023, T028 |
| FR-011 | T043, T044, T045 |
| FR-012 | T024 |

### Functional requirements — Atomic posting and writer coverage

| Acceptance ID | Test tasks |
|---|---|
| FR-013 | T028, T043 |
| FR-014 | T006, T026 |
| FR-015 | T030 |
| FR-016 | T031 |
| FR-017 | T028 |
| FR-018 | T027, T044, T045 |
| FR-019 | T024, T027, T045 |
| FR-020 | T046, T048, T061 |
| FR-021 | T011, T061 |
| FR-022 | T008, T061 |
| FR-023 | T063 |
| FR-024 | T006, T026, T043, T046, T048, T089 |
| FR-025 | T006, T009, T089 |
| FR-026 | T046, T062 |

### Functional requirements — Concurrency and locking

| Acceptance ID | Test tasks |
|---|---|
| FR-027 | T031, T048 |
| FR-028 | T031, T048 |
| FR-029 | T030 |
| FR-030 | T031 |
| FR-031 | T031, T048 |
| FR-032 | T042 |
| FR-033 | T008, T028, T031, T048 |
| FR-034 | T043, T048 |
| FR-035 | T028, T031 |

### Functional requirements — Historical preservation

| Acceptance ID | Test tasks |
|---|---|
| FR-036 | T011 |
| FR-037 | T011 |
| FR-038 | T011, T061, T064 |
| FR-039 | T011, T013 |
| FR-040 | T011 |
| FR-041 | T011 |
| FR-042 | T011, T064, T065 |
| FR-043 | T007, T013 |
| FR-044 | T011, T066 |
| FR-045 | T014 |
| FR-046 | T008, T011, T078 |
| FR-047 | T011, T095, T097 |

### Functional requirements — Reconciliation and audit

| Acceptance ID | Test tasks |
|---|---|
| FR-048 | T078, T091 |
| FR-049 | T078, T091 |
| FR-050 | T078 |
| FR-051 | T078 |
| FR-052 | T078 |
| FR-053 | T081 |
| FR-054 | T012, T078 |
| FR-055 | T030, T078 |
| FR-056 | T079 |
| FR-057 | T078, T080 |

### Functional requirements — Immutability and isolation

| Acceptance ID | Test tasks |
|---|---|
| FR-058 | T012, T064 |
| FR-059 | T012 |
| FR-060 | T045 |
| FR-061 | T026, T044 |
| FR-062 | T015 |
| FR-063 | T012, T015 |
| FR-064 | T012, T025 |
| FR-065 | T025 |
| FR-066 | T042 |
| FR-067 | T065, T080 |
| FR-068 | T007, T013 |

### Functional requirements — Readers, authority and money

| Acceptance ID | Test tasks |
|---|---|
| FR-069 | T064, T066 |
| FR-070 | T044, T064, T091 |
| FR-071 | T064, T066 |
| FR-072 | T064 |
| FR-073 | T010, T064 |
| FR-074 | T064 |
| FR-075 | T065 |
| FR-076 | T010, T093 |
| FR-077 | T006, T026, T044 |
| FR-078 | T029, T030 |
| FR-079 | T008, T044, T066 |
| FR-080 | T006, T007, T008, T042, T043, T045 |
| FR-081 | T007, T008, T010, T011, T025, T093 |
| FR-082 | T008, T013, T027, T028, T031, T043, T044, T045, T079 |

### Q7 acceptance checks

T008 owns the rounding and account suites. Run contract fixtures before wiring the adapters, then rerun their HTTP cases after integration. T089 verifies the completed matrix.

| AC | Expected observation | Test tasks |
|---|---|---|
| FR-080.1 | Exact carton, debit Stock and credit rounding `0.008 KWD`, both posting modes | T008, T043 |
| FR-080.2 | Reconstructed invoice total refused | T007, T008 |
| FR-080.3 | Two opposite one-fils pairs, no netting | T008 |
| FR-080.4 | Stored-cost issue and divisible receipt have no pair, missing basis refused | T006, T008 |
| FR-080.5 | Signed issues, adjustments, both transfer legs and loss | T008, T042 |
| FR-080.6 | One receipt across GRN and invoice, zero for unposted lines | T006, T008, T043 |
| FR-080.7 | Full sale and return, COGS and closing Inventory | T008, T045 |
| FR-080.8 | Separate issues 1+23, exact reversal and negative residual | T008, T045 |
| FR-081.1 | Default setup, backfill, custom preservation, invalid settings save and reruns | T008, T011 |
| FR-081.2 | Explicit mapping, clearing and refusal without substitution | T008, T010, T093 |
| FR-081.3 | Unusable accounts, isolation, rollback and zero bypass | T007, T008, T025 |
| FR-081.4 | Forged calculation and account refused | T007, T008 |
| FR-082.1 | Original accounts, retained evidence and full reversal | T008, T043, T044 |
| FR-082.2 | Partial exhaustion and inverse issue compensation | T008, T043, T045 |
| FR-082.3 | Replay, conflict and concurrent duplicate | T008, T027, T031 |
| FR-082.4 | Pair integrity, GL failure, rollback and retry | T008, T013, T028 |
| FR-082.5 | Scoped history and reconciliation | T008, T079 |

### Runtime writer acceptance

T006 executes the complete writer matrix. The following dedicated suites supply additional workflow-specific assertions.

| Writer ID | Workflow | Test tasks |
|---|---|---|
| W01 | Item creation | T006, T061 |
| W02 | Manual warehouse stock | T006, T061 |
| W03 | Bulk adjustment | T006, T063 |
| W04 | Stock-take completion | T006, T029, T030 |
| W05 | Stock transfers | T006, T042, T048 |
| W06 | Sale finalisation and returns | T006, T027, T045 |
| W07 | Sale void | T006, T045 |
| W08 | Split issuance and recipe deduction | T006, T045 |
| W09 | Layaway completion | T006, T046 |
| W10 | Sales-order reservation | T006, T046, T048 |
| W11 | Sales-order invoicing | T006, T046 |
| W12 | Purchase-order receipt | T006, T043, T048 |
| W13 | Purchase-order invoicing | T006, T043, T048 |
| W14 | Purchase-receipt cancellation | T006, T043, T048 |
| W15 | Purchase submission, cancellation and deletion | T006, T043, T044 |
| W16 | Supplier return | T006, T043, T044, T048 |
| W17 | Work-order invoicing | T006, T047 |
| W18 | Work-order cancellation | T006, T047 |
| W19 | Warehouse deletion | T006, T015 |
| W20 | Privileged tenant erasure | T006, T015 |

Every applicable outgoing writer also runs T026.

### User-story acceptance scenarios

Scenario identifiers below correspond to the numbered scenarios in `spec.md`.

| Scenario ID | Test tasks |
|---|---|
| US1.1 | T061, T066 |
| US1.2 | T043, T066 |
| US1.3 | T008, T066 |
| US1.4 | T029, T066 |
| US1.5 | T064, T066, T010 |
| US1.6 | T007, T061, T066 |
| US2.1 | T030 |
| US2.2 | T030 |
| US2.3 | T030, T078 |
| US2.4 | T031 |
| US2.5 | T028 |
| US2.6 | T029, T030 |
| US3.1 | T042 |
| US3.2 | T042 |
| US3.3 | T042 |
| US3.4 | T042 |
| US3.5 | T045 |
| US3.6 | T044 |
| US3.7 | T044 |
| US3.8 | T026, T044 |
| US3.9 | T044 |
| US3.10 | T042 |
| US4.1 | T078 |
| US4.2 | T078 |
| US4.3 | T078 |
| US4.4 | T078 |
| US4.5 | T078 |
| US4.6 | T079 |
| US4.7 | T061, T079 |
| US4.8 | T080 |
| US5.1 | T011 |
| US5.2 | T011 |
| US5.3 | T011 |
| US5.4 | T011 |
| US5.5 | T011, T078 |
| US5.6 | T011, T064 |
| US5.7 | T011 |
| US5.8 | T007, T013 |

### Success criteria

| Acceptance ID | Test tasks |
|---|---|
| SC-001 | T006, T089 |
| SC-002 | T013, T023, T024 |
| SC-003 | T023, T078, T091 |
| SC-004 | T030, T031, T048 |
| SC-005 | T031, T048 |
| SC-006 | T028, T044, T063 |
| SC-007 | T012, T013 |
| SC-008 | T012, T025, T065, T080 |
| SC-009 | T011 |
| SC-010 | T011, T013, T014 |
| SC-011 | T078, T080 |
| SC-012 | T042, T045, T046, T048, T061 |
| SC-013 | T064, T066 |
| SC-014 | T008, T043, T044, T045, T047 |
| SC-015 | T010, T011, T064 |
| SC-016 | T006, T026, T044 |
| SC-017 | T044, T064, T079 |
| SC-018 | T029, T030 |
| SC-019 | T007, T028 |
| SC-020 | T010, T093 |
| SC-021 | T006, T008, T013, T028, T031, T042, T043, T044, T045, T089 |

### Real PostgreSQL race acceptance

| Race | Test tasks |
|---|---|
| Sale versus sale | T030 |
| Competing insufficient sales | T030 |
| Authorized negative sales | T030 |
| Sale versus purchase receipt | T030 |
| Sale versus stock take | T030 |
| Concurrent first receipts | T031 |
| Opposing transfers | T048 |
| Opposite multi-item order | T031 |
| Opposite warehouse order | T031 |
| Missing and existing stock rows | T031 |
| Purchase deletion versus sale | T048 |
| PO invoicing versus sale | T048 |
| W10 opposite reservation and release orders | T048 |
| W12 GRN, stock and storage contention | T048 |
| Receipt cancellation contention | T048 |
| Shared supplier and PO write locks | T048 |
| Shipment claims and opposite reservations | T048 |
| Fiscal closure versus multi-voucher receipt | T031, T048 |
| Competing GL refusal | T031 |
| Concurrent duplicate rounding receipt | T031 |
| Reconciliation during posting | T081 |
| Migration versus receipt | T014 |
| Lock timeout | T031 |

### Stable refusal acceptance

T007 covers all 45 normative HTTP refusals. T012 covers ledger immutability at the database boundary. Dedicated test tasks verify the relevant business and persistence effects.

| HTTP | Stable identifier | Additional test tasks |
|---|---|---|
| 401 | `UNAUTHORIZED` | T065 |
| 403 | `FORBIDDEN` | T015, T065 |
| 403 | `BRANCH_OUT_OF_SCOPE` | T025, T063, T065, T080 |
| 403 | `COMPANY_SCOPE_REQUIRED` | T080 |
| 404 | `ROW_NOT_FOUND` | T025, T044, T065 |
| 404 | `WAREHOUSE_NOT_FOUND` | T025 |
| 404 | `ITEM_NOT_FOUND` | T025 |
| 400 | `VALIDATION_FAILED` | T008, T025, T080 |
| 409 | `BRANCH_MISMATCH` | T025, T042 |
| 400 | `WAREHOUSE_REQUIRED` | T013, T023 |
| 400 | `INSUFFICIENT_STOCK` | T026, T030, T042, T043, T044 |
| 400 | `INVALID_STOCK_QUANTITY` | T023, T024 |
| 400 | `STOCK_QUANTITY_PRECISION` | T024, T062, T063 |
| 400 | `UOM_QTY_NOT_REPRESENTABLE` | T024, T045 |
| 400 | `STOCK_ALREADY_UPDATED` | T043 |
| 400 | `UOM_INVOICE_OVER_QUANTITY` | T043 |
| 400 | `UOM_SNAPSHOT_INVALID` | T043 |
| 400 | `UOM_SUPPLIER_RETURN_OVER_QUANTITY` | T043 |
| 400 | `STOCK_QUANTITY_OVERFLOW` | T024 |
| 400 | `STOCK_UNIT_CONVERSION_UNAVAILABLE` | T024, T043 |
| 400 | `SERVICE_ITEM` | T061 |
| 400 | `STOCK_TRACKING_DISABLED` | T061 |
| 400 | `STOCK_LEDGER_FIELDS_READ_ONLY` | T008, T061, T066 |
| 400 | `IMPORT_ENTITY_NOT_SUPPORTED` | T062 |
| 400 | `SHORTFALL_REASON_REQUIRED` | T042 |
| 400 | `SERIAL_SHORTFALL_NAMES_REQUIRED` | T042 |
| 400 | `SERIAL_SHORTFALL_MISMATCH` | T042 |
| 400 | `SERIAL_MISMATCH` | T026, T042 |
| 400 | `TOTAL_MISMATCH` | T008 |
| 400 | `UOM_TOTAL_MISMATCH` | T008 |
| 409 | `STOCK_ROUNDING_ACCOUNT_UNAVAILABLE` | T008 |
| 409 | `STALE_STOCK_COUNT` | T029, T030 |
| 409 | `CONFLICT` | T007 |
| 409 | `IDEMPOTENCY_CONFLICT` | T027 |
| 400 | `INVALID_DOCUMENT_STATE` | T027, T045 |
| 400 | `PURCHASE_DELETE_INVALID_STATUS` | T044 |
| 400 | `PURCHASE_HAS_PAYMENTS` | T044 |
| 409 | `PURCHASE_STOCK_REVERSAL_UNRESOLVED` | T043, T044 |
| 409 | `RESOURCE_HAS_HISTORY` | T015 |
| 409 | `STOCK_LEDGER_INCONSISTENT` | T008, T023 |
| 503 | `PERMISSIONS_UNAVAILABLE` | T026, T065 |
| 409 | `STOCK_CONCURRENCY_CONFLICT` | T028 |
| 503 | `STOCK_LOCK_TIMEOUT` | T028, T031 |
| 500 | `STOCK_POSTING_FAILED` | T028, T044, T063 |
| 500 | `GL_POSTING_FAILED` | T008, T028, T031 |

| Database-only refusal | SQLSTATE | Test tasks |
|---|---|---|
| Application-role update, delete or truncate | `42501` | T012 |
| Missing authoritative fields | `23502` or `23514` | T013 |
| Invalid sign or fresh position with wrong arithmetic | `23514` | T013 |
| Duplicate position, opening or rounding account leg | `23505` | T013 |
| Invalid rounding pair at commit | `23514` | T013 |
| Foreign tenant account reference blocked by composite key | `23503` | T008 |

## Implementation strategy

### First independently validated increment

Complete T001–T037 to establish the migration, immutable evidence and central posting contract. Validate the database and helper behaviour using isolated fixtures.

### MVP user journey

Complete the applicable sale, purchase, stock-take, item opening and reader integrations required by T066.

Verify:

1. Opening `10.000`.
2. Receipt `5.250`, resulting balance `15.250`.
3. Sale `2.125`, resulting balance `13.125`.
4. Count adjustment `-1.125`, resulting balance `12.000`.
5. Filtered sale balance `13.125` across every reader.
6. Unchanged business amounts and refusal of client-controlled balances.

The MVP is an internal validation milestone. The enforcing migration requires every compatible writer and the complete station acceptance before activation.

### Incremental integration

1. Establish schema protections and authoritative opening data.
2. Establish transaction-bound posting and complete locking.
3. Integrate all physical writers and documented exceptions.
4. Integrate shared readers and bilingual presentation.
5. Complete independent reconciliation.
6. Execute the complete regression, concurrency and responsive matrices.
7. Complete the heavy delivery pipeline.

## Required delivery gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Additional isolated acceptance runs:

```bash
npx jest --runInBand stock-ledger
npx jest --runInBand stock-ledger-concurrency.pg.test.ts
npx playwright test e2e/tests/stock-ledger.spec.ts --project=chromium
```

The concurrency run requires an isolated local PostgreSQL 18 target through the existing `TEST_PG_URL` pattern. Browser validation requires isolated application infrastructure.

## Completion summary

| Phase | Tasks | Count |
|---|---|---:|
| Setup | T001–T004 | 4 |
| Foundation | T005–T010 | 6 |
| US5 — Historical preservation | T011–T022 | 12 |
| US2 — Atomic posting and concurrency | T023–T041 | 19 |
| US3 — Transfers and reversals | T042–T060 | 19 |
| US1 — History and running balances | T061–T077 | 17 |
| US4 — Reconciliation | T078–T086 | 9 |
| Polish and delivery | T087–T097 | 11 |
| **Total** | **T001–T097** | **97** |

| Traceability category | Mapped |
|---|---:|
| Functional requirements | 82/82 |
| Named runtime writers | 20/20 |
| User-story acceptance scenarios | 38/38 |
| Success criteria | 21/21 |
| Normative HTTP refusals | 45/45 |
| Q7 numbered acceptance checks | 17/17 |

All implementation tasks use sequential checklist identifiers, applicable story labels and repository-relative paths. The migration number remains reserved for PM assignment.

Acceptance mapping represents planned coverage. Execution evidence is required before marking any task complete.
