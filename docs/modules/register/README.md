# Cashier and shifts

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Reconcile opening cash, cart actions and closing totals by cashier and trading day.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Drawer, daily summary and register device

Upstream modules — catalog, permissions. Consumers — offline, restaurant, sales.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Cashier opens pos_opening_balances/entries per pos_profiles (user/payment-method/item-group bindings); cart interactions build intent (src/lib/pos/checkout-intent.ts CheckoutIntent/CheckoutAttempt verified :33-67) before commit; drawer movements tracked; day closes into day_end_sessions with pos_closing_entries/reconciliation and daily totals; phone layout + Arabic entry are acceptance surfaces.

Risks — Shift edit rejection + drawer reconciliation on real device unproven (B8); 'unknown' attempt state is the designed replay hazard.

Selected traces — src/lib/pos/checkout-intent.ts:33 CheckoutIntentKind, src/lib/pos/checkout-intent.ts:41 CheckoutAttemptState sending|unknown|conflict

[Unit index](TASKS.md)



## POS



Reconcile opening cash, cart actions and closing totals by cashier and trading day.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Register shifts, cart interactions and drawer

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — ACL, CAT. Coordinate — POS shell, Presentation.

Decisions — 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B8.

Reservations and holds — None recorded

Contract sources — [008](../../../specs/008-restaurant-pos-ui-batch/spec.md)

Registry workPackages.POS — 20 requirements, 14 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/c/[slug]/settings/pos-profiles/page.tsx`, `src/app/api/pos-opening-entries/route.ts`, `src/app/api/pos-profiles/route.ts`, `src/app/api/pos-profiles/[id]/route.ts`, `src/app/api/pos-profiles/[id]/users/route.ts`

Tables — day_end_sessions, pos_closing_entries, pos_closing_reconciliation, pos_opening_balances, pos_opening_entries, pos_profile_item_groups, pos_profile_payment_methods, pos_profile_users, pos_profiles. SQL history — 0024_pos_profiles_enhanced.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, end-to-end and operator acceptance. src/lib/validation/schemas/__tests__/pos-daily-summary-date.test.ts, src/app/api/pos-daily-summary/__tests__/deposit-credit.pglite.test.ts, src/app/api/pos-daily-summary/__tests__/route.timezone.pglite.test.ts

**Proposed verification** — Run concurrent drawers with different opening cash, one rejected adjustment and a split sale. Reconcile expected cash to movements once per drawer and compare actual close.

**Acceptance** — Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry. Run two shifts with rejected edits, daily totals, phone scroll and Arabic entry

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
