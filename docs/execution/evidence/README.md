# Evidence · 79e1156edabf22529011ac90d6edc89c2636fe99

[Start](../START-HERE.md) · [Timeline](../PROJECT-TIMELINE.html) · [Unit records](../execution-index.json) · [Evidence rules](README.md)

[Scoped checks and scenario designs](reconciliation.json) · [Historical evidence register](../../management/REVIEW-042.json) · [Pilot and CI](../../management/DELIVERY.md)

## Current scope

- postgres · PASS PostgreSQL 18.7 offline credit concurrency, 24/24. Zero deadlocks, disposable instance removed.
- browser · PASS 5 Chromium component scenarios · Arabic RTL and English LTR at 390px and 1280px, create, conflict, access refusal. Fixture permissions, API, toast and realtime hooks. No authenticated full journey.
- migrations · PASS · npm.cmd run validate:migrations
- targeted · PASS · Jest scoped guards and feature tests · 31/31 suites, 755/755 tests passed
- types · PASS · node node_modules/typescript/bin/tsc --noEmit --incremental false -p .
- lint · PASS · node node_modules/eslint/bin/eslint.js .
- build · PASS · npm.cmd run build (initial junction rejected by Turbopack, retried with local dependencies. Landing annual plan unavailable without DATABASE_URL. No live data verified.)

## Record one result per scenario

Unit ID, requirement and case ID, producer, independent reviewer and tester, environment, candidate SHA, fixture, command, expected and actual result, sanitized evidence hash or approved private reference, date, result (pass, fail, blocked, not run, inconclusive), defect, fix SHA, regression, retest, integration SHA and signed owner disposition. Keep raw operational logs private. A scope lead, draft check, historic receipt or partial pass never closes a unit.

## Open verification

Scoped checks only. CI, independent review, manual journeys and acceptance require distinct evidence. No production run. Historical infrastructure receipts apply to their original revision only.

## Scheduling

Default start is an assumption. Dependencies outrank windows. Scope A and B carry only the estimates of the scheduled packages. Capacity is staff × calendar days × availability. Critical dependency chain is longest by hop count, not measured duration. G4 and G8 remain subject to the delivery policy.
