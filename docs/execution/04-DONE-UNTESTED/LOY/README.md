# LOY · الولاء والهدايا

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/loyalty/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `6613847dab4890613798e88b46a9987d183c8380` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Redeem points and gift balances once and reverse the original allocation on cancellation.

Redemption, gift balance and ordinary reversals

Imported loyalty-return fraction handling. Replay a linked partial reversal and prove the original award is never reversed twice.

Historical evidence only · No scoped pass credited here.

Original source · [specs/014-payments-r1-r3/spec.md](../../../../specs/014-payments-r1-r3/spec.md) · [specs/014-payments-r1-r3/plan.md](../../../../specs/014-payments-r1-r3/plan.md) · [specs/017-payments-stage3-money/spec.md](../../../../specs/017-payments-stage3-money/spec.md) · [specs/017-payments-stage3-money/plan.md](../../../../specs/017-payments-stage3-money/plan.md) · [specs/017-payments-stage3-money/tasks.md](../../../../specs/017-payments-stage3-money/tasks.md)

Input packages · [CUS](../CUS/README.md) · [GL](../GL/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B6

## Work contract

Reconcile cancellation and retries to exact original balances



Read before proposing writes · [src/lib/sales/loyalty-return.ts](../../../../src/lib/sales/loyalty-return.ts) · [drizzle/0100_gift_card_integration.sql](../../../../drizzle/0100_gift_card_integration.sql) · [src/app/(dashboard)/settings/loyalty/page.tsx](../../../../src/app/%28dashboard%29/settings/loyalty/page.tsx) · [src/app/api/gift-cards/(id)/activate/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/activate/route.ts) · [src/app/api/gift-cards/(id)/redeem/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/redeem/route.ts) · [src/app/api/gift-cards/(id)/reload/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/reload/route.ts) · [src/app/api/gift-cards/(id)/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/route.ts) · [src/app/api/gift-cards/lookup/route.ts](../../../../src/app/api/gift-cards/lookup/route.ts) · [src/app/api/gift-cards/route.ts](../../../../src/app/api/gift-cards/route.ts) · [src/app/api/loyalty-programs/(id)/route.ts](../../../../src/app/api/loyalty-programs/%5Bid%5D/route.ts) · [src/app/api/loyalty-programs/route.ts](../../../../src/app/api/loyalty-programs/route.ts) · [src/app/api/loyalty-transactions/route.ts](../../../../src/app/api/loyalty-transactions/route.ts) · [src/app/c/(slug)/settings/gift-cards/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/gift-cards/page.tsx) · [src/app/c/(slug)/settings/loyalty/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/loyalty/page.tsx) · [src/app/c/(slug)/setup/_components/StepLoyalty.tsx](../../../../src/app/c/%5Bslug%5D/setup/_components/StepLoyalty.tsx) · [src/lib/accounting/void-sale-loyalty.ts](../../../../src/lib/accounting/void-sale-loyalty.ts) · [src/lib/audit/gift-card-audit.ts](../../../../src/lib/audit/gift-card-audit.ts) · [src/lib/loyalty/points.ts](../../../../src/lib/loyalty/points.ts) · [src/lib/sales/loyalty-redemption.ts](../../../../src/lib/sales/loyalty-redemption.ts) · [src/lib/validation/schemas/gift-cards.ts](../../../../src/lib/validation/schemas/gift-cards.ts) · [src/lib/validation/schemas/loyalty.ts](../../../../src/lib/validation/schemas/loyalty.ts) · [src/lib/websocket/broadcast.ts](../../../../src/lib/websocket/broadcast.ts)

UI · [src/app/c/(slug)/settings/loyalty/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/loyalty/page.tsx) · [src/app/(dashboard)/settings/loyalty/page.tsx](../../../../src/app/%28dashboard%29/settings/loyalty/page.tsx) · [src/app/c/(slug)/settings/gift-cards/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/gift-cards/page.tsx)

API · [src/app/api/loyalty-transactions/route.ts](../../../../src/app/api/loyalty-transactions/route.ts) · [src/app/api/loyalty-programs/route.ts](../../../../src/app/api/loyalty-programs/route.ts) · [src/app/api/loyalty-programs/(id)/route.ts](../../../../src/app/api/loyalty-programs/%5Bid%5D/route.ts) · [src/app/api/gift-cards/route.ts](../../../../src/app/api/gift-cards/route.ts) · [src/app/api/gift-cards/(id)/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/route.ts) · [src/app/api/gift-cards/lookup/route.ts](../../../../src/app/api/gift-cards/lookup/route.ts) · [src/app/api/gift-cards/(id)/redeem/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/redeem/route.ts) · [src/app/api/gift-cards/(id)/reload/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/reload/route.ts) · [src/app/api/gift-cards/(id)/activate/route.ts](../../../../src/app/api/gift-cards/%5Bid%5D/activate/route.ts)

Data · gift_card_transactions, gift_cards, loyalty_programs, loyalty_tiers, loyalty_transactions · history 0100_gift_card_integration. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Sales commit. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/sales/__tests__/loyalty-return.test.ts](../../../../src/lib/sales/__tests__/loyalty-return.test.ts) · [src/app/api/__tests__/loyalty-exact.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-exact.pglite.test.ts) · [src/lib/sales/__tests__/split-payment-loyalty.test.ts](../../../../src/lib/sales/__tests__/split-payment-loyalty.test.ts) · [src/app/api/__tests__/loyalty-redeem-lock.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-redeem-lock.pglite.test.ts) · [src/app/api/__tests__/loyalty-return-credit.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-return-credit.pglite.test.ts) · [src/app/api/__tests__/split-payment-loyalty.pglite.test.ts](../../../../src/app/api/__tests__/split-payment-loyalty.pglite.test.ts) · [src/app/c/(slug)/pos/__tests__/loyalty-return-amount.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/loyalty-return-amount.test.tsx) · [src/app/api/__tests__/loyalty-return-exclusive-tax.pglite.test.ts](../../../../src/app/api/__tests__/loyalty-return-exclusive-tax.pglite.test.ts) · [src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts](../../../../src/app/api/__tests__/restaurant-bill-split-loyalty.pglite.test.ts) · [src/app/c/(slug)/settings/loyalty/__tests__/checkbox-targets.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/loyalty/__tests__/checkbox-targets.test.tsx) · [src/__tests__/deadlock/d2-gift-card-usage-order.pg.test.ts](../../../../src/__tests__/deadlock/d2-gift-card-usage-order.pg.test.ts) · [src/lib/accounting/__tests__/gift-card-tender-funding.pglite.test.ts](../../../../src/lib/accounting/__tests__/gift-card-tender-funding.pglite.test.ts) · [e2e/tests/ui-workflows/08-advanced.spec.ts](../../../../e2e/tests/ui-workflows/08-advanced.spec.ts) · [e2e/tests/workflows/08-advanced.spec.ts](../../../../e2e/tests/workflows/08-advanced.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Spend the same balance concurrently from two sessions, then void the accepted sale. Reconcile ledger, earned points, redemption and gift balance once.
- [ ] Integration · Reconcile cancellation and retries to exact original balances Check inputs CUS, GL against the same revision.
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

DoD · Reconcile cancellation and retries to exact original balances All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 2 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `REQ-LOY-014-R2` | P1 · PM | BACKLOG | — | Resolve 014:R2 |
| `LOY-ACCEPT` | P2 · T2 | HELD | CUS-ACCEPT, GL-ACCEPT, REQ-LOY-014-R2 | Reconcile cancellation and retries to exact original balances |
