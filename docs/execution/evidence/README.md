# Evidence · 9e8c0d11beda7e934698e81ca4ceac25f2a5efc3

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](README.md)

[Scoped checks and scenario designs](reconciliation.json) · [Historical evidence register](../../management/REVIEW-042.json) · [Pilot and CI](../../management/DELIVERY.md)

## Current scope

- Migration · PASS static journal through 0192. No SQL executed against a live target.
- Jest · FAIL 25/26 suites, 1054/1055 tests passed. kitchen-stations-print.pglite.test.ts:472 AC-092/093 +356 ms. Isolated recheck 5/6 passed, same failure +223 ms. Trace ticket, scoped portion and batch timestamps. PM-TEST-003. No defect cause assigned.
- PG · PASS local disposable PG 18.7. Changed races 19/19 (checkout 8, salon 2, kitchen 9). Migration replay succeeded. Final deadlock counter 0. Container removal confirmed. This is not supervised acceptance. Separate 018 T051 not run.
- types · PASS tsc --noEmit incremental, exit 0.
- lint · PASS eslint . exit 0, 153 warnings, 0 errors.
- build · PASS npm run build exit 0 including postbuild. Middleware deprecation remains.
- management · Local verify, documentation scan, browser and fake-transport smoke checks only. No GitHub issue or project write. No real AI agent or remote execution proof.
- Clock · Additional product-identical check on 746d0c26. Isolated station suite 6/6 with TZ=UTC. AC-092/093 fails again under TZ=Asia/Kuwait. Raw batch time 10,800,000 ms behind projected time, identical portion. Compare schema.ts:3709 and :3792. No waiver.
- Integration · Local claim, expiry, catalog replacement fixture, resume target denial and failed CI evidence checks. Five GraphQL operations statically validated against the GitHub schema. No board, issue or credential changes.

## Record one result per scenario

Unit ID, requirement and case ID, producer, independent reviewer and tester, environment, candidate SHA, fixture, command, expected and actual result, sanitized evidence hash or approved private reference, date, result (pass, fail, blocked, not run, inconclusive), defect, fix SHA, regression, retest, integration SHA and signed owner disposition. Keep raw operational logs private. A scope lead, draft check, historic receipt or partial pass never closes a unit.

## Open verification

042-03 and 042-09 remain partial. 7,122 obligation spans are indexed. Declaration and matcher analysis cannot establish meaningful coverage or full behavior. Read missing source joins, changed guards, helper-only assertions and mocks before credit. Preserve original source and historical evidence. Resolve decisions explicitly.

## Scheduling

Default start is an assumption. Dependencies outrank windows. Scope A and B carry only the estimates of the scheduled packages. Capacity is staff × calendar days × availability. Critical dependency chain is longest by hop count, not measured duration. G4 and G8 remain subject to the delivery policy.
