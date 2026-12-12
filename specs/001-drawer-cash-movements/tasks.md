# Tasks — Station 3.5 · Drawer cash movements

**Inputs** [Specification](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [API and UI contract](contracts/drawer-cash.md) and [validation guide](quickstart.md).

Paths start at the repository root. Each [P] group can run together within its step. Finish dependencies first. Write the listed tests before their implementation, run them against the previous behaviour and capture the expected failure. Rerun each group to green before its checkpoint. Exercise persistence through real migrations under application roles on isolated two-tenant PGlite only. Keep existing tests intact.

## Phase 1 — Setup

- [ ] T001 Verify the integration head against the collector-shift baseline in `specs/001-drawer-cash-movements/research.md` and `src/lib/pos/shift-drawer-cash.ts`. Check `src/app/api/__tests__/qa-shift-collector-drawer.pglite.test.ts` on that head and preserve its payment attribution migration. Confirm the PM's layaway ordering in `drizzle/meta/_journal.json` before T005. (FR-006, FR-013)
- [ ] T002 Prepare reusable fixtures in `src/test/fixtures/drawer-cash.ts` per `specs/001-drawer-cash-movements/quickstart.md` for separate tenants, branches, registers, roles, opening cash, posting modes, accounts and periods. Use fresh shifts and disposable identities. (FR-001, FR-010, FR-015)

## Phase 2 — Foundation for all stories

### Tests first

- [ ] T003 [P] Test the migration from open, closed and cancelled fixtures in `src/lib/db/__tests__/drawer-cash-migration.pglite.test.ts`. Verify defaults, exact amounts, foreign keys, immutability, role-sensitive approval pairs, reversal and voucher uniqueness, legacy cutoffs and no backfill. (FR-004, FR-005, FR-011, FR-013, FR-015)
- [ ] T004 [P] Prove tenant and branch isolation on reads and writes, including cross-scope references and prohibited mutations, in `src/app/api/__tests__/drawer-cash-scope.pglite.test.ts`. (FR-001, FR-002, SC-005)

### Storage and isolation

- [ ] T005 Allocate the contiguous PM slot **after the layaway migration (provisional)**. Create `drizzle/NNNN_drawer_cash_movements.sql`, `drizzle/meta/NNNN_snapshot.json` and append `drizzle/meta/_journal.json` with a strictly later `when`. Replace NNNN in both paths with the same four-digit PM number in merge order. Implement the constraints, indexes, tenant and restrictive branch policies and grants in `specs/001-drawer-cash-movements/data-model.md`. Use additive transactional DDL without BEGIN/COMMIT, data rewrites or changes to applied files. (FR-001, FR-013)
- [ ] T006 Define movement identity, ordering, tenancy and replay keys in `src/lib/db/schema.ts` per [data-model.md](data-model.md#drawer-movement) fields `pos_cash_movements.id`, `pos_cash_movements.tenant_id`, `pos_cash_movements.branch_id`, `pos_cash_movements.opening_entry_id`, `pos_cash_movements.sequence`, `pos_cash_movements.reversal_of_id` and `pos_cash_movements.idempotency_key`. (FR-001, FR-005, FR-011)
- [ ] T007 Complete the movement and approval checks in `src/lib/db/schema.ts` per [data-model.md](data-model.md#drawer-movement) fields `pos_cash_movements.actor_id`, `pos_cash_movements.actor_role`, `pos_cash_movements.posted_at`, `pos_cash_movements.posting_date`, `pos_cash_movements.kind`, `pos_cash_movements.amount`, `pos_cash_movements.currency`, `pos_cash_movements.reason`, `pos_cash_movements.auto_post_sales`, `pos_cash_movements.approval_limit`, `pos_cash_movements.approved_by_id` and `pos_cash_movements.approved_at`. Add [data-model.md](data-model.md#tenant-approval-limit) field `tenants.drawer_cash_approval_limit`. (FR-003, FR-004, FR-005, FR-015)
- [ ] T008 Extend `src/lib/db/schema.ts` for [data-model.md](data-model.md#accounts-and-vouchers) fields `accounting_settings.drawerTransferAccountId`, `accounting_settings.drawerExpenseAccountId`, `accounting_settings.drawerSafeAccountId`, `gl_entries.voucher_type` and `gl_entries.voucher_id`, and [data-model.md](data-model.md#closing-snapshot-and-lifecycle) fields `pos_closing_entries.movement_through_sequence` and `pos_closing_entries.drawer_currency`. Verify parity with T005. (FR-008, FR-010, FR-013)
- [ ] T009 Register scoped inserts and coverage in `src/lib/branches/inserts.ts` and `src/lib/branches/scope-coverage.ts`. Check lifecycle ordering in `src/lib/billing/delete-tenant.ts`, inventory in `src/__tests__/tenant-isolation-inventory.test.ts` and scale in `src/lib/db/__tests__/money-columns.pglite.test.ts`. Run T003–T004 and the branch ratchets. (FR-001, FR-004, FR-013)

**Checkpoint** Both tenants migrate cleanly with no invented handovers. Block all stories until storage and isolation tests pass.

## Phase 3 — US1 · Record cash outside a sale (P1)

**Goal** Record and review the four original kinds with correct approval, audit, retry and immediate posting behaviour.

**Independent test** Run S1 and Q1 (a)–(d) on fresh shifts. Verify 5.375 cash after S1, four references, unchanged sales, exact voucher legs when ON and no GL when OFF.

### Tests first

- [ ] T010 [P] [US1] Cover POST and GET movements and GET opening detail in `src/app/api/__tests__/drawer-cash-originals.pglite.test.ts`. Exercise S1, input boundaries, scope and role denials, wrong profile, first use, stale access, ordered history, cursors and ten retries including after close. Test changed payload conflicts and intentional equal handovers. Add the 1,000-row paging and grouped query regression in `src/app/api/__tests__/drawer-cash-volume.pglite.test.ts`. (FR-001–005, FR-013, SC-001, SC-002, SC-005)
- [ ] T011 [P] [US1] Cover GET/PUT limit settings and POST approval cases (a)–(d) in `src/app/api/__tests__/drawer-cash-approval.pglite.test.ts`. Test both controlled kinds and modes, equality, exemptions, role and limit changes, invalid and foreign approvers, success and refusal audit contents, credential exclusion, replay and audit rollback. (FR-002, FR-015, SC-006)
- [ ] T012 [P] [US1] Cover GET/PUT accounting settings and S1 journals in `src/app/api/__tests__/drawer-cash-posting.pglite.test.ts`. Assert mapping access, exact legs, balances, absent settings versus failed read, closed periods, skipped or incomplete journal and failed account update rollback including approval evidence. (FR-005, FR-010, SC-002)
- [ ] T013 [P] [US1] Reproduce omitted movements in `src/lib/utils/__tests__/shift-drawer.test.ts` and assert exact signed totals, unchanged trade and card, method inclusion, currency and range boundaries. (FR-004, FR-006, FR-009, SC-001)
- [ ] T014 [P] [US1] Test confirmation, solo recording, conditional prompts, local decline, refusal, unresolved retry, cart retention, empty history and refresh failure in `src/components/pos/__tests__/drawer-cash-entry.test.tsx`. (FR-003, FR-005, FR-014, FR-015, SC-004)
- [ ] T015 [P] [US1] Exercise two competing withdrawals and opening cancellation versus recording in both serial orders in `src/app/api/__tests__/drawer-cash-ordering.pglite.test.ts`. Verify the shared lock precedes balance reads and cancellation checks. (FR-007, FR-012, SC-003)

### Implementation

- [ ] T016 [US1] Register `recordDrawerCash` and validate overrides in `src/lib/auth/roles.ts` and `src/lib/validation/schemas/role-permissions.ts`. Validate strict original movement, history, limit and account payloads in `src/lib/validation/schemas/pos.ts` and `src/lib/validation/schemas/accounting.ts` per [data-model.md](data-model.md#drawer-movement) fields `pos_cash_movements.kind`, `pos_cash_movements.amount`, `pos_cash_movements.reason` and [data-model.md](data-model.md#tenant-approval-limit) field `tenants.drawer_cash_approval_limit`. (FR-002–004, FR-015)
- [ ] T017 [P] [US1] Implement confirmation-time recorder and distinct approver checks in `src/lib/pos/drawer-cash-approval.ts`. Reuse throttled tenant authentication without session changes, enforce FR-015, reject explicit self-approval, discard credentials and return the contract refusal code. (SC-006)
- [ ] T018 [P] [US1] Implement exact account checks and balanced original posting in `src/lib/accounting/validate-config.ts`, `src/lib/accounting/auto-post.ts` and `src/lib/accounting/gl.ts` per [data-model.md](data-model.md#accounts-and-vouchers) fields `accounting_settings.defaultCashAccountId`, `gl_entries.debit` and `gl_entries.credit`. Lock accounts consistently and fail on any absent leg or update. (FR-004, FR-010)
- [ ] T019 [P] [US1] Aggregate indexed shift totals independently of pages in `src/lib/pos/shift-drawer-cash.ts`. Update `src/lib/utils/pos-calculations.ts` for bigint fils, trade-only F3 kept amounts, corrections, expected cash and reconciled method selection. Preserve collector-shift and legacy attribution. (FR-004, FR-006, FR-009)
- [ ] T020 [US1] Coordinate tenant predicates, scope, opening lock, authorised replay, custody, available cash, sequence and atomic movement creation in `src/lib/pos/open-shift.ts` and `src/lib/pos/drawer-cash-movements.ts`. Read the limit and [data-model.md](data-model.md#accounts-and-vouchers) field `accounting_settings.auto_post_sales` together. Apply T017–T019, Q5 B, rollback and scoped collision recovery. (FR-001, FR-005, FR-007, FR-010, FR-015)
- [ ] T021 [US1] Write success evidence via `logActivityTx` in `src/lib/pos/drawer-cash-movements.ts` per [data-model.md](data-model.md#audit-trail) fields `activity_logs.tenant_id`, `activity_logs.user_id`, `activity_logs.action`, `activity_logs.entity_type`, `activity_logs.entity_id` and `activity_logs.metadata`. Record refusals separately, notify only after commit and avoid duplicate audits. (FR-005, FR-015)
- [ ] T022 [P] [US1] Implement scoped POST and paginated GET in `src/app/api/pos-opening-entries/[id]/cash-movements/route.ts` with the contract's exact fields, status codes and replay response. (FR-001–005, FR-015)
- [ ] T023 [P] [US1] Expose the live summary and authorised limit in `src/app/api/pos-opening-entries/[id]/route.ts`. Reject opening cancellation under lock when movement history exists. (FR-006, FR-012, FR-013)
- [ ] T024 [P] [US1] Implement company-only GET/PUT in `src/app/api/pos/drawer-cash-settings/route.ts` and extend `src/app/api/accounting/settings/route.ts` for combined mapping validation. Audit limit changes without activating accounting. (FR-010, FR-015)
- [ ] T025 [US1] Localise permission, settings, review, refusal, retry and posting labels in `messages/ar/settings.json`, `messages/en/settings.json`, `messages/ar/accounting.json`, `messages/en/accounting.json`, `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`. (FR-014, FR-015)
- [ ] T026 [P] [US1] Expose the permission in `src/app/c/[slug]/settings/role-permissions/page.tsx` and the independent limit and finance mappings in `src/app/c/[slug]/accounting/settings/page.tsx`, including when accounting is inactive for the limit. (FR-002, FR-010, FR-014, FR-015)
- [ ] T027 [P] [US1] Build `src/components/pos/DrawerCashDialog.tsx` and `src/components/pos/DrawerCashHistory.tsx` with conditional approval, safe draft recovery, explicit retries, cursor navigation and audit and posting evidence. (FR-003, FR-005, FR-014, FR-015)
- [ ] T028 [US1] Connect shift actions and refresh to `src/components/pos/ProductGrid.tsx`, `src/components/pos/ShiftStatus.tsx`, `src/app/c/[slug]/pos/page.tsx` and `src/app/(dashboard)/pos/page.tsx`. Run T010–T015, including `src/app/api/__tests__/drawer-cash-volume.pglite.test.ts`. (FR-001, FR-014, SC-004)

**Checkpoint** Demonstrate S1 and Q1 locally. Keep the station off live tills until refund, close and correction work is complete.

## Phase 4 — US2 · Count the drawer and print Z (P1)

**Goal** Use one available balance for cash refunds and counts. Reprint each close exactly as saved.

**Independent test** Seed S1 without the entry UI. Run S2, S4 and S5. Compare cash 7.625, card 6.125, shortage 0.025, the original cancelled Z and new 8.625 closing. Test equality and excess against both refund caps.

### Tests first

- [ ] T029 [P] [US2] Reproduce wrong available cash before the refund change in `src/app/api/__tests__/drawer-cash-refunds.pglite.test.ts`. Cover S4, original-tender ceilings, pending-sale exclusion, F3, later collection, legacy attribution and both orders of drop versus refund. (FR-006, FR-007, SC-001, SC-003)
- [ ] T030 [P] [US2] Exercise GET opening preview, POST close and GET closing detail in `src/app/api/__tests__/drawer-cash-close.pglite.test.ts`. Test S2, missing and duplicate counts, zero net, stale and missing sequence, both close orderings, precision bounds, posting OFF and residual-only variance. (FR-006–010, SC-001, SC-003)
- [ ] T031 [P] [US2] Test closing cancellation, reclose, closing list, daily summary and Z reprint by ID in `src/app/api/__tests__/drawer-cash-z.pglite.test.ts`. Cover S5, failed variance reversal, legacy null cutoff, missing counts, later collections, changed settings and scope denials including a cashier looking up another holder's Z. (FR-001, FR-008, FR-012, FR-013, SC-005)
- [ ] T032 [P] [US2] Test count refresh, retry, exact text, mandatory cash and paginated print in `src/components/pos/__tests__/drawer-cash-close.test.tsx`. Include approval evidence, OFF status and the cancelled label. (FR-008, FR-009, FR-014, SC-004)

### Implementation

- [ ] T033 [US2] Validate the preview sequence and method actuals in `src/lib/validation/schemas/pos.ts`. Carry the exact cash and trade split through `src/lib/pos/shift-drawer-cash.ts` for live and cutoff reads. (FR-006, FR-008, FR-009)
- [ ] T034 [P] [US2] Enforce the locked shared balance on cash returns in `src/app/api/sales/route.ts`, retaining tender caps, pending-sale exclusion and existing error fields. (FR-006, FR-007)
- [ ] T035 [P] [US2] Preserve exact residual variance and cancellation through `src/lib/accounting/auto-post.ts` and `src/lib/accounting/gl.ts` with rollback on failed reversal. (FR-004, FR-009, FR-012)
- [ ] T036 [US2] Update `src/app/api/pos-opening-entries/[id]/close/route.ts` and `src/app/api/pos-opening-entries/[id]/route.ts` to lock, compare preview, validate counts and persist reconciliation, cutoff, currency, sales and residual variance atomically. Return the submitted snapshot for an active close. (FR-006, FR-008–010)
- [ ] T037 [US2] Enforce shift-holder or scoped supervisor reads on each page and reprint. Implement scoped historical pages and atomic cancellation in `src/app/api/pos-closing-entries/[id]/route.ts`. Retain reconciliations and immutable movement evidence. Separate cancelled history from active totals in `src/app/api/pos-closing-entries/route.ts` and `src/app/api/pos-daily-summary/route.ts`. (FR-008, FR-012, FR-013)
- [ ] T038 [US2] Translate count, recount, cancelled status and Z fields in `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`. Render exact reconciled methods, draft counts and stale-preview recovery in `src/components/pos/ShiftCloseModal.tsx` and `src/components/pos/PaymentMethodReconciliationTable.tsx`. (FR-008, FR-009, FR-014)
- [ ] T039 [US2] Implement scoped closing selection, immediate Z and all-page print in `src/components/pos/ShiftZReport.tsx`. Wire both POS pages `src/app/c/[slug]/pos/page.tsx` and `src/app/(dashboard)/pos/page.tsx` to the closing reference. Run T029–T032. (FR-008, FR-014, SC-004, SC-005)

**Checkpoint** Reconcile S2, S4 and S5 with stored figures. A stale count cannot close the drawer.

## Phase 5 — US3 · Trace and correct a handover (P1)

**Goal** Explain all journal outcomes and reverse an original once with a reason.

**Independent test** Seed four S1 originals and their vouchers. Run S3 and all four Q5 B mode pairs. A 0.375 correction restores 5.750 for S3, with five vouchers and no variance.

### Tests first

- [ ] T040 [P] [US3] Cover POST reversal in `src/app/api/__tests__/drawer-cash-reversal.pglite.test.ts`. Include scope, reason, closed and foreign targets, client overrides, replay, competing keys, duplicate, chain, overdraw, opening cancellation after full correction and reversal racing close. (FR-001–005, FR-007, FR-011, FR-012, SC-002, SC-003)
- [ ] T041 [P] [US3] Exercise S3 and all mode pairs in `src/app/api/__tests__/drawer-cash-reversal-posting.pglite.test.ts`. Check each kind, original account deltas, remapping, missing historical legs, failed reversal rollback, no backfill, audit linkage and reprint before and after correction. (FR-008, FR-010, FR-011, SC-001, SC-005)
- [ ] T042 [P] [US3] Check restricted actions, reason confirmation, opposite direction, retry, status and linked references in `src/components/pos/__tests__/drawer-cash-reversal.test.tsx`. (FR-002, FR-008, FR-011, FR-014, SC-004)

### Implementation

- [ ] T043 [US3] Validate the reversal-only payload in `src/lib/validation/schemas/pos.ts` and implement historical leg verification and current inverse mapping in `src/lib/accounting/auto-post.ts` and `src/lib/accounting/gl.ts`. (FR-003, FR-010, FR-011)
- [ ] T044 [US3] Extend `src/lib/pos/drawer-cash-movements.ts` for supervisor access, locked original lookup, single full compensation, fresh posting decision, reversal audit and replay. Derive direction, check cash and return links only within the requested cutoff. (FR-002, FR-005, FR-007, FR-011, FR-015)
- [ ] T045 [US3] Implement POST in `src/app/api/pos-opening-entries/[id]/cash-movements/[movementId]/reverse/route.ts` with the same tenant transaction, scoped errors and committed responses. (FR-001, FR-011)
- [ ] T046 [US3] Localise reversal actions in `messages/ar/posCheckout.json` and `messages/en/posCheckout.json`. Add correction confirmation and tracing to `src/components/pos/DrawerCashHistory.tsx` and `src/components/pos/ShiftZReport.tsx`. Run T040–T042. (FR-008, FR-011, FR-014)

**Checkpoint** Reversal failures leave the original eligible. Each successful reversal affects the drawer once and keeps the original evidence.

## Phase 6 — Polish and delivery checks

- [ ] T047 [P] Rerun T010's volume test with 1,000 movements in `src/app/api/__tests__/drawer-cash-volume.pglite.test.ts`. Check indexed tenant and shift filters, one grouped totals read per summary, bounded pages, stable totals, no per-row queries and all closing references exactly once. (FR-008, SC-005)
- [ ] T048 [P] Run the presentation and print matrix in `specs/001-drawer-cash-movements/quickstart.md` on both POS surfaces and settings. Check all eight language and width combinations, company midnight, keyboard, cart, refresh, credential clearing and 1,000 printed references. (FR-014, SC-004)
- [ ] T049 Run the walkthrough, regression matrix and focused suites in `specs/001-drawer-cash-movements/quickstart.md`. Check `src/components/pos/__tests__/ShiftCloseModal.test.tsx`, `src/components/pos/__tests__/PaymentMethodReconciliationTable.test.tsx` and `src/app/api/__tests__/shift-expected-cash.pglite.test.ts` alongside `src/app/api/__tests__/qa-shift-collector-drawer.pglite.test.ts` and `src/app/api/__tests__/qa-shift-collection-due.pglite.test.ts` on the integration head. (SC-001–006)
- [ ] T050 Lead runs `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (zero errors), `npm run validate:migrations` and `npx jest --ci` before review per `.specify/memory/constitution.md`. Require isolated passes and PR disclosure for load-only failures. Rerun gates after fixes. (All stories, SC-001–006)
- [ ] T051 Follow `docs/pospay/PIPELINE.md` subject to `.specify/memory/constitution.md` for heavy review and handoff. Record exact head, PM number, Data change scope, evidence and findings in the station PR. Lead alone commits, PM coordinates review and merge, ops checks the container, migrations, logs, `/api/health` and `/login` read-only after merge. (All stories, SC-001–006)

## Dependencies and execution order

Setup precedes foundation. T005 waits for PM numbering. Start shared reader integration on the collector-shift head identified in T001. Foundation precedes US1. US2 and US3 both build on US1's shared reader and command transaction. Implement US2 before US3 for the shared GL, validation and Z files. Seed fixtures directly for independent story tests. All stories precede Phase 6.

| Parallel examples | Execution order |
| --- | --- |
| Foundation | T003 and T004 together before T005 |
| US1 | T010–T015 together. After T016, T017–T019 together. After T021, T022–T024 together. After T025, T026 and T027 together. |
| US2 | T029–T032 together. After T033, T034 and T035 together. |
| US3 | T040–T042 together before T043 |
| Final | T047 and T048 together before T049 |

## Implementation strategy

Use US1 as the local MVP. Add count and Z, then correction, validating each increment before moving on. Ship all three in one station PR. Use explicit tenant filters and tenant transaction helpers for every database path. Before UI tasks follow `.agents/skills/ui-sdk/SKILL.md` and `node_modules/@ui-sdk/react/docs/llms.txt`. Check `node_modules/@ui-sdk/react/docs/core.md` and read `node_modules/@ui-sdk/react/docs/rendering.md` for new components. Migrate touched controls with compatible props and exports and use ui-sdk for new components wherever available. Keep translations paired.

Use different model families for implementation and review. Follow Principle VII for Codex sol read-only review, M4 debate, at most three local rounds without owner approval, then GitHub Codex bot review. Push only to `pospay`. Keep secrets, environment files and graph output out of commits. No production writes.
