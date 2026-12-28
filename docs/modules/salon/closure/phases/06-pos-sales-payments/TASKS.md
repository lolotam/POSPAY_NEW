# SAL-P06-GIFT · TASKS

## 2026-12-28 - 06.07 direct collection clarification

A second open shift in the same branch bypasses the incidental wait on the original shift. Exercise collection of the 2.250 outstanding on the second opening while reconciliation holds the sale. Require observed blocking, successful allocation of both receipts exactly once, stale cash refusal and no duplicate tender or journal. Compare NO KEY UPDATE on the split parent with the current stronger lock. Preserve exclusive sale lock, shift and branch locks, non-split paths and balance checks. No new business rule or schema change in this scope. Rollout and recovery remain under [acceptance](ACCEPTANCE.md).

## 2026-12-28 - 06.07 residual gate

Keep the existing raw gateway vs settlement regression intact. Identify a safe lock or schema correction for status UPDATE vs deferred parent checks. Verify both orders of arrival on PostgreSQL 18.7, including replay and ledger invariants. Coordinate any migration independently. Reconcile R1 and CI before considering the affected candidate.

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 - Narrowed execution scope

After the challenge, target only protect_payment when operation is later_collection. Explicitly request FOR NO KEY UPDATE on the order and its ordered parts. Retain full FOR UPDATE on sales, all scope filters and in-lock outstanding checks. Keep all other order lock modes unchanged. No changes to accounting, direct cash collection, schema, receipt validation or buyer exposure. The two cash probes did not establish the same cycle. Keep the historical raw SQL failure separately open.

## 2026-12-28 - 06.07 lock cycle

**06.07 split - Heavy specification, preimplementation.** For a submitted customer receipt applied to the same eligible split invoice as a later collection, both transaction orders must serialize without a cycle. The server must revalidate the locked invoice before protecting any tender. In the reconciliation-first schedule both references post exactly once and the stale collection is refused. Preserve company and branch scope, exact currency, transaction atomicity and original eligibility rules. No migration, new provider, retry loop or repair of past balances.

Plan under challenge: keep parent-before-sale order. Compare a narrower parent row lock on protection with sorted parent locks on the reconciliation path before taking sale locks. Reject paths that permit concurrent commercial writers, late lock upgrades or inconsistent parent discovery. Verify the existing raw SQL race separately. Do not change its expectations to make a route correction green.

## 2026-12-28 · Isolated candidate

Resolve the independent two-write race, including multi-reference reconciliation, without relaxing the original split case.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Preserve the bank and discount repairs. Resolve the split-payment deadlock with the restaurant, DB and payment owners before financial sign-off.

No P/U/B primary rows. Use the live defect and acceptance evidence even where all rows have an I signal.

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P06-GIFT · Checkout, services, retail lines, gift card, credit, returns and void

P1 · Heavy · Agent 2 / D1 + independent T3 · PARTIAL · SALQA COMM · defect correction and regression

Sources `033:T070`, `033:FR-012`, `033:FR-013`. Start at `src/app/api/sales/route.ts`. Dependencies — 01, 02, PAY, GL, customer credit, inventory. Review, tests, proof and exit requirements are linked above. [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) at 56d90481. R4 on 56d90481 ended split. Gemini approved. GPT requested changes. Confirmed P1 on reclassified bank account. Local repair pending new review authority. No merge or deployment.

### A. Previously implemented and verified

On 56d90481 UTC 40/40, adjacent 181/181 and PG checkout 6/6 passed. Later two-connection PG 18.7 retained bank regression failed on that revision. Local locked-row correction passed this pair. See the test ledger.

### B. Previously implemented but needs regression

Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.

### C. Previously implemented but not sufficiently tested

Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.

### D. Confirmed defects

Base GL omitted credited excess. The correction and mixed sale regression remain separate from delivered behavior.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Require unchanged bank mapping and valid type under lock, no voucher or wallet side effects on refusal, reject discounts on issuance and allocate invoice discounts only over ordinary lines. Recheck void and replay. Outside 033 US3 and US5.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [033:T070](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L159) | checked | I | X-SALQA-033-T070 | `T070 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Reproduce excess credit use, zero remaining,` |
| [033:T071](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L160) | checked | I | X-SALQA-033-T070 | `T071 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Prove drawer retention, cash change versus e` |
| [033:T072](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L161) | checked | I | X-SALQA-033-T070 | `T072 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Repair the single-line and negative AR expec` |
| [033:T073](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L162) | checked | I | X-SALQA-033-T070 | `T073 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] After T072, add a regression assertion in src/a` |
| [033:T074](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L163) | checked | I | X-SALQA-033-T074 | `T074 [P] [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Require distinct debit and credit legs in s` |
| [033:T075](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L164) | checked | I | X-SALQA-033-T074 | `T075 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] FR-012 applies only to eligible legacy single-te` |
| [033:T076](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L165) | checked | I | X-SALQA-033-T074 | `T076 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] On the newly reserved head implement the separat` |
| [033:T077](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L166) | checked | I | X-SALQA-033-T074 | `T077 [US3] [HOLD] [GATED: OQ-04] [GATED: OQ-06] Reconcile shared regressions in src/app/api/__t` |
| [033:T078](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L174) | checked | I | X-SALQA-033-T078 | `T078 [P] [US4] Reproduce nine masked refusals, file units, removal wording and input targets in ` |
| [033:T079](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L175) | checked | I | X-SALQA-033-T078 | `T079 [P] [US4] [HOLD] [GATED: OQ-11] Prove 010 AC6 transfer retention in src/lib/staff-document` |

## Primary unit IDs

`X-SALQA-033-T070`, `X-SALQA-033-T074`, `X-SALQA-033-T078`
