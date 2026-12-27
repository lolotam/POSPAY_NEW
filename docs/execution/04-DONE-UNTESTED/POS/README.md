# POS · الكاشير والورديات

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/register/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Reconcile opening cash, cart actions and closing totals by cashier and trading day.

Register shifts, cart interactions and drawer

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/008-restaurant-pos-ui-batch/spec.md](../../../../specs/008-restaurant-pos-ui-batch/spec.md) · [specs/008-restaurant-pos-ui-batch/plan.md](../../../../specs/008-restaurant-pos-ui-batch/plan.md) · [specs/008-restaurant-pos-ui-batch/tasks.md](../../../../specs/008-restaurant-pos-ui-batch/tasks.md)

Input packages · [ACL](../ACL/README.md) · [CAT](../../05-PARTIALLY-IMPLEMENTED/CAT/README.md)

Decision IDs · 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B8

## Work contract

Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry



Read before proposing writes · [drizzle/0024_pos_profiles_enhanced.sql](../../../../drizzle/0024_pos_profiles_enhanced.sql) · [src/app/(dashboard)/pos/page.tsx](../../../../src/app/%28dashboard%29/pos/page.tsx) · [src/app/(dashboard)/settings/pos-profiles/page.tsx](../../../../src/app/%28dashboard%29/settings/pos-profiles/page.tsx) · [src/app/api/pos-closing-entries/(id)/route.ts](../../../../src/app/api/pos-closing-entries/%5Bid%5D/route.ts) · [src/app/api/pos-closing-entries/route.ts](../../../../src/app/api/pos-closing-entries/route.ts) · [src/app/api/pos-daily-summary/route.ts](../../../../src/app/api/pos-daily-summary/route.ts) · [src/app/api/pos-opening-entries/(id)/close/route.ts](../../../../src/app/api/pos-opening-entries/%5Bid%5D/close/route.ts) · [src/app/api/pos-opening-entries/(id)/route.ts](../../../../src/app/api/pos-opening-entries/%5Bid%5D/route.ts) · [src/app/api/pos-opening-entries/route.ts](../../../../src/app/api/pos-opening-entries/route.ts) · [src/app/api/pos-profiles/(id)/item-groups/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/item-groups/route.ts) · [src/app/api/pos-profiles/(id)/payment-methods/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/payment-methods/route.ts) · [src/app/api/pos-profiles/(id)/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/route.ts) · [src/app/api/pos-profiles/(id)/users/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/users/route.ts) · [src/app/api/pos-profiles/route.ts](../../../../src/app/api/pos-profiles/route.ts) · [src/app/api/pos/performers/route.ts](../../../../src/app/api/pos/performers/route.ts) · [src/app/c/(slug)/pos/daily-summary/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/daily-summary/page.tsx) · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/app/c/(slug)/settings/pos-profiles/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/pos-profiles/page.tsx) · [src/app/pos/manifest.webmanifest/route.ts](../../../../src/app/pos/manifest.webmanifest/route.ts) · [src/lib/pos/cart-money.ts](../../../../src/lib/pos/cart-money.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/pos/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/page.tsx) · [src/app/c/(slug)/settings/pos-profiles/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/pos-profiles/page.tsx) · [src/app/(dashboard)/settings/pos-profiles/page.tsx](../../../../src/app/%28dashboard%29/settings/pos-profiles/page.tsx) · [src/app/(dashboard)/pos/page.tsx](../../../../src/app/%28dashboard%29/pos/page.tsx) · [src/app/c/(slug)/pos/daily-summary/page.tsx](../../../../src/app/c/%5Bslug%5D/pos/daily-summary/page.tsx)

API · [src/app/api/pos-opening-entries/route.ts](../../../../src/app/api/pos-opening-entries/route.ts) · [src/app/api/pos-profiles/route.ts](../../../../src/app/api/pos-profiles/route.ts) · [src/app/api/pos-profiles/(id)/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/route.ts) · [src/app/api/pos-profiles/(id)/users/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/users/route.ts) · [src/app/api/pos-profiles/(id)/item-groups/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/item-groups/route.ts) · [src/app/api/pos-profiles/(id)/payment-methods/route.ts](../../../../src/app/api/pos-profiles/%5Bid%5D/payment-methods/route.ts) · [src/app/api/pos-opening-entries/(id)/route.ts](../../../../src/app/api/pos-opening-entries/%5Bid%5D/route.ts) · [src/app/api/pos-opening-entries/(id)/close/route.ts](../../../../src/app/api/pos-opening-entries/%5Bid%5D/close/route.ts) · [src/app/api/pos-closing-entries/route.ts](../../../../src/app/api/pos-closing-entries/route.ts) · [src/app/api/pos-closing-entries/(id)/route.ts](../../../../src/app/api/pos-closing-entries/%5Bid%5D/route.ts) · [src/app/api/pos-daily-summary/route.ts](../../../../src/app/api/pos-daily-summary/route.ts) · [src/app/api/pos/performers/route.ts](../../../../src/app/api/pos/performers/route.ts) · [src/app/pos/manifest.webmanifest/route.ts](../../../../src/app/pos/manifest.webmanifest/route.ts)

