# Acceptance & Traceability: Owner companies and branches (036)

**Spec**: [036](spec.md) | **Date**: 2026-12-27 | **Base of record**: commit `4d9e419c311712199808fca6b221a3ca5fecbfa8`

This file is the closure contract for the feature: the measurable acceptance criteria per user story, and the traceability matrix from every owner decision (OD) through requirements (FR), tasks (T) and negative/acceptance cases (N/US). A task is closed only when its traceability row is fully evidenced by passing tests recorded in the PR (per [tasks.md](tasks.md) T054).

## Acceptance criteria

### AC-US1 — Trial gate: the price before anything happens (P1)

- **AC-US1-1**: On `/account`, every "Add Company" affordance for a gated account opens the localized upgrade dialog *before* navigating to `/account/companies/new`, before any form field renders and before any request that writes; `ar` and `en` both verified. *(FR-006, US1-1, N-1 → T040)*
- **AC-US1-2**: Deep-linking `/account/companies/new` while gated renders the localized blocked state; submission is impossible client-side and refused server-side. *(FR-006, US1-2, N-2 → T041)*
- **AC-US1-3**: `POST /api/account/companies` and `POST /api/account/pending-companies` for a gated account return `403 COMPANY_UPGRADE_REQUIRED` with **zero** rows written (no `tenants`, no `pending_companies`), zero credits consumed, zero provider calls. *(FR-001, FR-002, US1-3, US1-4, N-3 → T010/T013, T020, T022)*
- **AC-US1-4**: A fresh account that owns no company and has not used its trial opens the form directly, no dialog. *(US1-5, EC-2 → T012/T040)*

### AC-US2 — Second company: own subscription, real costs, no double charge (P1)

- **AC-US2-1**: The pre-payment view for a second company shows two costs, each with its own currency label — the first company's historical yearly price and the next company's current plan price — both from server data; no client-side derivation. *(FR-003, FR-007, US2-1 → T012, T042)*
- **AC-US2-2**: Card payment for the second company creates exactly one `gateway_transactions` row targeting that `pendingCompanyId`, in `KWD` scale 3, and activation mints the second company with its own yearly `isPaid` subscription; the first company's subscription is untouched. *(FR-008, US2-2 → T023, T051)*
- **AC-US2-3**: Bank-deposit payment for the second company records one deposit targeting that pending company and activates once through sys-control. *(US2-3 → T024, T051)*
- **AC-US2-4**: A second checkout while one is pending returns the existing 409 bodies; a replayed webhook is a no-op after the first success. *(US2-4, US2-5, N-13, N-12 → T051)*

### AC-US3 — Branch allowance follows the money state (P1)

- **AC-US3-1**: A trial company with its default branch refuses a second branch from the dashboard (`POST /api/branches`) and from `/account` with `403 BRANCH_UPGRADE_REQUIRED`, no row inserted, dialog localized. *(FR-005, US3-1, US3-2, N-6, N-7 → T030/T031, T033, T043)*
- **AC-US3-2**: A paid company adds any number of branches from either surface with zero fees, zero dialogs, zero new money artifacts. *(OD-6, US3-3, N-10 → T031, T034)*
- **AC-US3-3**: Two concurrent branch creations on a one-branch trial company: exactly one succeeds; the count is serialized under the tenant advisory lock. *(US3-4, OD-14 → T034)*
- **AC-US3-4**: An unreadable subscription fails the allowance closed (`SUBSCRIPTION_UNRESOLVED`), no insert. *(US3-5 → T030/T031)*

### AC-US4 — `/account` information architecture (P1)

- **AC-US4-1**: Company cards are the first content on `/account`; expanding one reveals its branch cards (owner memberships only) and creation affordance; creation works from `/account` and from the company dashboard. *(FR-009, US4-1, US4-2 → T032/T033, T044)*
- **AC-US4-2**: `ar` (RTL) and `en` (LTR) at 390/820/1024/1440: no horizontal page scroll, ≥44 px touch targets below 1024 px, all strings from the message files, Latin digits, Gregorian dates. *(FR-016, US4-3 → T044, T046)*
- **AC-US4-3**: Non-owner members see no branch management on `/account` and keep exactly their authorized branches in the dashboard; no permission is granted or widened anywhere; sys-control untouched. *(FR-010, US4-4, N-11 → T032/T033, T053)*

### AC-US5 — Historical pending requests recovered visibly (P2)

- **AC-US5-1**: Each pending state renders accurately on `/account` with its correct action: pay (gated per D-02), waiting for review, rejected with stored reason, expired with a re-start that re-runs the gate. *(FR-011, US5-1, US5-2 → T045)*
- **AC-US5-2**: Paying a gated historical pending is refused `COMPANY_UPGRADE_REQUIRED` before any money artifact; the request stays visible with an accurate blocked state; after the first company is upgraded it becomes payable again with original details. *(US5-3, US5-4, N-4, N-5 → T023/T024, T045)*

### AC-US6 — Concurrency, money and isolation (P1)

- **AC-US6-1**: All race pairs (two second-company creations; create-vs-upgrade webhook; branch-cap race; checkout-vs-sys-control approval) produce one winner per contested effect, zero deadlocks on the `.pg.test.ts` suites, zero double effects on PGlite. *(FR-013, US6-1…US6-4, N-8 → T020, T025, T034)*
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
| OD-13 (credits, memberships, expiry, paid accounts, pending recovery) | FR-011, FR-012 | T020, T022, T045, T051 | US5-1…US5-4, AC-X-2, EC-2…EC-7 |
| OD-14 (serialization; money, idempotency, authz, isolation, no lost funds) | FR-013, FR-014, FR-015 | T020, T025, T034, T050, T051, T052 | US6-1…US6-4, SC-7 |
| OD-15 (negative examples, mobile ar/en, no log/PII leakage, test matrix) | FR-016, FR-017 | T040–T046, T050, T053 | AC-X-1, AC-US4-2, N-1…N-14 |
| OD-16 (PR #524 + 0192 compatibility; no slot claim) | FR-018 | T052; PR diff review | AC-X-3, SC-6 |

Coverage rule: every FR row cites at least one task and one test id; every task cites the FR/OD it closes (in [tasks.md](tasks.md)); a gap found at T054 reopens tasks — never waived silently.

## Gates to claim closure

1. Product decisions and preserved policies D-02 through D-06 recorded (T001).
2. `/speckit-analyze` clean (T002); plan debate resolved (T003); test author assigned (T004).
3. All Phase 1–5 tasks closed with their verification evidence.
4. Full matrix above ticked with real test IDs; four gates green on the combined revision.
5. Dual independent cross-family `--read-only` review passed; dispositions recorded; no P0/P1 open.

### D-03 regression (T011, T042, T051)

An expired paid first company remains locked and unchanged when a new company starts. Verify one annual charge for the new target and no renewal prompt for the expired one. A separate unpaid trial still blocks the request. A previous price is informational. A changed online checkout quote requires fresh confirmation before money moves.
