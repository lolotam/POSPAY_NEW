# WH · المخازن

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/warehouses/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Bind the allowed warehouse and stock position to branch transfer and receiving actions.

Warehouse assignment and availability

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [BR](../BR/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B4

## Work contract

Verify ownership and branch transfer boundaries under load



Read before proposing writes · [src/app/(dashboard)/settings/warehouses/(id)/stock/page.tsx](../../../../src/app/%28dashboard%29/settings/warehouses/%5Bid%5D/stock/page.tsx) · [src/app/(dashboard)/settings/warehouses/page.tsx](../../../../src/app/%28dashboard%29/settings/warehouses/page.tsx) · [src/app/api/items/(id)/warehouse-stock/route.ts](../../../../src/app/api/items/%5Bid%5D/warehouse-stock/route.ts) · [src/app/api/users/(id)/warehouses/route.ts](../../../../src/app/api/users/%5Bid%5D/warehouses/route.ts) · [src/app/api/warehouses/(id)/route.ts](../../../../src/app/api/warehouses/%5Bid%5D/route.ts) · [src/app/api/warehouses/(id)/stock/route.ts](../../../../src/app/api/warehouses/%5Bid%5D/stock/route.ts) · [src/app/api/warehouses/route.ts](../../../../src/app/api/warehouses/route.ts) · [src/app/c/(slug)/settings/warehouses/(id)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/warehouses/%5Bid%5D/stock/page.tsx) · [src/app/c/(slug)/settings/warehouses/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/warehouses/page.tsx) · [src/app/c/(slug)/setup/_components/StepWarehouses.tsx](../../../../src/app/c/%5Bslug%5D/setup/_components/StepWarehouses.tsx) · [src/lib/warehouses/unique-conflict.ts](../../../../src/lib/warehouses/unique-conflict.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/settings/warehouses/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/warehouses/page.tsx) · [src/app/(dashboard)/settings/warehouses/page.tsx](../../../../src/app/%28dashboard%29/settings/warehouses/page.tsx) · [src/app/c/(slug)/settings/warehouses/(id)/stock/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/warehouses/%5Bid%5D/stock/page.tsx) · [src/app/(dashboard)/settings/warehouses/(id)/stock/page.tsx](../../../../src/app/%28dashboard%29/settings/warehouses/%5Bid%5D/stock/page.tsx)

API · [src/app/api/warehouses/route.ts](../../../../src/app/api/warehouses/route.ts) · [src/app/api/warehouses/(id)/route.ts](../../../../src/app/api/warehouses/%5Bid%5D/route.ts) · [src/app/api/users/(id)/warehouses/route.ts](../../../../src/app/api/users/%5Bid%5D/warehouses/route.ts) · [src/app/api/warehouses/(id)/stock/route.ts](../../../../src/app/api/warehouses/%5Bid%5D/stock/route.ts) · [src/app/api/items/(id)/warehouse-stock/route.ts](../../../../src/app/api/items/%5Bid%5D/warehouse-stock/route.ts)

Data · user_warehouses, warehouse_stock, warehouses · history —. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · —. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/app/api/__tests__/warehouses-unique.pglite.test.ts](../../../../src/app/api/__tests__/warehouses-unique.pglite.test.ts) · [src/app/api/__tests__/warehouses-user-only.pglite.test.ts](../../../../src/app/api/__tests__/warehouses-user-only.pglite.test.ts) · [src/app/c/(slug)/settings/warehouses/__tests__/warehouses-terminology.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/warehouses/__tests__/warehouses-terminology.test.tsx) · [src/app/c/(slug)/setup/_components/__tests__/warehouses-from-suggestions.test.ts](../../../../src/app/c/%5Bslug%5D/setup/_components/__tests__/warehouses-from-suggestions.test.ts) · [src/app/(dashboard)/pos/__tests__/line-totals.test.tsx](../../../../src/app/%28dashboard%29/pos/__tests__/line-totals.test.tsx) · [src/components/modals/__tests__/WarehouseFormModal.test.tsx](../../../../src/components/modals/__tests__/WarehouseFormModal.test.tsx) · [src/components/ui/__tests__/warehouse-selector.test.tsx](../../../../src/components/ui/__tests__/warehouse-selector.test.tsx) · [e2e/tests/critical/settings.spec.ts](../../../../e2e/tests/critical/settings.spec.ts) · [e2e/tests/ui-workflows/03-purchasing.spec.ts](../../../../e2e/tests/ui-workflows/03-purchasing.spec.ts) · [e2e/tests/workflows/02-purchasing.spec.ts](../../../../e2e/tests/workflows/02-purchasing.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Move stock between allowed warehouses then substitute another company's destination. Validate both legs, ownership and unchanged balances after refusal.
- [ ] Integration · Verify ownership and branch transfer boundaries under load Check inputs BR against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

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

DoD · Verify ownership and branch transfer boundaries under load All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 1 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `WH-ACCEPT` | P2 · T2 | HELD | BR-ACCEPT | Verify ownership and branch transfer boundaries under load |
