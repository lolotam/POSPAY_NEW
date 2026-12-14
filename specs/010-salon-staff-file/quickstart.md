# Quickstart — Salon 4.13 — Staff File

## 1. Prerequisites

Use an isolated local environment with:

- Installed repository dependencies.
- Journal-replayed PGlite for persistence tests.
- A disposable local application environment.
- A private synthetic storage fixture or storage test double.
- Existing account and company authentication.
- Arabic and English resources.
- Controlled clocks.
- Local scheduler authorization fixtures.
- Disposable local PostgreSQL only for genuine multi-connection races.

Use synthetic staff identities and generated files exclusively.

Never use production credentials, real residence permits, real health certificates or production tenant data.

The station migration is M-413, numbered by the PM.

## 2. Migration and application setup

Before writing implementation code, read:

```text
.agents/skills/ui-sdk/SKILL.md
node_modules/@ui-sdk/react/docs/llms.txt
node_modules/@ui-sdk/react/docs/core.md
node_modules/@ui-sdk/react/docs/rendering.md
node_modules/next/dist/docs/
```

Use the installed App Router page and route-handler guides.

After PM numbering, verify the station migration, snapshot and journal. Confirm the integrated platform migration and the availability of `pospay_file_row_has_foreign_dependencies`.

```shell
npm run validate:migrations
npx jest --ci --maxWorkers=2 --runTestsByPath src/__tests__/migrations-from-empty.pglite.test.ts src/__tests__/migrations-integrity.test.ts src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts
```

Verify clean `npm run db:generate` in the authorized implementation workflow.

Use the project's established isolated local application setup and development server.

Do not run migrations against shared or production databases.

## 3. Test fixtures

Create salon companies A and B.

| Fixture | Configuration |
|---|---|
| A | Active salon, `Asia/Kuwait`, Arabic default |
| B | Active salon, different timezone and independent usage |
| A Owner | Active company-wide `owner` |
| A HR | Active company-wide `hr_manager` |
| A Manager | Ordinary `manager` |
| A Scoped HR | Branch-limited HR manager |
| A Files | Generic file permissions without staff-document permission |
| A Custom | Company-wide custom role initially lacking document permission |
| A Staff 1 | Active, no payroll profile |
| A Staff 2 | Active, multiple branch assignments |
| A Former | Inactive with a retained document |
| B HR | Active company-wide HR manager |
| B Staff | Active with independent document data |
| Shared account | Active eligible membership in A and B |

Prepare synthetic fixtures using `src/test-utils/file-fixtures.ts`.

Include:

- Valid PDF, JPEG and PNG.
- Compatible `.jpeg` input.
- Empty content.
- Unsupported signature.
- Valid PDF with image extension.
- JPEG declared as PDF.
- Missing extension.
- Exactly 10,485,760 bytes.
- 10,485,761 bytes.
- Identical bytes in both companies.
- A synthetic superseded object.
- A synthetic associated file-row dependency for the post-rebase regression.

## 4. Permission and navigation verification

1. Open HR as A Owner and A HR. Verify Staff Documents is visible.
2. Verify the Employees entry.
3. Verify A Manager and A Files receive no default access.
4. Verify A Scoped HR receives `403 COMPANY_SCOPE_REQUIRED`.
5. Confirm scoped upload refusal occurs before multipart, quota or object access.
6. Grant A Custom `manageStaffDocuments` without `manageEmployees`.
7. Verify document-only HR entry and absence of unrelated employee-management access.
8. Revoke the grant and reuse an existing download link.
9. Verify immediate refusal.
10. Grant the built-in manager permission in A and confirm B is unaffected.
11. Reset permissions and verify defaults.
12. Disable HR for an otherwise eligible actor and verify operation and reminder refusal.

