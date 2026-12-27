# Acceptance & Traceability: Owner companies and branches (036)

**Spec**: [036](spec.md) | **Date**: 2026-12-27 | **Implementation baseline**: `e1abd3478` (pospay/main; same relevant code as review evidence `b7fbcb639`). Intake evidence read at `4d9e419c311712199808fca6b221a3ca5fecbfa8`.

This file is the closure contract for the feature: the measurable acceptance criteria per user story, and the traceability matrix from every owner decision (OD) through requirements (FR), tasks (T) and negative/acceptance cases (N/US). A task is closed only when its traceability row is fully evidenced by passing tests recorded in the PR (per [tasks.md](tasks.md) T054).

## Acceptance criteria

### AC-US1 — Trial gate: the price before anything happens (P1)

- **AC-US1-1**: On `/account`, every "Add Company" affordance for a gated account opens the localized upgrade dialog *before* navigating to `/account/companies/new`, before any form field renders and before any request that writes; `ar` and `en` both verified. *(FR-006, US1-1, N-1 → T040)*
- **AC-US1-2**: Deep-linking `/account/companies/new` while gated renders the localized blocked state; submission is impossible client-side and refused server-side. *(FR-006, US1-2, N-2 → T041)*
- **AC-US1-3**: `POST /api/account/companies` and `POST /api/account/pending-companies` for a gated account return `403 COMPANY_UPGRADE_REQUIRED` with **zero** rows written (no `tenants`, no `pending_companies`), zero credits consumed, zero provider calls. *(FR-001, FR-002, US1-3, US1-4, N-3 → T010/T013, T020, T022)*
- **AC-US1-4**: A fresh account that owns no company and has not used its trial opens the form directly, no dialog. *(US1-5, EC-2 → T012/T040)*
- **AC-US1-5**: Eligibility follows ownership, not invitations (D-04, P0-6): an invited-only account's outcome is decided by its own trial/credit state — unused trial → `nextCompanyFlow: 'trial'`; used trial with a usable credit → `'credit'`; used trial without credit → `'paid'` (EC-2). A missing subscription row fails closed `subscription_unresolved` — never reported free or paid. *(FR-003, FR-001 → T010/T011/T012, T020)*

### AC-US2 — Second company: own subscription, real costs, no double charge (P1)

- **AC-US2-1**: The pre-payment view for a second company shows two costs, each with its own currency label — the first company's historical yearly price and the next company's current plan price — both from server data; no client-side derivation. *(FR-003, FR-007, US2-1 → T012, T042)*
- **AC-US2-2**: Card payment for the second company creates exactly one `gateway_transactions` row targeting that `pendingCompanyId`, in `KWD` scale 3, and activation mints the second company with its own yearly `isPaid` subscription; the first company's subscription is untouched. *(FR-008, US2-2 → T023, T051)*
- **AC-US2-3**: Bank-deposit payment for the second company records one deposit targeting that pending company and activates once through sys-control. *(US2-3 → T024, T051)*
- **AC-US2-4**: A second checkout while one is pending returns the existing 409 bodies; a replayed webhook is a no-op after the first success. *(US2-4, US2-5, N-13, N-12 → T051)*
- **AC-US2-5**: A stale or changed online quote is refused `409 PRICE_CHANGED` with `currentPrice`, zero rows, before any provider call; the historical snapshot renders informationally (`historicalPaidAmount` `null` stays `null`, never fabricated). *(FR-007, FR-019, P0-3, N-18 → T023, T042)*

### AC-US3 — Branch allowance follows the money state (P1)

- **AC-US3-1**: A trial company with its default branch refuses a second branch from the dashboard (`POST /api/branches`) and from `/account` with `403 BRANCH_UPGRADE_REQUIRED`, no row inserted, dialog localized. *(FR-005, US3-1, US3-2, N-6, N-7 → T030/T031, T033, T043)*
- **AC-US3-2**: A paid company adds any number of branches from either surface with zero fees, zero dialogs, zero new money artifacts. *(OD-6, US3-3, N-10 → T031, T034)*
- **AC-US3-3**: Two concurrent branch creations on a one-branch trial company: both refuse. In a synthetic zero-active-branch trial fixture only one succeeds. For a paid active company with distinct valid codes both succeed. Read the count under the tenant advisory lock. *(US3-4, OD-14 → T034)*
- **AC-US3-4**: An unreadable subscription fails the allowance closed (`SUBSCRIPTION_UNRESOLVED`), no insert. *(US3-5 → T030/T031)*

