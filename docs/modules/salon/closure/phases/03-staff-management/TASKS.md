# SAL-P03-FILE · TASKS

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

Review remaining file policy and storage operator evidence on the release build.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Reconcile unchecked 010 rows with existing files before coding. Demonstrate expiry dispatch using the approved scheduler.

P — 010:T083, 010:T084, 010:T077, 010:T078, 010:T079

U — 010:T001, 010:T002, 010:T016, 010:T037, 010:T046, 010:T058, 010:T075, 010:T076, 010:T080, 010:T081, 010:T082

[Open work by phase](../../SALON-TASKS.md). P, U and B signal partial, unresolved and blocked registry evidence respectively. They do not determine the number of code changes needed.

## SAL-P03-FILE · Employee profiles, documents, renewal and expiry

P2 · Heavy · Agent 2 / T2 · PARTIAL · HR · existing implementation verification

Sources `010:FR-001`, `010:SC-001`. Start at `src/lib/staff-documents/access.ts`. Dependencies — 01, HR scope, isolated object storage. Review, tests, proof and exit requirements are linked above. See the [candidate ledger](../../SALON-STATUS.md#2026-12-28-separate-candidates). No independent phase acceptance.

### A. Previously implemented and verified

SALON413 is shared with attendance. staff03gl12 adds 295 staff checks in 15 files at 56d90481 including mock storage, expiry and cleanup.

### B. Previously implemented but needs regression

Upload two valid synthetic documents, renew one and check private access, expiry reminder and preserved other document.

### C. Previously implemented but not sufficiently tested

Revoke HR, change company, race removal with download and reject invalid media. Do not attach private objects.

### D. Confirmed defects

No additional defect confirmed beyond the central register.

### E. Suspected defects

Investigate only where the negative scenario above fails. Reproduce before classifying.

### F. Partial implementation

Check browser upload, replace and delete, expiry notifications and role denials. Keep real storage acceptance separate.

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
| [010:T001](../../../../../../specs/010-salon-staff-file/tasks.md#L50) | open | U | X-HR-010-T001 | `T001 Verify the dated owner and PM decisions across specs/010-salon-staff-file/spec.md, plan.` |
| [010:T002](../../../../../../specs/010-salon-staff-file/tasks.md#L51) | open | U | X-HR-010-T001 | `T002 [P] Verify dependencies against package.json and jest.config.js. Read .agents/skills/u` |
| [010:T003](../../../../../../specs/010-salon-staff-file/tasks.md#L52) | open | I | HR-010-T003 | `T003 [P] Prepare synthetic document fixtures in src/test-utils/file-fixtures.ts, including val` |
| [010:T083](../../../../../../specs/010-salon-staff-file/tasks.md#L53) | open | P | X-HR-010-T083 | `T083 [US4] Before changing cascadeDeleteTenant, track_storage or shared storage lifecycle be` |
| [010:T004](../../../../../../specs/010-salon-staff-file/tasks.md#L63) | open | I | X-HR-010-T004 | `T004 [P] Write failing migration tests in src/lib/db/__tests__/migration-salon-staff-documents.` |
| [010:T005](../../../../../../specs/010-salon-staff-file/tasks.md#L64) | open | I | X-HR-010-T004 | `T005 [P] Write failing authorization tests in src/lib/auth/__tests__/staff-document-permissions` |
| [010:T006](../../../../../../specs/010-salon-staff-file/tasks.md#L65) | open | I | X-HR-010-T004 | `T006 [P] Write failing accounting tests in src/lib/staff-documents/__tests__/storage.pglite.tes` |
| [010:T007](../../../../../../specs/010-salon-staff-file/tasks.md#L66) | open | I | X-HR-010-T004 | `T007 [P] Write failing publication tests in src/lib/staff-documents/__tests__/reminders.pglite.` |
| [010:T008](../../../../../../specs/010-salon-staff-file/tasks.md#L67) | open | I | X-HR-010-T008 | `T008 [P] Establish only necessary multi-connection quota and recalculation races in src/lib/sta` |
| [010:T084](../../../../../../specs/010-salon-staff-file/tasks.md#L71) | open | P | X-HR-010-T084 | `T084 [US4] Review the T083 result and coordinate with the platform lead before touching track_s` |
| [010:T009](../../../../../../specs/010-salon-staff-file/tasks.md#L79) | open | I | X-HR-010-T009 | `T009 Define staff_document_type and staff_documents in src/lib/db/schema.ts. Implement the` |
| [010:T010](../../../../../../specs/010-salon-staff-file/tasks.md#L80) | open | I | X-HR-010-T009 | `T010 Define staff_document_reminders in src/lib/db/schema.ts according to data-model.md §4` |
| [010:T011](../../../../../../specs/010-salon-staff-file/tasks.md#L81) | open | I | X-HR-010-T009 | `T011 Create the single PM-numbered migration in drizzle/<PM-number>_salon_staff_documents.sql,` |
| [010:T012](../../../../../../specs/010-salon-staff-file/tasks.md#L82) | open | I | X-HR-010-T009 | `T012 Extend the pending M-413 migration with transactional retained-byte accounting and both sto` |
| [010:T013](../../../../../../specs/010-salon-staff-file/tasks.md#L83) | open | I | X-HR-010-T013 | `T013 Implement atomic publication and matching cleanup triggers in drizzle/<PM-number>_salon_st` |
| [010:T014](../../../../../../specs/010-salon-staff-file/tasks.md#L84) | open | I | X-HR-010-T013 | `T014 Add manageStaffDocuments to src/lib/auth/roles.ts and map it to hr in src/lib/auth/r` |
| [010:T015](../../../../../../specs/010-salon-staff-file/tasks.md#L85) | open | I | X-HR-010-T013 | `T015 Implement shared access and feature types in src/lib/staff-documents/access.ts and src/l` |
| [010:T016](../../../../../../specs/010-salon-staff-file/tasks.md#L86) | open | U | X-HR-010-T016 | `T016 Verify the complete pending migration against the migration, RLS, grants and accounting sui` |
| [010:T017](../../../../../../specs/010-salon-staff-file/tasks.md#L100) | open | I | X-HR-010-T017 | `T017 [P] [US1] Write failing tests in src/lib/staff-documents/__tests__/expiry.test.ts for all` |
| [010:T018](../../../../../../specs/010-salon-staff-file/tasks.md#L101) | open | I | X-HR-010-T017 | `T018 [P] [US1] Write failing validation tests in src/lib/staff-documents/__tests__/upload-valid` |
| [010:T019](../../../../../../specs/010-salon-staff-file/tasks.md#L102) | open | I | X-HR-010-T017 | `T019 [P] [US1] Write failing two-tenant persistence tests in src/lib/staff-documents/__tests__/` |
| [010:T020](../../../../../../specs/010-salon-staff-file/tasks.md#L103) | open | I | X-HR-010-T017 | `T020 [P] [US1] Write failing tests in src/app/api/hr/staff-documents/__tests__/routes.pglite.te` |
| [010:T021](../../../../../../specs/010-salon-staff-file/tasks.md#L104) | open | I | X-HR-010-T021 | `T021 [P] [US1] Extend src/lib/staff-documents/__tests__/storage.pglite.test.ts with failing ap` |
| [010:T022](../../../../../../specs/010-salon-staff-file/tasks.md#L105) | open | I | X-HR-010-T021 | `T022 [P] [US1] Write failing reconciliation tests in src/lib/staff-documents/__tests__/cleanup.` |
| [010:T023](../../../../../../specs/010-salon-staff-file/tasks.md#L106) | open | I | X-HR-010-T021 | `T023 [P] [US1] Write failing upload-audit tests in src/lib/staff-documents/__tests__/audit.pgli` |
| [010:T024](../../../../../../specs/010-salon-staff-file/tasks.md#L107) | open | I | X-HR-010-T021 | `T024 [P] [US1] Write failing tests in src/lib/navigation/__tests__/staff-documents.test.ts for` |
| [010:T025](../../../../../../specs/010-salon-staff-file/tasks.md#L108) | open | I | HR-010-T025 | `T025 [P] [US1] Write failing component tests in src/app/c/[slug]/hr/staff-documents/__tests__/S` |
| [010:T026](../../../../../../specs/010-salon-staff-file/tasks.md#L116) | open | I | X-HR-010-T026 | `T026 [US1] Implement strict Gregorian civil-date parsing and tenant-local status calculation in ` |
| [010:T027](../../../../../../specs/010-salon-staff-file/tasks.md#L117) | open | I | X-HR-010-T026 | `T027 [US1] Implement strict list, identifier and upload schemas in src/lib/validation/schemas/s` |
| [010:T028](../../../../../../specs/010-salon-staff-file/tasks.md#L118) | open | I | X-HR-010-T026 | `T028 [US1] After T084 coordination, implement private storage in src/lib/staff-documents/storag` |
| [010:T029](../../../../../../specs/010-salon-staff-file/tasks.md#L119) | open | I | X-HR-010-T026 | `T029 [US1] Implement bounded reconciliation in src/lib/staff-documents/cleanup.ts and paged ob` |
| [010:T030](../../../../../../specs/010-salon-staff-file/tasks.md#L120) | open | I | X-HR-010-T030 | `T030 [US1] Implement transaction-aware auditing in src/lib/staff-documents/audit.ts using appl` |
| [010:T031](../../../../../../specs/010-salon-staff-file/tasks.md#L121) | open | I | X-HR-010-T030 | `T031 [US1] Implement tenant-qualified staff selection, current slots and initial filing in src/` |
| [010:T032](../../../../../../specs/010-salon-staff-file/tasks.md#L122) | open | I | X-HR-010-T030 | `T032 [US1] Implement src/app/api/hr/staff-documents/route.ts, src/app/api/hr/staff-documents/` |
| [010:T033](../../../../../../specs/010-salon-staff-file/tasks.md#L123) | open | I | X-HR-010-T030 | `T033 [US1] Integrate effective company-only navigation in src/lib/navigation/module-sidebar.ts` |
| [010:T034](../../../../../../specs/010-salon-staff-file/tasks.md#L124) | open | I | HR-010-T034 | `T034 [US1] Add localized permission, navigation, type, status, upload and refusal messages in m` |
| [010:T035](../../../../../../specs/010-salon-staff-file/tasks.md#L125) | open | I | HR-010-T034 | `T035 [US1] Build src/app/c/[slug]/hr/staff-documents/page.tsx and src/app/c/[slug]/hr/staff-d` |
| [010:T036](../../../../../../specs/010-salon-staff-file/tasks.md#L126) | open | I | HR-010-T034 | `T036 [US1] Register the first three handlers as C in src/lib/branches/scope-coverage.ts. Reg` |
| [010:T037](../../../../../../specs/010-salon-staff-file/tasks.md#L127) | open | U | X-HR-010-T037 | `T037 [US1] Rerun T017–T025 and execute quickstart.md §§4–6 and the status portion of §11. Veri` |
| [010:T038](../../../../../../specs/010-salon-staff-file/tasks.md#L137) | open | I | X-HR-010-T038 | `T038 [P] [US2] Extend src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts with fail` |
| [010:T039](../../../../../../specs/010-salon-staff-file/tasks.md#L138) | open | I | X-HR-010-T038 | `T039 [P] [US2] Write failing isolation tests in src/app/api/hr/staff-documents/__tests__/generi` |
| [010:T040](../../../../../../specs/010-salon-staff-file/tasks.md#L139) | open | I | X-HR-010-T038 | `T040 [P] [US2] Extend src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts with op` |
| [010:T041](../../../../../../specs/010-salon-staff-file/tasks.md#L140) | open | I | X-HR-010-T038 | `T041 [P] [US2] Extend src/lib/staff-documents/__tests__/audit.pglite.test.ts with failing down` |
| [010:T042](../../../../../../specs/010-salon-staff-file/tasks.md#L141) | open | I | X-HR-010-T042 | `T042 [P] [US2] Extend src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx with fa` |
| [010:T043](../../../../../../specs/010-salon-staff-file/tasks.md#L149) | open | I | HR-010-T043 | `T043 [US2] Implement protected retrieval in src/lib/staff-documents/documents.ts, storage.ts` |
| [010:T044](../../../../../../specs/010-salon-staff-file/tasks.md#L150) | open | I | HR-010-T043 | `T044 [US2] Implement src/app/api/hr/staff-documents/[userId]/[documentId]/download/route.ts us` |
| [010:T045](../../../../../../specs/010-salon-staff-file/tasks.md#L151) | open | I | HR-010-T043 | `T045 [US2] Integrate authenticated downloads and accessible recovery in src/app/c/[slug]/hr/sta` |
| [010:T046](../../../../../../specs/010-salon-staff-file/tasks.md#L152) | open | U | X-HR-010-T046 | `T046 [US2] Rerun T038–T042 and execute quickstart.md §§7–8 and 14. Require passing private-onl` |
| [010:T047](../../../../../../specs/010-salon-staff-file/tasks.md#L162) | open | I | X-HR-010-T047 | `T047 [P] [US3] Extend src/lib/staff-documents/__tests__/expiry.test.ts with failing tests for ` |
| [010:T048](../../../../../../specs/010-salon-staff-file/tasks.md#L163) | open | I | X-HR-010-T047 | `T048 [P] [US3] Extend src/lib/staff-documents/__tests__/reminders.pglite.test.ts with failing ` |
| [010:T049](../../../../../../specs/010-salon-staff-file/tasks.md#L164) | open | I | X-HR-010-T047 | `T049 [P] [US3] Write failing tests in src/app/api/cron/__tests__/staff-document-expiry.pglite.t` |
| [010:T050](../../../../../../specs/010-salon-staff-file/tasks.md#L165) | open | I | X-HR-010-T047 | `T050 [P] [US3] Write failing tests in src/components/account/__tests__/staff-document-notificat` |
| [010:T051](../../../../../../specs/010-salon-staff-file/tasks.md#L166) | open | I | X-HR-010-T051 | `T051 [P] [US3] Extend src/lib/staff-documents/__tests__/concurrency.pg.test.ts wherever genuin` |
| [010:T052](../../../../../../specs/010-salon-staff-file/tasks.md#L174) | open | I | X-HR-010-T052 | `T052 [US3] Implement independent threshold selection in src/lib/staff-documents/expiry.ts usin` |
| [010:T053](../../../../../../specs/010-salon-staff-file/tasks.md#L175) | open | I | X-HR-010-T052 | `T053 [US3] Implement the shared transactional evaluator in src/lib/staff-documents/reminders.ts` |
| [010:T054](../../../../../../specs/010-salon-staff-file/tasks.md#L176) | open | I | X-HR-010-T052 | `T054 [US3] Implement read-time i18n in src/app/api/account/notifications/route.ts through exis` |
| [010:T055](../../../../../../specs/010-salon-staff-file/tasks.md#L177) | open | I | X-HR-010-T052 | `T055 [US3] Implement src/lib/staff-documents/scheduler.ts and src/app/api/cron/staff-document` |
| [010:T056](../../../../../../specs/010-salon-staff-file/tasks.md#L178) | open | I | X-HR-010-T056 | `T056 [US3] Implement protected reminder navigation in src/components/account/NotificationDropdo` |
| [010:T057](../../../../../../specs/010-salon-staff-file/tasks.md#L179) | open | I | X-HR-010-T056 | `T057 [US3] Register the scheduler under category cron in src/__tests__/fixtures/tenant-isolat` |
| [010:T058](../../../../../../specs/010-salon-staff-file/tasks.md#L180) | open | U | X-HR-010-T058 | `T058 [US3] Rerun T047–T051 and execute quickstart.md §§11–13. Demonstrate late filing before m` |
| [010:T059](../../../../../../specs/010-salon-staff-file/tasks.md#L190) | open | I | X-HR-010-T059 | `T059 [P] [US4] Extend src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts with fail` |
| [010:T060](../../../../../../specs/010-salon-staff-file/tasks.md#L191) | open | I | X-HR-010-T059 | `T060 [P] [US4] Extend src/lib/staff-documents/__tests__/documents.pglite.test.ts with failing ` |
| [010:T061](../../../../../../specs/010-salon-staff-file/tasks.md#L192) | open | I | X-HR-010-T059 | `T061 [P] [US4] Extend src/lib/staff-documents/__tests__/storage.pglite.test.ts with failing ch` |
| [010:T062](../../../../../../specs/010-salon-staff-file/tasks.md#L193) | open | I | X-HR-010-T059 | `T062 [P] [US4] Extend src/lib/staff-documents/__tests__/reminders.pglite.test.ts with failing ` |
| [010:T063](../../../../../../specs/010-salon-staff-file/tasks.md#L194) | open | I | X-HR-010-T063 | `T063 [P] [US4] Extend src/lib/staff-documents/__tests__/cleanup.pglite.test.ts with failing st` |
| [010:T064](../../../../../../specs/010-salon-staff-file/tasks.md#L195) | open | I | X-HR-010-T063 | `T064 [P] [US4] Extend src/lib/staff-documents/__tests__/audit.pglite.test.ts with failing repl` |
| [010:T065](../../../../../../specs/010-salon-staff-file/tasks.md#L196) | open | I | X-HR-010-T063 | `T065 [P] [US4] Extend the T083 baseline in src/lib/billing/__tests__/delete-tenant-staff-docume` |
| [010:T066](../../../../../../specs/010-salon-staff-file/tasks.md#L197) | open | I | X-HR-010-T063 | `T066 [P] [US4] Write failing account company-deletion tests in src/app/api/account/companies/__` |
| [010:T067](../../../../../../specs/010-salon-staff-file/tasks.md#L198) | open | I | HR-010-T067 | `T067 [P] [US4] Extend src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx with fa` |
| [010:T068](../../../../../../specs/010-salon-staff-file/tasks.md#L199) | open | I | HR-010-T067 | `T068 [P] [US4] Extend src/lib/staff-documents/__tests__/concurrency.pg.test.ts for genuine sim` |
| [010:T085](../../../../../../specs/010-salon-staff-file/tasks.md#L203) | open | I | HR-010-T085 | `T085 [US4] After rebasing onto PR #167 (007, slice 1, ticket A), inspect src/app/api/work-order` |
| [010:T069](../../../../../../specs/010-salon-staff-file/tasks.md#L211) | open | I | X-HR-010-T069 | `T069 [US4] Implement replacement and removal validation in src/lib/validation/schemas/staff-doc` |
| [010:T070](../../../../../../specs/010-salon-staff-file/tasks.md#L212) | open | I | X-HR-010-T069 | `T070 [US4] Complete replacement POST in src/app/api/hr/staff-documents/[userId]/upload/route.ts` |
| [010:T071](../../../../../../specs/010-salon-staff-file/tasks.md#L213) | open | I | X-HR-010-T069 | `T071 [US4] Complete post-commit processing in src/lib/staff-documents/cleanup.ts, src/lib/sta` |
| [010:T086](../../../../../../specs/010-salon-staff-file/tasks.md#L214) | open | I | X-HR-010-T069 | `T086 [US4] Integrate the rebased shared lifecycle in src/lib/staff-documents/documents.ts, cl` |
| [010:T072](../../../../../../specs/010-salon-staff-file/tasks.md#L215) | open | I | X-HR-010-T072 | `T072 [US4] Implement the narrowly scoped existing-transaction tenant execution form in src/lib/` |
| [010:T073](../../../../../../specs/010-salon-staff-file/tasks.md#L216) | open | I | X-HR-010-T072 | `T073 [US4] Integrate the same approved tenant execution form into src/app/api/account/companies` |
| [010:T074](../../../../../../specs/010-salon-staff-file/tasks.md#L217) | open | I | X-HR-010-T072 | `T074 [US4] Implement replacement, removal and conflict recovery in src/app/c/[slug]/hr/staff-do` |
| [010:T075](../../../../../../specs/010-salon-staff-file/tasks.md#L218) | open | U | X-HR-010-T075 | `T075 [US4] Rerun T059–T068, T083 and T085, then execute quickstart.md §§9–10 and 14–15. Verify` |
| [010:T076](../../../../../../specs/010-salon-staff-file/tasks.md#L226) | open | U | X-HR-010-T076 | `T076 [P] Execute quickstart.md §16 in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px` |
| [010:T077](../../../../../../specs/010-salon-staff-file/tasks.md#L227) | open | P | X-HR-010-T077 | `T077 [P] Verify translation completeness and ui-sdk adoption in src/app/c/[slug]/hr/staff-docum` |
| [010:T078](../../../../../../specs/010-salon-staff-file/tasks.md#L228) | open | P | X-HR-010-T077 | `T078 [P] Verify the full route and database inventory with src/__tests__/tenant-isolation-inven` |
| [010:T079](../../../../../../specs/010-salon-staff-file/tasks.md#L229) | open | P | X-HR-010-T079 | `T079 Verify drizzle/<PM-number>_salon_staff_documents.sql, matching snapshot and drizzle/meta` |
| [010:T080](../../../../../../specs/010-salon-staff-file/tasks.md#L230) | open | U | X-HR-010-T080 | `T080 Run the focused feature and regression commands below using exact paths and --maxWorkers=2` |
| [010:T081](../../../../../../specs/010-salon-staff-file/tasks.md#L231) | open | U | X-HR-010-T080 | `T081 Run the complete constitutional gates. Require zero TypeScript errors, zero ESLint errors, ` |
| [010:T082](../../../../../../specs/010-salon-staff-file/tasks.md#L232) | open | U | X-HR-010-T082 | `T082 Complete the evidence matrix in quickstart.md §§18–19 for SC-001 through SC-011. Record m` |

## Primary unit IDs

`X-HR-010-T001`, `HR-010-T003`, `X-HR-010-T083`, `X-HR-010-T004`, `X-HR-010-T008`, `X-HR-010-T084`, `X-HR-010-T009`, `X-HR-010-T013`, `X-HR-010-T016`, `X-HR-010-T017`, `X-HR-010-T021`, `HR-010-T025`, `X-HR-010-T026`, `X-HR-010-T030`, `HR-010-T034`, `X-HR-010-T037`, `X-HR-010-T038`, `X-HR-010-T042`, `HR-010-T043`, `X-HR-010-T046`, `X-HR-010-T047`, `X-HR-010-T051`, `X-HR-010-T052`, `X-HR-010-T056`, `X-HR-010-T058`, `X-HR-010-T059`, `X-HR-010-T063`, `HR-010-T067`, `HR-010-T085`, `X-HR-010-T069`, `X-HR-010-T072`, `X-HR-010-T075`, `X-HR-010-T076`, `X-HR-010-T077`, `X-HR-010-T079`, `X-HR-010-T080`, `X-HR-010-T082`, `REQ-HR-010-FR-001`, `REQ-HR-010-FR-007`, `REQ-HR-010-FR-013`, `REQ-HR-010-FR-019`, `REQ-HR-010-FR-025`, `REQ-HR-010-FR-035`, `REQ-HR-010-FR-041`, `REQ-HR-010-FR-048`, `REQ-HR-010-FR-054`, `REQ-HR-010-FR-060`, `REQ-HR-010-SC-004`, `REQ-HR-010-SC-010`, `REQ-HR-010-FR-026`, `REQ-HR-010-FR-031`
