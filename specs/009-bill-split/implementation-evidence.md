# Station 5.1 prerequisite inspection

Base inspected on 2026-12-16 at `df329ecf681789762b4bab7a722903084edabfbf` on
`feat/5-1-bill-split`. The lead owns all execution. No local pass or failure is claimed.

## Integration records

| Dependency | Merged record | Evidence and limits |
| --- | --- | --- |
| T002–T003 | [PR #209 (5.0)](https://github.com/lolotam/POSPAY_NEW/pull/209), `a51a2b0241c202a1317065f46f35e4be627e3788` | The base includes `src/lib/pos/restaurant-bill.ts` and `restaurant-kitchen.ts`. The [5.0 evidence](../002-order-to-kitchen-integrity/implementation-evidence.md) reports B9 and parity runs. Recheck both writers on this base. |
| T101, T103 | [PR #281 (R1–R3)](https://github.com/lolotam/POSPAY_NEW/pull/281), `15986deb1901bd42a5d44d898c41ef91d367f0be` | The PR reports passing collector and credit suites and 10/10 isolated PG18 races. These results belong to the payments change. |
| T102 | Same payments revision | Exact earning and cumulative reversals are present. Owner decision B applies. |
| T104 | [PR #168 (4.6)](https://github.com/lolotam/POSPAY_NEW/pull/168), `769b16626846bd3804106ef4556e17ec54b55cfa` | The base contains `src/lib/accounting/post-if-enabled.ts`. Its tests cover enabled, disabled, missing settings, thrown errors and nullish results raising `PostingRequiredError`. |

## D2 option B

Owner Waleed, 2026-12-16. Share ordinary admission and wallet posting. No enforced minimum or pre-tip cap. Floor at the minor unit under R2. This supersedes earlier minimum and cap assertions across the station.

## T001 consistency review

Applied the speckit-analyze review to spec, plan, research, data model, both contracts, quickstart and tasks under constitution 1.1.1. Q1–Q5, D1-B, C2 and a single integrated PR remain in scope. Older D2 minimum/cap language is superseded by the dated decision above. The current PM number supersedes 0178 in the brief. No prerequisite discovery CLI was run.

FR-038 uses restaurant_orders.total as P and restaurant_bill_parts.total as A. The allocations sum to P. For original invoices only, issued sales.total plus sales.restaurant_loyalty_reduction plus unissued A equals P plus sales.restaurant_added_tip. On completion there is no unissued term. Collections and returns do not issue another allocation. See the field references in tasks and the settlement contract.

## Fixture and migration status

The T004 helper extends the migrated restaurant fixture with B2, KWD 20.000 opening cash, T7, the maximum 40 × 50 matrix, inventory, loyalty, limits and selectable posting. Permission combinations and terminal reports are test inputs. They do not grant live access or perform terminal operations.

The base journal ended at 0174. The PM assigned 0175. The SQL and schema include the applied reduction, ancestry keys and checks. Journal index 175 and tag 0175_restaurant_bill_split precede salon leave and overtime at 0176. The numbered SQL is `drizzle/0175_restaurant_bill_split.sql`. The 0175 snapshot was assembled from 0174 with prevId 87f59c5a-c380-45d7-9f2b-2b1333e02159. A parsed read of the saved file showed 249 tables (247 baseline plus two), all 92 baseline enums, and six existing relations changed before the R1 activity_logs index addition. Snapshot ID `af4c279f-70fe-44f3-b28c-c2389300550b`. This is a static comparison. The lead must check generated metadata for drift. The salon 0176 snapshot links to this 0175 snapshot. No database operation was performed.

## Data change

0175 adds restaurant_bill_parts and restaurant_bill_part_lines and extends restaurant_orders, restaurant_order_items, kitchen_orders, sales, sale_items and payments. It also indexes activity_logs by tenant and attempt key. Forced tenant isolation, restrictive branch policies, deferred ancestry and issued-history guards protect evidence. All 25 CHECK constraints have explicit SQL names matching schema.ts, including the order, part and invoice mode checks. The migration adds no PostgreSQL enum. Existing unsplit records keep the ordinary path. The tenant erasure list adds the children before their parent. Journal index 175 follows 174 locally. Snapshot 0175 points to 0174 and retains the baseline enums. Populated upgrade, drift generation and deployment are unverified. No migration was applied.

## Implementation record, 2026-12-16

Uncommitted work in impl-5-1. The lead owns all execution. Some regression cases were added after production edits, so there is no red-first execution evidence. No tests, compilation, lint, migration replay, browser run, timing or review results are claimed. Checkboxes track authored work. Unchecked items include partial coverage.

- The POS and closed Orders adapter enter the sales transaction. It validates allocation evidence under the order lock and shares pricing, redemption, credit, inventory, shift attribution, ledger posting and replay. The receipt records the applied loyalty reduction. The parity cases include 105 points at 0.0005 for KWD 0.052, below-minimum redemption and a reduction greater than the merchandise amount with an added tip.
- Initial receivables and later receipts use sales and sale payments. Part claims refer to the original invoice and sale line. Fractional quantities are preserved separately from stock postings. Kitchen dispatch is tracked at order level.
- The bilingual panel uses the existing checkout-intent storage in a separate split scope. It supports equal and item allocations, unpaid edits, payment, subsequent collection, terminal evidence and reprinting. The Playwright suite uses SPLIT_T7_URL for preview, plus SPLIT_T7_POS_URL and SPLIT_T7_ORDERS_URL for independent writable fixtures. Supply occupied bills on entry, closed for Orders. Set SPLIT_BENCHMARK=1 for the opt-in 100-request timing samples. The PG suite requires a disposable localhost TEST_PG_URL and includes a lock-removal control.
- Coverage now includes rollback, kitchen, edit, authorization, receipt, refund, terminal and competing writer fixtures. See open work below for incomplete cases and execution gates.

## Execution inputs

- Browser previews use SPLIT_T7_URL. The POS-first and Orders-first fixtures use SPLIT_T7_POS_URL and SPLIT_T7_ORDERS_URL. To exercise both directions, provide SPLIT_T7_POS_PEER_URL and SPLIT_T7_ORDERS_PEER_URL pointing to the same respective orders through the opposite UI. Without those peer URLs only same-writer reload is covered.
- SPLIT_MAX_URL opens the unallocated 40 × 50 fixture. SPLIT_ZERO_URL opens a confirmed zero first part. SPLIT_INTERRUPTED_URL opens two unpaid parts. SPLIT_ORDINARY_URL opens an unsplit cash order. Use separate data for each mutating scenario.
- SPLIT_LIVE_URL, SPLIT_POLL_URL and SPLIT_FULL_URL each open a separate confirmed bill, with SPLIT_KITCHEN_URL and SPLIT_TABLES_URL observing the branch. FULL suppresses incremental ticket rows. It does not prove a long database transaction occurred.
- SPLIT_COLLECTION_URL opens a completed part invoice with a balance. SPLIT_RETURN_URL, SPLIT_RETURN_INVOICE and SPLIT_HISTORY_URL describe the POS, a partially returned share and its invoice detail. SPLIT_DAILY_URL and SPLIT_REPORT_URL show a submitted shift with late money and a split sales report.
- Browser checks need authenticated, populated fixtures. A skip is not evidence. Timing assertions, concurrency barriers, generated metadata and all financial outcomes remain unexecuted.
- Late terminal decisions retain the preparing cashier and opening, record the reviewer separately and reuse the posting path. A submitted closing is required for a late decision. The split decision log and offline reconciliation events share the counted-cash limit. Daily and shift reads project these rows outside submitted totals.
- Reporting reads sales, payment allocations, receipt rows and refunds separately. Quantities have exact rational text alongside the chart values. The operational payment totals are separate from GL group totals.

## Delivery status

The exact checkboxes are in [tasks.md](tasks.md). This is a source handoff for the lead. A check denotes authored scope, never a test result. Tests include both earlier and current edits.

**Authored tasks (84/104)**

T001, T002, T003, T004, T005, T006, T007, T008, T009, T010, T011, T012, T013, T014, T015, T016, T017, T018, T020, T021, T022, T023, T024, T025, T026, T027, T028, T030, T031, T032, T033, T034, T035, T036, T037, T038, T039, T040, T041, T042, T043, T045, T046, T047, T048, T049, T051, T052, T053, T054, T055, T057, T058, T059, T060, T061, T062, T064, T065, T066, T067, T069, T070, T071, T072, T073, T074, T075, T076, T077, T079, T080, T081, T082, T083, T084, T085, T086, T087, T088, T089, T090, T091, T104

**Open tasks and reasons**

- T019 — The ordinary and both split admission fixtures are authored. The inherited configured-limit PG race requires lead execution.
- T093 — Lead-only disposable TEST_PG_URL execution with lock observations.
- T094 — Lead-only populated migration replay and drift verification. Verify the chain from bill split 0175 to salon leave and overtime 0176.
- T095 — Lead-only TypeScript, lint, migration validation and full Jest runs.
- T096 — Independent integrated review requires the lead and reviewers. Delegation is excluded here.
- T097 — Await actual findings, then reproduce and rerun affected gates.
- T098 — Lead owns the diff, commit and single PR.
- T099 — PM owns GitHub review and exact-head CI disposition.
- T100 — PM owns merge. Ops owns production verification.
- T101, T102, T103 — Lead-only inherited regression runs on this exact base. The earlier payments evidence is not a local run.
- T029, T044, T050, T056 — Lead runs workflow discovery, T7 in both entry directions, ordinary checkout parity and the 60-bill comparison.
- T063, T068 — Lead measures 2 s live visibility, 20 s reconnect and 60 s delayed-commit recovery. Suppressing deltas alone cannot establish real commit latency.
- T078 — Lead runs shift and later-payment parity, with the submitted figures and approved late activity checked separately.
- T092 — Lead-only benchmark samples, Playwright discovery, quickstart and SC-001–015 results.

## Working file inventory

Paths are relative to the worktree. The list reflects the station edits present on disk, including the earlier uncommitted work. No Git CLI was used.

### Migration, specifications and messages

~~~text
drizzle/0175_restaurant_bill_split.sql
drizzle/meta/_journal.json
drizzle/meta/0175_snapshot.json
messages/ar/pos.json
messages/ar/posCheckout.json
messages/en/pos.json
messages/en/posCheckout.json
specs/009-bill-split/data-model.md
specs/009-bill-split/implementation-evidence.md
specs/009-bill-split/spec.md
specs/009-bill-split/tasks.md
~~~

### Database, branch scope and erasure

~~~text
src/lib/billing/delete-tenant.ts
src/lib/branches/inserts.ts
src/lib/branches/operations.ts
src/lib/branches/scope-coverage.ts
src/lib/db/schema.ts
src/lib/db/test-support/offline-ledger.ts
src/lib/db/test-support/restaurant-bill-split-fixture.ts
src/lib/db/test-support/split-ancestry.ts
src/lib/db/test-support/split-scenario.ts
~~~

### Routes and validation

~~~text
src/app/api/reports/payment-collection/route.ts
src/app/api/pos-opening-entries/[id]/close/route.ts
src/app/api/restaurant-orders/[id]/route.ts
src/app/api/restaurant-orders/[id]/split/route.ts
src/app/api/restaurant-orders/route.ts
src/app/api/sales/[id]/payments/route.ts
src/app/api/sales/[id]/route.ts
src/app/api/sales/route.ts
src/app/api/restaurant-tables/merge/route.ts
src/app/api/restaurant-tables/merge/[id]/route.ts
src/lib/validation/schemas/held-sales.ts
src/lib/validation/helpers.ts
src/lib/validation/schemas/restaurant.ts
src/lib/validation/schemas/sales.ts
~~~

### POS, Orders and print

~~~text
src/app/c/[slug]/accounting/reports/sales-summary/page.tsx
src/app/c/[slug]/accounting/reports/sales-by-item/page.tsx
src/app/c/[slug]/accounting/reports/payment-collection/page.tsx
src/app/c/[slug]/restaurant/kitchen/page.tsx
src/components/pos/ProductGrid.tsx
src/components/pos/LateSales.tsx
src/app/(dashboard)/sales/[id]/page.tsx
src/app/c/[slug]/pos/page.tsx
src/app/c/[slug]/sales/page.tsx
src/components/pos/BillSplitPanel.tsx
src/components/pos/CartPanel.tsx
src/components/pos/PendingAttemptDialog.tsx
src/components/pos/POSPaymentModal.tsx
src/components/pos/ReturnLookupModal.tsx
src/components/pos/RunningBillsModal.tsx
src/components/pos/ShiftCloseModal.tsx
src/components/pos/split-payment.ts
src/components/pos/TableSelector.tsx
src/components/pos/types.ts
src/components/restaurant/OrderDetailDrawer.tsx
src/components/restaurant/OrderReceipt.tsx
src/lib/print/saved-receipt.ts
~~~

### Service, accounting and reporting

~~~text
src/lib/accounting/auto-post.ts
src/lib/payments/gateways/tenant-sale-payment.ts
src/lib/pos/checkout-intent.ts
src/lib/pos/offline/late-report.ts
src/lib/pos/offline/late.ts
src/lib/pos/open-bills-version.ts
src/lib/pos/open-table-bills.ts
src/lib/pos/restaurant-bill.ts
src/lib/pos/restaurant-bill-split.ts
src/lib/pos/restaurant-kitchen.ts
src/lib/pos/shift-drawer-cash.ts
src/lib/pos/split-issuance.ts
src/lib/pos/split-terminal.ts
src/lib/reports/business-specific.ts
src/lib/reports/sales.ts
src/lib/sales/invoice-total.ts
src/lib/sales/loyalty-redemption.ts
src/lib/sales/sale-finalisation.ts
src/lib/sales/split-return.ts
src/lib/sales/tenders.ts
~~~

### Jest including PGlite

~~~text
src/__tests__/branch-scope-ratchet.test.ts
src/__tests__/branch-writers-ratchet.test.ts
src/app/api/__tests__/branch-scope-child-writes.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-accounting.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-components.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-edit.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-equal.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-guards.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-kitchen.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-on-account.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-realtime.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-recovery.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-redistribute.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-reporting.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-returns.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-sale-detail.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-settlement.pglite.test.ts
src/app/api/__tests__/restaurant-bill-split-shift.pglite.test.ts
src/app/api/__tests__/split-payment-admission.pglite.test.ts
src/app/api/__tests__/split-payment-later.pglite.test.ts
src/app/api/__tests__/split-payment-loyalty.pglite.test.ts
src/app/api/__tests__/split-payment-terminal.pglite.test.ts
src/app/c/[slug]/pos/__tests__/cart-quantity-return.test.tsx
src/app/c/[slug]/pos/__tests__/receipt-i18n.test.tsx
src/components/pos/__tests__/BillSplitPanel.test.tsx
src/components/pos/__tests__/RunningBillsModal.test.tsx
src/components/pos/__tests__/split-payment.test.tsx
src/components/pos/__tests__/split-payment-shift.test.tsx
src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts
src/lib/billing/__tests__/delete-tenant-restaurant-bill-split.pglite.test.ts
src/lib/branches/__tests__/scope-rls-operational.pglite.test.ts
src/lib/db/__tests__/restaurant-bill-split-ancestry.pglite.test.ts
src/lib/db/__tests__/restaurant-bill-split-fixture.pglite.test.ts
src/lib/db/__tests__/restaurant-bill-split-migration.pglite.test.ts
src/lib/pos/__tests__/checkout-intent.test.ts
src/lib/pos/__tests__/restaurant-bill-split.test.ts
src/lib/pos/__tests__/restaurant-bill-split-residual.test.ts
src/lib/pos/__tests__/split-terminal.test.ts
src/lib/sales/__tests__/return-amount-quantity.test.ts
src/lib/sales/__tests__/split-payment-credit.pglite.test.ts
src/lib/sales/__tests__/split-payment-loyalty.test.ts
src/lib/sales/__tests__/split-return.test.ts
src/lib/sales/__tests__/tenders.test.ts
src/lib/utils/__tests__/shift-drawer.test.ts
~~~

### PostgreSQL separately

~~~text
src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts
~~~

### Playwright

~~~text
e2e/tests/ui-workflows/12-restaurant-bill-split.spec.ts
~~~

### Inherited Jest and PGlite paths for the lead

These are comparison suites outside the station edit list.

~~~text
src/__tests__/app-role-no-update-lock-ratchet.test.ts
src/app/api/__tests__/sales-credit-limit.pglite.test.ts
src/app/api/__tests__/loyalty-exact.pglite.test.ts
src/app/api/__tests__/loyalty-redeem-lock.pglite.test.ts
src/app/api/__tests__/qa-shift-collector-drawer.pglite.test.ts
src/lib/accounting/__tests__/post-if-enabled.test.ts
~~~

### Inherited PostgreSQL comparison

~~~text
src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts
~~~
