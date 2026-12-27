# guest-ordering · [Scope](README.md)

## Unit index
Generated planning view. Use `python -B -X utf8 docs/management/execution/context.py ROLE ID` for exact original clauses, tests, blockers and full prerequisites. A queue is not a grant.

| ID | Package | Role | Phase | Rank | State | Prerequisites (first two) | Objective |
|---|---|---|---|---|---|---|---|
| PM-SPEC-002 | QR | PM | triage | P0 | BACKLOG | None recorded | Upstream corrected QR integration boundaries only. Revocable guest publication and order admission remain missing. |
| REQ-QR-024-FR-003 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-003, 024:FR-007, 024:FR-011, 024:FR-012, 024:FR-013, 024:FR-014 |
| REQ-QR-024-FR-016 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-016, 024:FR-017, 024:FR-018, 024:FR-019, 024:FR-020, 024:FR-021 |
| REQ-QR-024-FR-022 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-022, 024:FR-024, 024:FR-025, 024:FR-026, 024:FR-028, 024:FR-030 |
| REQ-QR-024-FR-031 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-031, 024:FR-032, 024:FR-033, 024:FR-034, 024:FR-036, 024:FR-037 |
| REQ-QR-024-FR-038 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-038, 024:FR-039, 024:FR-040, 024:FR-041, 024:FR-042, 024:FR-043 |
| REQ-QR-024-FR-044 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-044, 024:FR-045, 024:FR-046, 024:FR-047, 024:FR-048, 024:FR-052 |
| REQ-QR-024-FR-053 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-053, 024:FR-054, 024:FR-055, 024:FR-056, 024:FR-057, 024:FR-058 |
| REQ-QR-024-FR-059 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-059, 024:FR-060, 024:FR-061, 024:FR-062, 024:FR-063, 024:FR-064 |
| REQ-QR-024-FR-065 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-065, 024:FR-066, 024:FR-067, 024:FR-069, 024:FR-070, 024:FR-071 |
| REQ-QR-024-FR-072 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-072, 024:FR-073, 024:FR-074, 024:FR-076, 024:FR-077, 024:FR-078 |
| REQ-QR-024-FR-079 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-079, 024:FR-080, 024:FR-081, 024:FR-082, 024:FR-085, 024:FR-086 |
| REQ-QR-024-FR-087 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-087, 024:FR-088, 024:FR-089, 024:FR-090, 024:FR-091, 024:FR-092 |
| REQ-QR-024-FR-093 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-093, 024:FR-094, 024:FR-095, 024:FR-096, 024:FR-097, 024:FR-098 |
| REQ-QR-024-FR-100 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-100, 024:FR-101, 024:FR-102, 024:FR-103, 024:FR-105, 024:FR-106 |
| REQ-QR-024-FR-107 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-107, 024:FR-108, 024:FR-109, 024:FR-111, 024:FR-112, 024:FR-113 |
| REQ-QR-024-FR-114 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:FR-114, 024:SC-001, 024:SC-002, 024:SC-003, 024:SC-004, 024:SC-005 |
| REQ-QR-024-SC-006 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:SC-006, 024:SC-007, 024:SC-008, 024:SC-009, 024:SC-010, 024:SC-011 |
| REQ-QR-024-SC-012 | QR | PM | evidence | P1 | BACKLOG | None recorded | Resolve 024:SC-012, 024:SC-013 |
| X-QR-024-T001 | QR | PM | evidence | P1 | BACKLOG | None recorded | investigate · Phase 1 — Setup and integration boundaries · 024:T001, 024:T002 |
| X-QR-024-T003 | QR | PM | evidence | P1 | BACKLOG | None recorded | investigate · Phase 1 — Setup and integration boundaries · 024:T003, 024:T004 |
| PM-B2 | QR | PM | release-gate | P0 | BLOCKED | PM-DB-001, PM-SPEC-002 +1 | QR · Guest ordering |
| S-QR-024-T125 | QR | PM | clearance | P1 | BLOCKED | None recorded | hold · Phase 12 — Cross-cutting verification and delivery · 024:T125 |
| X-QR-024-T014 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | gap-review · Implementation · 024:T014 |
| X-QR-024-T015 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T015 |
| X-QR-024-T017 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T017, 024:T018 |
| X-QR-024-T019 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | gap-review · Implementation · 024:T019 |
| X-QR-024-T020 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T020, 024:T021 |
| X-QR-024-T022 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T022, 024:T023 |
| X-QR-024-T024 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T024, 024:T025 |
| X-QR-024-T026 | QR | D2 | change | P1 | BACKLOG | QR-024-T016, QR-024-T115 +2 | build · Implementation · 024:T026 |
| X-QR-024-T030 | QR | D2 | change | P1 | BACKLOG | QR-024-T027, X-QR-024-T014 +7 | build · Implementation · 024:T030, 024:T031 |
| X-QR-024-T032 | QR | D2 | change | P1 | BACKLOG | QR-024-T027, X-QR-024-T014 +7 | build · Implementation · 024:T032, 024:T033 |
| X-QR-024-T034 | QR | D2 | change | P1 | BACKLOG | QR-024-T027, X-QR-024-T014 +7 | build · Implementation · 024:T034 |
| X-QR-024-T040 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T030, X-QR-024-T032 +3 | build · Implementation · 024:T040, 024:T041 |
| X-QR-024-T042 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T030, X-QR-024-T032 +3 | gap-review · Implementation · 024:T042 |
| X-QR-024-T043 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T030, X-QR-024-T032 +3 | build · Implementation · 024:T043, 024:T044 |
| X-QR-024-T045 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T030, X-QR-024-T032 +3 | build · Implementation · 024:T045, 024:T046 |
| X-QR-024-T052 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T040, X-QR-024-T042 +5 | build · Implementation · 024:T052, 024:T053 |
| X-QR-024-T054 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T040, X-QR-024-T042 +5 | build · Implementation · 024:T054, 024:T055 |
| X-QR-024-T056 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T040, X-QR-024-T042 +5 | gap-review · Implementation · 024:T056 |
| X-QR-024-T057 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T040, X-QR-024-T042 +5 | build · Implementation · 024:T057, 024:T058 |
| X-QR-024-T059 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T040, X-QR-024-T042 +5 | build · Implementation · 024:T059 |
| X-QR-024-T064 | QR | D2 | change | P1 | BACKLOG | QR-024-T060, X-QR-024-T052 +4 | gap-review · Implementation · 024:T064, 024:T065 |
| X-QR-024-T066 | QR | D2 | change | P1 | BACKLOG | QR-024-T060, X-QR-024-T052 +4 | build · Implementation · 024:T066, 024:T067 |
| X-QR-024-T068 | QR | D2 | change | P1 | BACKLOG | QR-024-T060, X-QR-024-T052 +4 | gap-review · Implementation · 024:T068 |
| X-QR-024-T069 | QR | D2 | change | P1 | BACKLOG | QR-024-T060, X-QR-024-T052 +4 | build · Implementation · 024:T069 |
| X-QR-024-T075 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | build · Implementation · 024:T075 |
| X-QR-024-T076 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | gap-review · Implementation · 024:T076 |
| X-QR-024-T077 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | build · Implementation · 024:T077 |
| X-QR-024-T078 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | gap-review · Implementation · 024:T078 |
| X-QR-024-T079 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | build · Implementation · 024:T079 |
| X-QR-024-T080 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | gap-review · Implementation · 024:T080 |
| X-QR-024-T081 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T064, X-QR-024-T066 +4 | build · Implementation · 024:T081 |
| X-QR-024-T086 | QR | D2 | change | P1 | BACKLOG | QR-024-T082, X-QR-024-T075 +6 | build · Implementation · 024:T086, 024:T087 |
| X-QR-024-T088 | QR | D2 | change | P1 | BACKLOG | QR-024-T082, X-QR-024-T075 +6 | gap-review · Implementation · 024:T088, 024:T089 |
| X-QR-024-T090 | QR | D2 | change | P1 | BACKLOG | QR-024-T082, X-QR-024-T075 +6 | build · Implementation · 024:T090 |
| X-QR-024-T096 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T086, X-QR-024-T088 +3 | gap-review · Implementation · 024:T096, 024:T097 |
| X-QR-024-T098 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T086, X-QR-024-T088 +3 | build · Implementation · 024:T098 |
| X-QR-024-T099 | QR | D2 | change | P1 | BACKLOG | X-QR-024-T086, X-QR-024-T088 +3 | gap-review · Implementation · 024:T099 |
| X-QR-024-T104 | QR | D2 | change | P1 | BACKLOG | QR-024-T100, X-QR-024-T096 +3 | build · Implementation · 024:T104, 024:T105 |
| X-QR-024-T106 | QR | D2 | change | P1 | BACKLOG | QR-024-T100, X-QR-024-T096 +3 | build · Implementation · 024:T106 |
| X-QR-024-T108 | QR | D2 | change | P1 | BACKLOG | QR-024-T100, X-QR-024-T096 +3 | gap-review · Implementation · 024:T108 |
| X-QR-024-T111 | QR | D2 | change | P1 | BACKLOG | QR-024-T109, X-QR-024-T104 +2 | gap-review · Implementation · 024:T111 |
| X-QR-024-T112 | QR | D2 | change | P1 | BACKLOG | QR-024-T109, X-QR-024-T104 +2 | build · Implementation · 024:T112, 024:T113 |
| X-QR-024-T114 | QR | D2 | change | P1 | BACKLOG | QR-024-T109, X-QR-024-T104 +2 | build · Implementation · 024:T114 |
| QR-DELIVER | QR | D2 | delivery | P1 | BACKLOG | KDS-ACCEPT, QR-024-T005 +93 | Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff |
| QR-024-T005 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Phase 1 — Setup and integration boundaries · 024:T005 |
| X-QR-024-T116 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Phase 12 — Cross-cutting verification and delivery · 024:T116 |
| X-QR-024-T120 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Tests and evidence · 024:T120, 024:T121 |
| X-QR-024-T122 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Tests and evidence · 024:T122, 024:T123 |
| X-QR-024-T124 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Phase 12 — Cross-cutting verification and delivery · 024:T124 |
| X-QR-024-T126 | QR | D2 | clearance | P1 | BLOCKED | None recorded | hold · Tests and evidence · 024:T126, 024:T127 |
| QR-024-T016 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Implementation · 024:T016 |
| QR-024-T027 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T027, 024:T028, 024:T029 |
| QR-024-T060 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T060, 024:T061, 024:T062, 024:T063 |
| QR-024-T082 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T082, 024:T083, 024:T084, 024:T085 |
| QR-024-T100 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T100, 024:T101, 024:T102, 024:T103 |
| QR-024-T109 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T109, 024:T110 |
| QR-024-T115 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests and evidence · 024:T115 |
| QR-COVER | QR | T4 | design | P1 | BACKLOG | None recorded | Independent coverage design for QR. First evidence checkpoint AC-001, AC-003 and AC-068. No implementation or product writes. |
| S-QR-024-T050 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Phase 5 — US3 Review requests and protect the running bill · 024:T050 |
| X-QR-024-T006 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T006, 024:T007, 024:T008, 024:T009 |
| X-QR-024-T010 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T010, 024:T011, 024:T012, 024:T013 |
| X-QR-024-T035 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T035, 024:T036, 024:T037, 024:T038 |
| X-QR-024-T039 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T039 |
| X-QR-024-T047 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Phase 5 — US3 Review requests and protect the running bill · 024:T047, 024:T048, 024:T049 |
| X-QR-024-T051 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T051 |
| X-QR-024-T070 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T070, 024:T071, 024:T072, 024:T073 |
| X-QR-024-T074 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T074 |
| X-QR-024-T091 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T091, 024:T092, 024:T093, 024:T094 |
| X-QR-024-T095 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Tests · 024:T095 |
| X-QR-024-T107 | QR | T4 | design | P1 | BACKLOG | None recorded | test-design · Implementation · 024:T107 |
| QR-ACCEPT | QR | T4 | acceptance | P1 | BACKLOG | KDS-ACCEPT, QR-DELIVER +2 | Reserve fresh migration, build revocable table identity, guest menu, admission, review, requote and single handoff |
| S-QR-024-T117 | QR | T4 | clearance | P1 | BLOCKED | None recorded | hold · Phase 12 — Cross-cutting verification and delivery · 024:T117 |
| X-QR-024-T118 | QR | T4 | clearance | P1 | BLOCKED | X-QR-024-T047, S-QR-024-T050 | hold · Phase 12 — Cross-cutting verification and delivery · 024:T118, 024:T119 |
