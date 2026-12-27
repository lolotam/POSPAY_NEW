# HR · الموارد البشرية

[Start](../../START-HERE.md) · [Timeline](../../PROJECT-TIMELINE.html) · [Unit records](../../execution-index.json) · [Evidence rules](../../evidence/README.md)

[Module](../../../modules/staff/README.md) · [Rules](../../../engineering/BUSINESS-INVARIANTS.md) · [Delivery policy](../../../delivery-pipeline.md)

Candidate `9e8c0d11beda7e934698e81ca4ceac25f2a5efc3` · original 02 → Existing workflows · T2 · milestone A · acceptance pending. No admission.

## Boundary

Protect employee profiles, document versions, quota and expiry actions.

Staff records and document lifecycle

No direct product delta identified. Carry prior provisional classification, no new acceptance.

Historical evidence only · No scoped pass credited here.

Original source · [specs/010-salon-staff-file/spec.md](../../../../specs/010-salon-staff-file/spec.md) · [specs/010-salon-staff-file/plan.md](../../../../specs/010-salon-staff-file/plan.md) · [specs/010-salon-staff-file/tasks.md](../../../../specs/010-salon-staff-file/tasks.md)

Input packages · [ACL](../ACL/README.md) · [FILE](../FILE/README.md)

Decision IDs · G4, G8, Constitution I, Constitution II, Constitution IV, Constitution V, Constitution VI, Lock order · Issues — · Gates B7

## Work contract

Verify private document access, quota, version expiry and cleanup



