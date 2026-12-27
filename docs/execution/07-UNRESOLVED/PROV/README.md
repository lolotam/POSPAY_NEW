# PROV · مزودو الدفع

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/payments/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6ab399e143d1f5a3d0221fd940b2cd7f77fa3851` · original unresolved → Investigations · PM · milestone R · acceptance pending. No admission.

## Boundary

Bind terminal and split payments to a sale and distinguish provider callbacks from local capture.

Gateway callbacks and payment links

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · No direct file. Resolve at the cited unit before changes.

Input packages · [PAY](../../04-DONE-UNTESTED/PAY/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order, Provider acceptance · Issues FIN-002 · Gates B6

## Work contract

Obtain enabled-provider inventory and exact callback to refund ledger traces before classification



Read before proposing writes · [drizzle/0162_gateway_transaction_session_id.sql](../../../../drizzle/0162_gateway_transaction_session_id.sql) · [src/app/api/billing/webhook/(provider)/route.ts](../../../../src/app/api/billing/webhook/%5Bprovider%5D/route.ts) · [src/app/api/payments/webhook/(provider)/(connectionId)/route.ts](../../../../src/app/api/payments/webhook/%5Bprovider%5D/%5BconnectionId%5D/route.ts) · [src/app/pay/(orderRef)/page.tsx](../../../../src/app/pay/%5BorderRef%5D/page.tsx) · [src/lib/payments/gateways/myfatoorah.ts](../../../../src/lib/payments/gateways/myfatoorah.ts) · [src/lib/payments/gateways/upayments.ts](../../../../src/lib/payments/gateways/upayments.ts) · [src/lib/payments/gateways/webhook.ts](../../../../src/lib/payments/gateways/webhook.ts)

UI · [src/app/pay/(orderRef)/page.tsx](../../../../src/app/pay/%5BorderRef%5D/page.tsx)

API · [src/app/api/payments/webhook/(provider)/(connectionId)/route.ts](../../../../src/app/api/payments/webhook/%5Bprovider%5D/%5BconnectionId%5D/route.ts) · [src/app/api/billing/webhook/(provider)/route.ts](../../../../src/app/api/billing/webhook/%5Bprovider%5D/route.ts)

Data · gateway_transactions, payhere_transactions, payment_connections, payment_requests · history 0162_gateway_transaction_session_id. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Operations. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

### PM investigation only

Obtain enabled-provider inventory and exact callback to refund ledger traces before classification

One evidence pass only. No feature or provider configuration. Record bounded scope, gaps and decision. Classify with proof, defer with reason or request a separately approved change.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks. approved provider sandbox and replayable synthetic callbacks.

Existing or adjacent suite leads · [src/lib/payments/gateways/__tests__/webhook.test.ts](../../../../src/lib/payments/gateways/__tests__/webhook.test.ts) · [src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts) · [src/lib/payments/gateways/__tests__/webhook-refund-review.pglite.test.ts](../../../../src/lib/payments/gateways/__tests__/webhook-refund-review.pglite.test.ts) · [src/app/api/payments/webhook/(provider)/(connectionId)/__tests__/route.pglite.test.ts](../../../../src/app/api/payments/webhook/%5Bprovider%5D/%5BconnectionId%5D/__tests__/route.pglite.test.ts) · [src/app/api/payments/webhook/(provider)/(connectionId)/__tests__/service-deposit-webhook.pglite.test.ts](../../../../src/app/api/payments/webhook/%5Bprovider%5D/%5BconnectionId%5D/__tests__/service-deposit-webhook.pglite.test.ts) · [src/lib/payments/gateways/__tests__/upayments.test.ts](../../../../src/lib/payments/gateways/__tests__/upayments.test.ts) · [src/app/api/__tests__/billing-gateway-upayments.pglite.test.ts](../../../../src/app/api/__tests__/billing-gateway-upayments.pglite.test.ts) · [src/lib/payments/gateways/__tests__/myfatoorah.test.ts](../../../../src/lib/payments/gateways/__tests__/myfatoorah.test.ts) · [src/lib/crypto/__tests__/secret-box.test.ts](../../../../src/lib/crypto/__tests__/secret-box.test.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Obtain the approved sandbox and enabled adapters first. Reconcile duplicate, out-of-order and rejected callbacks with provider history. Do not use real charges.
- [ ] Integration · Obtain enabled-provider inventory and exact callback to refund ledger traces before classification Check inputs PAY against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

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

DoD · Obtain enabled-provider inventory and exact callback to refund ledger traces before classification All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 2 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `PROV-ASSESS` | P1 · PM | BACKLOG | — | Reconcile evidence. Obtain enabled-provider inventory and exact callback to refund ledger traces before classification |
| `PM-FIN-002` | P0 · PM | BACKLOG | — | Payment sandbox journey record exists (docs/pospay/qa/PAYMENT_SANDBOX_JOURNEY_2026-12-12.md) and specs/033 exists at 5db1a9a1, but no link/callback/refund/dispute/payout reconciliation evidence or t |
