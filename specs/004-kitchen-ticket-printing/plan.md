# Implementation Plan: Kitchen output and browser printing (station 5.3)

**Branch**: `spec/5-3-kitchen-printing` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/004-kitchen-ticket-printing/spec.md`

## Summary

Add a per-branch kitchen output setting. Support an optional KDS, a cashier printer and a kitchen PC printer.

Render kitchen tickets, VOID tickets and saved-sale receipts as localized HTML through the existing browser print executor.

Support opt-in automatic kitchen batch printing on the eligible cashier POS or KDS. Keep the preference and handled batch IDs in the local browser.

Keep document preparation independent of online data loading so stations 5.6 and 5.7 can reuse the browser path.

Deliver one implementation PR.

**Implementation gate — Implementation starts after station 5.0 is merged.** Verify its complete implementation, including reconciliation, withdrawals, receipt presentation and settlement recovery. The merged specification alone does not satisfy this gate.

## Technical Context

| Area | Decision |
|---|---|
| Language/Version | TypeScript 5, Next.js 16 App Router, React 19 |
| Primary Dependencies | Drizzle ORM, Zod, NextAuth, next-intl, ui-sdk, `@/lib/money` and existing browser print helpers |
| Browser APIs | Browser printing, localStorage and Web Locks for coordinated automatic printing |
| Storage | PostgreSQL branch setting. Bounded browser-local preference and batch IDs |
| Testing | Jest, React Testing Library, migrated PGlite, Playwright and pilot browser verification |
| Target Platform | Cashier and kitchen PCs or laptops with OS-installed printers. iPad and phone screen support |
| Project Type | Existing multi-tenant web application |
| Performance Goals | One application action per manual document. One automatic invocation per eligible batch per enabled browser profile |
| Constraints | No server print jobs or device credentials. No financial writer changes. No reliance on browser flag detection |
| Scale/Scope | Four branch setups, two eligible automatic screens, three document types, two thermal widths and two languages |

## Constitution Check

**Gate** — Constitution 1.1.0 applies before Phase 0 and after Phase 1.

| Principle | Before research | After design | Evidence and implementation rule |
|---|---|---|---|
| I. Tenant Isolation | PASS | PASS | Reuse tenant context, explicit tenant filters, branch permissions and parent visibility. Scope local state by tenant and branch. Test two tenants and two branches each. |
| II. Money Correctness | PASS | PASS | Read saved financial facts. Apply K1 through exact decimal helpers. No financial calculation changes. K4 does not apply to sales. |
| III. Test-Backed Delivery | PASS | PASS | Write failing tests first. Use PGlite for persistence and browser contexts for device behaviour. No K2 PostgreSQL race test is required. Run all four gates. |
| IV. Migration Discipline | PASS | PASS | One additive PM-numbered migration and journal entry. No independent transaction or historical rewrite. |
| V. Arabic-First, Responsive UI | PASS | PASS | Arabic and English messages, tenant date settings, ui-sdk conversion and the full responsive matrix. |
| VI. Production and Secret Safety | PASS | PASS | Isolated fixtures and authorized pilot printer checks. No production data writes or credential handling. |
| VII. Spec-Driven Delivery | PASS | PASS | One scoped PR. Two independent review passes under K3. Every stored mode and local preference has an active caller. |

These are design checks. Implementation evidence is collected in [tasks.md](tasks.md).

## Project Structure

### Documentation

```text
specs/004-kitchen-ticket-printing/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── documents.md
└── tasks.md
```

### Source Code

```text
drizzle/
├── NNNN_branch_kitchen_output.sql
└── meta/_journal.json

src/
├── app/
│   ├── api/
│   │   ├── branches/route.ts
│   │   ├── branches/[id]/route.ts
│   │   ├── restaurant-orders/[id]/route.ts
│   │   ├── kitchen-orders/route.ts
│   │   ├── kitchen-orders/[id]/route.ts
│   │   ├── sales/[id]/route.ts
│   │   └── serial-numbers/by-ids/route.ts
│   └── c/[slug]/
│       ├── settings/branches/page.tsx
│       ├── pos/page.tsx
│       └── restaurant/kitchen/page.tsx
├── components/
│   ├── modals/POSProfileFormModal.tsx
│   ├── pos/SaleSuccessModal.tsx
│   └── restaurant/
│       ├── OrderDetailDrawer.tsx
│       ├── KitchenPrintActions.tsx
│       └── KitchenAutoPrintToggle.tsx
├── hooks/
│   ├── usePrint.ts
│   └── useKitchenAutoPrint.ts
└── lib/
    ├── db/schema.ts
    ├── validation/schemas/
    │   ├── branches.ts
    │   └── restaurant.ts
    └── print/
        ├── output-mode.ts
        ├── documents.ts
        ├── browser-document.ts
        ├── device-print-state.ts
        ├── print-executor.ts
        ├── types.ts
        └── __tests__/

