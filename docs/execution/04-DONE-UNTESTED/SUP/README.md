# SUP · الموردون

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/suppliers/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Carry validated terms and requisition lines into a scoped supplier purchase.

Supplier records, requisitions and quote flow

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [BR](../BR/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B5

## Work contract

Exercise approvals, payment terms and conversion after scoped-reference changes



Read before proposing writes · [drizzle/0080_purchase_requisitions.sql](../../../../drizzle/0080_purchase_requisitions.sql) · [drizzle/0081_supplier_quotations.sql](../../../../drizzle/0081_supplier_quotations.sql) · [src/app/(dashboard)/suppliers/page.tsx](../../../../src/app/%28dashboard%29/suppliers/page.tsx) · [src/app/api/purchase-requisitions/(id)/approve/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/approve/route.ts) · [src/app/api/purchase-requisitions/(id)/attachments/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/attachments/route.ts) · [src/app/api/purchase-requisitions/(id)/convert-to-po/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/convert-to-po/route.ts) · [src/app/api/purchase-requisitions/(id)/items/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/items/route.ts) · [src/app/api/purchase-requisitions/(id)/reject/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/reject/route.ts) · [src/app/api/purchase-requisitions/(id)/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/route.ts) · [src/app/api/purchase-requisitions/(id)/submit/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/submit/route.ts) · [src/app/api/purchase-requisitions/route.ts](../../../../src/app/api/purchase-requisitions/route.ts) · [src/app/api/supplier-quotations/(id)/attachments/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/attachments/route.ts) · [src/app/api/supplier-quotations/(id)/convert-to-po/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/convert-to-po/route.ts) · [src/app/api/supplier-quotations/(id)/items/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/items/route.ts) · [src/app/api/supplier-quotations/(id)/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/route.ts) · [src/app/api/supplier-quotations/compare/route.ts](../../../../src/app/api/supplier-quotations/compare/route.ts) · [src/app/api/supplier-quotations/route.ts](../../../../src/app/api/supplier-quotations/route.ts) · [src/app/api/suppliers/(id)/balance-history/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/balance-history/route.ts) · [src/app/api/suppliers/(id)/item-costs/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/item-costs/route.ts) · [src/app/api/suppliers/(id)/performance/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/performance/route.ts) · [src/app/api/suppliers/(id)/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/route.ts) · [src/app/api/suppliers/options/route.ts](../../../../src/app/api/suppliers/options/route.ts) · [src/app/api/suppliers/route.ts](../../../../src/app/api/suppliers/route.ts) · [src/app/c/(slug)/purchase-requisitions/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-requisitions/%5Bid%5D/page.tsx) · [src/app/c/(slug)/purchase-requisitions/loading.tsx](../../../../src/app/c/%5Bslug%5D/purchase-requisitions/loading.tsx) · [src/app/c/(slug)/purchase-requisitions/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-requisitions/page.tsx) · [src/app/c/(slug)/supplier-quotations/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/%5Bid%5D/page.tsx) · [src/app/c/(slug)/supplier-quotations/compare/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/compare/page.tsx) · [src/app/c/(slug)/supplier-quotations/loading.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/loading.tsx) · [src/app/c/(slug)/supplier-quotations/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/page.tsx) · [src/app/c/(slug)/suppliers/loading.tsx](../../../../src/app/c/%5Bslug%5D/suppliers/loading.tsx) · [src/app/c/(slug)/suppliers/page.tsx](../../../../src/app/c/%5Bslug%5D/suppliers/page.tsx) · [src/lib/validation/schemas/suppliers.ts](../../../../src/lib/validation/schemas/suppliers.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/suppliers/page.tsx](../../../../src/app/c/%5Bslug%5D/suppliers/page.tsx) · [src/app/(dashboard)/suppliers/page.tsx](../../../../src/app/%28dashboard%29/suppliers/page.tsx) · [src/app/c/(slug)/supplier-quotations/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/page.tsx) · [src/app/c/(slug)/supplier-quotations/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/%5Bid%5D/page.tsx) · [src/app/c/(slug)/supplier-quotations/compare/page.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/compare/page.tsx) · [src/app/c/(slug)/purchase-requisitions/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-requisitions/page.tsx) · [src/app/c/(slug)/purchase-requisitions/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/purchase-requisitions/%5Bid%5D/page.tsx)

API · [src/app/api/suppliers/route.ts](../../../../src/app/api/suppliers/route.ts) · [src/app/api/suppliers/(id)/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/route.ts) · [src/app/api/suppliers/options/route.ts](../../../../src/app/api/suppliers/options/route.ts) · [src/app/api/suppliers/(id)/item-costs/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/item-costs/route.ts) · [src/app/api/suppliers/(id)/performance/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/performance/route.ts) · [src/app/api/suppliers/(id)/balance-history/route.ts](../../../../src/app/api/suppliers/%5Bid%5D/balance-history/route.ts) · [src/app/api/supplier-quotations/route.ts](../../../../src/app/api/supplier-quotations/route.ts) · [src/app/api/supplier-quotations/(id)/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/route.ts) · [src/app/api/supplier-quotations/compare/route.ts](../../../../src/app/api/supplier-quotations/compare/route.ts) · [src/app/api/supplier-quotations/(id)/items/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/items/route.ts) · [src/app/api/supplier-quotations/(id)/attachments/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/attachments/route.ts) · [src/app/api/supplier-quotations/(id)/convert-to-po/route.ts](../../../../src/app/api/supplier-quotations/%5Bid%5D/convert-to-po/route.ts) · [src/app/api/purchase-requisitions/route.ts](../../../../src/app/api/purchase-requisitions/route.ts) · [src/app/api/purchase-requisitions/(id)/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/route.ts) · [src/app/api/purchase-requisitions/(id)/items/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/items/route.ts) · [src/app/api/purchase-requisitions/(id)/reject/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/reject/route.ts) · [src/app/api/purchase-requisitions/(id)/submit/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/submit/route.ts) · [src/app/api/purchase-requisitions/(id)/approve/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/approve/route.ts) · [src/app/api/purchase-requisitions/(id)/attachments/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/attachments/route.ts) · [src/app/api/purchase-requisitions/(id)/convert-to-po/route.ts](../../../../src/app/api/purchase-requisitions/%5Bid%5D/convert-to-po/route.ts)

Data · payment_terms, payment_terms_template_items, payment_terms_templates, purchase_requisition_items, purchase_requisitions, supplier_balance_audit, supplier_quotation_items, supplier_quotations, suppliers · history 0080_purchase_requisitions, 0081_supplier_quotations. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/components/modals/__tests__/ItemFormModal.suppliers.test.tsx](../../../../src/components/modals/__tests__/ItemFormModal.suppliers.test.tsx) · [src/app/c/(slug)/supplier-quotations/__tests__/formatting.test.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/__tests__/formatting.test.tsx) · [src/app/c/(slug)/supplier-quotations/compare/__tests__/compare.test.tsx](../../../../src/app/c/%5Bslug%5D/supplier-quotations/compare/__tests__/compare.test.tsx) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts) · [e2e/tests/ui-workflows/02-master-data.spec.ts](../../../../e2e/tests/ui-workflows/02-master-data.spec.ts) · [e2e/tests/ui-workflows/03-purchasing.spec.ts](../../../../e2e/tests/ui-workflows/03-purchasing.spec.ts) · [e2e/tests/workflows/01-master-data.spec.ts](../../../../e2e/tests/workflows/01-master-data.spec.ts) · [e2e/tests/workflows/02-purchasing.spec.ts](../../../../e2e/tests/workflows/02-purchasing.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Change vendor authority between draft and conversion. Check terms retention on approved documents and atomic rejection of a foreign vendor.
- [ ] Integration · Exercise approvals, payment terms and conversion after scoped-reference changes Check inputs BR against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Exercise approvals, payment terms and conversion after scoped-reference changes All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `SUP-ACCEPT` | P2 · T2 | HELD | BR-ACCEPT | Exercise approvals, payment terms and conversion after scoped-reference changes |
