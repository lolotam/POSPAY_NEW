# SAL-P04-CLEAN · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Keep the real device and linked appointment-to-sale journey open. T105 still requires rehearsal on an integrated build.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Validate the test-only UOM teardown fix. Reproduce the historical dual-message 503 case before changing UI.

P — 015:T001, 015:T002, 015:T010, 015:T033, 015:T048, 015:T039, 015:T041, 015:T042

U — 015:T034, 015:T040

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P04-CLEAN · Per-staff bookings, buffers, calendar, reschedule and sale link

P1 · Medium · Agent 2 / D1 + independent T3 · PARTIAL · BOOK · defect correction and regression

Sources `015:SC-002`, `033:T104`, `033:T105`. Start at `src/lib/appointments/booking/create.ts`. Dependencies — 02, 03, attendance calendar. Review, tests, proof and exit requirements are linked above. [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) at 2ed3e8c3. R4 on 2ed3e8c3: Gemini APPROVE, GPT REQUEST_CHANGES (P2, stale T068 unit). Local correction pending independent verification. No merge or deployment.

### A. Previously implemented and verified

Initial 29 fixture failures. Repaired · 37 pass / 0 fail / 0 skipped. Negative exclusion control · 1 pass / 0 fail / 0 skipped. Restored · 8 pass / 0 fail / 0 skipped.

### B. Previously implemented but needs regression

Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.

### C. Previously implemented but not sufficiently tested

Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.

### D. Confirmed defects

0183 left tenant UOMs during cleanup. Test-only repair.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

UOM teardown repaired and PG booking reruns complete. Review the evidence and perform the preview, move, cancel and checkout browser journey.

### G. Missing implementation

No further unsupported feature addition. Verify unresolved source obligations below before coding.

### H. Testing work

Follow [testing](TESTING.md) including controlled negative cases.

### I. Review work

Check [review](REVIEW.md) on the final patch and document dispositions.

### J. Acceptance and closure

Satisfy [acceptance](ACCEPTANCE.md) and link evidence to each original obligation.

## Primary original rows

Source checkbox and registry signal are distinct. I = implementation evidence, P = partial, U = unresolved, B = blocked. Read the whole line and linked unit before acting.

