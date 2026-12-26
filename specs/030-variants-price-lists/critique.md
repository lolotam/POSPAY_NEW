# Critique (astra 6.3 high, read-only, 2026-12-19)

# Adversarial review — 030 Variants & Price Lists

**Verdict: BLOCKED before implementation.**  
**5 critical, 10 high, 5 medium findings.**

Read-only review against constitution v1.1.1, specifications 018/025/026/027/028 and the current application code. No files changed. No implementation tests or migrations executed.

## Critical

### 1. Exchange settlement has no defined accounting representation

**Location** — `contracts/checkout.md:44–48`, `data-model.md:72–82`, `tasks.md:T039`

The exchange contract internally applies the original refund credit against the replacement invoice. The existing accounting engine has no defined exchange settlement component. `src/lib/accounting/auto-post.ts:528–679` handles refund tenders, receivable reductions, store credit and ordinary sale receivables separately.

Returning 5.000 KWD and selling 6.500 KWD could produce fictitious cash movements, an unpaid replacement invoice or an unreconciled receivable despite collecting the correct 1.500 KWD.

**Fix** — Specify the exact journal entries, invoice payment state, internal credit allocation and reconciliation for positive, negative and zero differences. Add balanced GL assertions with `autoPostSales` enabled and disabled. Explicitly extend the settlement and accounting helpers.

### 2. Replacement refund rights cannot be reconstructed reliably

**Location** — `contracts/checkout.md:46`, `data-model.md:76–82`, `spec.md:FR-018–019`

The existing refund engine derives entitlement from payment rows, applied amounts and prior refunds in `src/lib/sales/tenders.ts:501–571,754–855`. The proposed exchange record stores only the linked documents and signed difference.

An original 5.000 KWD card payment exchanged for a 6.500 KWD replacement with 1.500 KWD cash creates two distinct funding sources. A later full return must preserve both ceilings. The difference alone cannot establish them.

**Fix** — Persist immutable, tenant-qualified allocations between original payment rights, internal exchange credit and replacement settlement. Test subsequent partial returns, multiple exchanges, mixed tenders, credited overpayments and final exhaustion. Prevent double consumption across the entire chain.

### 3. Existing item barcode can deduct the wrong physical quantity

**Location** — `contracts/catalogue.md:16`, `spec.md:AC-FR-008.1`

The catalogue contract says a member barcode uses the sale default. **018 FR-071 explicitly requires existing item barcodes to resolve to the base unit unless deliberately reassigned.** Sale defaults are independently configurable under 018 FR-007.

Changing the default to a 24-piece carton could turn one retained piece barcode scan into a 24-piece deduction.

**Fix** — Preserve the original item barcode's base mapping. Use the sale default only for ordinary product selection. Add an AC with a carton sale default, retained piece barcode and separate carton barcode.

### 4. Company-wide catalogue mutations lack the existing company-scope gate

**Location** — `contracts/catalogue.md:7,13–14`, `tasks.md:T014–T015`

Family creation and sibling insertion specify `manageItems` without explicitly requiring company-wide authority. Existing item creation and editing require `requireCompanyScreen()` in `src/app/api/items/route.ts:387` and `src/app/api/items/[id]/route.ts:113`.

`src/lib/branches/scope-coverage.ts:665` explicitly classifies catalogue creation as a company-wide operation. A branch-restricted stock manager can otherwise change shared product identities.

**Fix** — Require company scope for family creation, conversion, membership changes, shared labels and code mutations. Add `403 COMPANY_SCOPE_REQUIRED` fixtures for branch-limited actors holding `manageItems`, including direct API and import paths.

### 5. Partial invoicing can create or lose minor units

**Location** — `data-model.md:58–70`, `contracts/checkout.md:17,23`, `spec.md:FR-013–014`

The model tracks accepted quantity and remaining quantity without defining cumulative monetary allocation for partial fulfillment. The existing sales-order invoice route multiplies price by each fulfilled quantity in `src/app/api/sales-orders/[id]/create-invoice/route.ts:197`.

One accepted 1.000 kg line at 1.001 KWD invoiced as two 0.500 kg portions can produce 0.501 + 0.501 = **1.002 KWD** against a 1.001 KWD commitment.