Read before proposing writes · [drizzle/0165_salon_staff_documents.sql](../../../../drizzle/0165_salon_staff_documents.sql) · [src/app/(dashboard)/hr/employee-advances/page.tsx](../../../../src/app/%28dashboard%29/hr/employee-advances/page.tsx) · [src/app/(dashboard)/hr/employees/page.tsx](../../../../src/app/%28dashboard%29/hr/employees/page.tsx) · [src/app/(dashboard)/hr/payroll-runs/page.tsx](../../../../src/app/%28dashboard%29/hr/payroll-runs/page.tsx) · [src/app/(dashboard)/hr/salary-slips/page.tsx](../../../../src/app/%28dashboard%29/hr/salary-slips/page.tsx) · [src/app/(dashboard)/settings/staff/page.tsx](../../../../src/app/%28dashboard%29/settings/staff/page.tsx) · [src/app/api/employee-advances/(id)/approve/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/approve/route.ts) · [src/app/api/employee-advances/(id)/cancel/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/cancel/route.ts) · [src/app/api/employee-advances/(id)/disburse/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/disburse/route.ts) · [src/app/api/employee-advances/(id)/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/route.ts) · [src/app/api/employee-advances/route.ts](../../../../src/app/api/employee-advances/route.ts) · [src/app/api/employee-profiles/(id)/route.ts](../../../../src/app/api/employee-profiles/%5Bid%5D/route.ts) · [src/app/api/employee-profiles/route.ts](../../../../src/app/api/employee-profiles/route.ts) · [src/app/api/hr/staff-documents/(userId)/(documentId)/download/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/download/route.ts) · [src/app/api/hr/staff-documents/(userId)/(documentId)/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/route.ts) · [src/app/api/hr/staff-documents/(userId)/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/route.ts) · [src/app/api/hr/staff-documents/(userId)/upload/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/upload/route.ts) · [src/app/api/hr/staff-documents/route.ts](../../../../src/app/api/hr/staff-documents/route.ts) · [src/app/api/my/advances/route.ts](../../../../src/app/api/my/advances/route.ts) · [src/app/api/my/scope/route.ts](../../../../src/app/api/my/scope/route.ts) · [src/app/c/(slug)/hr/_shared/staff-i18n.ts](../../../../src/app/c/%5Bslug%5D/hr/_shared/staff-i18n.ts) · [src/app/c/(slug)/hr/_shared/staff-months.ts](../../../../src/app/c/%5Bslug%5D/hr/_shared/staff-months.ts) · [src/app/c/(slug)/hr/employee-advances/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/employee-advances/new/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/new/page.tsx) · [src/app/c/(slug)/hr/employee-advances/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/page.tsx) · [src/app/c/(slug)/hr/employees/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employees/page.tsx) · [src/app/c/(slug)/hr/loading.tsx](../../../../src/app/c/%5Bslug%5D/hr/loading.tsx) · [src/app/c/(slug)/hr/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/page.tsx) · [src/app/c/(slug)/hr/salary-components/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-components/page.tsx) · [src/app/c/(slug)/hr/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/page.tsx) · [src/app/c/(slug)/hr/salary-structures/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-structures/page.tsx) · [src/app/c/(slug)/hr/staff-documents/StaffFile.tsx](../../../../src/app/c/%5Bslug%5D/hr/staff-documents/StaffFile.tsx) · [src/app/c/(slug)/hr/staff-documents/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/staff-documents/page.tsx) · [src/app/c/(slug)/my/advances/page.tsx](../../../../src/app/c/%5Bslug%5D/my/advances/page.tsx) · [src/app/c/(slug)/restaurant/waitstaff/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/waitstaff/page.tsx) · [src/app/c/(slug)/settings/staff/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/staff/page.tsx) · [src/lib/staff-documents/access.ts](../../../../src/lib/staff-documents/access.ts) · [src/lib/staff-documents/audit.ts](../../../../src/lib/staff-documents/audit.ts) · [src/lib/staff-documents/cleanup.ts](../../../../src/lib/staff-documents/cleanup.ts) · [src/lib/staff-documents/documents.ts](../../../../src/lib/staff-documents/documents.ts) · [src/lib/staff-documents/errors.ts](../../../../src/lib/staff-documents/errors.ts) · [src/lib/staff-documents/expiry.ts](../../../../src/lib/staff-documents/expiry.ts) · [src/lib/staff-documents/notification-copy.ts](../../../../src/lib/staff-documents/notification-copy.ts) · [src/lib/staff-documents/object-lock.ts](../../../../src/lib/staff-documents/object-lock.ts) · [src/lib/staff-documents/release.ts](../../../../src/lib/staff-documents/release.ts) · [src/lib/staff-documents/reminders.ts](../../../../src/lib/staff-documents/reminders.ts) · [src/lib/staff-documents/scheduler-runtime.ts](../../../../src/lib/staff-documents/scheduler-runtime.ts) · [src/lib/staff-documents/scheduler.ts](../../../../src/lib/staff-documents/scheduler.ts) · [src/lib/staff-documents/storage.ts](../../../../src/lib/staff-documents/storage.ts) · [src/lib/staff-documents/test-support/tenant-transaction.ts](../../../../src/lib/staff-documents/test-support/tenant-transaction.ts) · [src/lib/staff-documents/types.ts](../../../../src/lib/staff-documents/types.ts) · [src/lib/validation/schemas/staff-documents.ts](../../../../src/lib/validation/schemas/staff-documents.ts)

