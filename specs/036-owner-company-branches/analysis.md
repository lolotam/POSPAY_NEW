# 036 · Pre-implementation consistency review

27 December 2026 · T002 · Design review complete for the bounded S1 read path. Later writes require separate implementation and testing.

Reviewed six files at 82d0fce27 against the original evidence at 4d9e419c3 and integration base b7fbcb639. The subsequent 40151a891 change is limited to salon documentation. The migration chain already includes 0192. This feature has no migration slot.

The Spec Kit prerequisites check found both the specification and task list. The six user stories reference 20 distinct functional requirements. All appear in the acceptance matrix. The task list contains 33 unique task IDs. Traceability is necessary but does not establish correctness.

| Area | Evidence and required result | Status |
| --- | --- | --- |
| Branch limit | A trial with MAIN already at capacity must reject both concurrent additions. A synthetic empty trial can accept one. An active paid company can accept two distinct valid branches. AC-US3-3 and T034 must test the three fixtures. | Corrected in the plan, verification pending |
| Refusal contract | The existing hierarchy conflict helper returns 409. Use a separate allowance error mapped to 403 with a stable code on both surfaces. No reactivation route is introduced. | Corrected in the plan, verification pending |
| Prior payment | A gate before provider reconciliation can strand an earlier purchase. Preserve existing recovery and gate only new commitments. Check both gateway insert sites. | Resolved in the design below, implementation tests pending |
| Competing payment channels | A simultaneous deposit and card attempt must not both reserve funds. Check the target, outstanding money and review state inside a consistent lock order. | Resolved in the design below, implementation tests pending |
| Price confirmation | Distinguish current amounts due from historical price snapshots. Missing data cannot be reported as a free subscription. Include a stale quote test. | Resolved in the design below, implementation tests pending |
| Historical requests | Distinguish expired unfunded drafts from requests with money or review outstanding. Never invite a second payment when reconciliation is needed. | Resolved in the design below, implementation tests pending |
| Ownership and reads | Distinguish invitations, ownership, credit eligibility and unavailable subscriptions. Ensure the company context, permissions and activity events agree across both entry points. | Resolved in the design below, implementation tests pending |

Review is about the proposed design. No payment has been initiated, no tenant data has been changed and no implementation test is claimed. T003 records the independent challenge and adjudication below.

## Disposition matrix — PM adjudication (2026-12-27)

Stage-1/Stage-2 items accepted and resolved across the six documents in this round (implementation baseline `e1abd3478`, evidence parity `b7fbcb639`). All tasks remain unchecked; no approval is claimed by the documents.

| Item | Disposition | Resolved in | Minimal test |
| --- | --- | --- | --- |
| P0-1 checkout gate vs recovery | Accepted | contracts/api.md (payment-entry gates), plan.md D2/D4, spec.md FR-004, tasks.md T023 | N-15, N-16 (PGlite: 403-not-503; recovery over gate; failed-open → 403, no cancel/insert) |
| P0-2 deposit transaction + funding race | Accepted | contracts/api.md (payment-entry gates), plan.md D2/D4, spec.md US6-5, tasks.md T024/T025 | N-17 (`.pg.test.ts` checkout-vs-deposit both directions; two deposits) |
| P0-3 price separation + PRICE_CHANGED | Accepted | contracts/api.md (eligibility shape, confirmation schema, registry), data-model.md, spec.md FR-003/FR-007/FR-019, tasks.md T011/T012/T023/T042 | N-18 (null snapshot; stale quote → 409 + `currentPrice`, zero rows) |
| P0-4 allowance 403 mapping + race fixtures + EC-8 | Accepted | contracts/api.md (branch hook), plan.md D2/D3, spec.md US3-4/EC-8, tasks.md T030/T031/T034 | AC-US3-3 three fixtures (PGlite 403 with `code`+`reason`) |
| P0-5 expired pending + linked money | Accepted | contracts/api.md (`?history=1` schema, `PENDING_COMPANY_EXPIRED`), spec.md FR-011/FR-020/US5, plan.md D5, tasks.md T014/T045 | N-19 (expired × no-payment/pending/needs_review/pending_deposit/pending_approval) |
| P0-6 ownership + fail-closed + nextCompanyFlow | Accepted | contracts/api.md (companies POST, eligibility rules), plan.md D1/D2, spec.md FR-001/FR-003, tasks.md T020 | T020 verification (invited-first-owned; missing-subscription fail-closed; EC-2 `nextCompanyFlow: 'paid'`) |
| P1-1 lock-order corrections | Accepted | plan.md D4, contracts/api.md (inside-transaction lock re-check), tasks.md T025/T033 | `LOCKED_PATHS` additions + branch-create-vs-upgrade race |
| P1-2 account-branch auth/activities/broadcasts | Accepted | contracts/api.md (unified 404, activities, session context), plan.md D2, tasks.md T032/T033 | ESLint 0 errors; non-owner 404; foreign activity 404; broadcast assertions |
| P1-3 R-1 closed (subscriptions RLS-exempt) | Accepted | plan.md R-1, data-model.md isolation notes, tasks.md T021 | PGlite `app_user` two tenants; missing-row fail-closed |
| P1-4 merge vs deploy units + rollback coupling | Accepted | plan.md Rollout/Recovery | plan review recorded in the T003 debate record |
| P1-5 documentation unification | Accepted (this round) | contracts registry + N-15…N-19; tasks T010/T013/T014; acceptance rows D-02…D-06; baselines `e1abd3478` | T002 re-run + T054 |

PM rulings encoded: D-03 paid-expired exception kept; D-04 invitations are not ownership, with the trial/credit anti-abuse untouched (never newly granted); no expiry extension, no auto-settlement, support visibility for expired linked money at no additional charge; S1 is the read-only eligibility endpoint with independently startable, bounded tests. The three S1 contract points (P0-3 field separation, P0-6 fail-closed + `nextCompanyFlow`, P1-5 test-scope separation) are locked in contracts/api.md and tasks.md; This disposition releases S1 only. S2–S5 require separate release after S1 evidence.


## 2026-12-27 verification and assignments

The Spec Kit prerequisite check passed with the feature directory pinned to 036. Requirements FR-001 through FR-020 have acceptance references. All task IDs referenced by the matrix exist. N-15 through N-19 and D-02 through D-06 are covered. No unresolved design blocker remains for T010–T013. T014 is separate.

DeepSeek V4.1 Flash High reviewed 82d0fce27. Gemini 4 Neon High independently challenged the payment, permission and isolation assumptions. The PM accepted the eleven dispositions above and restricted deletion credit eligibility to the first-company flow. An existing owned paid company always requires an independent paid subscription for the next company. The read must not consume credits or create trials.