AC-FR-014.1 correctly covers two independently accepted lines. Splitting one existing line is a different operation.

**Fix** — Persist the accepted monetary entitlement and cumulative allocations for gross, discount, tax and other applicable components. Allocate the residual to the final fulfillment. Test partial invoicing, cancellation, reversal and reissue using 018's cumulative allocation principles.

## High

### 6. Authorized price overrides conflict with the new refusal contract

**Location** — `spec.md:AC-FR-014.3`, `contracts/checkout.md:19,23`, `plan.md:71`

The spec mandates `400 TOTAL_MISMATCH` for a forced stale direct price. Existing 018 FR-036 pricing protections require `403 RATE_CHANGE_NOT_ALLOWED` when an unauthorized actor changes the applicable rate.

The real checks in `src/lib/pos/profile-rules.ts:238–254` compare against catalogue prices. `src/app/api/sales/route.ts:2202–2257` and `src/lib/pos/restaurant-bill.ts:77–88` currently source those prices from item pricing.

A legitimate scoped price could therefore be rejected as an unauthorized override.

**Fix** — Define the resolved scoped rate as the authorized baseline. Distinguish unauthorized rate changes, authorized overrides, forged saved evidence and incorrect totals. Add separate ACs with `allowRateChange` on and off, including modifiers and weighed products.

### 7. The main POS cart implementation is missing from the task plan

**Location** — `tasks.md:T028,T032,T034`, `plan.md:50`

`src/app/c/[slug]/pos/page.tsx:1712–2017,2099–2136,3568` calculates prices from `sellingPrice`, merges matching lines, changes quantities and constructs checkout payloads.

The plan assigns `ProductGrid` and `CartPanel` changes without assigning the parent POS state and submission logic. Existing merging can destroy distinct accepted additions even when their displayed prices happen to match.

**Fix** — Add an explicit task covering every POS addition path, barcode handling, weighted items, modifiers, quantity changes, hold restoration and submission. Use accepted-line identity throughout. Test Q6 through the actual POS workflow.

### 8. Exchange lock ordering is incomplete and conflicts with existing profile locking

**Location** — `plan.md:74–78`, `tasks.md:T011,T042`

The plan places profile binding locks after 11b. Existing shift resolution already locks the profile and cashier assignment immediately after the opening entry in `src/lib/branches/operations.ts:317–355,388–396`.

The exchange additionally needs both `INV` and `RTN` counters, original tender allocations, accepted-line claims and potentially multiple warehouses. Their relative ordering is unspecified.

**Fix** — Publish one complete lock matrix extending 028 §9 and `docs/pospay/LOCK_ORDER.md`. Reuse early profile protection, distinguish pricing advisory locks from profile row locks, sort both document counters at stage 10, retain FIFO at 11c.2 before serials and acquire the complete accounting union once. Add opposing exchange, profile-rebinding and publication races.

### 9. HTTP idempotency conflicts use the wrong status

**Location** — `contracts/checkout.md:15,48`, `spec.md:AC-FR-019.1`

The package assigns `409 IDEMPOTENCY_CONFLICT` to changed HTTP commands. The existing handler in `src/lib/idempotency/server.ts:212`, 027's waste contract and 028 §11 distinguish:

- `422 IDEMPOTENCY_CONFLICT` for changed HTTP request content.
- `409 IDEMPOTENCY_CONFLICT` for conflicting durable stock-posting identity.
- `503 REQUEST_IN_PROGRESS` for an outstanding command.

**Fix** — Preserve that distinction across accepted lines, exchanges and inherited return routes. Add pending-command and conflicting-retry ACs.

### 10. Durable replay of price additions is unspecified

**Location** — `data-model.md:52–70`, `contracts/checkout.md:9–17`, `tasks.md:T032`

The contract promises the original result on repeated commands, including first-cart creation. The accepted-line model contains no durable command identity or fingerprint. Existing idempotency records are deleted after seven days by `src/app/api/cron/cleanup-idempotency-keys/route.ts:27`.

A delayed retry can recreate a previously accepted or cancelled addition after cache expiry.

**Fix** — Define durable identities for initial cart creation, additions, reductions and transfers. Bind actor, membership, source and canonical content. Test replay after cache cleanup, transfer, cancellation and permission revocation.