Data · day_end_sessions, pos_closing_entries, pos_closing_reconciliation, pos_opening_balances, pos_opening_entries, pos_profile_item_groups, pos_profile_payment_methods, pos_profile_users, pos_profiles · history 0024_pos_profiles_enhanced. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · POS shell, Presentation. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/lib/validation/schemas/__tests__/pos-daily-summary-date.test.ts](../../../../src/lib/validation/schemas/__tests__/pos-daily-summary-date.test.ts) · [src/app/api/pos-daily-summary/__tests__/deposit-credit.pglite.test.ts](../../../../src/app/api/pos-daily-summary/__tests__/deposit-credit.pglite.test.ts) · [src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts](../../../../src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts) · [src/lib/pos/__tests__/cart-money.test.ts](../../../../src/lib/pos/__tests__/cart-money.test.ts) · [e2e/tests/critical/pos-checkout.spec.ts](../../../../e2e/tests/critical/pos-checkout.spec.ts) · [src/components/pos/__tests__/DeliveryRefusal.test.tsx](../../../../src/components/pos/__tests__/DeliveryRefusal.test.tsx) · [src/components/pos/__tests__/DiscountModal.test.tsx](../../../../src/components/pos/__tests__/DiscountModal.test.tsx) · [src/components/pos/__tests__/LateSales.test.tsx](../../../../src/components/pos/__tests__/LateSales.test.tsx) · [src/components/pos/__tests__/OrderTypeSelector.test.tsx](../../../../src/components/pos/__tests__/OrderTypeSelector.test.tsx) · [src/components/pos/__tests__/PerformerPicker.test.tsx](../../../../src/components/pos/__tests__/PerformerPicker.test.tsx) · [src/components/pos/__tests__/ProductGrid.service.test.tsx](../../../../src/components/pos/__tests__/ProductGrid.service.test.tsx) · [src/components/pos/__tests__/ProductGrid.toolbar.test.tsx](../../../../src/components/pos/__tests__/ProductGrid.toolbar.test.tsx) · [src/components/pos/__tests__/ReturnLookupModal.test.tsx](../../../../src/components/pos/__tests__/ReturnLookupModal.test.tsx) · [src/components/pos/__tests__/SalesDashboard.test.tsx](../../../../src/components/pos/__tests__/SalesDashboard.test.tsx) · [src/components/pos/__tests__/TableSelector.test.tsx](../../../../src/components/pos/__tests__/TableSelector.test.tsx) · [src/components/pos/__tests__/WeightInputModal.test.tsx](../../../../src/components/pos/__tests__/WeightInputModal.test.tsx) · [src/lib/pos/__tests__/delivery-calc.test.ts](../../../../src/lib/pos/__tests__/delivery-calc.test.ts) · [src/lib/pos/__tests__/delivery-decision.test.ts](../../../../src/lib/pos/__tests__/delivery-decision.test.ts) · [src/lib/pos/__tests__/delivery-policy.test.ts](../../../../src/lib/pos/__tests__/delivery-policy.test.ts) · [src/lib/pos/__tests__/open-bills-version.test.ts](../../../../src/lib/pos/__tests__/open-bills-version.test.ts) · [src/lib/pos/__tests__/open-shift.test.ts](../../../../src/lib/pos/__tests__/open-shift.test.ts) · [src/lib/pos/__tests__/return-cart-cap.test.ts](../../../../src/lib/pos/__tests__/return-cart-cap.test.ts) · [src/lib/pos/__tests__/return-cart-preview.test.ts](../../../../src/lib/pos/__tests__/return-cart-preview.test.ts) · [src/lib/pos/__tests__/return-sources.test.ts](../../../../src/lib/pos/__tests__/return-sources.test.ts) · [src/lib/utils/__tests__/shift-drawer.test.ts](../../../../src/lib/utils/__tests__/shift-drawer.test.ts) · [src/lib/validation/schemas/__tests__/close-pos-shift-schema.test.ts](../../../../src/lib/validation/schemas/__tests__/close-pos-shift-schema.test.ts) · [e2e/tests/critical/settings.spec.ts](../../../../e2e/tests/critical/settings.spec.ts) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts) · [e2e/tests/smoke/pos.spec.ts](../../../../e2e/tests/smoke/pos.spec.ts) · [e2e/tests/ui-workflows/08-advanced.spec.ts](../../../../e2e/tests/ui-workflows/08-advanced.spec.ts) · [e2e/tests/workflows/08-advanced.spec.ts](../../../../e2e/tests/workflows/08-advanced.spec.ts) · [src/__tests__/ui-sdk-tooltip-press.test.tsx](../../../../src/__tests__/ui-sdk-tooltip-press.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Run concurrent drawers with different opening cash, one rejected adjustment and a split sale. Reconcile expected cash to movements once per drawer and compare actual close.
- [ ] Integration · Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry Check inputs ACL, CAT against the same revision.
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

DoD · Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 20 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-POS-008-T001` | P2 · T2 | BACKLOG | — | verify · Phase 1 — US1: Cart layout · 008:T001 |
| `X-POS-008-T002` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — US1: Cart layout · 008:T002 |
| `X-POS-008-T003` | P2 · T2 | BACKLOG | — | verify · Phase 2 — US2: Touch targets · 008:T003 |
| `X-POS-008-T004` | P2 · T2 | BACKLOG | — | verify · Phase 2 — US2: Touch targets · 008:T004 |
| `X-POS-008-T005` | P2 · T2 | BACKLOG | — | verify · Phase 2 — US2: Touch targets · 008:T005 |
| `X-POS-008-T006` | P2 · T2 | BACKLOG | — | verify · Phase 2 — US2: Touch targets · 008:T006 |
| `X-POS-008-T007` | P2 · T2 | BACKLOG | — | verify · Phase 2 — US2: Touch targets · 008:T007 |
| `X-POS-008-T008` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US3: Remaining localization · 008:T008 |
| `X-POS-008-T009` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US3: Remaining localization · 008:T009 |
| `X-POS-008-T010` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US3: Remaining localization · 008:T010 |
| `X-POS-008-T011` | P2 · T2 | BACKLOG | — | verify · Phase 3 — US3: Remaining localization · 008:T011 |
| `POS-008-T012` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US4 and US5: Shell and document · 008:T012 |
| `X-POS-008-T013` | P1 · T2 | BACKLOG | — | investigate · Phase 4 — US4 and US5: Shell and document · 008:T013 |
| `POS-008-T014` | P2 · T2 | BACKLOG | — | verify · Phase 4 — US4 and US5: Shell and document · 008:T014 |
| `REQ-POS-008-FR-001` | P1 · PM | BACKLOG | — | Resolve 008:FR-001, 008:FR-002, 008:FR-003, 008:FR-004, 008:FR-005, 008:FR-006 |
| `REQ-POS-008-FR-007` | P1 · PM | BACKLOG | — | Resolve 008:FR-007, 008:FR-008, 008:FR-009, 008:FR-010, 008:FR-011, 008:FR-012 |
| `REQ-POS-008-FR-013` | P1 · PM | BACKLOG | — | Resolve 008:FR-013, 008:FR-014, 008:SC-001, 008:SC-002, 008:SC-003, 008:SC-004 |
| `REQ-POS-008-SC-005` | P1 · PM | BACKLOG | — | Resolve 008:SC-005, 008:SC-006 |
| `POS-ACCEPT` | P2 · T2 | HELD | ACL-ACCEPT, CAT-ACCEPT, POS-008-T012, POS-008-T014, REQ-POS-008-FR-001, REQ-POS-008-FR-007, REQ-POS-008-FR-013, REQ-POS-008-SC-005, X-POS-008-T001, X-POS-008-T002, X-POS-008-T003, X-POS-008-T004, X-POS-008-T005, X-POS-008-T006, X-POS-008-T007, X-POS-008-T008, X-POS-008-T009, X-POS-008-T010, X-POS-008-T011, X-POS-008-T013 | Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry |
| `PM-B8` | P0 · PM | HELD | DEL-ACCEPT, DISPLAY-ACCEPT, FEE-ACCEPT, KDS-ACCEPT, LANG-ACCEPT, OFF-ACCEPT, PM-TEST-003, POS-ACCEPT, PRINT-ACCEPT, REST-ACCEPT, RESTQA-ACCEPT, SPLIT-ACCEPT | RESTQA · Restaurant |