| Task | Source | Signal | Unit | Obligation lead |
| --- | --- | --- | --- | --- |
| [015:T001](../../../../../../specs/015-salon-appointments-booking/tasks.md#L9) | checked | P | X-BOOK-015-T001 | `T001 Check the seven dated PM decisions against specs/015-salon-appointments-booking/spec.md, ` |
| [015:T002](../../../../../../specs/015-salon-appointments-booking/tasks.md#L10) | checked | P | X-BOOK-015-T001 | `T002 Confirm base, predecessor, PM migration slot, journal and snapshot chain in drizzle/meta/` |
| [015:T003](../../../../../../specs/015-salon-appointments-booking/tasks.md#L11) | checked | I | X-BOOK-015-T003 | `T003 Inventory legacy routes, permissions, scope writers and all journal replay paths in src/__` |
| [015:T004](../../../../../../specs/015-salon-appointments-booking/tasks.md#L17) | checked | I | X-BOOK-015-T004 | `T004 [P] Write empty, upgrade, drift, overlap guard and rollback tests in src/lib/db/__tests__/` |
| [015:T005](../../../../../../specs/015-salon-appointments-booking/tasks.md#L18) | checked | I | X-BOOK-015-T004 | `T005 [P] Write two-tenant RLS, CHECK, FK, role and pre/post ACL tests in src/lib/db/__tests__/s` |
| [015:T006](../../../../../../specs/015-salon-appointments-booking/tasks.md#L19) | checked | I | X-BOOK-015-T004 | `T006 [P] Define independent pinned-session fixtures and D1–D3 in src/lib/appointments/booking/_` |
| [015:T007](../../../../../../specs/015-salon-appointments-booking/tasks.md#L20) | checked | I | X-BOOK-015-T004 | `T007 Implement the [shared construction factory](plan.md#verification-strategy) in src/lib/db/t` |
| [015:T008](../../../../../../specs/015-salon-appointments-booking/tasks.md#L21) | checked | I | X-BOOK-015-T008 | `T008 Declare four tenant tables, CHECKs with CASE-guarded finite arithmetic, existing enum reuse` |
| [015:T009](../../../../../../specs/015-salon-appointments-booking/tasks.md#L26) | checked | I | X-BOOK-015-T008 | `T009 Generate provisional drizzle/0177_service_appointments.sql and drizzle/meta/ entries af` |
| [015:T010](../../../../../../specs/015-salon-appointments-booking/tasks.md#L27) | open | P | X-BOOK-015-T010 | `T010 Run the T003 inventory, empty and cutoff-to-head replays, independent catalogue and storage` |
| [015:T011](../../../../../../specs/015-salon-appointments-booking/tasks.md#L28) | checked | I | X-BOOK-015-T011 | `T011 Write deletion tests in src/app/api/account/companies/__tests__/delete-service-appointment` |
| [015:T012](../../../../../../specs/015-salon-appointments-booking/tasks.md#L29) | checked | I | X-BOOK-015-T011 | `T012 Implement scoped permanent cleanup in src/lib/appointments/booking/cleanup.ts, src/app/a` |
| [015:T013](../../../../../../specs/015-salon-appointments-booking/tasks.md#L30) | checked | I | X-BOOK-015-T011 | `T013 Create explicit allow/deny policy fixtures in src/lib/appointments/booking/test-support/fi` |
| [015:T014](../../../../../../specs/015-salon-appointments-booking/tasks.md#L31) | checked | I | X-BOOK-015-T011 | `T014 Implement shared Q4 eligibility, actor/subject checks and one booking access function in s` |
| [015:T015](../../../../../../specs/015-salon-appointments-booking/tasks.md#L32) | checked | I | X-BOOK-015-T015 | `T015 Implement strict schemas, error mapping, common lock order, audit and keyed receipts in sr` |
| [015:T016](../../../../../../specs/015-salon-appointments-booking/tasks.md#L42) | checked | I | X-BOOK-015-T016 | `T016 [P] Add boundary, aggregation, folds, gaps, midnight day bounds in Beirut/Havana, invalid t` |
| [015:T017](../../../../../../specs/015-salon-appointments-booking/tasks.md#L43) | checked | I | X-BOOK-015-T016 | `T017 [P] Add options, 60-row agenda pagination, scoped navigation read and redaction, buffer edi` |
| [015:T018](../../../../../../specs/015-salon-appointments-booking/tasks.md#L44) | checked | I | X-BOOK-015-T016 | `T018 [P] Test partial agenda, next page, retry and scope reset, editor, slug and subdomain guard` |
| [015:T019](../../../../../../specs/015-salon-appointments-booking/tasks.md#L45) | open | I | X-BOOK-015-T019 | `T019 Extend src/lib/appointments/booking/__tests__/booking.pg.test.ts with W1 and the create/b` |
| [015:T020](../../../../../../specs/015-salon-appointments-booking/tasks.md#L46) | checked | I | X-BOOK-015-T020 | `T020 Implement raw zone validation, civil day bounds, snapshots, sorted advisory then item FOR ` |
| [015:T021](../../../../../../specs/015-salon-appointments-booking/tasks.md#L47) | checked | I | X-BOOK-015-T020 | `T021 Implement common preview and save calendar validation in src/lib/appointments/booking/cale` |
| [015:T022](../../../../../../specs/015-salon-appointments-booking/tasks.md#L48) | checked | I | X-BOOK-015-T020 | `T022 Implement scoped reads and create in src/lib/appointments/booking/{read,create}.ts. Lock ` |
| [015:T023](../../../../../../specs/015-salon-appointments-booking/tasks.md#L49) | checked | I | X-BOOK-015-T020 | `T023 Build src/components/appointments/{ServiceAppointments,BookingEditor,ServiceBufferEditor}.` |
| [015:T024](../../../../../../specs/015-salon-appointments-booking/tasks.md#L50) | checked | I | BOOK-015-T024 | `T024 Subscribe to service and branch-bound service-appointment invalidations as specified in` |
| [015:T025](../../../../../../specs/015-salon-appointments-booking/tasks.md#L56) | checked | I | X-BOOK-015-T025 | `T025 [P] Test eligible late confirmation, refused service attribution after transfer or terminat` |
| [015:T026](../../../../../../specs/015-salon-appointments-booking/tasks.md#L57) | open | I | X-BOOK-015-T026 | `T026 [P] Add W2, H7 move cases, fixture access revocation and opposite employee moves to src/li` |
| [015:T027](../../../../../../specs/015-salon-appointments-booking/tasks.md#L58) | checked | I | X-BOOK-015-T027 | `T027 [P] Test needsResolution before and after start, ordinary sale guidance, reason, disconne` |
| [015:T028](../../../../../../specs/015-salon-appointments-booking/tasks.md#L59) | checked | I | X-BOOK-015-T027 | `T028 Implement src/lib/appointments/booking/change.ts and src/app/api/service-appointments/[i` |
| [015:T029](../../../../../../specs/015-salon-appointments-booking/tasks.md#L60) | checked | I | X-BOOK-015-T027 | `T029 Implement src/components/appointments/BookingActions.tsx, integrate ServiceAppointments.` |
| [015:T030](../../../../../../specs/015-salon-appointments-booking/tasks.md#L66) | checked | I | X-BOOK-015-T030 | `T030 [P] Add overnight, unbound New York leave versus Kuwait in both orders after zone edits, ro` |
| [015:T031](../../../../../../specs/015-salon-appointments-booking/tasks.md#L67) | open | I | X-BOOK-015-T031 | `T031 [P] Add H1–H3 and H9 in src/lib/appointments/booking/__tests__/calendar.pg.test.ts using ` |
| [015:T032](../../../../../../specs/015-salon-appointments-booking/tasks.md#L68) | checked | I | X-BOOK-015-T032 | `T032 Reuse T021 in src/lib/appointments/booking/calendar.ts and src/lib/leave/decisions.ts b` |
| [015:T033](../../../../../../specs/015-salon-appointments-booking/tasks.md#L69) | open | P | X-BOOK-015-T033 | `T033 Serialise scope replacement in src/app/api/users/[id]/scope/route.ts before grant edits. ` |
| [015:T034](../../../../../../specs/015-salon-appointments-booking/tasks.md#L70) | open | U | X-BOOK-015-T034 | `T034 Run H1–H3 and H5–H9, user and branch lock removal controls and src/lib/{attendance,leave}/` |
| [015:T043](../../../../../../specs/015-salon-appointments-booking/tasks.md#L85) | checked | I | BOOK-015-T043 | `T043 On Q5, test the selected permission, defaults, delegation, explicit denial, disabled module` |
| [015:T044](../../../../../../specs/015-salon-appointments-booking/tasks.md#L86) | checked | I | BOOK-015-T043 | `T044 Bind T014 to fresh authority in src/lib/auth/{roles,require-fresh-permission}.ts and book` |
| [015:T045](../../../../../../specs/015-salon-appointments-booking/tasks.md#L90) | checked | I | BOOK-015-T045 | `T045 On Q7, extend T030/T031 to test approved close outcomes for create, move across months/empl` |
| [015:T046](../../../../../../specs/015-salon-appointments-booking/tasks.md#L91) | checked | I | BOOK-015-T045 | `T046 Bind the T015 policy in src/lib/appointments/booking/transaction.ts to the approved rule.` |
| [015:T047](../../../../../../specs/015-salon-appointments-booking/tasks.md#L95) | checked | I | X-BOOK-015-T047 | `T047 Record Q9 check 13 inclusion in spec.md, FR-010, SC-005 and contracts/pos.md. The inclu` |
| [015:T035](../../../../../../specs/015-salon-appointments-booking/tasks.md#L99) | checked | I | X-BOOK-015-T047 | `T035 [P] Test needsResolution refusal, arrived/completed access, stale pre-completion versions` |
| [015:T036](../../../../../../specs/015-salon-appointments-booking/tasks.md#L100) | checked | I | X-BOOK-015-T047 | `T036 [P] Test protected basket, refresh, repeat lines and abandonment in src/components/pos/__t` |
| [015:T037](../../../../../../specs/015-salon-appointments-booking/tasks.md#L101) | checked | I | X-BOOK-015-T047 | `T037 Implement src/app/api/service-appointments/[id]/pos-draft/route.ts as F passing scopeOf(` |
| [015:T038](../../../../../../specs/015-salon-appointments-booking/tasks.md#L102) | checked | I | X-BOOK-015-T038 | `T038 Wire src/components/appointments/BookingActions.tsx, src/components/pos/BookingDraft.tsx` |
| [015:T048](../../../../../../specs/015-salon-appointments-booking/tasks.md#L106) | checked | P | X-BOOK-015-T048 | `T048 Verify production bindings and rerun the remaining access, payroll and handoff cases from [` |
| [015:T039](../../../../../../specs/015-salon-appointments-booking/tasks.md#L108) | open | P | X-BOOK-015-T039 | `T039 Playwright spec and eight-cell matrix authored in e2e/tests/service-appointments.spec.ts.` |
| [015:T040](../../../../../../specs/015-salon-appointments-booking/tasks.md#L109) | open | U | X-BOOK-015-T040 | `T040 Using approved policies run the [concurrency protocol](quickstart.md#concurrency-protocol) ` |
| [015:T041](../../../../../../specs/015-salon-appointments-booking/tasks.md#L110) | open | P | X-BOOK-015-T041 | `T041 Recheck final PM numbering, drizzle/meta/_journal.json, snapshot chain, clean generation ` |
| [015:T042](../../../../../../specs/015-salon-appointments-booking/tasks.md#L111) | open | P | X-BOOK-015-T041 | `T042 Provide ops the [read-only preflight](plan.md#preflight-and-rollout), owner decisions and Q` |
| [033:T104](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L200) | checked | I | X-SALQA-033-T101 | `T104 [US4] [HOLD] [GATED: OQ-01] Reuse matching W1 proof or run src/lib/appointments/booking/__` |
| [033:T105](../../../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L201) | checked | I | X-SALQA-033-T105 | `T105 [US4] [HOLD] [GATED: OQ-01] [GATED: OQ-08] Walk 015 AC8, 015 AC10, 015 AC14, 015 AC15 and 0` |

## Primary unit IDs

`X-BOOK-015-T001`, `X-BOOK-015-T003`, `X-BOOK-015-T004`, `X-BOOK-015-T008`, `X-BOOK-015-T010`, `X-BOOK-015-T011`, `X-BOOK-015-T015`, `X-BOOK-015-T016`, `X-BOOK-015-T019`, `X-BOOK-015-T020`, `BOOK-015-T024`, `X-BOOK-015-T025`, `X-BOOK-015-T026`, `X-BOOK-015-T027`, `X-BOOK-015-T030`, `X-BOOK-015-T031`, `X-BOOK-015-T032`, `X-BOOK-015-T033`, `X-BOOK-015-T034`, `BOOK-015-T043`, `BOOK-015-T045`, `X-BOOK-015-T047`, `X-BOOK-015-T038`, `X-BOOK-015-T048`, `X-BOOK-015-T039`, `X-BOOK-015-T040`, `X-BOOK-015-T041`, `X-SALQA-033-T105`, `REQ-BOOK-015-FR-001`, `REQ-BOOK-015-FR-008`, `REQ-BOOK-015-SC-002`