### 11. Offline conflict handling omits the actual synchronization client

**Location** — `contracts/checkout.md:29–33`, `tasks.md:T031,T035`

The new contract requires HTTP 409 with ordered results for `PRICE_UNPROVEN`. `src/lib/pos/offline/sync.ts:209–227` currently throws on any non-success response before consuming those results.

The task list omits this client. It also omits the offline sales UI, where `src/components/pos/OfflineBills.tsx:82–83` calculates prices from the flat product price.

**Fix** — Extend the 018/026 conflict-envelope parser for pricing conflicts, including mixed batches. Update offline item selection and local calculation. Verify confirmed siblings are acknowledged and never reposted while dependent actions remain blocked.

### 12. Published prices are not bound to a mapping revision

**Location** — `data-model.md:41–44`, `contracts/catalogue.md:44,48`

018 permits changing an existing mapping from factor 24 to 20. A published carton row references only `itemUnitId`. Its approved quantity basis, cost comparison and clearance reason can silently change meaning when the mapping changes.

**Fix** — Define the policy for changed factors, increments, mapping eligibility and deactivation. Bind publication evidence to the approved mapping revision and require explicit revalidation where the commercial meaning changes. Preserve all historical accepted snapshots. Add edit-versus-publication and edit-versus-checkout races.

### 13. Below-cost publication compares potentially incompatible monetary bases

**Location** — `contracts/catalogue.md:46–50`, `spec.md:FR-007`

Publication compares the offered price against cost. Sale-time detection explicitly uses net merchandise revenue excluding tax. The publication rule leaves tax-inclusive pricing unresolved.

For example, a tax-inclusive 2.100 KWD price containing 0.100 KWD tax yields 2.000 KWD merchandise revenue. With cost 2.050 KWD, comparing the displayed amount misses a known loss.

The fallback also needs to distinguish proven zero cost from unknown cost. `items.costPrice` defaults to zero in `schema.ts:1971`.

**Fix** — Define the same tax-exclusive comparison basis at publication and sale, exact FIFO quantity selection and explicit cost provenance. Cover inclusive taxes, genuine zero cost, unknown cost, partial-layer coverage and later cost corrections.

### 14. Exchange void and reversal behavior is undefined

**Location** — `spec.md:FR-017–019`, `contracts/checkout.md:35–48`, `tasks.md:T039–T040`

The normal void route in `src/app/api/sales/[id]/route.ts:971` refuses direct return voids. An exchange replacement is still an ordinary sale unless explicitly protected.

Voiding only the replacement could restore its stock and reverse revenue while leaving the original return and consumed credit in place.

**Fix** — Define a linked reversal operation or explicitly prohibit independent voids of exchange documents. Cover subsequent returns, active-return restrictions, settlement reversal, historical FIFO allocations and replay.

### 15. The waste-return AC contradicts the inherited auto-post policy

**Location** — `spec.md:AC-FR-017.3`, `contracts/checkout.md:26–27,37`

The AC unconditionally requires a 1.000 KWD debit to 5500 for an original-cost waste return.

027 FR-035 and 028 §13.2 require ordinary customer-return cost legs to be suppressed together when sales auto-posting is disabled. Standalone waste retains independent posting. Required physical rounding remains independent in both cases.

**Fix** — Parameterize the AC by original posting evidence and auto-post policy. Verify measured loss, COGS reversal, Inventory, 5500 and 5910 separately. Include the suppressed case without a configured adjustment account.

## Medium

### 16. Product eligibility does not explicitly handle gift cards or recipe associations

**Location** — `data-model.md:21,29`, `spec.md:FR-001`, `tasks.md:T015`

`schema.ts:1985,2024,3417–3432` stores item kind, gift-card status and recipe associations independently. A product-kind check alone cannot enforce Q1.

Gift cards have separate liability accounting and are explicitly non-returnable in `src/app/api/sales/route.ts:1994`.

**Fix** — Define eligibility from actual fields and linked recipe records. Exclude gift cards from ordinary variant/exchange logic and define the precise recipe-size exclusion. Guard subsequent recipe attachment and item-kind changes.

### 17. Family creation can accept opening-stock fields through standard item input

