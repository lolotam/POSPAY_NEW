# PRINT · الطباعة

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/printing/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Distinguish original claims from copies across receipt, label and kitchen printing.

Existing receipt and label outputs

Station original and reprint paths changed. No device acceptance. Reconcile station clock source before final proof.

Historical evidence only · No scoped pass credited here.

Original source · [specs/004-kitchen-ticket-printing/spec.md](../../../../specs/004-kitchen-ticket-printing/spec.md) · [specs/004-kitchen-ticket-printing/plan.md](../../../../specs/004-kitchen-ticket-printing/plan.md) · [specs/004-kitchen-ticket-printing/tasks.md](../../../../specs/004-kitchen-ticket-printing/tasks.md)

Input packages · [KDS](../KDS/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order · Issues — · Gates B8

## Work contract

Verify copy marking, paper sizes, Arabic and reconnect on supported hardware



Read before proposing writes · [messages/ar/print.json](../../../../messages/ar/print.json) · [messages/ar/restaurant.json](../../../../messages/ar/restaurant.json) · [messages/en/print.json](../../../../messages/en/print.json) · [messages/en/restaurant.json](../../../../messages/en/restaurant.json) · [src/components/restaurant/KitchenAutoPrintToggle.tsx](../../../../src/components/restaurant/KitchenAutoPrintToggle.tsx) · [src/components/restaurant/KitchenPrintActions.tsx](../../../../src/components/restaurant/KitchenPrintActions.tsx) · [src/components/restaurant/KitchenPrintBaseline.tsx](../../../../src/components/restaurant/KitchenPrintBaseline.tsx) · [src/hooks/useKitchenAutoPrint.ts](../../../../src/hooks/useKitchenAutoPrint.ts) · [src/hooks/useKitchenTicket.ts](../../../../src/hooks/useKitchenTicket.ts) · [src/lib/print/device-print-state.ts](../../../../src/lib/print/device-print-state.ts) · [src/lib/print/documents.ts](../../../../src/lib/print/documents.ts) · [src/lib/validation/schemas/restaurant.ts](../../../../src/lib/validation/schemas/restaurant.ts) · [drizzle/0059_create_letter_heads.sql](../../../../drizzle/0059_create_letter_heads.sql) · [drizzle/0060_create_print_templates.sql](../../../../drizzle/0060_create_print_templates.sql) · [drizzle/0168_branch_kitchen_output.sql](../../../../drizzle/0168_branch_kitchen_output.sql) · [src/app/api/label-settings/route.ts](../../../../src/app/api/label-settings/route.ts) · [src/app/api/label-templates/(id)/route.ts](../../../../src/app/api/label-templates/%5Bid%5D/route.ts) · [src/app/api/label-templates/(id)/set-default/route.ts](../../../../src/app/api/label-templates/%5Bid%5D/set-default/route.ts) · [src/app/api/label-templates/route.ts](../../../../src/app/api/label-templates/route.ts) · [src/app/api/letter-heads/(id)/route.ts](../../../../src/app/api/letter-heads/%5Bid%5D/route.ts) · [src/app/api/letter-heads/(id)/set-default/route.ts](../../../../src/app/api/letter-heads/%5Bid%5D/set-default/route.ts) · [src/app/api/letter-heads/route.ts](../../../../src/app/api/letter-heads/route.ts) · [src/app/api/print-settings/route.ts](../../../../src/app/api/print-settings/route.ts) · [src/app/api/print-templates/(id)/route.ts](../../../../src/app/api/print-templates/%5Bid%5D/route.ts) · [src/app/api/print-templates/(id)/set-default/route.ts](../../../../src/app/api/print-templates/%5Bid%5D/set-default/route.ts) · [src/app/api/print-templates/route.ts](../../../../src/app/api/print-templates/route.ts) · [src/app/c/(slug)/barcode/label-templates/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/%5Bid%5D/page.tsx) · [src/app/c/(slug)/barcode/label-templates/new/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/new/page.tsx) · [src/app/c/(slug)/barcode/label-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/page.tsx) · [src/app/c/(slug)/barcode/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/page.tsx) · [src/app/c/(slug)/barcode/print/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/print/page.tsx) · [src/app/c/(slug)/barcode/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/settings/page.tsx) · [src/app/c/(slug)/settings/label-templates/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/%5Bid%5D/page.tsx) · [src/app/c/(slug)/settings/label-templates/new/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/new/page.tsx) · [src/app/c/(slug)/settings/label-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/page.tsx) · [src/app/c/(slug)/settings/letter-heads/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/letter-heads/page.tsx) · [src/app/c/(slug)/settings/print-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/print-templates/page.tsx) · [src/lib/print/types.ts](../../../../src/lib/print/types.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/settings/print-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/print-templates/page.tsx) · [src/app/c/(slug)/settings/letter-heads/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/letter-heads/page.tsx) · [src/app/c/(slug)/barcode/label-templates/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/%5Bid%5D/page.tsx) · [src/app/c/(slug)/barcode/label-templates/new/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/new/page.tsx) · [src/app/c/(slug)/barcode/label-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/label-templates/page.tsx) · [src/app/c/(slug)/barcode/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/page.tsx) · [src/app/c/(slug)/barcode/print/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/print/page.tsx) · [src/app/c/(slug)/barcode/settings/page.tsx](../../../../src/app/c/%5Bslug%5D/barcode/settings/page.tsx) · [src/app/c/(slug)/settings/label-templates/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/%5Bid%5D/page.tsx) · [src/app/c/(slug)/settings/label-templates/new/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/new/page.tsx) · [src/app/c/(slug)/settings/label-templates/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/label-templates/page.tsx)

API · [src/app/api/print-settings/route.ts](../../../../src/app/api/print-settings/route.ts) · [src/app/api/print-templates/route.ts](../../../../src/app/api/print-templates/route.ts) · [src/app/api/print-templates/(id)/route.ts](../../../../src/app/api/print-templates/%5Bid%5D/route.ts) · [src/app/api/print-templates/(id)/set-default/route.ts](../../../../src/app/api/print-templates/%5Bid%5D/set-default/route.ts) · [src/app/api/label-settings/route.ts](../../../../src/app/api/label-settings/route.ts) · [src/app/api/letter-heads/route.ts](../../../../src/app/api/letter-heads/route.ts) · [src/app/api/letter-heads/(id)/route.ts](../../../../src/app/api/letter-heads/%5Bid%5D/route.ts) · [src/app/api/letter-heads/(id)/set-default/route.ts](../../../../src/app/api/letter-heads/%5Bid%5D/set-default/route.ts) · [src/app/api/label-templates/(id)/route.ts](../../../../src/app/api/label-templates/%5Bid%5D/route.ts) · [src/app/api/label-templates/(id)/set-default/route.ts](../../../../src/app/api/label-templates/%5Bid%5D/set-default/route.ts) · [src/app/api/label-templates/route.ts](../../../../src/app/api/label-templates/route.ts)

Data · kitchen_order_items, kitchen_orders, label_templates, letter_heads, print_templates · history 0168_branch_kitchen_output, 0059_create_letter_heads, 0060_create_print_templates. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · POS shell, Kitchen, Presentation. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · src/app/api/__tests__/kitchen-stations-print.pglite.test.ts ('failed', {'passed': 5, 'failed': 1}) · src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx ('passed', {'passed': 189}) · src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx ('passed', {'passed': 102}) · src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts ('passed', {'passed': 9}) · src/lib/print/__tests__/kitchen-station-documents.test.ts ('passed', {'passed': 10})

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. paired device, disconnect/reconnect and physical evidence where applicable.

Existing or adjacent suite leads · [src/lib/print/__tests__/device-print-state.test.ts](../../../../src/lib/print/__tests__/device-print-state.test.ts) · [src/app/api/print-settings/__tests__/route.pglite.test.ts](../../../../src/app/api/print-settings/__tests__/route.pglite.test.ts) · [src/app/api/__tests__/print-settings-concurrency.pglite.test.ts](../../../../src/app/api/__tests__/print-settings-concurrency.pglite.test.ts) · [src/app/c/(slug)/settings/__tests__/print-settings-screens.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/__tests__/print-settings-screens.test.tsx) · [src/components/modals/__tests__/POSProfileFormModal.print.test.tsx](../../../../src/components/modals/__tests__/POSProfileFormModal.print.test.tsx) · [src/components/pos/__tests__/SaleSuccessModal.print.test.tsx](../../../../src/components/pos/__tests__/SaleSuccessModal.print.test.tsx) · [src/components/print/__tests__/PrintPreview.test.tsx](../../../../src/components/print/__tests__/PrintPreview.test.tsx) · [src/components/print/__tests__/receipt-widths.test.tsx](../../../../src/components/print/__tests__/receipt-widths.test.tsx) · [src/hooks/__tests__/usePrint.test.tsx](../../../../src/hooks/__tests__/usePrint.test.tsx) · [src/lib/print/__tests__/automatic-invocation.test.ts](../../../../src/lib/print/__tests__/automatic-invocation.test.ts) · [src/lib/print/__tests__/browser-document.test.ts](../../../../src/lib/print/__tests__/browser-document.test.ts) · [src/lib/print/__tests__/delivery-receipt.test.ts](../../../../src/lib/print/__tests__/delivery-receipt.test.ts) · [src/lib/print/__tests__/documents.test.ts](../../../../src/lib/print/__tests__/documents.test.ts) · [src/lib/print/__tests__/print-context.test.ts](../../../../src/lib/print/__tests__/print-context.test.ts) · [src/lib/print/__tests__/print-executor.test.ts](../../../../src/lib/print/__tests__/print-executor.test.ts) · [src/lib/print/__tests__/receipt-document.test.ts](../../../../src/lib/print/__tests__/receipt-document.test.ts) · [src/app/api/__tests__/kitchen-stations-print.pglite.test.ts](../../../../src/app/api/__tests__/kitchen-stations-print.pglite.test.ts) · [src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx](../../../../src/components/restaurant/__tests__/KitchenStationPrintActions.test.tsx) · [src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx](../../../../src/hooks/__tests__/useKitchenStationAutoPrint.test.tsx) · [src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts](../../../../src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts) · [src/lib/print/__tests__/kitchen-station-documents.test.ts](../../../../src/lib/print/__tests__/kitchen-station-documents.test.ts) · [src/components/labels/__tests__/ElementProperties.test.tsx](../../../../src/components/labels/__tests__/ElementProperties.test.tsx) · [src/components/labels/__tests__/ElementToolbox.test.tsx](../../../../src/components/labels/__tests__/ElementToolbox.test.tsx)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Race two devices for one original and cancel after handoff. Inspect Arabic rendering, paper sizes and deliberate copies. A request stamp is not delivery evidence.
- [ ] Integration · Verify copy marking, paper sizes, Arabic and reconnect on supported hardware Check inputs KDS against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.
- [ ] AC-092/093 · capture ticket, batch and scoped portion timestamps, sibling isolation, withdrawal and original/reprint outcome. Reproduce the failure at line 472 before retest.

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

DoD · Verify copy marking, paper sizes, Arabic and reconnect on supported hardware All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 5 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PRINT-004-T017` | P2 · T2 | BACKLOG | — | verify · Tests first · 004:T017 |
| `PRINT-004-T029` | P2 · T2 | BACKLOG | — | verify · Implementation · 004:T029 |
| `PRINT-004-T090` | P2 · T2 | BACKLOG | — | verify · Browser and responsive verification · 004:T090 |
| `REQ-PRINT-004-SC-001` | P1 · PM | BACKLOG | — | Resolve 004:SC-001 |
| `PRINT-ACCEPT` | P2 · T2 | HELD | KDS-ACCEPT, PRINT-004-T017, PRINT-004-T029, PRINT-004-T090, REQ-PRINT-004-SC-001 | Verify copy marking, paper sizes, Arabic and reconnect on supported hardware |
