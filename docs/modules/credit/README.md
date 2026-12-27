# Customer exposure

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Combine online debt and offline grants without exceeding limits or disclosing private reasons.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Offline devices, payment settlement and vehicle financing

Upstream modules — customers, sales. Consumers — inventory.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — customerUnpaidBalance aggregates open exposure; breaksCreditLimit/creditCapacity guard new sales (src/lib/customers/credit-limit.ts:113 verified); reserved invoices guarded via guardReservedInvoice/lockInvoiceExposure; offline devices allocate exposure through pos_offline_grants/allocations/decisions; customer_tags + policy events + block history steer allow/deny without disclosing private reasons.

Risks — Offline credit grant + final-capacity race unresolved: concurrent online+offline spending can exceed limit.

Selected traces — src/lib/customers/credit-limit.ts:113 breaksCreditLimit

[Unit index](TASKS.md)



## CREDIT



Combine online debt and offline grants without exceeding limits or disclosing private reasons.

**PARTIALLY-IMPLEMENTED** · core or shared dependency · medium confidence. Debt limit, exposure and policy writer with history and read-only summary. Full enforcement and end-user flow pending.

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm']

Remaining — Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — CUS, SALE. Coordinate — Sales commit, DDL and journal, Customer exposure, Offline commit.

Decisions — Existing customer credit, 031:D1, 031:D2, 031:D3, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, 035:refresh, Migration sequence, Phase 6 prerequisites. Check issues — DB-002, TEST-001. Gates — B4.

Reservations and holds — Retain 0188. D2 online checks differ from offline review. See Phase 6 prerequisites.

Contract sources — [031](../../../specs/031-customer-credit-tags-block/spec.md)

Registry workPackages.CREDIT — 29 requirements, 34 original tasks and 72 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/customers/page.tsx`, `src/app/api/customers/[id]/credit/route.ts`, `src/app/api/customers/[id]/credit-policy/history/route.ts`, `src/app/api/customers/[id]/credit-policy/route.ts`, `src/lib/customers/credit-limit.ts`, `src/lib/db/test-support/customer-credit.ts`

Tables — customer_credit_transactions, customer_order_operations, customer_policy_events, customer_source_reviews, customer_tag_links, customer_tags, customers, pos_offline_credit_allocations, pos_offline_credit_decisions, pos_offline_grants. SQL history — 0172_offline_pos_credit, 0173_offline_pos_credit_decisions, 0188_customer_credit_tags_block.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, offline recovery, PG concurrency and idempotency. src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts, src/app/api/__tests__/sales-credit-limit.pglite.test.ts, src/lib/db/__tests__/customer-policy.pglite.test.ts

**Proposed verification** — Use 031 AC-01a with both branch debts, device balance and assessed holds. Accept exact equality, reject one minor unit above and subtract redeemed wallet only once.

**Acceptance** — Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race. Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).