**Location** — `contracts/catalogue.md:13–14`, `data-model.md:29`, `spec.md:FR-002`

The conversion endpoint accepts siblings with standard product fields. The existing item schema accepts `currentStock` in `src/lib/validation/schemas/items.ts:47`, while Q2 requires every new sibling to start empty.

**Fix** — Define a dedicated strict sibling schema excluding opening balances, reservations, valuation evidence, lots and serial identities. Test nonzero `currentStock` and nested inventory fields with atomic rollback.

### 18. Inherited reference errors need explicit endpoint precedence

**Location** — `contracts/catalogue.md:3–7`, `spec.md:AC-FR-004.1–2`, `contracts/checkout.md:37–44`

The general contract assigns `404 ITEM_NOT_FOUND`, `404 WAREHOUSE_NOT_FOUND` and `403 FORBIDDEN`. Existing 018 contracts require `400 UOM_REFERENCE_INVALID` for inaccessible structured references, `403 UOM_PERMISSION_DENIED` on applicable UOM operations and `404 UOM_BARCODE_NOT_FOUND` for invisible scan matches.

The statement preserving inherited errors does not resolve overlapping cases.

**Fix** — Add an endpoint-specific precedence table distinguishing new catalogue resources, structured UOM commands, barcode lookup, inherited returns and exchange previews. Test foreign-tenant and same-tenant excluded-branch references separately.

### 19. A stale draft can become valid again after publication and withdrawal

**Location** — `data-model.md:40,50`, `spec.md:FR-006`

A null predecessor asserts that no revision is active. Draft A can be created against an empty scope, another revision published and withdrawn, then A published because the active revision is null again.

The current concurrent replacement AC does not cover this sequence.

**Fix** — Use a persistent scope generation or immutable last-transition identity. Validate it on publication and withdrawal. Add an empty–active–empty stale-draft AC.

### 20. The analysis report overstates coverage and readiness

**Location** — `analysis.md:3–31,110–112`, `plan.md:23–35`

The report claims zero ambiguities, complete coverage and no constitutional issues. Mapping AC identifiers to tasks does not establish behavioral coverage.

Missing acceptance cases include:

- Original barcode with a non-base sale default.
- Fractional partial fulfillment and reversal.
- Exchange-funded replacement refunds.
- Independent replacement void attempts.
- Profile rebinding during checkout.
- Offline mixed-result processing through the real client.
- Unauthorized overrides versus incorrect totals.
- Return-related waste with auto-post disabled.

**Fix** — Reopen the analysis, map each missing behavior to an executable test and implementation owner, and reassess constitutional compliance after correcting the contracts.

## Verified accounting and inventory decisions

The following existing choices are correct and should be retained:

- **5500 Stock Adjustment** for ordinary waste, matching `defaultStockAdjustmentAccountId`.
- **5910 Stock rounding differences** for physical valuation residuals, introduced by 025. Its absence from the current `default-coa.ts` is an upstream integration dependency.
- The **10.000 KWD / 24** example correctly produces a 10.008 KWD movement valuation and opposite 0.008 KWD rounding entries.
- Physical FEFO selection remains independent of warehouse FIFO cost.
- Q4 scope ranking and Q5 exact-unit fallback precedence are correctly represented.

**Recommended disposition:** Resolve findings 1–15 before implementation. Obtain explicit owner decisions for unresolved exchange reversal and mapping-change behavior under constitution VII. Re-run the specification consistency review afterward.

## Resolution

Rework of 2026-12-19. Original critique and numbering above are preserved. Locations below use the revised task IDs. “Resolved” describes the specification only. Findings 12 and 14: Owner-approved (Walid), 2026-12-26 — Option 1 for each. A final `/speckit-analyze` confirmation remains required under Constitution VII before implementation.