### AC-US4 — `/account` information architecture (P1)

- **AC-US4-1**: Company cards are the first content on `/account`; expanding one reveals its branch cards (owner memberships only) and creation affordance; creation works from `/account` and from the company dashboard. *(FR-009, US4-1, US4-2 → T032/T033, T044)*
- **AC-US4-2**: `ar` (RTL) and `en` (LTR) at 390/820/1024/1440: no horizontal page scroll, ≥44 px touch targets below 1024 px, all strings from the message files, Latin digits, Gregorian dates. *(FR-016, US4-3 → T044, T046)*
- **AC-US4-3**: Non-owner members see no branch management on `/account` and keep exactly their authorized branches in the dashboard; no permission is granted or widened anywhere; sys-control untouched. *(FR-010, US4-4, N-11 → T032/T033, T053)*

### AC-US5 — Historical pending requests recovered visibly (P2)

- **AC-US5-1**: Each pending state renders accurately on `/account` with its correct action: pay (gated per D-02), waiting for review (including after expiry), rejected with stored customer-safe reason, expired without linked money with a re-start that re-runs the gate, and expired with linked money showing its reconciliation state. *(FR-011, FR-020, US5-1, US5-2 → T014, T045)*
- **AC-US5-2**: Paying a gated historical pending is refused `COMPANY_UPGRADE_REQUIRED` before any money artifact; the request stays visible with an accurate blocked state; after the first company is upgraded it becomes payable again with original details. *(US5-3, US5-4, N-4, N-5 → T023/T024, T045)*
- **AC-US5-3**: An expired pending with in-flight, needs-review or deposited money renders the accurate `reconciliationState` (`recheckOrderRef` for in-flight) and never a second payment; a new payment on any expired pending is refused `400 PENDING_COMPANY_EXPIRED` after recovery; expiry is never extended, nothing auto-settled, no additional charge. *(FR-011, FR-020, P0-5, US5-5, N-19 → T014, T023/T024, T045)*

### AC-US6 — Concurrency, money and isolation (P1)

- **AC-US6-1**: All race pairs (two second-company creations; create-vs-upgrade webhook; branch-cap race per AC-US3-3; checkout-vs-sys-control approval; checkout-vs-deposit and double-deposit funding race) produce the permitted outcomes for each fixture (zero winners at the trial cap, at most one writer per payment, at most one funding artifact per pending), zero deadlocks on the `.pg.test.ts` suites, zero double effects on PGlite. *(FR-013, US6-1…US6-5, N-8, N-17 → T020, T024, T025, T034)*
- **AC-US6-2**: The source-reading lock-order test passes with the new code; every new gate read sits under the prescribed lock. *(FR-013, SC-7 → T025, T052)*
- **AC-US6-3**: Two-tenant fixtures prove no cross-tenant read/write on every new endpoint and gate. *(FR-015 → T012, T032, T033, T050)*
- **AC-US6-4**: The four project gates pass on the combined revision; `validate:migrations` proves the zero-migration claim. *(SC-6 → T052)*

### Cross-cutting

- **AC-X-1**: Privacy: stable codes only in refusals; logs free of emails/tokens/provider references/bank details; eligibility contains no foreign-company data. *(FR-017 → T053)*
- **AC-X-2**: Preservation: deletion credits and the Flow A credit path, invited vs owned memberships, expiry cron, grandfathered multi-company accounts, wallet pause, pending cap/expiry, reserved-slug contract, super-admin refusal — each covered by a named regression or contract test. *(FR-012 → T020, T022, T051, T050)*
- **AC-X-3**: Compatibility: no register/settings file owned by PR #524 modified; no `drizzle/` change. *(FR-018 → T052, PR diff review)*

