# Loyalty and stored value

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Redeem points and gift balances once and reverse the original allocation on cancellation.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Customer balance and sales tenders

Upstream modules — accounting, customers. Consumers — units.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (documentation + selected source excerpt) — Checkout redeems loyalty points (loyalty_programs/tiers/transactions) and gift_card balances once per tender; sale cancellation/retry reverses to the exact original allocation; balances reconcile after concurrency.

Risks — Retry/cancellation to exact original balances unproven (B6 money family).

Selected traces — src/lib/loyalty/points.ts:85

Proposed boundary check — Reconcile earned, redeemed and reversed points over two partial returns with final residual.



## LOY



Redeem points and gift balances once and reverse the original allocation on cancellation.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Redemption, gift balance and ordinary reversals

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Reconcile cancellation and retries to exact original balances Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CUS, GL. Coordinate — Sales commit.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order. Check issues — None recorded. Gates — B6.

Reservations and holds — 018-2S

Contract sources — [014](../../../specs/014-payments-r1-r3/spec.md) · [017](../../../specs/017-payments-stage3-money/spec.md)

Registry workPackages.LOY — 1 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/settings/loyalty/page.tsx`, `src/app/(dashboard)/settings/loyalty/page.tsx`, `src/app/api/loyalty-transactions/route.ts`, `src/app/api/loyalty-programs/route.ts`, `src/app/api/loyalty-programs/[id]/route.ts`, `src/lib/loyalty/points.ts`, `src/lib/sales/loyalty-return.ts`, `src/lib/sales/loyalty-redemption.ts`

Tables — gift_card_transactions, gift_cards, loyalty_programs, loyalty_tiers, loyalty_transactions. SQL history — 0100_gift_card_integration.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting. src/lib/sales/__tests__/loyalty-return.test.ts, src/app/api/__tests__/loyalty-exact.pglite.test.ts, src/lib/sales/__tests__/split-payment-loyalty.test.ts

**Proposed verification** — Spend the same balance concurrently from two sessions, then void the accepted sale. Reconcile ledger, earned points, redemption and gift balance once.

**Acceptance** — Reconcile cancellation and retries to exact original balances. Reconcile cancellation and retries to exact original balances

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-LOY-014-R2 | LOY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 014:R2 |
| LOY-ACCEPT | LOY | T2 | acceptance | P2 | BACKLOG | CUS-ACCEPT, GL-ACCEPT +1 | Reconcile cancellation and retries to exact original balances |
