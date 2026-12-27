# Documents and printing

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Distinguish original claims from copies across receipt, label and kitchen printing.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Browser print dialog, hardware and reconnect

Upstream modules — kitchen. Consumers — None recorded.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Receipts, labels (label_templates) and kitchen tickets render through print_templates/letter_heads into browser print dialog; original vs copy marking enforced; paper sizes + Arabic rendering + reconnect behavior hardware-dependent and unproven.

Risks — Hardware-dependent acceptance (copy marking, Arabic, reconnect) open (B8).

Selected traces — src/lib/print/documents.ts:6

Proposed boundary check — Compare public number and identifiers on paper and on reprint. One original claim under contention.



## PRINT



Distinguish original claims from copies across receipt, label and kitchen printing.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Existing receipt and label outputs

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Verify copy marking, paper sizes, Arabic and reconnect on supported hardware Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — KDS. Coordinate — POS shell, Kitchen, Presentation.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, GUARD_034, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — 022-5A

Contract sources — [004](../../../specs/004-kitchen-ticket-printing/spec.md)

Registry workPackages.PRINT — 1 requirements, 3 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/print-templates/page.tsx`, `src/app/c/[slug]/settings/letter-heads/page.tsx`, `src/app/api/print-settings/route.ts`, `src/app/api/print-templates/route.ts`, `src/app/api/print-templates/[id]/route.ts`, `src/lib/print/documents.ts`, `src/lib/print/device-print-state.ts`

Tables — kitchen_order_items, kitchen_orders, label_templates, letter_heads, print_templates. SQL history — 0168_branch_kitchen_output, 0059_create_letter_heads, 0060_create_print_templates.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, offline recovery, manual hardware. src/lib/print/__tests__/device-print-state.test.ts, src/app/api/print-settings/__tests__/route.pglite.test.ts, src/app/api/__tests__/print-settings-concurrency.pglite.test.ts

**Proposed verification** — Race two devices for one original and cancel after handoff. Inspect Arabic rendering, paper sizes and deliberate copies. A request stamp is not delivery evidence.

**Acceptance** — Verify copy marking, paper sizes, Arabic and reconnect on supported hardware. Verify copy marking, paper sizes, Arabic and reconnect on supported hardware

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-PRINT-004-SC-001 | PRINT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 004:SC-001 |
| PRINT-004-T017 | PRINT | T2 | regression | P2 | BACKLOG | None recorded | verify · Tests first · 004:T017 |
| PRINT-004-T029 | PRINT | T2 | regression | P2 | BACKLOG | None recorded | verify · Implementation · 004:T029 |
| PRINT-004-T090 | PRINT | T2 | regression | P2 | BACKLOG | None recorded | verify · Browser and responsive verification · 004:T090 |
| PRINT-ACCEPT | PRINT | T2 | acceptance | P2 | BACKLOG | KDS-ACCEPT, PRINT-004-T017 +3 | Verify copy marking, paper sizes, Arabic and reconnect on supported hardware |
