# credit · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-CREDIT-031-FR-002 | CREDIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 031:FR-002, 031:FR-003 |
| REQ-CREDIT-031-FR-006 | CREDIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 031:FR-006, 031:FR-007, 031:FR-010, 031:FR-011, 031:FR-013, 031:FR-014 |
| REQ-CREDIT-031-FR-016 | CREDIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 031:FR-016, 031:FR-017, 031:FR-018, 031:FR-019, 031:FR-025, 031:SC-001 |
| REQ-CREDIT-031-SC-002 | CREDIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 031:SC-002, 031:SC-003, 031:SC-004 |
| PM-DB-002 | CREDIT | PM | triage | P2 | BACKLOG | None recorded | source fact or deliberate limit — **Legacy credit limits.** 0188:9 adds customer_limit_range NOT VALID. No later validation identified. Legacy rows ar |
| PM-TEST-001 | CREDIT | PM | triage | P2 | BACKLOG | None recorded | source fact or deliberate limit — **Credit race fixture cleanup.** `src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts:152–177,287` inserts an it |
| X-CREDIT-031-T001 | CREDIT | PM | investigation | P2 | BACKLOG | None recorded | investigate · Phase 1: Setup · 031:T001 |
| PM-B4 | CREDIT | PM | release-gate | P0 | BLOCKED | BATCH-ACCEPT, BUY-ACCEPT +17 | SPEC-004 · Core stock acceptance |
| CREDIT-031-T034 | CREDIT | PM | clearance | P2 | BLOCKED | CREDIT-031-T033 | hold · Phase 9: Cross-cutting checks · 031:T034 |
| CREDIT-031-T005 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T002, CREDIT-031-T003 +2 | gap-review · Phase 2: Foundational prerequisites · 031:T005 |
| S-CREDIT-031-T006 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T002, CREDIT-031-T003 +3 | gap-review · Phase 2: Foundational prerequisites · 031:T006 |
| X-CREDIT-031-T009 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T005, S-CREDIT-031-T006 +1 | build · Phase 3: US1 — Company capacity (P1) · 031:T009, 031:T010 |
| X-CREDIT-031-T013 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T011, X-CREDIT-031-T009 +1 | build · Phase 4: US2 — Confirmed commitments (P1) · 031:T013 |
| X-CREDIT-031-T014 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T011, X-CREDIT-031-T009 +1 | build · Phase 4: US2 — Confirmed commitments (P1) · 031:T014 |
| X-CREDIT-031-T018 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013 +1 | build · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T018 |
| X-CREDIT-031-T019 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013 +1 | build · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T019 |
| X-CREDIT-031-T020 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T015, X-CREDIT-031-T013 +1 | gap-review · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T020 |
| CREDIT-031-T023 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T021, X-CREDIT-031-T018 +2 | gap-review · Phase 6: US4 — Settlement and inventory (P1) · 031:T023 |
| X-CREDIT-031-T026 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | build · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T026 |
| X-CREDIT-031-T027 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | build · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T027 |
| X-CREDIT-031-T028 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T023, CREDIT-031-T024 | gap-review · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T028 |
| X-CREDIT-031-T031 | CREDIT | D1 | change | P2 | BACKLOG | CREDIT-031-T029, X-CREDIT-031-T026 +2 | build · Phase 8: US6 — Classification (P2) · 031:T031, 031:T032 |
| CREDIT-DELIVER | CREDIT | D1 | delivery | P2 | BACKLOG | AC-CREDIT-031-AC-01a, AC-CREDIT-031-AC-03a +46 | Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race |
| AC-CREDIT-031-AC-01a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-01a, 031:AC-01b, 031:AC-02a, 031:AC-02b |
| AC-CREDIT-031-AC-03a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-03a, 031:AC-03b, 031:AC-03c, 031:AC-03d |
| AC-CREDIT-031-AC-04a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-04a, 031:AC-04b, 031:AC-04c, 031:AC-04d |
| AC-CREDIT-031-AC-04e | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-04e, 031:AC-05a, 031:AC-05b, 031:AC-06a |
| AC-CREDIT-031-AC-06b | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-06b, 031:AC-06c, 031:AC-07a, 031:AC-07b |
| AC-CREDIT-031-AC-07d | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-07d, 031:AC-07e, 031:AC-08a, 031:AC-08b |
| AC-CREDIT-031-AC-08c | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-08c, 031:AC-08d, 031:AC-08e, 031:AC-09a |
| AC-CREDIT-031-AC-09b | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-09b, 031:AC-10a, 031:AC-10b, 031:AC-10c |
| AC-CREDIT-031-AC-11a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-11a, 031:AC-11b, 031:AC-12a, 031:AC-12b |
| AC-CREDIT-031-AC-13a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-13a, 031:AC-13b, 031:AC-13c, 031:AC-13d |
| AC-CREDIT-031-AC-14a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-14a, 031:AC-15a, 031:AC-15b, 031:AC-16a |
| AC-CREDIT-031-AC-16b | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-16b, 031:AC-17a, 031:AC-17b, 031:AC-18a |
| AC-CREDIT-031-AC-18b | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-18b, 031:AC-18c, 031:AC-19a, 031:AC-19b |
| AC-CREDIT-031-AC-19c | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-19c, 031:AC-20a, 031:AC-20b, 031:AC-21a |
| AC-CREDIT-031-AC-21b | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-21b, 031:AC-21c, 031:AC-22a, 031:AC-22b |
| AC-CREDIT-031-AC-22c | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-22c, 031:AC-22d, 031:AC-23a, 031:AC-23b |
| AC-CREDIT-031-AC-24a | CREDIT | T3 | evidence | P1 | BACKLOG | None recorded | Verify 031 family coverage for 031:AC-24a, 031:AC-24b, 031:AC-25a, 031:AC-25b |
| CREDIT-031-T007 | CREDIT | T3 | design | P2 | BACKLOG | None recorded | test-design · Phase 3: US1 — Company capacity (P1) · 031:T007, 031:T008 |
| CREDIT-031-T002 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 1: Setup · 031:T002 |
| CREDIT-031-T011 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 4: US2 — Confirmed commitments (P1) · 031:T011, 031:T012 |
| CREDIT-031-T015 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 5: US3 — Policy and POS disclosure (P1) · 031:T015, 031:T016, 031:T017 |
| CREDIT-031-T021 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 6: US4 — Settlement and inventory (P1) · 031:T021, 031:T022 |
| CREDIT-031-T024 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 7: US5 — Offline and unfinished orders (P1) · 031:T024, 031:T025 |
| CREDIT-031-T029 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T001 | test-design · Phase 8: US6 — Classification (P2) · 031:T029, 031:T030 |
| CREDIT-031-T003 | CREDIT | T3 | design | P2 | BACKLOG | CREDIT-031-T002 | test-design · Phase 2: Foundational prerequisites · 031:T003 |
| X-CREDIT-031-T004 | CREDIT | T3 | regression | P2 | BACKLOG | CREDIT-031-T003 | verify · Phase 2: Foundational prerequisites · 031:T004 |
| CREDIT-031-T033 | CREDIT | T3 | design | P2 | BACKLOG | X-CREDIT-031-T009, X-CREDIT-031-T014 +5 | test-design · Phase 9: Cross-cutting checks · 031:T033 |
| CREDIT-ACCEPT | CREDIT | T3 | acceptance | P2 | BACKLOG | CREDIT-DELIVER, CUS-ACCEPT +1 | Complete D2 option 2, offline grant, policy controls, tags, block history and final-capacity race |
