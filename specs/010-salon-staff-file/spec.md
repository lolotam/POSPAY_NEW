# Feature Specification — Salon 4.13 — Staff File

**Feature Branch** `feat/salon-4-13`  
**Created** 2026-12-13  
**Updated** 2026-12-13  
**Status** Product decisions resolved. PM analysis dispositions incorporated.  
**Baseline** `pospay/main` at `769b16626846bd3804106ef4556e17ec54b55cfa`  
**Constitution** `.specify/memory/constitution.md` v1.1.1

## Input

Station 4.13 of `docs/pospay/specs/salon.md`.

Upload staff documents, including residence permits and health certificates, record their expiry dates and alert authorized recipients before expiry. Uploads must pass the existing B3 content-signature validation.

## Clarifications

### Session 2026-12-13 — Owner decisions

| ID | Question | Binding decision |
|---|---|---|
| Q1 | Who manages documents and receives reminders? | **B** — One new permission, `manageStaffDocuments`, granted by default to `owner` and `hr_manager` only. Company overrides apply. The same permission determines reminder eligibility. |
| Q2 | When are reminders delivered? | **C** — Independent reminders at 30 and 7 tenant-local calendar days before expiry. |
| Q3 | What happens to superseded and inactive staff documents? | **A** — Keep one current document per type. Delete superseded content after successful replacement. Retain inactive staff records until authorized removal or permanent company deletion. |

All three decisions are final for this station.

### Session 2026-12-13 — PM decisions

| ID | Binding disposition |
|---|---|
| C01 | Both permanent tenant-deletion paths establish transaction-local `app.tenant_id` for the locked target inside the existing deletion transaction before accessing staff-document data. Preserve explicit tenant filters, tenant isolation and atomicity. |
| H01 | Evaluate outstanding reminders during upload or renewal when `1 ≤ D ≤ 7`. Never create an advance reminder on or after the expiry date. |
| H02 | Persist a translation message key and validated parameters. Render through i18n when the notification is read. Each parameter value is limited to 500 characters. |
| H03 | Process documents in ascending `(tenant_id, id)` order, in batches of at most 500, with persisted resumable progress. |
| H04 | Test `cascadeDeleteTenant` with normal `track_storage` triggers first. A reproduced defect belongs to 4.13. Coordinate shared storage changes with the platform lead. |
| H05 | Use the private-attachments path exclusively with `ATTACHMENTS_PRIVATE` enabled or disabled. Production configuration remains owner-reserved. Bucket privacy requires separate operational verification. |
| H06 | Apply the single fresh-permission refusal mapping in `contracts/list-staff.md` to all five person-facing contracts. |

### Session 2026-12-13 — Platform coordination

PR #167 (007, slice 1, ticket A) supplies the per-document file-release and post-commit storage lifecycle helpers.

The platform lead confirmed that this work does not change `cascadeDeleteTenant` or `track_storage`. The station owns any reproduced cascade defect.

After integrating the platform changes, use the shared release and object-removal helpers for the applicable replacement and deletion paths. A foreign file dependency must produce a controlled conflict and preserve the existing document.

The platform lead identifies migration `0161` as the intended migration containing `pospay_file_row_has_foreign_dependencies`. Confirm its actual journal position after rebase. Permanent tenant deletion does not call that per-file guard.

## User Scenarios & Testing

### User Story 1 — Maintain a staff member's documents (Priority P1)

As an authorized salon HR manager, I want to upload a residence permit or health certificate against a staff member and record its expiry date so that I can maintain the company's employment records.

**Why this priority**

Filing and reviewing current expiry status deliver the foundation of the station.

**Independent test**

Create two active staff users. Upload one valid document of each supported type for the first user. Reload and switch companies. Verify the documents, dates and statuses remain associated exclusively with the intended user and tenant.

**Acceptance scenarios**

1. Given an authorized company-wide HR user and active staff member, uploading a valid residence permit displays its type, expiry, status and upload date.
2. Uploading a health certificate preserves the independently maintained residence permit.
3. Opening a staff file without documents displays both missing document types and authorized actions.
4. Invalid dates, unsupported content, incomplete requests and empty files produce localized refusals without creating a document.
5. A valid historical document is accepted and immediately displays `expired`.
6. Branch reassignment preserves the same company-level staff file.
7. A valid upload with seven or fewer remaining calendar days evaluates all outstanding eligible thresholds during filing.
8. Uploading a document expiring today creates the record without producing an advance reminder.

### User Story 2 — Review documents securely (Priority P1)

As an authorized HR user, I want to review document validity and download the correct file while preserving employee confidentiality.

