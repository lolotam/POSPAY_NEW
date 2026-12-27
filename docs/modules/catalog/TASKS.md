# catalog · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| REQ-VAR-030-FR-001 | VAR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 030:FR-001, 030:FR-004, 030:FR-006, 030:FR-007, 030:FR-008, 030:FR-009 |
| REQ-VAR-030-FR-010 | VAR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 030:FR-010, 030:FR-011, 030:FR-012, 030:FR-013, 030:FR-014, 030:FR-015 |
| REQ-VAR-030-FR-016 | VAR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 030:FR-016, 030:FR-017, 030:FR-018, 030:FR-019, 030:FR-020, 030:SC-001 |
| REQ-VAR-030-SC-002 | VAR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 030:SC-002, 030:SC-003, 030:SC-004, 030:SC-005 |
| PM-UI-001 | CAT | PM | triage | P2 | BACKLOG | None recorded | source fact or deliberate limit — **Truncated item lookup.** items/route.ts:147–159,383–398 silently caps all=true at 1,000 and omits pagination. `src |
| CAT-DELIVER | CAT | D1 | delivery | P2 | BACKLOG | BR-ACCEPT | Replace silently truncated all-items consumer path and verify selection beyond cap |
| S-VAR-030-T045 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T001 | build · Phase 8 — Cross-cutting verification · 030:T045 |
| X-VAR-030-T005 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T002, VAR-030-T003 +3 | build · Phase 2 — Foundational work · 030:T005, 030:T006 |
| X-VAR-030-T007 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T002, VAR-030-T003 +3 | build · Phase 2 — Foundational work · 030:T007, 030:T008 |
| X-VAR-030-T009 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T002, VAR-030-T003 +3 | build · Phase 2 — Foundational work · 030:T009 |
| X-VAR-030-T010 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T002, VAR-030-T003 +3 | gap-review · Phase 2 — Foundational work · 030:T010 |
| X-VAR-030-T011 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T002, VAR-030-T003 +3 | build · Phase 2 — Foundational work · 030:T011 |
| X-VAR-030-T014 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T012, X-VAR-030-T005 +5 | build · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T014, 030:T015 |
| X-VAR-030-T016 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T012, X-VAR-030-T005 +5 | build · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T016 |
| X-VAR-030-T019 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T017, X-VAR-030-T014 +2 | gap-review · Phase 4 — US2 Publish scoped prices (P1) · 030:T019 |
| X-VAR-030-T020 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T017, X-VAR-030-T014 +2 | build · Phase 4 — US2 Publish scoped prices (P1) · 030:T020, 030:T021 |
| X-VAR-030-T022 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T017, X-VAR-030-T014 +2 | build · Phase 4 — US2 Publish scoped prices (P1) · 030:T022 |
| X-VAR-030-T026 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T023, X-VAR-030-T019 +3 | build · Phase 5 — US3 Select and sell (P1) · 030:T026, 030:T027 |
| X-VAR-030-T028 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T023, X-VAR-030-T019 +3 | build · Phase 5 — US3 Select and sell (P1) · 030:T028 |
| X-VAR-030-T033 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T029, X-VAR-030-T026 +2 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T033, 030:T034 |
| X-VAR-030-T035 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T029, X-VAR-030-T026 +2 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T035 |
| X-VAR-030-T036 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T029, X-VAR-030-T026 +2 | gap-review · Phase 6 — US4 Preserve accepted lines (P1) · 030:T036 |
| X-VAR-030-T037 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T029, X-VAR-030-T026 +2 | build · Phase 6 — US4 Preserve accepted lines (P1) · 030:T037 |
| X-VAR-030-T041 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T038, X-VAR-030-T033 +4 | build · Phase 7 — US5 Exchange sizes (P2) · 030:T041 |
| X-VAR-030-T042 | VAR | D2 | change | P2 | BACKLOG | VAR-030-T038, X-VAR-030-T033 +4 | gap-review · Phase 7 — US5 Exchange sizes (P2) · 030:T042 |
| VAR-DELIVER | VAR | D2 | delivery | P2 | BACKLOG | CAT-ACCEPT, LEDGER-ACCEPT +33 | Introduce variant identity, explicit conversion, versioned price lists and checkout history |
| VAR-030-T001 | VAR | D2 | clearance | P2 | BLOCKED | None recorded | hold · Phase 1 — Setup · 030:T001 |
| VAR-030-T046 | VAR | D2 | clearance | P2 | BLOCKED | None recorded | hold · Phase 8 — Cross-cutting verification · 030:T046, 030:T047 |
| CAT-ACCEPT | CAT | T3 | acceptance | P2 | BACKLOG | BR-ACCEPT, CAT-DELIVER | Replace silently truncated all-items consumer path and verify selection beyond cap |
| VAR-030-T002 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 1 — Setup · 030:T002 |
| VAR-030-T003 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 2 — Foundational work · 030:T003, 030:T004 |
| VAR-030-T012 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 3 — US1 Group existing goods (P1, catalogue MVP) · 030:T012, 030:T013 |
| VAR-030-T017 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 4 — US2 Publish scoped prices (P1) · 030:T017, 030:T018 |
| VAR-030-T023 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 5 — US3 Select and sell (P1) · 030:T023, 030:T024, 030:T025 |
| VAR-030-T029 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 6 — US4 Preserve accepted lines (P1) · 030:T029, 030:T030, 030:T031, 030:T032 |
| VAR-030-T038 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 7 — US5 Exchange sizes (P2) · 030:T038, 030:T039, 030:T040 |
| VAR-030-T043 | VAR | T4 | design | P2 | BACKLOG | None recorded | test-design · Phase 8 — Cross-cutting verification · 030:T043, 030:T044 |
| VAR-ACCEPT | VAR | T4 | acceptance | P2 | BACKLOG | CAT-ACCEPT, LEDGER-ACCEPT +3 | Introduce variant identity, explicit conversion, versioned price lists and checkout history |
