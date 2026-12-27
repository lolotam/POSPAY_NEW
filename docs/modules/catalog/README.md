# Product catalogue and prices

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep sellable lookup complete and separate accepted prices from future price-list publication.

Retail, supermarket and stock-consuming service or restaurant workflows

Integration boundary — Barcode lookup, POS cache and published pricing

Upstream modules — branches, inventory. Consumers — inventory, register, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Items with item_units, categories, modifier_groups/modifiers and service_types form the sellable lookup used by POS cache and barcode search; accepted prices are separated from future price-list publication; a known truncated all-items consumer path must be replaced before large catalogues are safe; variants/channel pricing have no contract yet.

Risks — Silently truncated all-items path: selection beyond cap currently wrong by design gap. VAR not started: no variant identity or versioned price lists.

Selected traces — src/app/api/items/route.ts:37

Proposed boundary check — Compare scoped lookup and pagination for two companies with matching item names.

[Unit index](TASKS.md)



## CAT



Keep sellable lookup complete and separate accepted prices from future price-list publication.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Item catalogue, search and modifiers

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Replace silently truncated all-items consumer path and verify selection beyond cap Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — BR. Coordinate — Presentation.

Decisions — 030:C12, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — UI-001. Gates — B4.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.CAT — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/items/page.tsx`, `src/app/(dashboard)/items/page.tsx`, `src/app/api/items/route.ts`, `src/app/api/items/[id]/route.ts`, `src/app/api/items/[id]/image/route.ts`, `src/lib/items/item-kind.ts`

Tables — categories, items, modifier_group_items, modifier_groups, modifiers, service_type_groups, service_types. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit. e2e/tests/smoke/items.spec.ts, src/lib/stock/__tests__/received-items.test.ts, src/app/api/__tests__/items-image-put.pglite.test.ts

**Proposed verification** — Place a sellable item after the first thousand entries. Compare search, full selector, barcode and export against tenant data. Check an inactive item separately.

**Acceptance** — Replace silently truncated all-items consumer path and verify selection beyond cap. Replace silently truncated all-items consumer path and verify selection beyond cap

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## VAR



Keep channel publication, item identity and accepted price independent of later mapping edits.

**NOT-STARTED** · core or shared dependency · medium confidence. No complete variant and channel price contract

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'linked tests are adjacent only']

Remaining — Introduce variant identity, explicit conversion, versioned price lists and checkout history No verified end-to-end suite for new capability. Existing links concern legacy or adjacent paths.

Integration inputs — CAT, LEDGER. Coordinate — DDL and journal, Stock and holds.

Decisions — 030:C12, 030:C14, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites. Check issues — None recorded. Gates — B4.

Reservations and holds — Apply 030 C12/C14 and 006 alignment. Accepted history must remain stable.

Contract sources — [030](../../../specs/030-variants-price-lists/spec.md)

Registry workPackages.VAR — 25 requirements, 47 original tasks and 81 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/items/page.tsx`, `src/app/api/items/route.ts`, `src/app/api/purchases/[id]/items/route.ts`, `src/app/api/stock-takes/[id]/items/route.ts`, `src/app/api/modifier-groups/[id]/items/route.ts`

Tables — item_units, items. SQL history — None recorded.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, stock reconciliation. src/lib/restaurant/customer-display/__tests__/financial-invariants.pglite.test.ts

**Proposed verification** — Change the factor on a published variant per C12. Check old price invalidation, Q5 fallback, original invoice evidence and partial exchange math.

**Acceptance** — Introduce variant identity, explicit conversion, versioned price lists and checkout history. Introduce variant identity, explicit conversion, versioned price lists and checkout history

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