UI · [src/app/c/(slug)/hr/staff-documents/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/staff-documents/page.tsx) · [src/app/c/(slug)/hr/employee-advances/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/page.tsx) · [src/app/(dashboard)/hr/employee-advances/page.tsx](../../../../src/app/%28dashboard%29/hr/employee-advances/page.tsx) · [src/app/c/(slug)/hr/employee-advances/new/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/new/page.tsx) · [src/app/c/(slug)/hr/employee-advances/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employee-advances/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/page.tsx) · [src/app/c/(slug)/hr/employees/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/employees/page.tsx) · [src/app/(dashboard)/hr/employees/page.tsx](../../../../src/app/%28dashboard%29/hr/employees/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/page.tsx) · [src/app/c/(slug)/hr/salary-slips/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/page.tsx) · [src/app/(dashboard)/hr/payroll-runs/page.tsx](../../../../src/app/%28dashboard%29/hr/payroll-runs/page.tsx) · [src/app/(dashboard)/hr/salary-slips/page.tsx](../../../../src/app/%28dashboard%29/hr/salary-slips/page.tsx) · [src/app/c/(slug)/hr/payroll-runs/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/salary-components/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-components/page.tsx) · [src/app/c/(slug)/hr/salary-slips/(id)/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-slips/%5Bid%5D/page.tsx) · [src/app/c/(slug)/hr/salary-structures/page.tsx](../../../../src/app/c/%5Bslug%5D/hr/salary-structures/page.tsx) · [src/app/(dashboard)/settings/staff/page.tsx](../../../../src/app/%28dashboard%29/settings/staff/page.tsx) · [src/app/c/(slug)/my/advances/page.tsx](../../../../src/app/c/%5Bslug%5D/my/advances/page.tsx) · [src/app/c/(slug)/restaurant/waitstaff/page.tsx](../../../../src/app/c/%5Bslug%5D/restaurant/waitstaff/page.tsx) · [src/app/c/(slug)/settings/staff/page.tsx](../../../../src/app/c/%5Bslug%5D/settings/staff/page.tsx)

API · [src/app/api/hr/staff-documents/route.ts](../../../../src/app/api/hr/staff-documents/route.ts) · [src/app/api/hr/staff-documents/(userId)/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/route.ts) · [src/app/api/hr/staff-documents/(userId)/upload/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/upload/route.ts) · [src/app/api/hr/staff-documents/(userId)/(documentId)/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/route.ts) · [src/app/api/hr/staff-documents/(userId)/(documentId)/download/route.ts](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/download/route.ts) · [src/app/api/employee-profiles/route.ts](../../../../src/app/api/employee-profiles/route.ts) · [src/app/api/employee-profiles/(id)/route.ts](../../../../src/app/api/employee-profiles/%5Bid%5D/route.ts) · [src/app/api/employee-advances/route.ts](../../../../src/app/api/employee-advances/route.ts) · [src/app/api/employee-advances/(id)/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/route.ts) · [src/app/api/employee-advances/(id)/cancel/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/cancel/route.ts) · [src/app/api/employee-advances/(id)/approve/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/approve/route.ts) · [src/app/api/employee-advances/(id)/disburse/route.ts](../../../../src/app/api/employee-advances/%5Bid%5D/disburse/route.ts) · [src/app/api/my/advances/route.ts](../../../../src/app/api/my/advances/route.ts) · [src/app/api/my/scope/route.ts](../../../../src/app/api/my/scope/route.ts)

Data · employee_advances, employee_profiles, staff_document_reminders, staff_documents · history 0165_salon_staff_documents. PM allocates the next free migration only after checking current journal and all reservations. No changes to applied history.

Coordination · Identity, Presentation. Proposed paths are review leads only. No write is permitted until a named task, exact file allowlist and lease are approved. Preserve caller compatibility, branch access and the original transaction lock order.

Candidate receipts · No direct candidate receipt linked.

## Independent testing

Disposable two-company, two-branch dataset, granted and denied identities, synthetic data only. desktop and narrow viewport, Arabic RTL and English LTR, keyboard and touch. isolated DB, capture before/after and rollback. Approved PG 18.7 required for real locks.