| Finding | Disposition | Fix location | Test and implementation tasks |
| --- | --- | --- | --- |
| 1 · Critical · Exchange settlement | Resolved | [Journal matrix](contracts/checkout.md#journal-matrix), [Exchange](data-model.md#exchange), AC-FR-019.4 cover three signs, paid balances and both posting modes. | T040, T008, T041 |
| 2 · Critical · Refund rights | Resolved | [Funding rights](contracts/checkout.md#settlement-and-funding-rights), Funding fields, AC-FR-019.5 conserve applied receipts across descendants. | T040, T008, T041 |
| 3 · Critical · Piece barcode | Resolved | [Scan operation](contracts/catalogue.md#operations), Item.barcode, AC-FR-008.3 separate retained base from carton default. | T023, T032, T015, T027, T033 |
| 4 · Critical · Company scope | Resolved | [Authorization](contracts/catalogue.md#authorization-and-response-order), conversion transaction, AC-FR-004.3 include imports. | T003, T011, T014–T015 |
| 5 · Critical · Partial invoices | Resolved | [Partial fulfillment](contracts/checkout.md#partial-fulfillment), Line and Allocation components, AC-FR-013.3 preserve residuals and exact reversals. | T029, T007, T034–T035 |
| 6 · High · Overrides | Resolved | [Rate validation](contracts/checkout.md#pos-and-rate-validation), AC-FR-014.2–5 distinguish evidence, authority and totals. | T029–T030, T032, T036 |
| 7 · High · Parent cart | Resolved | [POS flow](contracts/checkout.md#pos-and-rate-validation), AC-FR-013.5 cover addition through submission by accepted ID. | T032, T033–T034 |
| 8 · High · Lock order | Resolved | [Lock matrix](plan.md#locking-and-failure-boundaries), AC-FR-009.4 and AC-FR-018.5 cover rebinding and opposing exchanges. | T044, T011, T019–T020, T026, T041 |
| 9 · High · Retry statuses | Resolved | [Replay table](contracts/checkout.md#command-identity-and-replay), AC-FR-013.4 and AC-FR-019.1/6 separate HTTP 422, stock 409 and pending 503. | T029, T040, T034, T041 |
| 10 · High · Durable commands | Resolved | [Command fields](data-model.md#accepted-lines-and-fulfillment), replay table, AC-FR-013.4 cover cleanup and revocation. | T029, T007, T034–T035 |
| 11 · High · Offline client | Resolved | [Offline](contracts/checkout.md#offline), AC-FR-015.3 cover picker, ordered 409 and restart. | T031, T037 |
| 12 · High · Mapping edits | Owner-approved (Walid), 2026-12-26 — Option 1 | [Transition guards](contracts/catalogue.md#transition-guards), Mapping.saleRevision, Price.mappingEvidence, AC-FR-006.4 exclude changed rows until republication. | T017, T044, T006, T020, T022, T026 |
| 13 · High · Cost basis | Resolved | [Below-cost sale](contracts/catalogue.md#below-cost-sale), Event.evidence, AC-FR-007.4–5 cover tax, FIFO coverage, zero and corrections. | T018, T021, T036 |
| 14 · High · Exchange reversal | Owner-approved (Walid), 2026-12-26 — Option 1 | [Exchange corrections](contracts/checkout.md#exchange-corrections), AC-FR-018.4 protect both documents and permit subsequent returns. | T039, T041–T042 |
| 15 · High · Return waste | Resolved | [Return accounting](contracts/checkout.md#returns-and-linked-exchange), AC-FR-017.3–4 separate measured loss, ordinary legs and 5910. | T038, T041 |
| 16 · Medium · Product eligibility | Resolved | [Products](data-model.md#products-and-selling-contexts), AC-FR-001.2 cover gift cards and both sides of recipe association. | T012, T014–T015, T020, T041–T042 |
| 17 · Medium · Opening fields | Resolved | [Strict sibling input](contracts/catalogue.md#operations), AC-FR-002.3 reject nested stock evidence atomically. | T012, T014 |
| 18 · Medium · Reference precedence | Resolved | [Endpoint table](contracts/catalogue.md#authorization-and-response-order), AC-FR-004.1–4 distinguish foreign and excluded references. | T003, T011, T027, T036, T042 |
| 19 · Medium · Empty scope reuse | Resolved | [Publication](data-model.md#publication), transition guards, AC-FR-006.3 require permanent generations. | T017, T006, T020 |
| 20 · Medium · Analysis | Resolved | [Reanalysis](analysis.md), [constitution check](plan.md#constitution-check) distinguish planned behavioral tests from implementation evidence and pending decisions. | T001, T046–T047 and behavior matrix in analysis |