**Why this priority**

Residence permits and health certificates contain confidential personal information.

**Independent test**

Seed documents in two companies. Exercise staff-file operations, authenticated downloads and generic file operations with authorized HR users, scoped managers, ordinary employees, unrelated file managers and foreign-company users.

**Acceptance scenarios**

1. An authorized user receives the correct current file through the authenticated application endpoint.
2. Generic file permissions provide no access to staff-document content or metadata.
3. A branch-limited actor receives the company-scope refusal before protected work.
4. Missing and foreign identifiers produce indistinguishable responses.
5. Revoking authorization immediately prevents reuse of a previously obtained application link.
6. Staff documents use private storage with the general attachment rollout both enabled and disabled.
7. No staff-document response exposes a public URL, raw object key, storage path or reusable signed URL.
8. Every fresh-permission refusal produces the common documented HTTP response.

### User Story 3 — Receive advance expiry alerts (Priority P2)

As a salon owner or authorized HR manager, I want to receive persistent reminders before a staff document expires so that I can arrange renewal.

**Why this priority**

Advance warning completes the central roadmap requirement.

**Independent test**

Seed documents around both thresholds. Exercise upload-time and scheduled evaluation using controlled tenant-local dates, multiple recipients, interrupted jobs, overlapping invocations and multiple companies.

**Acceptance scenarios**

1. Each eligible recipient receives one reminder per current revision and outstanding eligible threshold.
2. A new document with five days remaining produces two reminders per eligible recipient when neither threshold has been delivered.
3. A document previously notified at 30 days produces only its outstanding 7-day reminder when that window becomes eligible.
4. A filing at `D = 1` immediately before tenant-local midnight evaluates both outstanding thresholds during upload.
5. A document at `D = 0` or `D < 0` produces no new advance reminders.
6. Repeated, concurrent and restarted evaluations create no duplicate delivery claims or inbox records.
7. Interrupted scheduled evaluation resumes from persisted progress and catches up while the document remains eligible.
8. An offline recipient finds the reminder in the existing inbox.
9. Reading the same notification after changing the recipient's language displays the appropriate translation without republishing it.
10. A renewed or removed revision produces no subsequent reminders.
11. Revoked membership, permission or company eligibility prevents new delivery.
12. Failure in one company allows other companies to progress.
13. Processing more than 500 documents completes through multiple batches without starvation or cross-tenant reads.

### User Story 4 — Renew or remove a staff document (Priority P3)

As an authorized HR user, I want to replace outdated documents and remove incorrect records while keeping the current file consistent.

**Why this priority**

Renewal and correction are recurring operational requirements. Permanent deletion must also respect the company's data lifecycle.

**Independent test**

Seed a current expiring document and reminder evidence. Exercise successful and failed renewal, confirmed removal, inactive retention, foreign file dependencies and both permanent deletion workflows.

**Acceptance scenarios**

1. Successful replacement creates a new revision and makes the previous revision inaccessible.
2. Successful replacement physically removes the superseded unreferenced stored file after commit.
3. Validation, quota, storage, authorization, audit or database failure preserves the previous revision.
4. Concurrent replacements against one revision produce one success and one conflict.
5. Confirmed removal invalidates the document and its outstanding reminder state.
6. A foreign dependency refusal during applicable file-row release produces `409 FOREIGN_FILE_DEPENDENCIES`, preserving the previous document, file references, reminders and usage.
7. Deactivation preserves existing documents and suppresses new reminders.
8. Permanent company deletion removes the company's staff data and corresponding notifications while preserving other companies.
9. Failed physical cleanup after commit remains recoverable.
10. A normal-trigger cascade succeeds without disabling `track_storage`.

### Edge cases

| Case | Expected behavior |
|---|---|
| No employee profile | Permit filing against an active tenant user. |
| Staff member changes branch | Preserve the company-level file. |
| Foreign staff member | Refuse the association. |
| Inactive staff member | Retain current files and allow authorized review or removal. Refuse filing and renewal. |
| Impossible date or year `0000` | Reject the date. |
| Expiry today | Display `Expires today` throughout that tenant-local date. Create no advance reminder. |
| Gregorian leap day | Apply Gregorian calendar rules. |
| Browser timezone differs | Use the tenant timezone. |
| Filename contradicts detected content | Refuse submission. |
| Insufficient quota | Refuse before permanent storage. |
| Duplicate initial upload | Preserve the current revision and return a conflict. |
| Stale replacement precondition | Return `409 DOCUMENT_CONFLICT`. |
| Missing revision at deletion lookup | Return `404 DOCUMENT_NOT_FOUND`. |
| Revision changes after deletion lookup | Return `409 DOCUMENT_CONFLICT`. |
| Storage succeeds but publishing fails | Preserve the previous state and reconcile the new object. |
| Foreign file dependency | Roll back the mutation and retain the original file and document. |
| Stored object unavailable | Return `503 DOCUMENT_UNAVAILABLE`. |
| No eligible recipient | Preserve the expiry status and reconsider eligibility on later evaluations. |
| Company locked, suspended or cancelled | Suppress new reminders. |
| Reminder opened after renewal | Reauthorize and display the current staff-file screen. |
| Scheduler interrupted after a batch commits | Resume from persisted progress. Duplicate prevention remains authoritative. |
| Notification parameter exceeds 500 characters | Reject publication atomically. |
| Private storage configuration unverified | Record operational verification as outstanding. |