Existing or adjacent suite leads · [src/lib/staff-documents/__tests__/expiry.test.ts](../../../../src/lib/staff-documents/__tests__/expiry.test.ts) · [src/lib/staff-documents/__tests__/release.test.ts](../../../../src/lib/staff-documents/__tests__/release.test.ts) · [src/lib/staff-documents/__tests__/lifecycle.test.ts](../../../../src/lib/staff-documents/__tests__/lifecycle.test.ts) · [src/lib/navigation/__tests__/staff-documents.test.ts](../../../../src/lib/navigation/__tests__/staff-documents.test.ts) · [src/lib/staff-documents/__tests__/audit.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/audit.pglite.test.ts) · [src/lib/staff-documents/__tests__/cleanup.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/cleanup.pglite.test.ts) · [src/lib/staff-documents/__tests__/concurrency.pg.test.ts](../../../../src/lib/staff-documents/__tests__/concurrency.pg.test.ts) · [src/lib/staff-documents/__tests__/storage.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/storage.pglite.test.ts) · [src/lib/staff-documents/__tests__/documents.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/documents.pglite.test.ts) · [src/lib/staff-documents/__tests__/reminders.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/reminders.pglite.test.ts) · [src/lib/staff-documents/__tests__/upload-validation.test.ts](../../../../src/lib/staff-documents/__tests__/upload-validation.test.ts) · [src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts) · [src/app/c/(slug)/hr/staff-documents/__tests__/StaffFile.test.tsx](../../../../src/app/c/%5Bslug%5D/hr/staff-documents/__tests__/StaffFile.test.tsx) · [src/lib/staff-documents/__tests__/scheduler-runtime.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/scheduler-runtime.pglite.test.ts) · [src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts](../../../../src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts) · [src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts) · [src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts) · [src/lib/staff-documents/__tests__/scheduler-runtime-retention.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/scheduler-runtime-retention.pglite.test.ts) · [src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts) · [src/app/api/hr/staff-documents/__tests__/delete-staff-document.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/delete-staff-document.pglite.test.ts) · [src/app/c/(slug)/hr/__tests__/staff-i18n.test.tsx](../../../../src/app/c/%5Bslug%5D/hr/__tests__/staff-i18n.test.tsx) · [src/components/ui/__tests__/document-viewer.test.tsx](../../../../src/components/ui/__tests__/document-viewer.test.tsx) · [src/lib/db/__tests__/document-number.pglite.test.ts](../../../../src/lib/db/__tests__/document-number.pglite.test.ts) · [e2e/tests/critical/hr.spec.ts](../../../../e2e/tests/critical/hr.spec.ts) · [e2e/tests/critical/settings.spec.ts](../../../../e2e/tests/critical/settings.spec.ts) · [e2e/tests/smoke/navigation.spec.ts](../../../../e2e/tests/smoke/navigation.spec.ts)

Missing proof · Inspect linked assertions and supplement missing journey coverage before execution. Candidate execution results in evidence apply only to the named cases.

- [ ] Functional · Replace a private staff document at quota, revoke the viewer and expire the old link. Check document version, usage and cross-tenant denial.
- [ ] Integration · Verify private document access, quota, version expiry and cleanup Check inputs ACL, FILE against the same revision.
- [ ] Isolation · Repeat the primary request with a foreign tenant ID, wrong branch and revoked permission. Expect denial and no foreign changes.
- [ ] Failure · Reject an invalid boundary and simulate interruption. Re-read state and prove no partial write or private error disclosure.
- [ ] Regression · Repeat the original behavior with a clean session and the affected downstream consumer. Compare with approved reference evidence.
- [ ] Where applicable · issue duplicate requests and a linked reversal. Match minor units, physical stock and journals exactly once. Prove rollback under contention.

Observed result · unaccepted. Capture actual values, environment, revision, fixture and redacted receipt separately. Preserve a failing reproduction in the linked PM issue or submit a bounded defect to the owning developer. Retest a new head independently.

## Definition of done

- [ ] Implementation or scope disposition
- [ ] Developer verification
- [ ] Independent review
- [ ] Independent testing
- [ ] Bug correction or evidenced N/A
- [ ] Retest or evidenced N/A
- [ ] Integration
- [ ] Acceptance

DoD · Verify private document access, quota, version expiry and cleanup All applicable cases must have independent evidence. No unresolved blocking findings. A checkbox is never proof.

## Acceptance references

Use the package exit above. PM must resolve missing source links before admission.

## Execution units

