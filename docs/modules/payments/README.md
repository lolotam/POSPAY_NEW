# Tenders and gateways

[All modules](../../MODULES.md) · [Sequence](../../ROADMAP.md) · [Gates](../../ISSUES.md) · [Coordination](../../management/COORDINATION.md)



Bind terminal and split payments to a sale and distinguish provider callbacks from local capture.

Shared surface. Confirm applicable module grants for each business type.

Integration boundary — Terminal, KNET, payment links and provider webhooks

Upstream modules — accounting, money. Consumers — appointments, billing, restaurant, sales.

Apply [access and persistence](../../engineering/ARCHITECTURE.md), [domain invariants](../../engineering/BUSINESS-INVARIANTS.md) and [test evidence](../../engineering/TESTING.md). Check tenant, branch, grant and replay on every impacted writer. Only migrate touched UI under the [frontend contract](../../engineering/FRONTEND.md).

Generated scope. Listed files are investigation leads. Confirm ownership and applicability before writing. Historical checks confer no current pass.

Workflow to validate (reviewed-source) — Tenders bind to a sale via payments + pos_payment_attempts; split tenders mark terminal reconciliation needs (tenant-sale-payment.ts 'Split invoice requires terminal reconciliation'); gateways tap.ts (KNET+cards) and upayments.ts submit attempts with terminal flags; webhook.ts classifies callback terminal vs non-terminal status; uncertain terminal success must reconcile against bank-only posting without double credit; payment links flow through payment_requests.

Risks — Uncertain terminal outcome (paid-then-lost callback) reconciliation unproven; double credit or lost sale risk (B6). PROV low confidence: enabled-provider inventory + callback→refund ledger trace not yet obtained.

Selected traces — src/lib/payments/gateways/tap.ts:56 KNET via Tap, src/lib/payments/gateways/upayments.ts:668 terminal flag, src/lib/payments/gateways/webhook.ts:827 terminal classification, src/lib/payments/gateways/tenant-sale-payment.ts:310 split terminal reconciliation



## PAY



Bind terminal and split payments to a sale and distinguish provider callbacks from local capture.

**DONE-UNTESTED** · core or shared dependency · medium confidence. Terminal attempts, split tenders and KNET mapping

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Reconcile uncertain terminal success, failed settlement and bank-only posting Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — GL, MONEY. Coordinate — Sales commit, Finance, Customer exposure.

Decisions — Returns, G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance, Request identity. Check issues — None recorded. Gates — B6.

Reservations and holds — None recorded

Contract sources — [017](../../../specs/017-payments-stage3-money/spec.md)

