# Implementation Plan: Station 6.8 — Customer credit limits, tags and blocks

**Branch** `inv/6.8-customers-spec` | **Date** 2026-12-19 | **Spec** [031](spec.md)
**Input** The dated owner decisions in [Clarifications](spec.md#clarifications), existing R3 implementation at `1a000c9c` and the decided inventory designs.

**Status** Owner-Decided: Walid approved D1/D3 Option 1 and D2 Option 2 (NON-DEFAULT) on 2026-12-26. See the [decision record](spec.md#decision-record--2026-12-19). Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034.

## Summary

Extend the existing locked customer check to include confirmed commitments, current policy and validated offline completion. Give POS a restricted quote from the same calculation. Keep tags independent. This package specifies future changes only.

## Technical Context

| Item | Choice |
|---|---|
| Language and dependencies | TypeScript, Next.js 16 App Router, React 19, Drizzle, existing validation, translation and ui-sdk facilities |
| Storage | PostgreSQL 18 with RLS, existing offline device store and replay history |
| Testing | Jest, PGlite, disposable local PostgreSQL for genuine races only, browser workflows |
| Platform and scope | Existing web POS and back office, six business types, company customer shared by branches |
| Performance goals | One selected-customer quote per settled cart revision, no invoice queries per customer list row, one batch allocation read per buyer, indexed customer holds and tag links. Verify query counts with 1 and 100 invoices. |
| Constraints | Server totals, exact GCC money, no duplicate credit or stock writers, redacted projections, offline queues remain recoverable |

## Constitution Check

Pre-design and post-design assessment against [v1.1.1](../../.specify/memory/constitution.md). Walid approved D1–D3 on 2026-12-26; final VII clearance now depends on the D2 Option 2 `/speckit-analyze` rerun before implementing T011–T034. Implementation evidence remains due.

| Principle | Design and verification |
|---|---|
| I. Tenant isolation | Use `withAuthTenant*` / `withTenantTransaction` and explicit tenant predicates, RLS, scoped references and two-tenant PGlite tests. Elevate only the already authorized customer's aggregate reads within this tenant. |
| II. Money | Use bigint minor units, per-line half-up, currencies from `src/lib/money/currencies.ts`, numeric scale 3 and server recomputation. KWD/BHD/OMR have 3 minor digits, SAR/AED/QAR 2. Reject total mismatch. Keep shift, per-method cash, advances, tender caps and auto-post invariants. Reproduce wrong amounts on the old path first. |
| III. Tests | Regression first. No mocked persistence, shared DB, skipped assertions or weakened suites. Run all four gates below before review. |
| IV. Migration | PM assigns `NNNN` in merge order. Add contiguous SQL, matching snapshot and increasing journal `when`. Run inside startup transaction, no private transaction wrapper or manual database commands. Repeat-safe defaults, document scope under “Data change”. No cleanup of production data. |
| V. UI | Arabic RTL and English LTR translations, Latin digits, Gregorian dates in tenant settings. Test 390/820/1024/1440 px, 44 px targets below 1024, no page overflow. Keep all table columns in smaller, internally scrollable phone tables. Move touched primitives to ui-sdk preserving exports and props. |
| VI. Safety | No secrets or production writes. Exclude environment files and graph outputs. Only lead pushes to `pospay`. Ops checks container, migration status, logs, `/api/health` and `/login` read-only after merge. |
| VII. Delivery | One station. Specify, clarify, plan, tasks, analyze, then implementation. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034. Follow [PIPELINE](../../docs/pospay/PIPELINE.md) for money/tenancy critique, independent implementation and tests, cross-family review, debate, at most three local rounds without owner extension and GitHub Codex bot. Lead commits and PM merges. |

## Project Structure

### Documentation (this feature)

[Specification](spec.md) · [Model](data-model.md) · [HTTP](contracts/api.md) · [Transactions](contracts/transactions.md) · [Tasks](tasks.md) · [Analysis](analysis.md). Research and verification instructions are included here.

### Source Code (repository root)

Keep existing folders. Proposed new files live alongside the modules below. Line numbers refer to the inspected head, not a promise of merge order.

## Phase 0 — Source review

| Evidence | Implementation consequence |
|---|---|
| `src/lib/customers/credit-limit.ts`, `customerUnpaidBalance`, `breaksCreditLimit`, `creditCapacity` and `guardReservedInvoice` | Reuse elevated allocated outstanding and strict greater-than. Today `mode === 'reserved'` can exit early without an open offline allocation. Remove that shortcut for positive invoice debt. The helper's unlimited sentinel is unsuitable for POS display. Return explicit unlimited availability. |
| `src/app/api/sales/route.ts` around 2406, 2729–2785 | Keep `ON_ACCOUNT_NEEDS_CUSTOMER`, customer lock, `consumeReservation` and localized 409. Check full blocks even when `createsReceivable` is false. Exempt actual returns. |
| `src/app/api/sales-orders/[id]/create-invoice/route.ts`, `work-orders/[id]/invoice/route.ts`, `vehicle-sales/route.ts` under the same API root | Sales-order invoices currently pass zero paid. Work invoices use verified tenders. Each calls `guardReservedInvoice`. Guard fully paid writes before any early return. Neither order header carries prepaid evidence (P3). Vehicle downPayment currently lacks matching settlement. D1 requires a verified payment writer before recognizing any down payment. |
| `src/app/api/customers/[id]/route.ts` lines 89 and 154, `customers/route.ts`, `src/lib/validation/schemas/customers.ts`, `src/components/modals/CustomerFormModal.tsx`, `src/lib/import-export/entity-config.ts` | Truthiness can turn zero or omission into null. Remove broad limit writes and floating-point form conversion. Guard import and profile paths. `customers/[id]/credit` handles store credit, a different balance. |
| `src/lib/pos/offline/{credit-server,snapshot,replay,settlement,queue}.ts` and `src/app/api/pos/offline/sync/route.ts` | Keep existing device and allocation checks, ordered actions, conflict reviews and HTTP 200 batch envelope. Bind receipt evidence to the chain outside action numbering (P2). |
| `src/lib/auth/roles.ts` and `require-fresh-permission.ts` | `manageCustomers` includes cashier. Check `manageCustomerCredit` freshly for financial policy. P1, 2026-12-19. reuse management permission `manageSettings` for vocabulary and `manageCustomers` for linking. Never infer financial authority from tags. |

## Phase 1 — Model and interfaces

1. Implement [data-model.md](data-model.md) in `src/lib/db/schema.ts`, `drizzle/NNNN_customer_credit_tags_block.sql` and `drizzle/meta/`. Register added tables in `src/lib/storage/table-modules.ts` with existing accounting triggers, scoped grants, recount and tenant erasure ordering in `src/lib/billing/delete-tenant.ts` and `src/app/api/account/companies/route.ts`.
2. Extend `src/lib/customers/credit-limit.ts` for aggregate inputs and projection. Add `policy.ts`, `order-holds.ts` and `tags.ts` beside it. Have the route own its transaction. Take the specified first-read customer mode for each path. Compute D, O and H inside one bounded withScopeElevated read in credit-limit.ts and verify scope restoration in src/__tests__/branch-writers-ratchet.test.ts. Write audit and policy atomically. Use the [transaction protocol](contracts/transactions.md) for substitution and retry.
3. Implement [HTTP contracts](contracts/api.md) with explicit response allowlists. Validate all referenced customers, orders, tags and locations under the current session. Invalidate affected quotes after commit without exposing cross-branch details. Ignore stale responses when the selected buyer or basket changes.

### Integration invariants

- **Money and source ownership.** Use the [ordered protocol](contracts/transactions.md#ordered-write-protocol) and update docs/pospay/LOCK_ORDER.md with the appointment sequence. Coordinate conversion, edit, cancellation and both work invoice routes before switching lock order. Require durable revision-bound operation receipts beyond cron cleanup. Use the same locked work buyer and substitution for POS and dedicated billing. Restore eligible remaining shares in src/app/api/sales/[id]/route.ts on void, even after a limit cut. Reject unsupported status-only fulfillment.
- **Dealership (D1 Option 1, owner-approved 2026-12-26).** Integrate verified cash and bank evidence with the sale allocation, shift, drawer, advance, idempotency and ordinary GL writers. Reconcile financed balances as buyer debt until paid. Refuse unsupported settlement and escalate missing financial support before implementation.
- **Lifecycle.** Apply the [review matrix](contracts/api.md#review-matrix) to all listed sources. D2 Option 2 resumes eligible online commitments automatically after fresh locked credit/eligibility checks once full lifts; offline Q7 still requires manual review. Retain the immutable `0188` review objects inert. Keep paid online credit-only fulfillment eligible (P4). Retain policy history on archival, prevent dependency races and reject protected raw fields before normalization. D3 Option 1 limits cashier reasons to `contact_management` and `payment_review`. Distinguish minimum total from additional payment in POSPaymentModal.
- **Inventory.** Reconcile pending fulfillment vouchers, separate work WIP and direct costs, exact void inverses, linked waste with independent physical pairs and suppressed ordinary postings per [inventory contract](contracts/transactions.md#inventory-and-accounting).
- **Offline.** PUT allocation retains active-generation precedence. Classify sealed chains before parent decisions, atomically materialize eligible parents and settlement, separate transport failure from review and quarantine, and retain receipt-only high-water evidence through crash recovery and contiguous action reconciliation. See [offline protocol](contracts/transactions.md#offline-completion-and-review).

## Phase 2 — Integration sequence

- **US1 and US2.** Guard POS, vehicle, sales and work invoices. Update confirmation, cancellation, parts, services and any source conversion using the same order lock. Keep stock reservations separate. Preserve finance writers' `lockInvoiceExposure`, `lockJournalExposure` and reconciliation locks in `src/app/api/accounting/`. Recalculate on the next read after reversal.
- **US3.** Connect customer policy management, POS quote and blocking to the route matrix. Cover appointments, salon waitlist promotion, restaurant reservations, held checkout, direct order creation and customer reassignment. Apply checks where domain helpers persist changes, including alternate entry points. Use the scoped customer from the original source even when omitted by the client.
- **US4.** Exercise settlement through `src/app/api/sales/[id]/payments/route.ts`, original sale returns and `src/lib/appointments/deposits/refunds.ts`. Keep existing authorization and reconciliation. No policy update from collections.
- **US5.** Extend `src/lib/pos/offline/`, `src/lib/validation/schemas/offline-pos.ts`, sync, snapshots, reviews and the offline audit view. Keep unresolved evidence through refresh, session recovery and replay.
- **US6.** Join tenant tags only on customer maintenance/search reads. Apply filters before counting and pagination. Do not join tags into invoice totals or pricing.
- **UI.** Update `src/app/c/[slug]/customers/page.tsx`, `src/app/c/[slug]/pos/`, `src/components/pos/` and the customer modal. Put strings in `messages/ar/` and `messages/en/`. Use the customer form without a generic limit input. Read the installed Next.js guides and ui-sdk skill and docs before implementation.

### Shared files and dependencies

The **restaurant lead owns `src/app/api/sales/route.ts`**. Supply one reviewed adapter interface, fixture inputs and expected outcomes. The lead places the pre-write decision and post-validation consumption inside the existing transaction, including split, return and replay paths. No parallel route edits. Coordinate schema, translations, offline envelope and lock order with their leads. Rebase and rerun joint fixtures after integration.

| Decided design | Boundary to reuse |
|---|---|
| [018](../018-units-of-measure/plan.md) | `src/lib/uom/` snapshots, exact base conversion, return entitlement and cumulative amount allocation |
| [019](../019-service-charge/plan.md) | Restaurant migration `0184` owns `lineKind` on sale and GL lines. Reuse `goods` and `service_charge` and coordinated extensions. No duplicate column, enum, migration or inference from item absence. Include service in amount due, exclude it from stock. |
| [025](../025-stock-ledger/plan.md) | `src/lib/inventory/stock-posting.ts`, `prepareStockPosting` and `postStockMovement`, ordered locks and mapped physical 5910 pairs |
| [026](../026-batches-expiry/plan.md) | Eligible FEFO picking, batch and serial provenance, expiry and quarantine |
| [027](../027-waste-stock/plan.md) | Authorized linked return and disposal, mapped 5500, cost visibility and original compensation |
| [028](../028-fifo-cogs/plan.md) | Warehouse FIFO COGS independent of FEFO, original-cost return at front, monetary settlements separate from physical 5910 |

These are integration dependencies, not claims that all helpers already exist on this branch. Schedule adapter tests from the contracts. Integrate against the owning changes before declaring end-to-end success. PM coordinates migration numbering and merge order.

## Verification

Run the [test map](tasks.md) with two tenants, two branches, an unrelated invoice and a restricted cashier. Verify both language directions, stale previews, failure rollback, contention and replay. Then run `npx tsc --noEmit --incremental false -p .`, `npx eslint .` (zero errors), `npm run validate:migrations` and `npx jest --ci`. Reproduce any load-only failure alone and report both results in the PR. No live migration or seeding.

## Complexity Tracking

No constitutional deviations. The hold belongs to its source order, the device allowance stays in its existing ledger and the customer balance stays derived. New persistence is limited to policy history, durable order operations, offline Q7 review evidence, device receipts and tag definitions/links. These support replay after cleanup, historical review, recovery and search. No additional debt ledger. Rerun `/speckit-analyze` for D2 Option 2 before implementing T011–T034.