## Traceability matrix

| Decision | Requirement(s) | Task(s) | Evidence (test/case) |
| --- | --- | --- | --- |
| OD-1 (trial: 1 company, 1 branch) | FR-001, FR-005 | T010, T020, T030, T031, T034 | US1-3, US3-1, US3-4, N-3, N-6, N-8 |
| OD-2 (dialog before details/hidden record) | FR-003, FR-006, FR-007 | T012, T040, T041, T042 | US1-1, US1-2, US1-5, N-1, N-2 |
| OD-3 (upgrade before second) | FR-001, FR-002, FR-004 | T010–T013, T020, T022, T023, T024 | US1-3, US1-4, US5-3, N-2…N-5 |
| OD-4 (distinct annual subscription) | FR-008 | T023, T024, T051 | US2-2, US2-3, N-12 |
| OD-5 (both real costs, currency, before payment; no invention, no double charge, no auto-subscribe) | FR-003, FR-007, FR-008, FR-014 | T011, T012, T042, T051 | US2-1, US2-4, AC-US2-1 |
| OD-6 (paid branches free/unlimited) | FR-005 | T031, T034 | US3-3, N-10 |
| OD-7 (trial branch dialog) | FR-005, FR-016 | T031, T043, T046 | US3-1, US3-2 |
| OD-8 (company cards first, reveal branches) | FR-009 | T044 | US4-1, US4-2 |
| OD-9 (create from /account and dashboard) | FR-009 | T032, T033, T043, T044 | US3-2, US4-2 |
| OD-10 (ordinary users: authorized branches only) | FR-010 | T032, T033 | US4-4, N-11 |
| OD-11 (admin permissions preserved; no sys-control override) | FR-010, FR-012 | T032, T033, T053 | AC-X-2, N-11 |
| OD-12 (all server paths/aliases covered) | FR-001…FR-005, FR-008 | T020–T025, T030–T034; EC-12 (imports: none, verified) | plan.md verified-reference table |
| OD-13 (credits, memberships, expiry, paid accounts, pending recovery) | FR-011, FR-012, FR-020 | T014, T020, T022, T045, T051 | US5-1…US5-5, AC-X-2, EC-2…EC-7 |
| OD-14 (serialization; money, idempotency, authz, isolation, no lost funds) | FR-013, FR-014, FR-015 | T020, T025, T034, T050, T051, T052 | US6-1…US6-4, SC-7 |
| OD-15 (negative examples, mobile ar/en, no log/PII leakage, test matrix) | FR-016, FR-017 | T040–T046, T050, T053 | AC-X-1, AC-US4-2, N-1…N-19 |
| OD-16 (PR #524 + 0192 compatibility; no slot claim) | FR-018 | T052; PR diff review | AC-X-3, SC-6 |
| D-02 (hold new payments on an old unpaid pending; preserve all reconciliation) | FR-004, FR-011, FR-019, FR-020 | T014, T023, T024, T045 | US5-3, US5-5, N-4, N-15, N-16, N-19 |
| D-03 (paid-expired exception: own subscription only; old tenant untouched) | FR-003, FR-007, FR-014 | T011, T042, T051 | D-03 regression section below, EC-5 |
| D-04 (invitations ≠ ownership; trial/credit anti-abuse preserved, never newly granted) | FR-001, FR-003 | T010, T011, T012, T020 | AC-US1-5, EC-2, EC-3, T020 verification |
| D-05 (snapshot informational; fresh quote per target; PRICE_CHANGED) | FR-003, FR-007, FR-019 | T011, T012, T023, T042 | US2-1, N-18, AC-US2-5 |
| D-06 (owner-only `/account` management; scopes preserved) | FR-009, FR-010 | T032, T033, T044 | US4-4, N-11 |

Coverage rule: every FR row cites at least one task and one test id; every task cites the FR/OD it closes (in [tasks.md](tasks.md)); a gap found at T054 reopens tasks — never waived silently.

## Adjudication traceability (Stage 1/2 — PM adjudication 2026-12-27)

| Item | Disposition | Resolved in | Minimal test |
| --- | --- | --- | --- |
| P0-1 checkout gate vs recovery | Accepted | contracts/api.md (payment-entry gates), plan.md D2/D4, spec.md FR-004, tasks.md T023 | N-15, N-16 (PGlite: 403-not-503; recovery over gate; failed-open → 403 with no cancel/insert) |
| P0-2 deposit transaction + funding race | Accepted | contracts/api.md (payment-entry gates), plan.md D2/D4, spec.md US6-5, tasks.md T024/T025 | N-17 (`.pg.test.ts` checkout-vs-deposit both directions; two deposits) |
| P0-3 price separation + PRICE_CHANGED | Accepted | contracts/api.md (eligibility shape, schema note, registry), data-model.md, spec.md FR-003/FR-007/FR-019, tasks.md T011/T012/T023/T042 | N-18 (null snapshot; stale quote → 409 + `currentPrice`, zero rows) |
| P0-4 allowance 403 mapping + race fixtures + EC-8 | Accepted | contracts/api.md (branch hook), plan.md D2/D3, spec.md US3-4/EC-8, tasks.md T030/T031/T034 | AC-US3-3 three fixtures (PGlite 403 with `code`+`reason`) |
| P0-5 expired pending + linked money | Accepted | contracts/api.md (`?history=1` schema, `PENDING_COMPANY_EXPIRED`), spec.md FR-011/FR-020/US5, plan.md D5, tasks.md T014/T045 | N-19 (expired × no-payment/pending/needs_review/pending_deposit/pending_approval) |
| P0-6 ownership + fail-closed + nextCompanyFlow | Accepted | contracts/api.md (companies POST, eligibility rules), plan.md D1/D2, spec.md FR-001/FR-003, tasks.md T020 | T020 verification (invited-first-owned; missing-subscription fail-closed; EC-2 `nextCompanyFlow: 'paid'`) |
| P1-1 lock-order corrections | Accepted | plan.md D4, contracts/api.md (inside-transaction lock re-check), tasks.md T025/T033 | `LOCKED_PATHS` additions + branch-create-vs-upgrade race |
| P1-2 account-branch auth/activities/broadcasts | Accepted | contracts/api.md (unified 404, activities, session context), plan.md D2, tasks.md T032/T033 | ESLint 0 errors; non-owner 404; foreign activity 404; broadcast assertions |
| P1-3 R-1 closed (subscriptions RLS-exempt) | Accepted | plan.md R-1, data-model.md isolation notes, tasks.md T021 | PGlite `app_user` two tenants; missing-row fail-closed |
| P1-4 merge vs deploy units + rollback coupling | Accepted | plan.md Rollout/Recovery | plan review recorded in the T003 debate record |
| P1-5 documentation unification | Accepted (2026-12-27 round) | contracts registry + N-15…N-19; tasks T010/T013/T014; acceptance rows D-02…D-06; baselines `e1abd3478` | T002 re-run + T054 |

PM rulings encoded: D-03 paid-expired exception kept; D-04 invitations are not ownership with trial/credit anti-abuse untouched (never newly granted); no expiry extension, no auto-settlement, support visibility for expired linked money at no additional charge; S1 is the read-only eligibility endpoint with independently startable, bounded tests. The gates in [tasks.md](tasks.md) (T002 re-run, T003 debate record, T004 assignments) still govern every slice; no task is marked complete by this documentation round.

## Gates to claim closure

1. Product decisions and preserved policies D-02 through D-06 recorded (T001).
2. `/speckit-analyze` clean (T002); plan debate resolved (T003); test author assigned (T004).
3. All Phase 1–5 tasks closed with their verification evidence.
4. Full matrix above ticked with real test IDs; four gates green on the combined revision.
5. Dual independent cross-family `--read-only` review passed; dispositions recorded; no P0/P1 open.

### D-03 regression (T011, T042, T051)

An expired paid first company remains locked and unchanged when a new company starts. Verify one annual charge for the new target and no renewal prompt for the expired one. A separate unpaid trial still blocks the request. A previous price is informational. A changed online checkout quote requires fresh confirmation before money moves.
