# isolation · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-TEN-001 | SEC | PM | triage | P0 | BACKLOG | None recorded | runtime assurance required — **Tenant assurance outstanding.** F8B_ROUTE_AUDIT:1226–1268 and db/pool:3–16. Privileged helpers need explicit scope. Can |
| REQ-SEC-007-FR-001 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-001, 007:FR-002, 007:FR-003, 007:FR-004, 007:FR-005, 007:FR-006 |
| REQ-SEC-007-FR-007 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-007, 007:FR-008, 007:FR-009, 007:FR-010, 007:FR-011, 007:FR-012 |
| REQ-SEC-007-FR-013 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-013, 007:FR-014, 007:FR-015, 007:FR-016, 007:FR-017, 007:FR-018 |
| REQ-SEC-007-FR-019 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-019, 007:FR-020, 007:FR-021, 007:FR-022, 007:FR-023, 007:FR-024 |
| REQ-SEC-007-FR-025 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-025, 007:FR-026, 007:FR-027, 007:FR-028, 007:FR-029, 007:FR-030 |
| REQ-SEC-007-FR-031 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:FR-031, 007:SC-001, 007:SC-002, 007:SC-003, 007:SC-004, 007:SC-005 |
| REQ-SEC-007-SC-006 | SEC | PM | evidence | P1 | BACKLOG | None recorded | Resolve 007:SC-006, 007:SC-007, 007:SC-008, 007:SC-009, 007:SC-010, 007:SC-011 |
| X-SEC-007-T002 | SEC | PM | evidence | P1 | BACKLOG | None recorded | investigate · Phase 1: Setup (Shared Infrastructure) · 007:T002 |
| X-SEC-007-T006 | SEC | PM | evidence | P1 | BACKLOG | None recorded | investigate · Phase 1: Setup (Shared Infrastructure) · 007:T006 |
| X-SEC-007-T085 | SEC | PM | evidence | P1 | BACKLOG | None recorded | investigate · Implementation for Slice 2 · 007:T085 |
| SEC-007-T096 | SEC | PM | clearance | P1 | BLOCKED | SEC-007-T095 | hold · Slice 2 Verification and PR Boundary · 007:T096 |
| SEC-007-T124 | SEC | PM | clearance | P1 | BLOCKED | SEC-007-T123 | hold · Slice 3 Verification and PR Boundary · 007:T124 |
| SEC-007-T157 | SEC | PM | clearance | P1 | BLOCKED | SEC-007-T156 | hold · Slice 4 Verification and PR Boundary · 007:T157 |
| X-SEC-007-T199 | SEC | PM | clearance | P1 | BLOCKED | SEC-007-T189 | hold · Phase 8: Polish & Cross-Cutting Concerns · 007:T199 |
| X-SEC-007-T004 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T003, X-SEC-007-T007 +2 | gap-review · Phase 1: Setup (Shared Infrastructure) · 007:T004, 007:T005 |
| SEC-007-T094 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T094 |
| X-SEC-007-T077 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | build · Implementation for Slice 2 · 007:T077 |
| X-SEC-007-T078 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T078 |
| X-SEC-007-T080 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T080, 007:T081 |
| X-SEC-007-T082 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | build · Implementation for Slice 2 · 007:T082 |
| X-SEC-007-T083 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T083 |
| X-SEC-007-T084 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T084 |
| X-SEC-007-T086 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T086 |
| X-SEC-007-T087 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T087 |
| X-SEC-007-T088 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T088 |
| X-SEC-007-T089 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | build · Implementation for Slice 2 · 007:T089 |
| X-SEC-007-T090 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T004, X-SEC-007-T079 +1 | gap-review · Implementation for Slice 2 · 007:T090, 007:T091, 007:T092, 007:T093 |
| X-SEC-007-T104 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | build · Implementation for Slice 3 · 007:T104 |
| X-SEC-007-T105 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T105, 007:T106, 007:T107, 007:T108 |
| X-SEC-007-T109 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T109, 007:T110, 007:T111, 007:T112 |
| X-SEC-007-T113 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T113, 007:T114, 007:T115, 007:T116 |
| X-SEC-007-T117 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T117, 007:T118, 007:T119, 007:T120 |
| X-SEC-007-T121 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T121 |
| X-SEC-007-T122 | SEC | D1 | change | P1 | BACKLOG | SEC-007-T094, X-SEC-007-T070 +16 | gap-review · Implementation for Slice 3 · 007:T122 |
| X-SEC-007-T132 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | build · Implementation for Slice 4 · 007:T132, 007:T133 |
| X-SEC-007-T134 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | build · Implementation for Slice 4 · 007:T134, 007:T135 |
| X-SEC-007-T136 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T136, 007:T137, 007:T138, 007:T139 |
| X-SEC-007-T140 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T140, 007:T141, 007:T142, 007:T143 |
| X-SEC-007-T144 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T144, 007:T145, 007:T146, 007:T147 |
| X-SEC-007-T148 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T148 |
| X-SEC-007-T149 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T149 |
| X-SEC-007-T150 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T150, 007:T151, 007:T152, 007:T153 |
| X-SEC-007-T154 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | build · Implementation for Slice 4 · 007:T154 |
| X-SEC-007-T155 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T097 +11 | gap-review · Implementation for Slice 4 · 007:T155 |
| X-SEC-007-T168 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | build · Implementation for Slice 5 · 007:T168 |
| X-SEC-007-T169 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T169 |
| X-SEC-007-T170 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | build · Implementation for Slice 5 · 007:T170 |
| X-SEC-007-T171 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T171, 007:T172, 007:T173, 007:T174 |
| X-SEC-007-T175 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T175, 007:T176, 007:T177, 007:T178 |
| X-SEC-007-T179 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T179, 007:T180, 007:T181, 007:T182 |
| X-SEC-007-T183 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T183, 007:T184, 007:T185, 007:T186 |
| X-SEC-007-T187 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T187 |
| X-SEC-007-T188 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T079, X-SEC-007-T100 +18 | gap-review · Implementation for Slice 5 · 007:T188 |
| X-SEC-007-T191 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T003, X-SEC-007-T007 +16 | gap-review · Phase 8: Polish & Cross-Cutting Concerns · 007:T191 |
| X-SEC-007-T196 | SEC | D1 | change | P1 | BACKLOG | X-SEC-007-T003, X-SEC-007-T007 +16 | gap-review · Phase 8: Polish & Cross-Cutting Concerns · 007:T196 |
| SEC-DELIVER | SEC | D1 | delivery | P1 | BACKLOG | REQ-SEC-007-FR-001, REQ-SEC-007-FR-007 +115 | Finish later writer batches, validate full stock-take set before writes and prove tenant rollback |
| S-SEC-007-T198 | SEC | D1 | clearance | P1 | BLOCKED | SEC-007-T189 | hold · Phase 8: Polish & Cross-Cutting Concerns · 007:T198 |
| SEC-007-T190 | SEC | D1 | clearance | P1 | BLOCKED | X-SEC-007-T191, X-SEC-007-T192 +4 | hold · Slice 5 Verification and PR Boundary · 007:T190 |
| S-SEC-007-T200 | SEC | D1 | clearance | P1 | BLOCKED | SEC-007-T190 | hold · Phase 8: Polish & Cross-Cutting Concerns · 007:T200 |
| SEC-007-T066 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Slice 1 Verification and PR Boundary · 007:T066 |
| SEC-007-T075 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T075 |
| SEC-007-T102 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T102 |
| SEC-007-T130 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T130 |
| SEC-007-T164 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T164 |
| X-SEC-007-T001 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Phase 1: Setup (Shared Infrastructure) · 007:T001 |
| X-SEC-007-T003 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Phase 1: Setup (Shared Infrastructure) · 007:T003 |
| X-SEC-007-T007 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests and fixtures · 007:T007, 007:T008, 007:T009, 007:T010 |
| X-SEC-007-T011 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests and fixtures · 007:T011, 007:T012, 007:T013 |
| X-SEC-007-T014 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests and fixtures · 007:T014 |
| X-SEC-007-T015 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Shared validator implementation · 007:T015, 007:T016, 007:T017, 007:T018 |
| X-SEC-007-T019 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Shared validator implementation · 007:T019, 007:T020, 007:T021, 007:T022 |
| X-SEC-007-T023 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Shared validator implementation · 007:T023, 007:T024, 007:T025, 007:T026 |
| X-SEC-007-T027 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T027, 007:T028, 007:T029, 007:T030 |
| X-SEC-007-T031 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T031 |
| X-SEC-007-T032 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T032, 007:T033 |
| X-SEC-007-T034 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T034, 007:T035, 007:T036 |
| X-SEC-007-T036a | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T036a |
| X-SEC-007-T037 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 1 — Write First and Verify Failure · 007:T037 |
| X-SEC-007-T038 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Direct Work Orders · 007:T038, 007:T039, 007:T040, 007:T041 |
| X-SEC-007-T045 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Inspections · 007:T045, 007:T046, 007:T047, 007:T048 |
| X-SEC-007-T049 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Inspections · 007:T049 |
| X-SEC-007-T050 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Insurance Estimates · 007:T050, 007:T051, 007:T052, 007:T053 |
| X-SEC-007-T054 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Insurance Estimates · 007:T054, 007:T055, 007:T056, 007:T057 |
| X-SEC-007-T058 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Insurance Estimates · 007:T058, 007:T059 |
| X-SEC-007-T060 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Implementation — Appointments · 007:T060, 007:T061, 007:T062, 007:T063 |
| X-SEC-007-T064 | SEC | T3 | regression | P1 | BACKLOG | None recorded | verify · Read-Only Dispositions · 007:T064, 007:T065 |
| X-SEC-007-T067 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Slice 1 Verification and PR Boundary · 007:T067 |
| X-SEC-007-T067a | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Slice 1 Verification and PR Boundary · 007:T067a |
| X-SEC-007-T068 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Slice 1 Verification and PR Boundary · 007:T068, 007:T069 |
| X-SEC-007-T079 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Implementation for Slice 2 · 007:T079 |
| X-SEC-007-T097 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T097, 007:T098 |
| X-SEC-007-T099 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T099 |
| X-SEC-007-T100 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T100 |
| X-SEC-007-T101 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T101 |
| X-SEC-007-T125 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T125, 007:T126 |
| X-SEC-007-T127 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T127, 007:T128 |
| X-SEC-007-T129 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T129 |
| X-SEC-007-T158 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T158, 007:T159 |
| X-SEC-007-T160 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T160 |
| X-SEC-007-T161 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T161 |
| X-SEC-007-T162 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T162 |
| X-SEC-007-T163 | SEC | T3 | design | P1 | BACKLOG | None recorded | Independent controls · 007:T163 |
| X-SEC-007-T165 | SEC | T3 | design | P1 | BACKLOG | None recorded | test-design · Tests for Slice 5 — Write First and Verify Failure · 007:T165 |
| X-SEC-007-T042 | SEC | T3 | regression | P1 | BACKLOG | X-SEC-007-T038 | verify · Implementation — Direct Work Orders · 007:T042, 007:T043, 007:T044 |
| X-SEC-007-T166 | SEC | T3 | design | P1 | BACKLOG | X-SEC-007-T165 | Independent controls · 007:T166 |
| X-SEC-007-T070 | SEC | T3 | design | P1 | BACKLOG | X-SEC-007-T004 | Independent controls · 007:T070, 007:T071 |
| X-SEC-007-T072 | SEC | T3 | design | P1 | BACKLOG | X-SEC-007-T004 | Independent controls · 007:T072, 007:T073 |
| X-SEC-007-T074 | SEC | T3 | design | P1 | BACKLOG | X-SEC-007-T004 | Independent controls · 007:T074 |
| X-SEC-007-T192 | SEC | T3 | design | P1 | BACKLOG | SEC-007-T189 | test-design · Phase 8: Polish & Cross-Cutting Concerns · 007:T192, 007:T193, 007:T194, 007:T195 |
| SEC-ACCEPT | SEC | T3 | acceptance | P1 | BACKLOG | SEC-DELIVER | Finish later writer batches, validate full stock-take set before writes and prove tenant rollback |
| SEC-007-T076 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T074, SEC-007-T075 +3 | hold · Phase 4: Slice 2 — Master Data and Catalogue Relationships (Priority: P1) · 007:T076 |
| SEC-007-T095 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T077, X-SEC-007-T078 +12 | hold · Slice 2 Verification and PR Boundary · 007:T095 |
| SEC-007-T103 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T099, X-SEC-007-T097 +4 | hold · Phase 5: Slice 3 — Inventory, Branches and POS Operations (Priority: P1) · 007:T103 |
| SEC-007-T123 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T104, X-SEC-007-T105 +5 | hold · Slice 3 Verification and PR Boundary · 007:T123 |
| SEC-007-T131 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T127, X-SEC-007-T129 +3 | hold · Phase 6: Slice 4 — Sales, Purchasing and Procurement (Priority: P1) · 007:T131 |
| SEC-007-T156 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T132, X-SEC-007-T134 +8 | hold · Slice 4 Verification and PR Boundary · 007:T156 |
| SEC-007-T167 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T162, X-SEC-007-T161 +7 | hold · Phase 7: Slice 5 — Remaining Document Producers (Priority: P1) · 007:T167 |
| SEC-007-T189 | SEC | T3 | clearance | P1 | BLOCKED | X-SEC-007-T168, X-SEC-007-T169 +7 | hold · Slice 5 Verification and PR Boundary · 007:T189 |
| X-SEC-007-T197 | SEC | T3 | clearance | P1 | BLOCKED | SEC-007-T189 | hold · Phase 8: Polish & Cross-Cutting Concerns · 007:T197 |
