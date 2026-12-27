# units · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-SPEC-003 | HOLD | PM | triage | P0 | BACKLOG | None recorded | source fact or deliberate limit — **Hold disposition conflict.** 018 tasks:14,27,203 and 035 spec:8,240 retain G3. Commit 8471f8d3 added parsing, snap |
| REQ-CHECK-018-FR-035 | CHECK | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-035, 018:FR-060, 018:FR-068, 018:SC-004, 018:SC-010 |
| REQ-HOLD-018-FR-014 | HOLD | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-014, 018:FR-043, 018:FR-044, 018:FR-049, 018:SC-005 |
| REQ-REV-018-FR-029 | REV | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-029, 018:FR-047, 018:FR-050, 018:FR-051, 018:FR-052, 018:FR-053 |
| REQ-REV-018-FR-055 | REV | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-055, 018:FR-056, 018:FR-057, 018:SC-006, 018:SC-007, 018:SC-014 |
| REQ-UNIT-018-FR-001 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-001, 018:FR-002, 018:FR-004, 018:FR-005, 018:FR-006, 018:FR-007 |
| REQ-UNIT-018-FR-008 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-008, 018:FR-009, 018:FR-010, 018:FR-011, 018:FR-012, 018:FR-013 |
| REQ-UNIT-018-FR-015 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-015, 018:FR-016, 018:FR-017, 018:FR-018, 018:FR-019, 018:FR-020 |
| REQ-UNIT-018-FR-021 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-021, 018:FR-023, 018:FR-025, 018:FR-028, 018:FR-030, 018:FR-032 |
| REQ-UNIT-018-FR-033 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-033, 018:FR-036, 018:FR-039, 018:FR-046, 018:FR-048, 018:FR-054 |
| REQ-UNIT-018-FR-058 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-058, 018:FR-061, 018:FR-066, 018:FR-067, 018:FR-069, 018:FR-070 |
| REQ-UNIT-018-FR-071 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-071, 018:FR-072, 018:FR-073, 018:FR-074, 018:FR-075, 018:FR-077 |
| REQ-UNIT-018-FR-078 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-078, 018:FR-079, 018:FR-080, 018:FR-081, 018:FR-082, 018:FR-083 |
| REQ-UNIT-018-FR-084 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-084, 018:FR-085, 018:FR-086, 018:FR-087, 018:FR-088, 018:FR-089 |
| REQ-UNIT-018-FR-090 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-090, 018:FR-091, 018:FR-092, 018:FR-093, 018:FR-094, 018:FR-095 |
| REQ-UNIT-018-FR-096 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-096, 018:FR-097, 018:FR-098, 018:FR-099, 018:FR-100, 018:FR-101 |
| REQ-UNIT-018-FR-102 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-102, 018:FR-103, 018:FR-104, 018:FR-106, 018:FR-107, 018:FR-110 |
| REQ-UNIT-018-FR-111 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-111, 018:FR-112, 018:SC-002, 018:SC-008, 018:SC-009, 018:SC-011 |
| REQ-UNIT-018-SC-012 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:SC-012, 018:SC-013, 018:SC-015, 018:SC-016, 018:SC-017, 018:SC-018 |
| REQ-UOFF-018-FR-105 | UOFF | PM | evidence | P1 | BACKLOG | None recorded | Resolve 018:FR-105 |
| X-UNIT-018-T131 | UNIT | PM | evidence | P1 | BACKLOG | None recorded | investigate · Shared controls · 018:T131 |
| PM-B3 | HOLD | PM | release-gate | P0 | BLOCKED | HOLD-ACCEPT, PM-SPEC-003 | SPEC-003 · conflicting source and G3 hold |
| X-UNIT-018-T003 | UNIT | D1 | change | P1 | BACKLOG | X-UNIT-018-T004, X-UNIT-018-T005 +4 | gap-review · Phase 1 — Setup · 018:T003 |
| UNIT-018-T024 | UNIT | D1 | change | P1 | BACKLOG | X-UNIT-018-T003, X-UNIT-018-T004 +5 | gap-review · Database implementation · 018:T024 |
| X-UNIT-018-T029 | UNIT | D1 | change | P1 | BACKLOG | X-UNIT-018-T003, X-UNIT-018-T004 +5 | build · Shared conversion implementation · 018:T029 |
| UNIT-018-T046 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T024, X-UNIT-018-T029 +2 | gap-review · Implementation · 018:T046 |
| UNIT-018-T124 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T046, X-UNIT-018-T117 +1 | gap-review · Implementation · 018:T124 |
| X-UNIT-018-T132 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · Shared controls · 018:T132, 018:T133 |
| X-UNIT-018-T134 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US1 — Catalogue configuration · 018:T134 |
| X-UNIT-018-T135 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US2 — Purchasing and receiving · 018:T135 |
| X-UNIT-018-T137 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US5 — Deferred transactions · 018:T137 |
| X-UNIT-018-T138 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US3 and US6 — Checkout and scanning · 018:T138, 018:T139 |
| X-UNIT-018-T140 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US3 and US6 — Checkout and scanning · 018:T140 |
| X-UNIT-018-T141 | UNIT | D1 | change | P1 | BACKLOG | UNIT-018-T124, X-UNIT-018-T004 +5 | build · US4 — Customer and supplier returns · 018:T141 |
| X-UNIT-018-T151 | UNIT | D1 | change | P1 | BACKLOG | X-UNIT-018-T004, X-UNIT-018-T005 +11 | build · Phase 13 — Reporting, exports and historical printing · 018:T151 |
| UNIT-DELIVER | UNIT | D1 | delivery | P1 | BACKLOG | CAT-ACCEPT, MONEY-ACCEPT +54 | Finish editor, scanner selection, accessible quantity controls and print/report projections |
| X-HOLD-018-T067 | HOLD | D1 | clearance | P0 | BLOCKED | None recorded | hold · Implementation · 018:T067 |
| X-HOLD-018-T069 | HOLD | D1 | clearance | P0 | BLOCKED | None recorded | hold · Implementation · 018:T069 |
| REV-018-T082 | REV | D1 | clearance | P1 | BLOCKED | None recorded | hold · Tests first · 018:T082 |
| REV-018-T100 | REV | D1 | clearance | P1 | BLOCKED | None recorded | hold · Tests first · 018:T100 |
| REV-018-T108 | REV | D1 | clearance | P1 | BLOCKED | None recorded | hold · Implementation · 018:T108 |
| S-UNIT-018-T157 | UNIT | D1 | clearance | P1 | BLOCKED | None recorded | hold · Phase 14 — Polish, integrated verification and delivery · 018:T157 |
| X-UNIT-018-T152 | UNIT | D1 | clearance | P1 | BLOCKED | None recorded | hold · Phase 14 — Polish, integrated verification and delivery · 018:T152, 018:T153 |
| X-UNIT-018-T158 | UNIT | D1 | clearance | P1 | BLOCKED | None recorded | hold · Phase 14 — Polish, integrated verification and delivery · 018:T158, 018:T159 |
| X-REV-018-T104 | REV | D1 | change | P1 | BLOCKED | X-REV-018-T097, X-REV-018-T101 +1 | build · Implementation · 018:T104, 018:T105 |
| X-REV-018-T107 | REV | D1 | change | P1 | BLOCKED | X-REV-018-T097, X-REV-018-T101 +1 | build · Implementation · 018:T107 |
| X-REV-018-T109 | REV | D1 | change | P1 | BLOCKED | X-REV-018-T097, X-REV-018-T101 +1 | gap-review · Implementation · 018:T109 |
| X-REV-018-T110 | REV | D1 | change | P1 | BLOCKED | X-REV-018-T097, X-REV-018-T101 +1 | build · Implementation · 018:T110 |
| HOLD-DELIVER | HOLD | D1 | delivery | P1 | BLOCKED | CHECK-ACCEPT, REQ-HOLD-018-FR-014 +9 | Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state |
| REV-DELIVER | REV | D1 | delivery | P1 | BLOCKED | CHECK-ACCEPT, COMM-ACCEPT +18 | Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration |
| X-UOFF-018-T125 | UOFF | D2 | change | P2 | BACKLOG | None recorded | gap-review · Implementation · 018:T125 |
| X-UOFF-018-T126 | UOFF | D2 | change | P2 | BACKLOG | None recorded | gap-review · Implementation · 018:T126 |
| X-UOFF-018-T127 | UOFF | D2 | change | P2 | BACKLOG | X-UOFF-018-T125, X-UOFF-018-T126 | build · Phase 11 — Offline evidence and reconciliation · 018:T127, 018:T128 |
| X-UOFF-018-T129 | UOFF | D2 | change | P2 | BACKLOG | X-UOFF-018-T125, X-UOFF-018-T126 | build · Phase 11 — Offline evidence and reconciliation · 018:T129 |
| UOFF-DELIVER | UOFF | D2 | delivery | P2 | BACKLOG | CHECK-ACCEPT, OFF-ACCEPT +8 | Persist versioned quantities, replay against original evidence and allocate each physical quantity once |
| CHECK-018-T077 | CHECK | T1 | regression | P1 | BACKLOG | None recorded | verify · Tests first · 018:T077, 018:T078, 018:T080, 018:T081 |
| CHECK-018-T094 | CHECK | T1 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T094, 018:T095 |
| X-CHECK-018-T086 | CHECK | T1 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T086, 018:T087, 018:T088, 018:T089 |
| X-CHECK-018-T090 | CHECK | T1 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T090, 018:T091, 018:T092, 018:T093 |
| CHECK-ACCEPT | CHECK | T1 | acceptance | P1 | BACKLOG | CHECK-018-T077, CHECK-018-T094 +6 | Re-run exact candidate SQL order, weighed totals and physical serial cases excluding returns and races |
| CHECK-018-T096 | CHECK | T1 | clearance | P1 | BLOCKED | None recorded | hold · Implementation · 018:T096 |
| REV-018-T112 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T112, 018:T113 |
| UNIT-018-T030 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T030, 018:T031 |
| UNIT-018-T034 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Implementation · 018:T034 |
| UNIT-018-T114 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T114 |
| X-HOLD-018-T063 | HOLD | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T063 |
| X-HOLD-018-T064 | HOLD | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T064, 018:T065 |
| X-HOLD-018-T066 | HOLD | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T066 |
| X-HOLD-018-T068 | HOLD | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T068 |
| X-HOLD-018-T070 | HOLD | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T070 |
| X-HOLD-018-T071 | HOLD | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T071, 018:T072, 018:T073, 018:T074 |
| X-HOLD-018-T075 | HOLD | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T075, 018:T076 |
| X-REV-018-T079 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T079 |
| X-REV-018-T083 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T083 |
| X-REV-018-T097 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T097, 018:T098, 018:T099 |
| X-REV-018-T101 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T101, 018:T102 |
| X-REV-018-T103 | REV | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T103 |
| X-REV-018-T106 | REV | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T106 |
| X-REV-018-T111 | REV | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T111 |
| X-UNIT-018-T001 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Phase 1 — Setup · 018:T001, 018:T002 |
| X-UNIT-018-T004 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Phase 1 — Setup · 018:T004 |
| X-UNIT-018-T005 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T005, 018:T006, 018:T007, 018:T008 |
| X-UNIT-018-T009 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T009, 018:T010, 018:T011, 018:T012 |
| X-UNIT-018-T013 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T013, 018:T014, 018:T015 |
| X-UNIT-018-T016 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T016, 018:T017, 018:T018, 018:T019 |
| X-UNIT-018-T022 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Database implementation · 018:T022, 018:T023 |
| X-UNIT-018-T025 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Shared conversion implementation · 018:T025, 018:T026, 018:T027, 018:T028 |
| X-UNIT-018-T032 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T032, 018:T033 |
| X-UNIT-018-T035 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T035, 018:T036, 018:T037 |
| X-UNIT-018-T038 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T038, 018:T039 |
| X-UNIT-018-T040 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T040, 018:T041, 018:T042, 018:T043 |
| X-UNIT-018-T044 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T044, 018:T045 |
| X-UNIT-018-T115 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T115, 018:T116 |
| X-UNIT-018-T117 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T117, 018:T118, 018:T119 |
| X-UNIT-018-T120 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T120 |
| X-UNIT-018-T121 | UNIT | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation · 018:T121, 018:T122, 018:T123 |
| X-UNIT-018-T130 | UNIT | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests first · 018:T130 |
| UNIT-ACCEPT | UNIT | T3 | acceptance | P1 | BACKLOG | CAT-ACCEPT, MONEY-ACCEPT +1 | Finish editor, scanner selection, accessible quantity controls and print/report projections |
| REV-ACCEPT | REV | T3 | acceptance | P1 | BACKLOG | CHECK-ACCEPT, COMM-ACCEPT +2 | Finish source-line UOM return, void, allowance race, loyalty and commission fractions including serial restoration |
| X-UNIT-018-T154 | UNIT | T3 | clearance | P1 | BLOCKED | None recorded | hold · Phase 14 — Polish, integrated verification and delivery · 018:T154, 018:T155 |
| X-UNIT-018-T156 | UNIT | T3 | clearance | P1 | BLOCKED | None recorded | hold · Phase 14 — Polish, integrated verification and delivery · 018:T156 |
| HOLD-ACCEPT | HOLD | T3 | acceptance | P1 | BLOCKED | CHECK-ACCEPT, HOLD-DELIVER | Resolve G3 freeze with recorded authority and reconcile enabled readers, UI and release state |
| UOFF-018-T084 | UOFF | T4 | design | P2 | BACKLOG | None recorded | test-design · Tests first · 018:T084, 018:T085 |
| UOFF-ACCEPT | UOFF | T4 | acceptance | P2 | BACKLOG | CHECK-ACCEPT, OFF-ACCEPT +3 | Persist versioned quantities, replay against original evidence and allocate each physical quantity once |