Registry workPackages.PAY — 24 requirements, 8 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/c/[slug]/pos/page.tsx`, `src/app/account/payments/page.tsx`, `src/app/api/pos/payment-attempts/route.ts`, `src/app/api/account/payments/route.ts`, `src/app/api/sales/[id]/payments/route.ts`, `src/lib/pos/terminal-attempt-core.ts`, `src/lib/payments/gateways/tap.ts`, `src/lib/payments/return-params.ts`

Tables — bank_accounts, bank_transactions, modes_of_payment, payment_allocations, payment_connections, payment_deposits, payment_entries, payment_entry_deductions, payment_entry_references, payment_ledger, payment_requests, payment_schedules, payment_terms, payment_terms_template_items, payment_terms_templates, payments, pos_payment_attempts. SQL history — 0157_payment_shift, 0180_pos_payment_attempts, 0146_tenant_online_payments, 0151_split_payment_knet.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, PG concurrency and idempotency, external provider. e2e/tests/workflows/06-payments.spec.ts, src/lib/payments/gateways/__tests__/tap.test.ts, src/app/account/payments/__tests__/page.test.tsx

**Proposed verification** — Simulate unknown terminal completion followed by late success and duplicate advice. Compare provider reference, invoice paid amount, drawer and reversal.

**Acceptance** — Reconcile uncertain terminal success, failed settlement and bank-only posting. Reconcile uncertain terminal success, failed settlement and bank-only posting

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).



## PROV



Bind terminal and split payments to a sale and distinguish provider callbacks from local capture.

**Unresolved · PM evidence required** · core or shared dependency · low confidence. Gateway callbacks and payment links

Evidence status — ['candidate not verified', 'final acceptance pending', 'current execution unknown', 'tests present, scope to confirm', 'historical evidence with exclusions', 'external acceptance pending']

Remaining — Obtain enabled-provider inventory and exact callback to refund ledger traces before classification Inspect linked assertions and supplement missing journey coverage before execution.

Integration inputs — PAY. Coordinate — Operations.

Decisions — G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance. Check issues — FIN-002. Gates — B6.

Reservations and holds — None recorded

Contract sources — No direct station. Review package evidence and scoped legacy contracts with PM.

Registry workPackages.PROV — 0 requirements, 0 original tasks and 0 criteria. Follow cross-links and source supplements in context.

Entry leads — `src/app/pay/[orderRef]/page.tsx`, `src/app/api/payments/webhook/[provider]/[connectionId]/route.ts`, `src/app/api/billing/webhook/[provider]/route.ts`, `src/lib/payments/gateways/webhook.ts`, `src/lib/payments/gateways/upayments.ts`

Tables — gateway_transactions, payhere_transactions, payment_connections, payment_requests. SQL history — 0162_gateway_transaction_session_id.

Checks — regression, negative cases, API, permissions, tenant isolation, browser journey, Arabic/English, responsive, database integration, rollback, unit, exact money and posting, external provider. src/lib/payments/gateways/__tests__/webhook.test.ts, src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts, src/lib/payments/gateways/__tests__/webhook-refund-review.pglite.test.ts

**Proposed verification** — Obtain the approved sandbox and enabled adapters first. Reconcile duplicate, out-of-order and rejected callbacks with provider history. Do not use real charges.

**Acceptance** — Obtain enabled-provider inventory and exact callback to refund ledger traces before classification. Obtain enabled-provider inventory and exact callback to refund ledger traces before classification

Resolve holds first. Design and isolated evidence may overlap. Change within approved ownership, then integrate inputs and independently retest. Close via [delivery](../../management/DELIVERY.md#completion).

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-FIN-002 | PROV | PM | triage | P0 | BACKLOG | None recorded | runtime assurance required — **Provider reconciliation.** 033 T032–033 and payment sandbox record:7. New link, callback, refund, dispute and payout pr |
| PROV-ASSESS | PROV | PM | evidence | P1 | BACKLOG | None recorded | Reconcile evidence. Obtain enabled-provider inventory and exact callback to refund ledger traces before classification |
| REQ-PAY-017-FR-A1 | PAY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 017:FR-A1, 017:FR-A2, 017:FR-A3, 017:FR-B1, 017:FR-B2, 017:FR-B4 |
| REQ-PAY-017-FR-A4 | PAY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 017:FR-A4, 017:FR-A5, 017:FR-A6 |
| REQ-PAY-017-FR-B3 | PAY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 017:FR-B3, 017:FR-C1, 017:FR-C2, 017:FR-C3, 017:FR-D1, 017:FR-D2 |
| REQ-PAY-017-FR-D3 | PAY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 017:FR-D3, 017:FR-D4, 017:FR-D5, 017:FR-D6, 017:FR-D7, 017:FR-D8 |
| REQ-PAY-017-FR-E1 | PAY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 017:FR-E1, 017:FR-E2, 017:FR-E3 |
| X-PAY-017-T1 | PAY | T2 | regression | P1 | BACKLOG | None recorded | verify · 016 tasks · 017:T1, 017:T2 |
| X-PAY-017-T3 | PAY | T2 | evidence | P1 | BACKLOG | None recorded | investigate · 016 tasks · 017:T3 |
| X-PAY-017-T4 | PAY | T2 | regression | P1 | BACKLOG | None recorded | verify · 016 tasks · 017:T4, 017:T5, 017:T6, 017:T7 |
| PAY-ACCEPT | PAY | T2 | acceptance | P1 | BACKLOG | GL-ACCEPT, MONEY-ACCEPT +8 | Reconcile uncertain terminal success, failed settlement and bank-only posting |
| PAY-017-T8 | PAY | T2 | clearance | P1 | BLOCKED | None recorded | hold · 016 tasks · 017:T8 |