Run `python -B -X utf8 docs/management/execution/context.py ROLE ID` to resolve the exact wording and source spans. Search each ID in the timeline for its eight separate checks. 52 units across all phases.

| ID | Priority · lane | State | Prerequisites | Work |
|---|---|---|---|---|
| `X-HR-010-T001` | P1 · PM | BACKLOG | — | investigate · Phase 1 — Setup · 010:T001, 010:T002 |
| `HR-010-T003` | P2 · T2 | BACKLOG | — | verify · Phase 1 — Setup · 010:T003 |
| `X-HR-010-T083` | P1 · T2 | BACKLOG | — | investigate · Phase 1 — Setup · 010:T083 |
| `X-HR-010-T004` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T004, 010:T005, 010:T006, 010:T007 |
| `X-HR-010-T008` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T008 |
| `X-HR-010-T084` | P1 · T2 | BACKLOG | — | investigate · Storage coordination · 010:T084 |
| `X-HR-010-T009` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T009, 010:T010, 010:T011, 010:T012 |
| `X-HR-010-T013` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T013, 010:T014, 010:T015 |
| `X-HR-010-T016` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T016 |
| `X-HR-010-T017` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T017, 010:T018, 010:T019, 010:T020 |
| `X-HR-010-T021` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T021, 010:T022, 010:T023, 010:T024 |
| `HR-010-T025` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T025 |
| `X-HR-010-T026` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T026, 010:T027, 010:T028, 010:T029 |
| `X-HR-010-T030` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T030, 010:T031, 010:T032, 010:T033 |
| `HR-010-T034` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T034, 010:T035, 010:T036 |
| `X-HR-010-T037` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T037 |
| `X-HR-010-T038` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T038, 010:T039, 010:T040, 010:T041 |
| `X-HR-010-T042` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T042 |
| `HR-010-T043` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T043, 010:T044, 010:T045 |
| `X-HR-010-T046` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T046 |
| `X-HR-010-T047` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T047, 010:T048, 010:T049, 010:T050 |
| `X-HR-010-T051` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T051 |
| `X-HR-010-T052` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T052, 010:T053, 010:T054, 010:T055 |
| `X-HR-010-T056` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T056, 010:T057 |
| `X-HR-010-T058` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T058 |
| `X-HR-010-T059` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T059, 010:T060, 010:T061, 010:T062 |
| `X-HR-010-T063` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T063, 010:T064, 010:T065, 010:T066 |
| `HR-010-T067` | P2 · T2 | BACKLOG | — | verify · Tests first · 010:T067, 010:T068 |
| `HR-010-T085` | P2 · T2 | BACKLOG | — | verify · Platform integration tests · 010:T085 |
| `X-HR-010-T069` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T069, 010:T070, 010:T071, 010:T086 |
| `X-HR-010-T072` | P2 · T2 | BACKLOG | — | verify · Implementation · 010:T072, 010:T073, 010:T074 |
| `X-HR-010-T075` | P1 · PM | BACKLOG | — | investigate · Implementation · 010:T075 |
| `X-HR-010-T076` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T076 |
| `X-HR-010-T077` | P1 · T2 | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T077, 010:T078 |
| `X-HR-010-T079` | P1 · T2 | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T079 |
| `X-HR-010-T080` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T080, 010:T081 |
| `X-HR-010-T082` | P1 · PM | BACKLOG | — | investigate · Phase 7 — Polish and cross-cutting verification · 010:T082 |
| `REQ-HR-010-FR-001` | P1 · PM | BACKLOG | — | Resolve 010:FR-001, 010:FR-002, 010:FR-003, 010:FR-004, 010:FR-005, 010:FR-006 |
| `REQ-HR-010-FR-007` | P1 · PM | BACKLOG | — | Resolve 010:FR-007, 010:FR-008, 010:FR-009, 010:FR-010, 010:FR-011, 010:FR-012 |
| `REQ-HR-010-FR-013` | P1 · PM | BACKLOG | — | Resolve 010:FR-013, 010:FR-014, 010:FR-015, 010:FR-016, 010:FR-017, 010:FR-018 |
| `REQ-HR-010-FR-019` | P1 · PM | BACKLOG | — | Resolve 010:FR-019, 010:FR-020, 010:FR-021, 010:FR-022, 010:FR-023, 010:FR-024 |
| `REQ-HR-010-FR-025` | P1 · PM | BACKLOG | — | Resolve 010:FR-025, 010:FR-027, 010:FR-028, 010:FR-030, 010:FR-033, 010:FR-034 |
| `REQ-HR-010-FR-035` | P1 · PM | BACKLOG | — | Resolve 010:FR-035, 010:FR-036, 010:FR-037, 010:FR-038, 010:FR-039, 010:FR-040 |
| `REQ-HR-010-FR-041` | P1 · PM | BACKLOG | — | Resolve 010:FR-041, 010:FR-042, 010:FR-043, 010:FR-044, 010:FR-045, 010:FR-046 |
| `REQ-HR-010-FR-048` | P1 · PM | BACKLOG | — | Resolve 010:FR-048, 010:FR-049, 010:FR-050, 010:FR-051, 010:FR-052, 010:FR-053 |
| `REQ-HR-010-FR-054` | P1 · PM | BACKLOG | — | Resolve 010:FR-054, 010:FR-055, 010:FR-056, 010:FR-057, 010:FR-058, 010:FR-059 |
| `REQ-HR-010-FR-060` | P1 · PM | BACKLOG | — | Resolve 010:FR-060, 010:FR-061, 010:FR-062, 010:SC-001, 010:SC-002, 010:SC-003 |
| `REQ-HR-010-SC-004` | P1 · PM | BACKLOG | — | Resolve 010:SC-004, 010:SC-005, 010:SC-006, 010:SC-007, 010:SC-008, 010:SC-009 |
| `REQ-HR-010-SC-010` | P1 · PM | BACKLOG | — | Resolve 010:SC-010, 010:SC-011 |
| `REQ-HR-010-FR-026` | P1 · PM | BACKLOG | — | Resolve 010:FR-026, 010:FR-029 |
| `REQ-HR-010-FR-031` | P1 · PM | BACKLOG | — | Resolve 010:FR-031, 010:FR-032, 010:FR-047 |
| `HR-ACCEPT` | P2 · T2 | HELD | ACL-ACCEPT, FILE-ACCEPT, HR-010-T003, HR-010-T025, HR-010-T034, HR-010-T043, HR-010-T067, HR-010-T085, REQ-HR-010-FR-001, REQ-HR-010-FR-007, REQ-HR-010-FR-013, REQ-HR-010-FR-019, REQ-HR-010-FR-025, REQ-HR-010-FR-026, REQ-HR-010-FR-031, REQ-HR-010-FR-035, REQ-HR-010-FR-041, REQ-HR-010-FR-048, REQ-HR-010-FR-054, REQ-HR-010-FR-060, REQ-HR-010-SC-004, REQ-HR-010-SC-010, X-HR-010-T001, X-HR-010-T004, X-HR-010-T008, X-HR-010-T009, X-HR-010-T013, X-HR-010-T016, X-HR-010-T017, X-HR-010-T021, X-HR-010-T026, X-HR-010-T030, X-HR-010-T037, X-HR-010-T038, X-HR-010-T042, X-HR-010-T046, X-HR-010-T047, X-HR-010-T051, X-HR-010-T052, X-HR-010-T056, X-HR-010-T058, X-HR-010-T059, X-HR-010-T063, X-HR-010-T069, X-HR-010-T072, X-HR-010-T075, X-HR-010-T076, X-HR-010-T077, X-HR-010-T079, X-HR-010-T080, X-HR-010-T082, X-HR-010-T083, X-HR-010-T084 | Verify private document access, quota, version expiry and cleanup |