## Requirements

### Staff identity and document management

- **FR-001** The system MUST provide a staff-file entry through the existing salon HR employee-management experience.
- **FR-002** Each document MUST belong to one tenant and one staff user in that tenant.
- **FR-003** The tenant `users` record MUST establish staff identity. An `employee_profiles` record MUST NOT be required.
- **FR-004** Initial uploads and renewals MUST require an active staff user in the current tenant.
- **FR-005** Supported document types MUST be `residence_permit` and `health_certificate`.
- **FR-006** Every document MUST have a valid Gregorian expiry date, stored file, authenticated uploader and server-recorded upload time.
- **FR-007** The system MUST independently identify `missing`, `valid`, `expiring_soon`, `expires_today` and `expired` for both supported types.
- **FR-008** Authorized users MUST be able to review, download, replace and remove current documents.
- **FR-009** The system MUST enforce one current revision per tenant, staff member and document type.
- **FR-010** Replacement MUST preserve the previous current record until the new revision is successfully validated and committed.

### Authorization and scope

- **FR-011** Staff documents MUST be company-level HR records independent of branch assignment.
- **FR-012** Each person-facing operation MUST require an authenticated active company actor, applicable active membership, company-wide scope and effective `manageStaffDocuments`.
- **FR-013** An authenticated scoped user MUST receive `403 COMPANY_SCOPE_REQUIRED` using the existing `reason` envelope before protected work.
- **FR-014** Missing and foreign document or staff identifiers MUST be indistinguishable to the requester.
- **FR-015** `uploadFiles`, `manageFiles`, `deleteFiles`, `manageUsers`, `manageEmployees` and `viewPayroll` MUST NOT independently grant staff-document access.
- **FR-016** Each operation MUST perform fresh server-side authorization using current actor identity, membership, role, custom-role overrides and module access. All five handlers MUST follow the shared authorization mapping.
- **FR-017** Generic file management, search, preview, thumbnail, collection, version, copy and attachment-linking operations MUST NOT disclose or manipulate staff documents.

### File validation and private storage

