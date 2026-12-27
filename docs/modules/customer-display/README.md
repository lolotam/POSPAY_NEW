# Customer pickup display

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Present a minimal public pickup state and revoke or reassign a paired device safely.

Restaurant

Integration boundary — Unattended screen, pairing and reconnect

Upstream modules — restaurant. Consumers — restaurant.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Restaurant pairs an unattended screen (restaurant_customer_displays) via policies/readiness; the display receives a minimal redacted public projection of collection state (restaurant_customer_collections + items); reconnection restores state; revocation or reassignment kills the pairing safely.

Risks — Redaction + revocation on unattended public hardware unproven (B8).

Selected traces — src/lib/restaurant/customer-display/projection.ts:41

Proposed boundary check — Change coverage and revoke the previous projection. Check displayed due versus authorized pickup state.

[Unit index](TASKS.md)



## DISPLAY



Present a minimal public pickup state and revoke or reassign a paired device safely.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Device pairing and public pickup projection

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Verify redaction, revocation, reconnect and latency on unattended display Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — REST. Coordinate — Kitchen.

Decisions — 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Pickup access. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [021](../../../specs/021-customer-display/spec.md)

Registry workPackages.DISPLAY — 104 requirements, 102 original tasks and 120 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/customer-display/page.tsx`, `src/app/c/[slug]/restaurant/customer-display/page.tsx`, `src/app/api/customer-display/activate/route.ts`, `src/app/api/customer-display/snapshot/route.ts`, `src/app/api/restaurant-customer-displays/route.ts`, `src/lib/restaurant/customer-display/projection.ts`, `src/lib/navigation/customer-display.ts`, `src/lib/restaurant/customer-display/policy.ts`

Tables — restaurant_customer_collection_items, restaurant_customer_collections, restaurant_customer_display_policies, restaurant_customer_display_readiness, restaurant_customer_displays. SQL history — 0190_restaurant_customer_display.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, manual hardware. src/__tests__/customer-display-routing.test.ts, src/app/__tests__/customer-display-layout.test.tsx, src/hooks/__tests__/customer-display-audio.test.tsx

**Proposed verification** — Revoke a paired display during an order and reconnect it. Observe stale data removal, no customer details and latency from committed change to visible pickup state.

**Acceptance** — Verify redaction, revocation, reconnect and latency on unattended display. Verify redaction, revocation, reconnect and latency on unattended display

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
