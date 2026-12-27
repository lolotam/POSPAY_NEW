# Exact amounts and currencies

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Keep currency scale, rounding and residuals consistent from entry to persistence and display.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Payment gateway amounts, GL and exchange rates

Upstream modules — None recorded. Consumers — accounting, localization, payments, sales, units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — All monetary entry persists through src/lib/money/money.ts toMinor/fromMinor/roundMoney (bigint minor units, currency scale; verified :293-325); cash rounding via roundUpToStep (cash-rounding.ts:41); display via formatMoney family (format.ts:238-267); KWD 3-decimal scale must round-trip with zero residual across every writer including negative cases.

Risks — Helpers exist and are centralized; residual correctness across all 70 associated writers still unproven on pin (B6).

Selected traces — src/lib/money/money.ts:293 toMinor, src/lib/money/money.ts:299 fromMinor, src/lib/money/money.ts:308 roundMoney, src/lib/money/cash-rounding.ts:41 roundUpToStep, src/lib/money/format.ts:253 formatMoney



## MONEY



Keep currency scale, rounding and residuals consistent from entry to persistence and display.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Exact amount helpers, rounding and currency formats

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Check three-decimal round trips, residuals, currency and negative cases across all writers Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — None recorded. Coordinate — Finance.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B6.

Reservations and holds — None recorded

Contract sources — [money-3dp](../../../docs/pospay/specs/money-3dp/spec.md)

Registry workPackages.MONEY — 31 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/api/sales/route.ts`, `src/app/api/pos/offline/reviews/[reviewId]/money-disposition/route.ts`, `src/app/api/exchange-rates/route.ts`, `src/lib/money/index.ts`, `src/lib/uom/money.ts`, `src/lib/money/money.ts`, `src/lib/money/format.ts`

Tables — exchange_rate_cache, gl_entries, sales. SQL history — 0130_gcc_currency_timezone_defaults, 0131_money_scale_3.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. src/lib/uom/__tests__/money.test.ts, src/lib/money/__tests__/money.test.ts, src/lib/money/__tests__/format.test.ts

**Proposed verification** — Round-trip fractional KWD amounts including a negative adjustment. Reconcile line sum and final residual without rounding stored quantity or provider unit cost to money precision.

**Acceptance** — Check three-decimal round trips, residuals, currency and negative cases across all writers. Check three-decimal round trips, residuals, currency and negative cases across all writers

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-MONEY-money-3dp-FR-001 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:FR-001, money-3dp:FR-002, money-3dp:FR-003, money-3dp:FR-004, money-3dp:FR-005, money-3dp:FR-007 |
| REQ-MONEY-money-3dp-FR-006 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:FR-006 |
| REQ-MONEY-money-3dp-FR-008 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:FR-008, money-3dp:FR-009, money-3dp:FR-010, money-3dp:FR-011, money-3dp:FR-012, money-3dp:FR-013 |
| REQ-MONEY-money-3dp-FR-014 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:FR-014, money-3dp:FR-015, money-3dp:FR-016, money-3dp:FR-017, money-3dp:FR-018, money-3dp:FR-019 |
| REQ-MONEY-money-3dp-FR-020 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:FR-020, money-3dp:FR-021, money-3dp:FR-022, money-3dp:SC-001, money-3dp:SC-002, money-3dp:SC-003 |
| REQ-MONEY-money-3dp-SC-004 | MONEY | PM | evidence | P1 | BACKLOG | None recorded | Resolve money-3dp:SC-004, money-3dp:SC-005, money-3dp:SC-006, money-3dp:SC-007, money-3dp:SC-008, money-3dp:SC-009 |
| MONEY-ACCEPT | MONEY | T2 | acceptance | P1 | BACKLOG | REQ-MONEY-money-3dp-FR-001, REQ-MONEY-money-3dp-FR-006 +4 | Check three-decimal round trips, residuals, currency and negative cases across all writers |