- **FR-018** Uploads MUST pass B3 `checkUploadedFileType` before permanent storage.
- **FR-019** The allowlist MUST contain PDF, JPEG and PNG only. The maximum file size MUST be 10 MiB.
- **FR-020** Reject empty files, unsupported signatures, contradictory declared MIME types and mismatched or missing extensions. Persist the detected MIME and canonical extension.
- **FR-021** Preserve B3 `INVALID_FILE_TYPE` and `FILE_TYPE_MISMATCH` for localized presentation.
- **FR-022** Enforce the existing storage quota before accepting uploads and maintain correct retained usage after upload, replacement, removal and storage recalculation.
- **FR-023** Staff-document objects MUST use the private-attachments storage path exclusively, regardless of `ATTACHMENTS_PRIVATE` or tenant rollout settings. Production switch changes remain owner-reserved.
- **FR-024** Staff documents MUST NOT reuse public objects, generic deduplication candidates or objects belonging to another tenant.
- **FR-025** Responses MUST NOT expose raw storage keys, public CDN URLs, original storage paths or reusable signed URLs.
- **FR-026** Downloads MUST use authenticated application endpoints, safe filenames, `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- **FR-027** Failed mutations MUST NOT leave accessible orphan objects, incomplete document records or incorrect storage charges. Unreferenced staged objects MUST have recoverable cleanup.

### Expiry calculation and alerts

- **FR-028** Store expiry as a Gregorian calendar date in years `0001–9999`. Use the tenant's configured timezone with `Asia/Kuwait` fallback.
- **FR-029** Calculate `D` as the Gregorian calendar-day difference between expiry and the tenant's current date. The display window is 30 days. Evaluate each reminder threshold independently.

| Condition | API status | English display | Eligible thresholds before deduplication |
|---|---|---|---|
| No document | `missing` | Missing | None |
| `D > 30` | `valid` | Valid | None |
| `8 ≤ D ≤ 30` | `expiring_soon` | Expiring soon | 30 |
| `1 ≤ D ≤ 7` | `expiring_soon` | Expiring soon | 30 and 7 |
| `D = 0` | `expires_today` | Expires today | None |
| `D < 0` | `expired` | Expired | None |

- **FR-030** Automatically evaluate eligible documents at least once per tenant-local calendar day under normal operation. Run the scheduled invocation hourly.
- **FR-031** Include missed and late eligible thresholds. For a successful upload or renewal with `1 ≤ D ≤ 7`, evaluate all outstanding thresholds in the filing transaction. Never publish a new advance reminder when `D ≤ 0`.
- **FR-032** Deliver at most one advance reminder per tenant, current revision, recipient account and threshold.
- **FR-033** Duplicate prevention MUST survive concurrent evaluations, retries, application restarts, notification reading and dismissal.
- **FR-034** Recipients MUST be distinct active linked accounts with active same-tenant users, active membership, company scope, enabled HR and effective `manageStaffDocuments`.
- **FR-035** Use the existing persistent in-app account notification inbox and account-targeted realtime refresh. Publish the delivery claim and inbox record atomically.
- **FR-036** Store a fixed message key and allowlisted string parameters. Each parameter value MUST contain at most 500 characters. Render generic translated title and message through i18n at read time. Exclude employee details, document identifiers, document numbers, filenames, contents and storage references from displayed copy, notification metadata and realtime payloads.
- **FR-037** Opening a reminder MUST establish the intended authenticated company context and recheck authorization before displaying HR information.
- **FR-038** Replacement and removal MUST invalidate the former revision's delivery state and linked inbox records. A new revision receives independent eligibility.
- **FR-039** Exclude inactive staff, inactive recipients and locked, suspended or cancelled companies from new delivery.
- **FR-040** Process documents in ascending `(tenant_id, id)` order using batches of at most 500 and persisted progress. Resume safely after interruption. A failing tenant MUST NOT indefinitely block another tenant.

### Lifecycle and retention

- **FR-041** Apply Q3 retention. Successful replacement MUST remove the superseded stored file after commit when unreferenced. Applicable file-row release MUST honor the platform dependency guard and return `409 FOREIGN_FILE_DEPENDENCIES` without partial mutation on refusal.
- **FR-042** Deactivation MUST preserve existing documents and authorized review, download and removal.
- **FR-043** Permanent tenant deletion MUST remove staff documents, reminder state, matching global inbox records, associated audit rows and unreferenced private objects.
- **FR-044** Support both `cascadeDeleteTenant` and the account company-deletion workflow. The explicit cascade MUST operate successfully with normal storage triggers.
- **FR-045** Physically delete released objects only after the corresponding database commit. Retain identifiable, recoverable cleanup work after failure.
- **FR-046** Preserve objects with surviving valid references. Verify tenant ownership before every physical removal. Reuse the integrated platform lifecycle helpers.
- **FR-047** Upload, download, replacement and removal MUST produce a committed tenant-scoped audit record identifying actor, action, current revision and time. Replacement MUST additionally identify the previous revision. Exclude sensitive filenames and contents.

### Tenant isolation and migration

- **FR-048** Deliver the schema through one PM-numbered M-413 migration with matching journal, snapshot and from-empty validation.
- **FR-049** Every new tenant-owned table MUST carry a non-null `tenant_id`, enable and force RLS and implement the standard `tenant_isolation_policy` for `app_user` with `USING` and `WITH CHECK`.
- **FR-050** Grant standard application DML and revoke `TRUNCATE`, `TRIGGER` and `REFERENCES` on new tenant tables.
- **FR-051** Staff references MUST use `(tenant_id, user_id)` against `users(tenant_id, id)`. Preserve same-tenant integrity for every tenant-owned relationship.
- **FR-052** Use tenant wrappers and explicit tenant filters. The scheduler MUST enter `withTenant` independently for each company. Both permanent deletion paths MUST establish transaction-local `app.tenant_id` inside their existing transaction before any staff-document access. Tenant cleanup MUST remain atomic with company deletion.
- **FR-053** Cover new routes, system callers and database access through the isolation inventory, reviewed allowlists, branch-scope tests and RLS coverage. Restrict system context to genuine system operations.
- **FR-054** Two-tenant PGlite tests MUST establish isolation for metadata, relationships, renewal, removal, reminders, scheduler processing and permanent deletion.
- **FR-055** Preserve existing attachment branch assignments, existing access rules and standard RLS policy structure. Introduce no additional restrictive RLS policies.

### User interface and localization

- **FR-056** Follow existing HR navigation and company-only visibility rules. Permit document-only HR entry without granting `manageEmployees`.
- **FR-057** Provide Arabic and English translations for every new label, document type, expiry status, validation refusal, confirmation and reminder.
- **FR-058** Support Arabic RTL, English LTR, Gregorian dates, Latin digits and tenant formatting preferences.
- **FR-059** Verify 390, 820, 1024 and 1440 px without horizontal page overflow. Touch targets below 1024 px MUST measure at least 44 × 44 px.
- **FR-060** Preserve all table columns on phones with internal horizontal scrolling and smaller text. Follow ui-sdk adoption rules.
- **FR-061** Distinguish loading, empty, unavailable, unauthorized, validation, conflict and successful operation states.
- **FR-062** Communicate expiry status through text independently of color.

## Key entities

| Entity | Purpose |
|---|---|
| Staff member | Existing same-tenant user with active state and display identity. |
| Staff document | Current immutable revision, type, expiry, uploader, upload time and private content reference. |
| Private document object | Confidential tenant-owned stored bytes. |
| Reminder delivery | Durable evidence keyed by tenant, revision, recipient account and threshold. |
| Account notification | Existing inbox record carrying a translation key, safe parameters, protected destination and read state. |
| Scheduler progress | Internal persisted processing position and reconciliation continuation state. |
| Audit event | Tenant-qualified evidence of successful document activity. |

## Success Criteria

- **SC-001** At least 90% of a minimum of ten representative filing trials complete within 60 seconds, measured from opening the filing workflow until the saved expiry status becomes visible. Include both languages and both document types.
- **SC-002** Every valid upload remains associated with the correct tenant and staff member after reload and company switching.
- **SC-003** Every invalid or mismatched fixture is rejected without a retained document, accessible object or permanent charge.
- **SC-004** Under normal operation, each continuously eligible recipient receives exactly one reminder for each outstanding revision and threshold within 24 hours of eligibility and before the tenant-local expiry date. Successful uploads and renewals at `1 ≤ D ≤ 7` evaluate and publish eligible outstanding reminders during filing, including `D = 1` immediately before midnight. Eligibility ends at `D = 0`. An interrupted evaluation or newly eligible recipient can catch up only while `D ≥ 1`. No new advance reminder is published on or after expiry.
- **SC-005** Repeated, overlapping and resumed evaluations produce zero duplicate reminders.
- **SC-006** All tenant-local calendar boundary cases produce the correct status, including midnight, month-end, year-end and leap day.
- **SC-007** Unauthorized users receive zero staff metadata, file contents or storage references across the application access matrix with both rollout settings. Anonymous bucket/CDN denial requires separate operational evidence.
- **SC-008** Every failed replacement preserves the previous available document, expiry, reminder state and retained charge, including an applicable foreign dependency refusal.
- **SC-009** Both completed permanent deletion workflows leave zero current staff documents and outstanding staff reminders for the deleted tenant. Other tenants remain unchanged. The explicit cascade passes with normal triggers.
- **SC-010** All eight language-and-viewport combinations pass responsive and localization checks.
- **SC-011** Retained storage usage matches the expected document bytes after upload, replacement, removal and both recalculation paths.

## Assumptions and boundaries

The staff file is introduced through salon HR and follows the staff user across branch assignments.

The initial release supports two document types and three file formats. Historical expiry dates are permitted.

Delivery uses the existing in-app account inbox. Email, SMS, WhatsApp, OCR, automatic renewal, government verification, employee self-service and bulk import are outside this station.

Document expiry does not independently restrict employment, attendance, appointments, payroll or sales.

This specification authorizes no production configuration changes, deployment, purge or general attachment conversion.

## Dependencies

- Existing B3 content validation, private storage and storage quota infrastructure.
- Existing company membership, permission, scope and tenant-context infrastructure.
- Existing HR navigation, notifications and account refresh.
- PM migration numbering.
- Integration with PR #167 (007, slice 1, ticket A) for the shared per-document storage lifecycle.
- Separately authorized scheduler registration and operational bucket verification.

## Not verified

- Anonymous access denial on the deployed bucket and CDN.
- Production `ATTACHMENTS_PRIVATE` configuration.
- Live scheduler registration, successful invocations and sustained delivery timing.
- Implementation, migration replay, tests and delivery gates.