Run the eight fresh-permission cases from [contracts/list-staff.md](./contracts/list-staff.md#authoritative-fresh-permission-mapping) against each of the five contracts.

Verify HTTP status, stable code, safe envelope and absence of protected work.

Test session refusal and scope precedence independently.

## 5. Create and review documents

1. Select A Staff 1 and verify both slots are missing.
2. Upload a residence permit with a future expiry.
3. Verify its type, expiry date, textual status and upload timestamp.
4. Upload a health certificate and reload.
5. Verify both current revisions.
6. Open A Staff 2 and verify no documents from A Staff 1 appear.
7. Change the staff member's branch assignment and verify the company-level file remains unchanged.
8. Record an already expired document.
9. Verify immediate `expired` status without an advance reminder.
10. Switch companies and return.
11. Verify every document remains attached to the intended tenant user.

### SC-001 timing

Perform at least ten representative trials.

Start timing when the authorized actor opens the filing workflow. Stop when the successfully saved document and derived expiry status are visible.

Include both document types and both languages. For ten trials, use at least two trials for each type/language combination.

Record each duration, document type, language and outcome.

At least 90% of trials must complete within 60 seconds.

## 6. Upload validation

| Input | Expected result |
|---|---|
| Valid PDF | Accepted |
| Valid JPEG or `.jpeg` | Accepted with canonical `jpg` |
| Valid PNG | Accepted |
| Empty file | `400 EMPTY_FILE` |
| Unsupported signature | `400 INVALID_FILE_TYPE` |
| Contradictory MIME | `400 FILE_TYPE_MISMATCH` |
| Incorrect or missing extension | `400 FILE_TYPE_MISMATCH` |
| Missing document type | Validation refusal |
| Unsupported document type | `400 INVALID_DOCUMENT_TYPE` |
| Duplicate fields or extra file | `400 VALIDATION_ERROR` |
| Caller-supplied tenant or object key | `400 VALIDATION_ERROR` |
| `0000-01-01` | `400 INVALID_EXPIRY_DATE` |
| `0001-01-01` | Valid historical date |
| `2027-02-29` | `400 INVALID_EXPIRY_DATE` |
| `2028-02-29` | Accepted |
| `9999-12-31` | Valid upper boundary |
| Five-digit year | `400 INVALID_EXPIRY_DATE` |
| Exactly 10 MiB | Accepted when quota permits |
| 10 MiB plus one byte | `413 FILE_TOO_LARGE` |
| Insufficient quota | `402 STORAGE_LIMIT` |
| Inactive staff | `409 STAFF_INACTIVE` |
| Foreign staff | Same 404 as missing staff |

For every refusal verify:

- No current record is created or changed.
- Existing usage remains correct.
- No accessible orphan remains.
- The UI presents the localized refusal.
- No new successful audit or notification is published.

## 7. Private download verification

Run the full matrix twice in isolated fixtures.

| Fixture | General attachment rollout |
|---|---|
| P1 | `ATTACHMENTS_PRIVATE` disabled |
| P2 | `ATTACHMENTS_PRIVATE=true` |

For each fixture:

1. Upload a staff document.
2. Verify the exclusive private-attachments transport and reserved namespace.
3. Verify no public/CDN delivery URL is constructed for the document.
4. Verify no generic upload or public storage fallback is used.
5. Download through the authenticated endpoint.
6. Compare returned bytes with the original synthetic bytes.
7. Verify generated filename and detected content type.

```http
Cache-Control: private, no-store
X-Content-Type-Options: nosniff
Content-Disposition: attachment
```

8. Verify metadata and download responses expose no key, storage path, original filename, signed URL or redirect.
9. Upload identical bytes in B and verify a distinct private object.
10. Simulate missing content and verify `503 DOCUMENT_UNAVAILABLE`.
11. Revoke permission and retry the original application link.
12. Verify no bytes are released on failure.

Application tests must pass in both fixtures without relying on rollout configuration.

Record real deployed anonymous-access verification separately under §19.

## 8. Generic file-management isolation

Using A Files, attempt staff-document access through:

- General list and search.
- Generic download and preview.
- Attachment retrieval and linking.
- Copy and movement.
- Thumbnail routes.
- Collections.
- File versions and restoration.
- Generic deletion.

Confirm that ordinary staff filing creates no `files` or `file_versions` record.

Check that the reserved namespace is excluded from generic reuse, private deduplication candidates and unrelated bulk slug deletion.

Repeat with foreign-company identifiers. Compare responses with nonexistent identifiers.

No staff content, original filename, storage reference or staff metadata may be returned.

## 9. Replacement and concurrent editing

1. Upload a residence permit and record its revision, expiry, retained size and private-object existence in the test fixture.
2. Create eligible reminder evidence.
3. Attempt invalid replacement.
4. Simulate private upload failure.
5. Simulate transaction failure after staging.
6. Simulate audit failure.
7. Simulate immediate reminder publication failure.
8. Verify every failed case preserves the previous revision, file, expiry, reminders and usage.
9. Verify staged orphan cleanup.
10. Submit competing replacements against one expected revision.
11. Verify one success and one `409 DOCUMENT_CONFLICT`.
12. Verify exactly one current row and a new document UUID.
13. Verify the previous download link returns 404.
14. Verify obsolete delivery claims and inbox records are removed.

### Mandatory stored-file deletion check

Verify the old object exists before replacement.

Observe that no deletion occurs before commit.

After successful commit, verify the old unreferenced object is physically absent from the storage fixture and the new object remains readable.

A helper-call assertion alone is insufficient.

Simulate a post-commit deletion failure. Verify the new document remains current and reconciliation subsequently removes the old object.

Add a surviving reference and verify the object remains.

### Post-rebase platform regression

After integrating PR #167 (007, slice 1, ticket A):

1. Confirm the actual migration journal and presence of `pospay_file_row_has_foreign_dependencies`.
2. Exercise the normal dedicated-object path with zero generic file rows.
3. Seed an applicable associated file row in A and a dependency from B using the isolated database fixture.
4. Exercise replacement and deletion independently.
5. Verify both produce `409 FOREIGN_FILE_DEPENDENCIES`.
6. Verify the original document, file rows, object, usage and reminder evidence remain intact.
7. Verify the foreign reference and B's data remain unchanged.
8. Verify no released object is deleted after rollback.
9. Verify any newly staged replacement object is reconciled.
10. Remove the synthetic dependency through fixture setup.
11. Verify successful guarded release and post-commit object processing.

Verify the authorization callback rejects a scoped actor even when ordinary file permissions are present.

### Revision response matrix

| Operation | Condition | Expected result |
|---|---|---|
| Replace | Expected UUID differs from current slot | `409 DOCUMENT_CONFLICT` |
| DELETE | Revision missing at initial lookup | `404 DOCUMENT_NOT_FOUND` |
| DELETE | Revision changed after lookup and before locked mutation | `409 DOCUMENT_CONFLICT` |
| DELETE | Already removed | `404 DOCUMENT_NOT_FOUND` |
| Replace or DELETE | Applicable foreign file dependency | `409 FOREIGN_FILE_DEPENDENCIES` |

## 10. Storage accounting

Record initial retained usage as `U`.

| Operation | Expected retained usage |
|---|---|
| Upload 200,000 bytes | `U + 200000` |
| Replace with 350,000 bytes | `U + 350000` |
| Replace with 150,000 bytes | `U + 150000` |
| Failed replacement | `U + 150000` |
| Refused dependency release | Unchanged |
| Remove document | `U` |
| Repeated removal | `U` |

Verify single-tenant and full storage recalculation after every successful operation.

Preserve existing general file, item image and tenant logo contributions.

Test a company exactly at its cap. A same-size renewal must succeed when projected usage remains within the limit. A larger renewal beyond the limit must fail.

Verify unavailable authoritative usage or cap information fails safely.

## 11. Expiry status and reminder boundaries

Use a controlled clock and dates relative to the tenant's civil date.

| D | Status | Claims per eligible recipient with no prior claims | Evaluation |
|---:|---|---:|---|
| 31 | `valid` | 0 | Scheduled |
| 30 | `expiring_soon` | 1 | Scheduled |
| 29 | `expiring_soon` | 1 | Scheduled |
| 8 | `expiring_soon` | 1 | Scheduled |
| 7 | `expiring_soon` | 2 | Immediate on filing |
| 6 | `expiring_soon` | 2 | Immediate on filing |
| 1 | `expiring_soon` | 2 | Immediate on filing |
| 0 | `expires_today` | 0 | Never publish |
| −1 | `expired` | 0 | Never publish |

For normal progression of a single revision:

1. At 31 days, expect no reminder.
2. At 30 days, expect the 30-day reminder.
3. Repeat evaluation and verify no duplicate.
4. At 8 days, expect no additional reminder.
5. At 7 days, expect only the outstanding 7-day reminder.
6. At 1 day, expect no duplicate.
7. On expiry day, expect no new reminder.

### Final eligible day

Set the tenant clock shortly before midnight at `D = 1`.

Upload a new document and verify both eligible threshold claims and inbox records are committed during filing, without invoking cron.

Advance the clock to `D = 0`. Reevaluate and verify zero new claims.

Repeat for renewal, a filing already at `D = 0` and a transaction crossing the local day boundary before publication.

### Calendar coverage

Repeat around:

- Tenant-local midnight.
- Month-end.
- December 31 and January 1.
- February 29.
- Different browser and tenant timezones.
- Daylight-saving transitions.
- Missing or invalid timezone with `Asia/Kuwait` fallback.

## 12. Scheduled delivery verification

Invoke the isolated scheduler endpoint.

```text
POST /api/cron/staff-document-expiry
```

1. Verify missing or invalid authorization returns 401 before protected work.
2. Reject supplied company, recipient, date and progress overrides.
3. Run a successful evaluation.
4. Confirm A Owner and A HR receive eligible reminders.
5. Confirm A Manager, A Files and A Scoped HR receive none by default.
6. Grant A Custom permission and verify eligibility.
7. Mark a notification read and rerun.
8. Dismiss a notification and rerun.
9. Restart and rerun.
10. Execute overlapping evaluations.
11. Verify no duplicate claims or inbox records.
12. Simulate interruption across a threshold and resume before expiry.
13. Verify catch-up only while eligible.
14. Remove all recipients and verify reconsideration after later eligibility.
15. Deactivate a recipient or membership and verify suppression.
16. Deactivate the subject and verify suppression.
17. Lock, suspend and cancel separate companies.
18. Verify zero new reminders for those companies.
19. Fail company A evaluation and verify B progresses.
20. Retry A and verify B receives no duplicate.

### Multi-batch continuation

Seed at least 1,001 eligible documents in A and additional eligible documents in B using independent staff/type slots.

Record ascending document UUIDs.

1. Process the first 500 documents.
2. Interrupt execution after checkpoint persistence.
3. Restart with the same database.
4. Verify processing resumes after the last committed UUID.
5. Verify the next 500 and final remaining document are processed.
6. Verify the later tenant is visited.
7. Check ascending logical `(tenant_id, id)` order during normal traversal.
8. Simulate interruption after commit and before checkpoint persistence.
9. Verify safe replay with zero duplicates.
10. Simulate rollback before checkpoint advancement.
11. Verify the failed position is retried.
12. Verify the next completed sweep revisits records inserted behind the prior cursor.

Exercise a persistently failing tenant and verify later tenants continue to progress.

### Tenant and system boundaries

Instrument the tenant execution boundary.

Verify separate `withTenant` contexts for A and B and correct transaction-local tenant identity for every document and recipient read.

Verify privileged enumeration processes only company identifiers and reserved job progress.

Confirm no ordinary HR handler uses `systemTenant()`.

Verify every actual system caller is narrowly represented in `SYSTEM_PATH_ALLOWLIST` and applicable ESLint rules.

### Message descriptor verification

Inspect the isolated reminder and inbox rows.

Verify persisted keys and validated parameter objects. Confirm that Arabic or English rendered text is absent from persistence.

Exercise rejection of:

- Unknown message key.
- Missing parameter.
- Additional parameter.
- Nested object or array.
- Numeric parameter.
- Threshold mismatch.
- Empty string.
- A 501-character string.
- A 500-character string outside the permitted threshold values.

Verify the general parameter-length validator accepts a 500-character boundary value before applying the stricter feature allowlist.

Each rejected publication must create neither an inbox record nor a durable claim.

Read a valid notification in Arabic. Change the recipient language to English and read the same notification again.

Verify translated output, unchanged notification identity, unchanged delivery evidence and absence of confidential details.

Keep a recipient offline during publication and verify persistent retrieval later.

### Reconciliation continuation

Seed more than 500 synthetic private objects with controlled last-modified values.

Verify:

- Bounded listing pages.
- Continuation persistence and restart.
- Exclusion of recently staged objects.
- Preservation of busy or referenced keys.
- Ownership validation.
- Recovery after deletion failure and tenant removal.
- Sanitized operational counters.

## 13. Notification navigation

1. Sign in to the shared account with B selected.
2. Open A's reminder.
3. Confirm authenticated company entry into A before displaying HR data.
4. Verify current staff-file state is loaded.
5. Replace the related document and open a previously retained reminder link.
6. Verify the former revision remains inaccessible.
7. Revoke permission and repeat.
8. Remove membership and repeat.
9. Attempt an unsupported destination and verify refusal.

No arbitrary redirect, staff identifier or storage reference may appear in the destination.

## 14. Audit verification

Inspect successful upload, download, replacement and removal records.

Require:

- Correct tenant.
- Actual resolved actor.
- Correct action.
- Current document UUID.
- Server timestamp.
- `previousDocumentId` on replacement.

Verify `file_id` and `file_name` are null.

Confirm the previous revision identifier is absent from operations that are not replacement.

Verify no filenames, storage locators, content or document numbers appear in audit details or operational logs.

Simulate audit insertion failure. Verify rollback or download refusal.

## 15. Inactive staff and permanent tenant deletion

Deactivate a staff member with two current documents.

Verify authorized review and download, refusal of filing and renewal, suppression of reminders and authorized removal with correct accounting.

Use independent disposable fixtures for:

- `cascadeDeleteTenant`.
- Account company DELETE.

Seed the same global account in A and B with documents, reminders, usage and audit evidence in both.

### Normal-trigger regression first

Run the existing cascade behavior against a migrated fixture with all normal `track_storage` triggers enabled before applying a correction.

Record the failure if reproduced. Coordinate shared storage changes with the platform lead. Apply the minimum required correction in 4.13.

Never disable `track_storage` to satisfy this acceptance check.

### Both deletion workflows

1. Confirm the existing billing lock order and financial checks.
2. Observe the target tenant's transaction-local `app.tenant_id` before the first staff-document query.
3. Confirm tenant-owned feature operations execute inside the existing deletion transaction.
4. Confirm explicit tenant conditions.
5. Force a rollback after feature cleanup.
6. Verify original records, notifications, usage and objects remain.
7. Complete successful deletion of A.
8. Verify no A staff documents, reminders or associated audit rows remain.
9. Verify matching A inbox records are gone.
10. Verify surviving global accounts and financial history remain.
11. Verify B's documents, reminders, notifications, usage and objects are unchanged.
12. Verify physical cleanup occurs only after commit.
13. Fail physical cleanup and confirm later reconciliation after A no longer exists.
14. Verify no tenant setting leaks into a later transaction.
15. Verify permanent deletion never invokes the individual file-row foreign dependency guard.

Exercise the account route's existing replica mode separately and confirm explicit feature cleanup.

## 16. Responsive and localization matrix

| Viewport | Arabic RTL | English LTR | Minimum target |
|---:|---|---|---|
| 390 px | Required | Required | 44 × 44 px |
| 820 px | Required | Required | 44 × 44 px |
| 1024 px | Required | Required | Existing desktop standard |
| 1440 px | Required | Required | Existing desktop standard |

Verify each combination across HR navigation, permission settings, staff selection, filing, authenticated download, renewal, removal, notifications and login transfer.

Check:

- All textual statuses.
- Inactive and empty records.
- Loading, validation and unavailable states.
- Confirmation and conflict recovery.
- Keyboard navigation and focus.
- Accessible labels.
- Gregorian dates and Latin digits.
- Tenant formatting preferences.
- Internal table scrolling with every column retained.
- No horizontal page overflow.
- Localized read-time notification content.

## 17. Automated verification

Use the exact repository-relative Jest commands in [tasks.md](./tasks.md#verification-gates) with:

```shell
npx jest --ci --maxWorkers=2 --runTestsByPath
```

Supply every explicit path listed in the focused database, domain, route, deletion, UI and regression groups.

Do not substitute a filename pattern that omits generically named suites such as `expiry.test.ts` or `documents.pglite.test.ts`.

Run genuine concurrency tests separately against disposable local PostgreSQL when required.

Complete all four constitutional gates.

```shell
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Record actual outcomes. Rerun a load-only failure independently and disclose it.

## 18. Acceptance evidence

| Criterion | Required evidence |
|---|---|
| SC-001 | At least 90% of ten or more representative timed trials within 60 seconds |
| SC-002 | Every valid association preserved after reload and company switching |
| SC-003 | Invalid fixtures leave no retained charge or accessible orphan |
| SC-004 | Eligible thresholds delivered within the defined pre-expiry window, with immediate late filing |
| SC-005 | Zero duplicate claims and inbox publications across retries, overlap and restart |
| SC-006 | All Gregorian and tenant-local boundary cases pass |
| SC-007 | Zero unauthorized application access with both rollout states and separately identified operational verification |
| SC-008 | Every failed renewal preserves the former revision, including applicable dependency refusal |
| SC-009 | Both deletion workflows pass with normal-trigger cascade evidence and second-tenant preservation |
| SC-010 | All eight viewport and language combinations pass |
| SC-011 | All retained-byte and recalculation results match |

The delivery report must identify the actual migration number, platform integration head, test results, isolated privacy results, scheduler continuation evidence and operational items that remain outstanding.

## 19. Not verified

Keep these items separate from local application acceptance.

| Operational item | Evidence required |
|---|---|
| Deployed bucket privacy | Authorized operational confirmation of anonymous access denial for a known existing non-sensitive private object |
| CDN policy | Evidence following `docs/pospay/ATTACHMENTS_PRIVATE_ROLLOUT.md`. A missing-object 404 is inconclusive. |
| Production attachment rollout | Owner-reserved decision and configuration |
| Live scheduler registration | Authorized registration evidence for hourly invocation |
| Live scheduler execution | Successful invocation history, failure handling and delivery timing |
| Sustained SC-004 behavior | Operational evidence across actual eligible tenant-local days |

Never change production `ATTACHMENTS_PRIVATE` during station testing.

This quickstart specifies future verification. It records no executed implementation tests, migration, scheduler registration or production change.

