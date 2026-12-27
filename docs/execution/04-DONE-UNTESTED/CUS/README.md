# CUS · العملاء

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/customers/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `79e1156edabf22529011ac90d6edc89c2636fe99` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. Planning view.

## Boundary

Maintain scoped customer identity, editing and transaction history through duplicate handling.

Customer directory and scoped editing

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [BR](../BR/README.md)

Decision IDs · Existing customer credit, 031:D2, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B5

## Work contract

Verify duplicates, linked invoice retention and branch access



Read before proposing writes · [src/app/api/customers/(id)/credit-policy/history/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/history/route.ts) · [src/app/api/customers/(id)/credit-policy/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/route.ts) · [src/app/api/customers/(id)/credit-summary/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-summary/route.ts) · [src/app/api/customers/(id)/route.ts](../../../../src/app/api/customers/%5Bid%5D/route.ts) · [src/lib/customers/credit-limit.ts](../../../../src/lib/customers/credit-limit.ts) · [src/lib/customers/policy.ts](../../../../src/lib/customers/policy.ts) · [src/lib/db/test-support/customer-credit.ts](../../../../src/lib/db/test-support/customer-credit.ts) · [src/app/(dashboard)/customers/page.tsx](../../../../src/app/%28dashboard%29/customers/page.tsx) · [src/app/api/customers/(id)/credit/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit/route.ts) · [src/app/api/customers/route.ts](../../../../src/app/api/customers/route.ts) · [src/app/c/(slug)/customers/loading.tsx](../../../../src/app/c/%5Bslug%5D/customers/loading.tsx) · [src/app/c/(slug)/customers/page.tsx](../../../../src/app/c/%5Bslug%5D/customers/page.tsx) · [src/lib/validation/schemas/customers.ts](../../../../src/lib/validation/schemas/customers.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/customers/page.tsx](../../../../src/app/c/%5Bslug%5D/customers/page.tsx) · [src/app/(dashboard)/customers/page.tsx](../../../../src/app/%28dashboard%29/customers/page.tsx)

API · [src/app/api/customers/route.ts](../../../../src/app/api/customers/route.ts) · [src/app/api/customers/(id)/route.ts](../../../../src/app/api/customers/%5Bid%5D/route.ts) · [src/app/api/customers/(id)/credit/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit/route.ts) · [src/app/api/customers/(id)/credit-policy/history/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/history/route.ts) · [src/app/api/customers/(id)/credit-policy/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-policy/route.ts) · [src/app/api/customers/(id)/credit-summary/route.ts](../../../../src/app/api/customers/%5Bid%5D/credit-summary/route.ts)

Data · customers · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Customer exposure. Proposed paths are review leads only. Agree on task and exact write paths with the lead. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/app/api/customers/(id)/__tests__/error-contract.pglite.test.ts ('passed', {'passed': 3}) · src/app/c/(slug)/customers/__tests__/delete-error-contract.test.tsx ('passed', {'passed': 19}) · src/app/api/__tests__/customer-policy.pglite.test.ts ('passed', {'passed': 20}) · src/lib/db/__tests__/customer-policy.pglite.test.ts ('passed', {'passed': 5})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/customers/__tests__/capacity.pg.test.ts](../../../../src/lib/customers/__tests__/capacity.pg.test.ts) · [src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts](../../../../src/app/api/__tests__/wo-cancel-two-customers.pg.test.ts) · [src/app/api/customers/(id)/credit/__tests__/route.test.ts](../../../../src/app/api/customers/%5Bid%5D/credit/__tests__/route.test.ts) · [src/app/c/(slug)/customers/__tests__/salon-labels.test.tsx](../../../../src/app/c/%5Bslug%5D/customers/__tests__/salon-labels.test.tsx) · [src/lib/customers/__tests__/customer-form-modal-payload.test.ts](../../../../src/lib/customers/__tests__/customer-form-modal-payload.test.ts) · [src/app/api/customers/(id)/__tests__/error-contract.pglite.test.ts](../../../../src/app/api/customers/%5Bid%5D/__tests__/error-contract.pglite.test.ts) · [src/app/c/(slug)/customers/__tests__/delete-error-contract.test.tsx](../../../../src/app/c/%5Bslug%5D/customers/__tests__/delete-error-contract.test.tsx) · [e2e/tests/critical/customer-crud.spec.ts](../../../../e2e/tests/critical/customer-crud.spec.ts) · [src/app/api/__tests__/customer-policy.pglite.test.ts](../../../../src/app/api/__tests__/customer-policy.pglite.test.ts) · [src/lib/db/__tests__/customer-policy.pglite.test.ts](../../../../src/lib/db/__tests__/customer-policy.pglite.test.ts) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts) · [e2e/tests/ui-workflows/02-master-data.spec.ts](../../../../e2e/tests/ui-workflows/02-master-data.spec.ts) · [e2e/tests/ui-workflows/08-advanced.spec.ts](../../../../e2e/tests/ui-workflows/08-advanced.spec.ts) · [e2e/tests/workflows/01-master-data.spec.ts](../../../../e2e/tests/workflows/01-master-data.spec.ts) · [src/lib/utils/__tests__/phone-gcc.test.ts](../../../../src/lib/utils/__tests__/phone-gcc.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Update a linked customer from a second branch with stale authority. Check scoped refusal, duplicate handling and unchanged issued documents.
- [ ] Integration · Verify duplicates, linked invoice retention and branch access Check inputs BR against the same revision.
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

DoD · Verify duplicates, linked invoice retention and branch access All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `CUS-ACCEPT` | P2 · T2 | HELD | BR-ACCEPT | Verify duplicates, linked invoice retention and branch access |
