# purchasing · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-BUY-018-FR-003 | BUY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-003, 018:FR-022, 018:FR-024, 018:FR-026, 018:FR-027, 018:FR-031 |
| REQ-BUY-018-FR-059 | BUY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-059, 018:FR-062, 018:FR-063, 018:FR-064, 018:FR-076, 018:SC-001 |
| REQ-BUY-018-SC-003 | BUY | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:SC-003 |
| X-BUY-018-T053 | BUY | D1 | change | P2 | BACKLOG | BUY-018-T062, X-BUY-018-T047 +1 | build · Implementation · 018:T053 |
| X-BUY-018-T061 | BUY | D1 | change | P2 | BACKLOG | BUY-018-T062, X-BUY-018-T047 +1 | gap-review · Implementation · 018:T061 |
| X-BUY-018-T136 | BUY | D1 | change | P2 | BACKLOG | X-BUY-018-T053, X-BUY-018-T061 | build · US2 — Purchasing and receiving · 018:T136 |
| BUY-DELIVER | BUY | D1 | delivery | P2 | BACKLOG | BUY-018-T062, REQ-BUY-018-FR-003 +12 | Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal |
| BUY-018-T062 | BUY | T3 | design | P2 | BACKLOG | None recorded | test-design · Implementation · 018:T062 |
| X-BUY-018-T047 | BUY | T3 | design | P2 | BACKLOG | None recorded | test-design · Tests first · 018:T047, 018:T048, 018:T049, 018:T050 |
| X-BUY-018-T051 | BUY | T3 | design | P2 | BACKLOG | None recorded | test-design · Tests first · 018:T051 |
| X-BUY-018-T052 | BUY | T3 | regression | P2 | BACKLOG | None recorded | verify · Implementation · 018:T052 |
| X-BUY-018-T054 | BUY | T3 | regression | P2 | BACKLOG | None recorded | verify · Implementation · 018:T054, 018:T055, 018:T056, 018:T057 |
| X-BUY-018-T058 | BUY | T3 | regression | P2 | BACKLOG | None recorded | verify · Implementation · 018:T058, 018:T059, 018:T060 |
| BUY-ACCEPT | BUY | T3 | acceptance | P2 | BACKLOG | BUY-DELIVER, SUP-ACCEPT +1 | Finish unit-aware receiving and invoice dialogs, then verify carton remainder and supplier reversal |