messages/
├── ar/{settings,restaurant,posCheckout}.json
└── en/{settings,restaurant,posCheckout}.json

e2e/tests/ui-workflows/
└── 12-browser-printing.spec.ts
```

`NNNN` is assigned by the PM. New filenames describe the proposed implementation.

**Structure Decision** — Keep browser rendering, branch configuration and device-local state inside the existing application.

`ReceiptTemplate.tsx`, `PrintPreview.tsx` and `template-renderer.ts` remain separate presentation workflows. Preserve their behaviour when changing shared helpers.

## Phase 0 — Research

See [research.md](research.md).

The main decisions are:

1. Store one kitchen output choice on the branch.
2. Keep receipt output fixed to the cashier browser.
3. Support four useful branch configurations.
4. Use the existing branch administration API.
5. Read confirmed 5.0 sources for kitchen documents.
6. Offer automatic printing on the selected cashier POS or KDS.
7. Reuse 5.0 reconciliation and add a separate bounded device-local printed set.
8. Keep VOID tickets and receipts manual.
9. Verify browser kiosk behaviour on the actual pilot equipment.
10. Keep document preparation independent of network access.

## Phase 1 — Design

### Branch configuration

Add `branches.kitchen_output` with four accepted values.

| Stored value | KDS | Kitchen printing | Receipt printing |
|---|---|---|---|
| `kds` | On | Disabled | Cashier browser |
| `cashier` | Off | Cashier POS and Orders | Cashier browser |
| `cashier_kds` | On | Cashier POS and Orders | Cashier browser |
| `kitchen_pc` | On | Kitchen PC KDS | Cashier browser |

The default is `kds`.

Kitchen PC printing requires the KDS page. A branch can disable the KDS by selecting cashier printing without the screen.

Use the existing branch edit dialog. Present clear translated descriptions of the four choices.

Only the existing branch administrator may write the choice.

Expose effective modes to authorized operational users independently of branch administration access. The KDS must resolve its branch setup even when no tickets exist.

The [data model](data-model.md) defines validation and persistence.

### KDS visibility

Preserve the 5.0 submission and reconciliation contracts.

Apply the branch's display choice when constructing the KDS view. Exclude branches with the KDS disabled from the active board and its alerts.

When the selected branch has the KDS disabled, show an explanatory state. Do not show stale tickets from another branch.

The cashier can still send batches, view confirmed work through Orders and print using the cashier setup.

Do not modify submitted quantities, preparation states or 5.0 settlement and departure rules when changing output modes.

### Manual kitchen printing

Place shared actions beside confirmed work on the eligible screen.

For cashier printing, use the POS bill and `OrderDetailDrawer.tsx`.

For kitchen PC printing, use the KDS batch and withdrawal presentation. Retain authorized historical access through the kitchen document selection described in the contract.

Reload the selected batch before printing. Recheck its branch, current output mode, original allocations and applicable withdrawals.

Keep VOID tickets manual. They reuse the kitchen layout and recorded withdrawal facts.

### Device-local automatic printing

Offer the toggle on:

- The cashier POS in `cashier` and `cashier_kds`.
- The KDS in `kitchen_pc`.

The POS option allows a branch without a separate kitchen computer to print new batches automatically.

Orders provides manual actions only. It must never act as another automatic listener.

The toggle is local to the browser profile and selected branch. It defaults to off.

Require a translated warning before enabling it. Explain the launch shortcut, default printer, possible normal dialog and independent behaviour of other computers.

Use automatic printing only on a dedicated PC or laptop with verified browser configuration.

### Initial baseline and reconciliation

Reuse the confirmed 5.0 batch observation and reconciliation paths.

Start observing changes before loading the initial active snapshot. Buffer identity notifications while the snapshot is loading.

Seed an in-memory baseline from the successful authorized snapshot and its server time. Never auto-print identities already present in that snapshot.

Apply later observations after establishing the baseline. Exclude older historical submissions that arrive through overlap or departed-work reconciliation.

Preserve the automatic printing baseline across ordinary reconnects, visibility restoration and periodic 5.0 cursor resets while the screen remains open.

A fresh page load, new enablement or scope change requires a new baseline.

The [document contract](contracts/documents.md) defines eligibility and delayed observations.

### Local duplicate protection

Use `src/lib/print/device-print-state.ts`.

Keep a bounded set of handled batch IDs in localStorage. Namespace it by tenant and branch. The IDs are shared by the eligible printing surfaces in that scope.

Use a same-origin Web Lock to coordinate read, check and write across tabs.

Prepare the document before claiming the ID. Persist the ID before invoking the automatic browser path.

A repeated observation must not trigger another automatic request.

Disable automation visibly if storage or safe coordination is unavailable.

Never automatically replay an uncertain invocation. Keep an explicit manual copy available.

These rules prevent duplicate automated requests during normal operation. They cannot guarantee physical output following a browser or printer failure.

### Receipts

Retain `printReceiptForSale` as the POS integration point.

Extract its saved-sale document preparation so Orders can use the same path.

Preserve the existing mappings for `58mm`, `80mm` and `A4`.

Use the accepted sale ID from POS or Orders completion. Retain the manual action after payment recovery.

Suppress the existing `printReceiptOnComplete` trigger for restaurant sales. Preserve stored profile preferences and unrelated non-restaurant behaviour.

Keep restaurant completion in `runPostSaleSteps` independent of receipt printing.

Use authorized saved sale facts and 5.0 service snapshots. Apply K1 without recalculating financial values.

### Browser execution

Reuse `buildStandaloneDocument`, `buildPrintStyles` and `executePrint` where applicable.

Extract browser execution that accepts prepared facts and settings without fetching `/api/print-settings`. Preserve the existing `quickPrint` interface.

Use flowing thermal layouts for all three station documents. Preserve the existing A4 receipt path.

Provide a single-invocation automatic execution path. It must not attempt a second destination after a possible first invocation.

Manual output may retain the existing popup fallback when iframe preparation fails before printing.

Handle detectable failures visibly. A successful browser invocation is not evidence of physical delivery.

### Extension point

The effective branch output mode selects the available screen and delivery action.

Document builders accept confirmed facts and presentation settings independently of delivery.

This boundary allows later delivery choices without changing the saved business facts. Introduce no unused destination values or device fields.

### Offline compatibility

Online callers resolve the authorized source before invoking the document builder.

A caller with complete, already-resolved facts and settings must be able to build and invoke the browser document without a server call.

Stations 5.6 and 5.7 own offline records and synchronization. The local printed set does not replace their offline storage.

## Phase 2 — Delivery

Run `/speckit-analyze` and follow [tasks.md](tasks.md).

One PR includes the setting, shared browser documents, local automation, cashier and KDS controls, tests and station artifacts.

**Review tier — Medium.** The work adds a branch preference, browser-local duplicate protection and presentation of existing facts. It reuses current permissions, tenant policies and financial calculations. It introduces no server delivery protocol, device credential or financial writer.

Run two K3 review passes. MiniMax implementation is reviewed by Codex sol. Codex implementation is reviewed by M4. Both reviews are read-only and use the four guards.

Reclassify as heavy if implementation requires changes to financial calculations, tenant isolation policy or authorization semantics.

## Risks

| Risk | Control |
|---|---|
| The merged 5.0 implementation differs from its specification | Verify the actual interfaces and tests before coding. |
| The KDS is disabled while kitchen work exists | Preserve confirmed work and refresh the available output actions. |
| Reloading prints the existing kitchen backlog | Establish a new baseline before automatic printing. |
| Multiple tabs print the same batch | Coordinate the persistent ID check with a same-origin lock. |
| Reconciliation repeats an old identity | Check the local printed set, baseline and current active state. |
| Local storage fails or reaches its size limit | Disable automation visibly until it can resume safely. |
| A browser crashes after claiming a batch | Do not replay automatically. Allow an explicit copy. |
| The browser ignores the kiosk flag | Verify both pilot browsers manually. Retain ordinary browser printing. |
| A browser session prints to the wrong default printer | Verify OS and browser printer settings before enabling automation. |
| Two PCs are both enabled | Explain per-device behaviour and enable only the intended PC during setup. |
| A branch change occurs during loading | Invalidate pending work and recheck scope before invocation. |
| A receipt uses changed menu facts | Read saved sale lines and 5.0 snapshots. |
| Arabic content exceeds the narrow paper width | Inspect long, mixed-language and multi-page samples. |

## Open Questions

None.

Browser flag support remains an operational verification task.

## Complexity Tracking

No constitutional deviations.
