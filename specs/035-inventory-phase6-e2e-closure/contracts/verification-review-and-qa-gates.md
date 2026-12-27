# Verification, review and QA gates

Every receipt identifies station, upstream ID, candidate and base SHA, environment class, exact command or manual steps, expected and actual result, counts including skips, artifacts, reviewer and time. Exclude secrets, private review files and customer data. A missing result remains open. A newer candidate needs renewed applicable evidence.

## Verification order

1. Confirm owner gates and dependency contracts. The lead runs /speckit-analyze on affected documents, resolves inconsistencies and obtains required product answers before /speckit-implement. No 018 T067 retry, routing or structured hold activation. Any verification touching the denied action remains blocked.
2. Reproduce each bug before fixing it, including original incorrect amounts. Exercise real persistence in PGlite, separate tenants, restricted branches and roles, grants, keys, rollback, replay and no protected fields in failures. Verify app and migration behavior on clean and upgraded fixtures. Never delete, weaken or skip a case to pass.
3. Run focused suites, authorized race proofs and changed-screen checks. For 018 T153 map every one of 434 numbered functional acceptance criteria, 65 story scenarios, 18 success criteria and 62 refusal pairs to a named test or permitted documented check. Identify handler, input, refusal code, response and unchanged-state comparison per negative case. Preserve the separate 025 residual cases outside 018 counts.
4. The orchestrator runs all four gates below before independent review on each implementation head. Require successful type checking, zero lint errors, valid migrations and passing full CI tests. Document load-only failures and isolated reruns, then obtain green gates. A skipped concurrency test never counts as proof.

```powershell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

## K2 concurrency

**035 T003 status at e1abd3478.** [Integration evidence](../integration-evidence.md) records PM70 accounting and payment ownership resolved by PR #435 (018-2D) and JOB #41. The historical JOB #38 pass does not establish deterministic contention or authorization to provision another T051 environment. T003 and the T025 barrier proof remain open.

Only races impossible in PGlite may use `*.pg.test.ts`. Use isolated, disposable, local PostgreSQL 18 with no shared roles, data or volumes. Require explicit 018 T051 owner authorization before provisioning its container or evaluating its candidate in isolation. No production or shared connections. See [quickstart](../quickstart.md). Use separate sessions, controlled barriers, observed lock wait and independent final reads. Apply the [Phase 2 PM-confirmed test limits](../plan.md#workload-and-contention-checks) and test both acquisition orders where relevant. Reject deadlocks, hangs, missing overlap, skipped cases and duplicate effects.

- **018 T051 and 018 T155**. In `src/lib/uom/__tests__/` run configuration-concurrency, receipt-concurrency, checkout-concurrency, stock-reversal-concurrency, return-concurrency and barcode-concurrency, each ending in `.pg.test.ts`. Record all 15 races including both imports, three independent stock writers and split void versus reissue. 018 T051 is included in the six files. Preserve exact winners and losers from [research](../research.md).
- **031**. In `src/lib/customers/__tests__/capacity.pg.test.ts` invoke actual HTTP handlers in both orders for sale versus confirmation, allocation, limit cut and reversal. Verify post-lock capacity, refusal, authorization, no double spend and committed evidence. Synthetic SQL setup alone cannot prove routing.
- **028**. In `src/app/api/__tests__/fifo-races.pg.test.ts` drive each of settings change, fiscal-year close and period close as first locker and second locker against affected postings. Also cover activation/issue, remap/reversal, duplicate receipt and settlement. Verify period, selected accounts, vouchers, cost shares and balances after each outcome.
- Retain 025 ledger, 026 batch, 027 waste, 029 production, reservation, reversal, disposition and lock-order cases and 030 pricing/return races under the same restrictions. Record each independently.

## UI and Track 9

018 T156 requires `e2e/tests/critical/units-of-measure.spec.ts` and `e2e/tests/critical/units-of-measure-responsive.spec.ts`. For **every changed screen** retain one row per combination below including screenshot or trace, keyboard order, focus, touch, success, empty, loading, refusal and retry states.

| Language | 390 px | 820 px | 1024 px | 1440 px |
| --- | --- | --- | --- | --- |
| ar RTL | Touch ≥44 px | Touch ≥44 px | Desktop checks | Desktop checks |
| en LTR | Touch ≥44 px | Touch ≥44 px | Desktop checks | Desktop checks |

Zero horizontal page scroll. Phone tables keep all columns in a smaller font with internal sideways scrolling, never cards. Use Latin digits, Gregorian dates, tenant clock and zone, translated errors and KWD three decimals. Reproduce 29 pcs / 9.550 KWD. Read the installed ui-sdk guidance before component work. Migrate touched hand-written controls one at a time preserving props and exports. New components use ui-sdk unless no suitable primitive exists. Record each justified exception and verify wrapper compatibility.

For later execution only, use the Arabic template and exact pre-implementation draft label in `docs/pospay/user-journeys/README.md` (lines 37 and 66 at baseline). Index all 11 `<activity>/stations/<number>-<name>.md` journeys in that README. Keep the label until the merged flow is walked. Record prerequisites, roles, numbered clicks, visible expected outcomes, pass/fail criteria and any blocked step in Arabic there. Outside that directory keep project documents in English. Cover retail, supermarket, restaurant, salon, auto-service and dealership. Update the two handoff files only from verified evidence.

## Review and release

Apply Constitution VII and K3 at every tier. The reviewer must come from a different model family than the implementer. Use read-only review. Docs have no mandatory code round, light one, medium two, heavy first review and debate, at most three local rounds absent explicit additional approval. Inspect cleanliness, tests, documentation and security. Resolve every finding with evidence or an authorized disposition. Fixes require reproductions and renewed gates.

For 6.1-B verify historical rounds 1/3 and 2/3, complete **3/3** with debate and review the integrated diff explicitly within the authorized budget. Escalate any required extra round. Cover the full merged candidate including untracked dependencies brought into scope. PM requests GitHub Codex bot review on heavy PRs. Require current-head findings disposition, CI, freshness, queue clearance and applicable migration approval. The lead alone commits. PM controls merge.

Ops performs read-only post-deploy checks after every merge for container state, migration completion, logs, `/api/health` and `/login`. Record deployed revision, time, status and sanitized failures. Stop on mismatch and escalate. No production write, restart, environment change, data correction or cleanup follows from a verification receipt.
