# production · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-PROD-029-FR-004 | PROD | PM | evidence | P1 | BACKLOG | None recorded | Resolve 029:FR-004 |
| REQ-PROD-029-FR-006 | PROD | PM | evidence | P1 | BACKLOG | None recorded | Resolve 029:FR-006, 029:FR-007, 029:FR-010, 029:FR-013, 029:FR-017, 029:FR-018 |
| REQ-PROD-029-FR-020 | PROD | PM | evidence | P1 | BACKLOG | None recorded | Resolve 029:FR-020, 029:FR-021, 029:FR-022, 029:SC-001, 029:SC-002, 029:SC-003 |
| REQ-PROD-029-SC-004 | PROD | PM | evidence | P1 | BACKLOG | None recorded | Resolve 029:SC-004, 029:SC-005, 029:SC-006 |
| PROD-029-T001 | PROD | PM | clearance | P2 | BLOCKED | None recorded | hold · Phase 1 — Setup · 029:T001 |
| S-PROD-029-T047 | PROD | PM | clearance | P2 | BLOCKED | PROD-029-T046 | hold · Phase 9 — Polish and cross-cutting checks · 029:T047 |
| X-PROD-029-T005 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T003, PROD-029-T044 +1 | build · Phase 2 — Foundational work · 029:T005 |
| X-PROD-029-T006 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T003, PROD-029-T044 +2 | gap-review · Phase 2 — Foundational work · 029:T006 |
| X-PROD-029-T007 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T003, PROD-029-T044 +2 | build · Phase 2 — Foundational work · 029:T007 |
| X-PROD-029-T008 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T003, PROD-029-T044 +2 | gap-review · Phase 2 — Foundational work · 029:T008 |
| X-PROD-029-T011 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T009, X-PROD-029-T005 +4 | build · Phase 3 — US1 — One sale source (P1, MVP) · 029:T011, 029:T012 |
| X-PROD-029-T013 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T009, X-PROD-029-T005 +4 | build · Phase 3 — US1 — One sale source (P1, MVP) · 029:T013 |
| X-PROD-029-T018 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T014, X-PROD-029-T011 +2 | build · Phase 4 — US2 — Atomic production (P1) · 029:T018, 029:T019 |
| X-PROD-029-T020 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T014, X-PROD-029-T011 +2 | build · Phase 4 — US2 — Atomic production (P1) · 029:T020, 029:T021 |
| X-PROD-029-T025 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T022, X-PROD-029-T018 +2 | build · Phase 5 — US4 — Confirm and release (P1) · 029:T025, 029:T026 |
| X-PROD-029-T027 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T022, X-PROD-029-T018 +2 | build · Phase 5 — US4 — Confirm and release (P1) · 029:T027 |
| X-PROD-029-T028 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T022, X-PROD-029-T018 +2 | gap-review · Phase 5 — US4 — Confirm and release (P1) · 029:T028 |
| X-PROD-029-T031 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T029, X-PROD-029-T025 +3 | build · Phase 6 — US5 — Complete once (P1) · 029:T031 |
| X-PROD-029-T032 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T029, X-PROD-029-T025 +3 | gap-review · Phase 6 — US5 — Complete once (P1) · 029:T032 |
| X-PROD-029-T033 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T029, X-PROD-029-T025 +3 | build · Phase 6 — US5 — Complete once (P1) · 029:T033 |
| X-PROD-029-T036 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T034, X-PROD-029-T031 +3 | build · Phase 7 — US3 — Reverse a run (P2) · 029:T036, 029:T037 |
| X-PROD-029-T041 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T038, X-PROD-029-T036 +1 | build · Phase 8 — US6 — Recover or reclassify (P2) · 029:T041 |
| X-PROD-029-T042 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T038, X-PROD-029-T036 +1 | gap-review · Phase 8 — US6 — Recover or reclassify (P2) · 029:T042 |
| X-PROD-029-T043 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T038, X-PROD-029-T036 +1 | build · Phase 8 — US6 — Recover or reclassify (P2) · 029:T043 |
| PROD-029-T045 | PROD | D2 | change | P2 | BACKLOG | PROD-029-T003, PROD-029-T044 +4 | gap-review · Phase 9 — Polish and cross-cutting checks · 029:T045 |
| PROD-DELIVER | PROD | D2 | delivery | P2 | BACKLOG | BATCH-ACCEPT, FIFO-ACCEPT +36 | Implement production yield, component movements, service consumption and source-linked reversal |
| S-PROD-029-T002 | PROD | D2 | clearance | P2 | BLOCKED | None recorded | hold · Phase 1 — Setup · 029:T002 |
| PROD-029-T009 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 3 — US1 — One sale source (P1, MVP) · 029:T009, 029:T010 |
| PROD-029-T014 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 4 — US2 — Atomic production (P1) · 029:T014, 029:T015, 029:T016, 029:T017 |
| PROD-029-T022 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 5 — US4 — Confirm and release (P1) · 029:T022, 029:T023, 029:T024 |
| PROD-029-T029 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 6 — US5 — Complete once (P1) · 029:T029, 029:T030 |
| PROD-029-T034 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 7 — US3 — Reverse a run (P2) · 029:T034, 029:T035 |
| PROD-029-T038 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 8 — US6 — Recover or reclassify (P2) · 029:T038, 029:T039, 029:T040 |
| PROD-029-T044 | PROD | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 9 — Polish and cross-cutting checks · 029:T044 |
| PROD-029-T003 | PROD | T4 | design | P2 | BACKLOG | PROD-029-T001, S-PROD-029-T002 | test-design · Phase 2 — Foundational work · 029:T003, 029:T004 |
| PROD-ACCEPT | PROD | T4 | acceptance | P2 | BACKLOG | BATCH-ACCEPT, FIFO-ACCEPT +3 | Implement production yield, component movements, service consumption and source-linked reversal |
| PROD-029-T046 | PROD | T4 | clearance | P2 | BLOCKED | X-PROD-029-T041, X-PROD-029-T042 +3 | hold · Phase 9 — Polish and cross-cutting checks · 029:T046 |
