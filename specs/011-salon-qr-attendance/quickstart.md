# Quickstart and Verification: Salon 4.7 — QR Attendance

**Station**: 4.7  
**Migration**: M-47 (number assigned by PM)  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1

This document defines implementation verification. No completed execution is claimed.

## 1. Prerequisites

- Existing POSPAY_NEW development environment.
- Installed project dependencies.
- Local isolated test environment.
- Journaled M-47 and schema metadata.
- Ephemeral test signing material generated in memory.
- Secure browser context and camera-equipped devices.
- Two independent synthetic tenants.

Before implementation, read the relevant installed Next.js guides under `node_modules/next/dist/docs/`.

Before frontend implementation, follow the repository `ui-sdk` skill and read:

```text
node_modules/@ui-sdk/react/docs/llms.txt
node_modules/@ui-sdk/react/docs/core.md
node_modules/@ui-sdk/react/docs/rendering.md
```

Never use production credentials, real employee records or shared databases.

## 2. Dependency Verification

Verify:

- `package.json` specifies `"jsqr": "1.4.0"`.
- `package-lock.json` resolves exactly `1.4.0`.
- The lockfile contains package integrity metadata.
- Installed package metadata matches the expected release.
- Installed license agrees with `Apache-2.0`.
- Required notices remain available.

The published [release license](https://unpkg.com/jsqr@1.4.0/LICENSE) identifies Apache License Version 2.0.

Record actual verification results in the implementation PR under `New dependencies`.

## 3. Fixtures

Create tenant A with:

- Active salon activity.
- Active non-salon activity.
- Active salon branches A1 and A2.
- Inactive salon branch.
- Branch under an inactive activity.
- Active non-salon branch.
- Tenant timezone `Asia/Kuwait`.
- A different valid IANA timezone on A2.

Create tenant B with independent identities, activity, branches, employees and settings.

| Identity | Configuration |
|---|---|
| Owner | Company scope |
| Display operator | `displayAttendanceQr`, A1 grant, no employee profile, no `manageEmployees` |
| Manager A | `manageEmployees`, A1 grant, no employee profile |
| Manager B | `manageEmployees`, salon activity grant |
| Manager C | Company scope, explicit `manageEmployees` denial |
| Manager D | `manageEmployees`, A1 grant, active employee profile for self-correction rejection |
| Employee 1 | Active profile and A1 grant |
| Employee 2 | Active profile and salon activity grant |
| Employee 3 | Active profile and company scope |
| Employee 4 | Missing employee profile |
| Employee 5 | Suspended profile |
| Employee 6 | Inactive local user |
| Employee 7 | Active profile and empty scope |
| Employee 8 | Inactive membership |
| Employee 9 | Active profile without POS assignment |
| Employee 10 | Active profile and A2 grant only |
| Tenant B employee | Eligible only in B |
| Tenant B manager | `manageEmployees` only in B |

Include a custom role, explicit grant, explicit denial, ambiguous actor fixture and ambiguous membership fixture.

Provide controlled database time, an existing overnight interval, a closed interval and a mixed-source interval.

Keep test signing material and complete challenges out of snapshots and output.

## 4. Migration and Isolation

Apply the complete journal from an empty PGlite database.

Verify:

- All four attendance tables exist.
- Schema matches migration and snapshot.
- Non-null tenant ownership.
- Composite subject, recorder, branch, attendance and configuration-actor references.
- ENABLE and FORCE RLS.
- Standard policy with USING and WITH CHECK.
- No additional RESTRICTIVE branch policy.
- Cross-tenant reads, inserts and updates refused.
- Missing tenant context exposes no attendance data.
- Ordinary deletion of evidence refused.
- All required indexes and constraints.
- No fabricated attendance or role-override backfill.
- No changed platform grants.
- Missing settings resolve to 30.

### Endpoint constraint matrix

Exercise direct persistence through a tenant-scoped PGlite test.

| Case | Result |
|---|---|
| QR, self-recorder, null reason, valid signing evidence | Accepted |
| QR with another recorder | Rejected |
| QR with a reason | Rejected |
| QR without required signing evidence | Rejected |
| QR with different recording and effective times | Rejected |
| Manual, different recorder, valid reason, null signing evidence | Accepted |
| Manual with subject as recorder | Rejected |
| Manual with null or blank reason | Rejected |
| Manual with untrimmed reason | Rejected |
| Manual with 501 Unicode code points | Rejected |
| Manual with signing-key ID or token version | Rejected |
| Foreign-tenant recorder | Rejected |
| Unknown or null source | Rejected |
| Missing recording time | Rejected |
| Effective time after recording time | Rejected |
| Recording time outside submission window | Rejected |
| Different sources consuming the same personal window | Rejected |
| A second endpoint for the same interval and action | Rejected |

Run schema catalog, index, nullability, application grants, branch-scope and tenant-isolation suites.

## 5. Permissions and Eligibility

| Check | Expected outcome |
|---|---|
| Default owner, manager and HR manager | Display granted |
| Ordinary cashier | Display denied |
| Explicit company grant | Display granted within current scope |
| Explicit company denial | Denied subject to existing owner semantics |
| Custom role | Existing precedence applies |
| Operator without profile | Display allowed, personal attendance denied |
| Eligible employee without display permission | Clock allowed, display denied |
| Missing or inactive profile | Personal operations denied |
| Inactive membership or user | Protected operations denied |
| Ambiguous identity | Denied without provisioning |
| Activity grant | Active eligible branches included |
| Empty scope | No branch actions |
| Mixed business tenant | Active salon activity accepted |
| Non-salon branch | Rejected |
| Missing cashier assignment | Attendance remains available |
| Manager with `manageEmployees` and A1 scope | A1 correction allowed |
| Manager without profile | Authorized correction allowed |
| Display-only operator | Correction denied |
| Manager without relevant branch scope | Correction denied |
| Employee lacking selected branch access | Unavailable as correction target |
| Manager selecting self | Correction denied |
| HR module or permission revoked | Subsequent correction denied |

Verify that permission and branch revocation take effect inside the protected operation even after a preceding limiter transaction.

## 6. Operator Setup and Rotation

Open `/c/<slug>/attendance/display`.

1. Authenticate as the display operator.
2. Verify eligible branches.
3. Confirm default 30 seconds.
4. Present A1.
5. Observe three consecutive windows.
6. Verify previous challenge removal before replacement.
7. Change selection with a company-scoped operator.
8. Verify stale responses cannot restore the previous QR.
9. Disconnect before expiry.
10. Verify presentation clears.

Repeat at 45 and 60 seconds.

### Configuration validation

| Input | Expected |
|---|---|
| `30`, `45`, `60` | Accepted |
| `15`, `29`, `31`, `90` | Rejected |
| `30.5`, `"30"`, `true`, `null` | Rejected |
| Missing duration without inheritance | Rejected |
| `inherit: true` on a branch | Restore inheritance |
| Tenant-default write by scoped operator | Rejected |
| Authorized branch override | Accepted |
| Foreign branch override | Rejected |
| Repeated unchanged PUT | No additional change audit |

### Mid-window changes

Test all six directed duration changes.

1. Issue a current token.
2. Update the desired duration.
3. Scan the original token before expiration.
4. Confirm acceptance using its signed original length.
5. Refresh another display during the same window.
6. Verify identical boundaries.
7. Advance to exact expiry.
8. Reject the previous token for new actions.
9. Confirm the next established window uses the new duration.

Exercise inherited branches and explicit overrides.

Observe 20 consecutive windows at each duration.

Verify no overlapping windows and no expired acceptance.

Repeat with a manager correction establishing the first window before display issuance. Confirm issuance reuses the remaining boundaries without resetting consumption.

## 7. Signing and Time

Test:

- Valid authenticated challenge and exact supported purpose.
- Altered tenant, branch, duration and boundaries.
- Unsupported version or purpose.
- Invalid encoding and unexpected fields.
- Oversized token.
- Unknown and revoked keys.
- Missing or unusable signing configuration.
- Exact start, immediately before end and exact end.
- Previous and future windows.
- Independent incorrect device clocks.
- Requests delayed across expiry by lock waits.
- Inconsistent retained-window time.
- Multiple application instances.
- Normal signing-key replacement and immediate revocation.

Check that the challenge contains no employee information, session credential, signing secret or payment information.

Verify independently authorized manual correction can operate without QR signing configuration.

## 8. Clock In and Clock Out

Open `/c/<slug>/attendance`.

### Clock In

1. Authenticate as an eligible employee.
2. Select the intended eligible branch.
3. Choose Clock In.
4. Allow camera access.
5. Scan the current QR.
6. Verify confirmed branch and local timestamp.
7. Verify one open interval and one consumption.
8. Verify `source='qr'`, self-recorder, null reason and matching effective and recording times.
9. Refresh status.
10. Attempt another Clock In and verify refusal.

### Clock Out

1. Advance to a later valid window.
2. Obtain the expected interval ID from personal status.
3. Choose Clock Out.
4. Scan the same branch QR.
5. Verify exactly one closure.
6. Verify original start evidence remains unchanged.
7. Verify the second consumption and QR attribution.
8. Refresh and verify Clocked Out.

Repeat with different branch, missing ID, stale ID, another employee's ID, no open interval, inaccessible interval, closed branch and revoked grant.

Verify another legal interval on the same local date.

Attempt to submit a substitute subject, reason, source or manual timestamp through the QR route. Require rejection.

## 9. Replay, Rollback and Concurrency

| Case | Expected |
|---|---|
| Identical successful request | Original response and `Idempotent-Replay: true` |
| Authorized retry after QR expiry | Original result |
| Revoked membership | No result disclosure |
| Suspended profile | No result disclosure |
| Lost branch authorization | No result disclosure |
| Same retained key and changed action | `422` |
| Same retained key and changed QR | `422` |
| Same retained key and changed resources | `422` |
| Same window and different key | No additional transition |
| Same window without a QR key | No additional transition |
| Different eligible employees | Independent transitions |
| Retry after retention cleanup | Current validation and transition rules |

Inject failures after interval insertion, conditional closure, consumption insertion and retry completion before commit.

Verify complete attendance rollback.

Verify independently committed limiter evidence survives.

Run at least 100 repeated or concurrent trials covering:

- Same-branch Clock In.
- Cross-branch Clock In.
- Competing Clock Out requests.
- Opposite actions within one window.
- Concurrent display refresh.
- Concurrent settings and issuance.
- Signing-key changes.
- Duplicate submissions across application instances.
- Concurrent rate-limit counter updates.

Use PGlite for deterministic persistence scenarios.

Use disposable local PostgreSQL only for independent-connection concurrency behavior PGlite cannot establish.

Run the additional manager and mixed-source race matrix in §20.

## 10. Rate Limiting

Verify independent per-tenant, per-actor categories.

| Category | Requests admitted per 60 seconds |
|---|---:|
| Issuance | 20 |
| Scan | 12 |
| Settings write | 10 |
| Manager correction write | 10 |

Verify:

- Next attempt exceeds the allowance.
- `429` includes a positive whole-second `Retry-After`.
- Reset occurs after the counter period.
- Rejected attendance operations count toward admission.
- Limiter failure returns `503`.
- Shared networks do not combine staff allowances.
- Another tenant's counters remain independent.
- Thirty eligible employees can each consume one current QR.
- Selecting a different employee does not reset a manager's allowance.
- Selecting another branch does not reset a manager's allowance.
- Correction requests do not debit the target employee's personal scan counter.
- Selection GET does not consume the correction-write allowance.
- Existing `rate_limit_attempts` grants remain unchanged.

## 11. Timezone and Calendar

Verify:

- Branch timezone precedence.
- Invalid or missing branch timezone.
- Invalid or missing tenant timezone fallback.
- Midnight crossings.
- Multiple completed intervals per local date.
- Timezone changes between actions.
- Daylight-saving changes.
- Incorrect device clocks.

Assert original instants, timezone identifiers, local dates, local times and offsets remain intact.

For manual endpoints, verify the effective instant and database recording instant independently.

## 12. Scanner Lifecycle and Browser Verification

Use a representative native-capable browser and real iOS Safari where native QR support is unavailable or unsuitable.

| Scenario | Expected |
|---|---|
| Native QR support | Native detection succeeds without fallback loading |
| Missing native detector | Deferred decoder loads |
| Unsupported QR format | Deferred decoder loads |
| Native initialization failure | Deferred decoder loads |
| Empty camera frame | Continue detection without unnecessary fallback |
| Camera permission denied | Translated restoration instructions, retry, refresh and manager assistance |
| Camera unavailable | Translated device guidance, status access and manager assistance |
| Decoder load failure | Translated recoverable failure |
| Cancellation | Stop camera tracks and callbacks |
| Navigation, unmount or visibility loss | Release tracks and invalidate callbacks |
| Repeated decode | One submission |
| Unrelated decoded URL | No navigation |
| Offline | No attendance queue |
| Lost response | Uncertain outcome until verified |

Verify the camera-denied message in English.

> Camera access was denied. Allow camera access and try again, or ask your manager to record your attendance.

Verify the equivalent Arabic message.

> تم رفض إذن استخدام الكاميرا. اسمح باستخدام الكاميرا وحاول مرة أخرى، أو اطلب من مديرك تسجيل حضورك أو انصرافك.

Verify absence of manual-code fields, clipboard submission, image upload and employee-controlled correction controls.

Confirm camera denial produces zero requests to both attendance mutation endpoints.

Measure camera-to-confirmation times separately for Clock In and Clock Out.

Record participant count, device/browser, successful actions, durations and percentage within ten seconds.

Require at least 95% per action.

## 13. Production Bundle

Build the production client and run the implemented bundle check.

```bash
npm run build
node scripts/check-attendance-bundle.mjs
```

Verify module ownership against emitted application and route chunks.

Require positive identification of the decoder implementation.

Check initial application, dashboard, display, manager correction and scanner route bundles.

Verify browser network activity for:

1. Dashboard load.
2. Display setup and presentation.
3. Manager correction form and successful correction.
4. Scanner page before deliberate scanning.
5. Successful native detection.
6. Unsupported-native fallback.

Only the final scenario may load the deferred decoder implementation.

Missing module evidence is a failed verification.

Do not deploy analysis-only artifacts.

## 14. Responsive and Translation Verification

Check every changed screen, operator configuration state and manager correction state.

| Width | Arabic RTL | English LTR |
|---:|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Verify:

- No horizontal page scrolling.
- Minimum 44 px touch targets below 1024 px.
- Complete table columns with internal scrolling where applicable.
- Gregorian dates and Latin digits.
- Company date and clock preferences.
- Translated permission descriptions, controls, errors and confirmations.
- Accessible focus and visible action labels.
- Distinct uncertain and recovered outcomes.
- Camera recovery in both languages.
- No expired QR presentation.
- Manager branch and employee selection.
- Reason length and required-field feedback.
- Effective-time bound and timezone guidance.
- Confirmation showing the correct employee and action.
- Stale selection clearing and permission loss.

## 15. Audit and Privacy

Verify attendance consumption, settings-change evidence and correction audits.

Inspect sanitized diagnostic classifications.

Confirm absence of complete tokens and signing material from URLs, browser history, application logs, error reports, analytics, persistent browser storage, service-worker caches, retry response bodies and generic broadcasts.

Confirm correction reasons appear only in authorized immutable endpoint evidence and the transactional activity log.

Verify personal status, presentation, retry response bodies, unrelated employee lookups, generic diagnostics and analytics omit correction reasons and manager identities.

Confirm camera frames and location information are never transmitted or retained.

Verify `Cache-Control: private, no-store` for all seven operations and all response classes.

## 16. Tenant Deletion

Seed both tenants with attendance, QR and manual consumptions, recorder references, profiles, configuration, settings audits, correction audits, both retry scopes and counters.

Run the existing authorized deletion flow for tenant A with normal storage triggers enabled.

Verify:

- Complete removal of tenant A attendance data.
- Complete removal of attendance-specific retry records and counters.
- Removal of target-tenant correction audits.
- Safe employee, recorder and branch dependency ordering.
- Unchanged tenant B records and evidence.
- Preserved billing deletion safeguards.

The existing salon deletion fixture documents a `track_storage` issue.

A separate diagnostic ordering fixture may distinguish inherited problems.

SC-010 requires the complete normal-trigger test to pass.

## 17. Regression and Release Gates

Assert zero attendance-induced changes to POS shifts, sales, refunds, cash balances, salon commissions, salary slips, payroll runs and leave balances.

Exercise both QR and manager-recorded actions.

### Targeted execution

Run the exact affected paths defined in `tasks.md`.

```bash
npx jest --maxWorkers=2 --runTestsByPath src/lib/db/__tests__/attendance-migration.pglite.test.ts src/lib/db/__tests__/attendance-rls.pglite.test.ts
```

Repeat for every applicable feature and regression suite before the full run.

### Constitutional gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero TypeScript and ESLint errors, migration validation success and passing Jest coverage.

Verify clean schema generation and recorded responsive, browser, timing and bundle evidence.

Preserve isolated rerun evidence for load-only failures according to the constitution.

## 18. Acceptance Traceability

| Criterion | Verification |
|---|---|
| SC-001 | §12 mobile timing |
| SC-002 | §10 independent employees |
| SC-003 | §9 concurrency |
| SC-004 | §§5–9 and §19 rejection matrices |
| SC-005 | §§9 and 20 recovery |
| SC-006 | §6 rotation |
| SC-007 | §§11 and 19 calendar |
| SC-008 | §§4–5 and 19 isolation |
| SC-009 | §14 responsive verification |
| SC-010 | §16 complete deletion |
| SC-011 | §17 regression |
| SC-012 | §§8–12 and 19–20 recovery |
| SC-013 | §13 bundle isolation |
| SC-014 | §§12–14 camera recovery |
| SC-015 | §6 configuration changes |
| SC-016 | §§15 and 20 transactional audit |
| SC-017 | §§4–5 and 19 manager eligibility and validation |
| SC-018 | §20 mixed-source concurrency |
| SC-019 | §§14 and 19–20 camera-independent corrections and mixed-source evidence |

## 19. Manager Correction

Open `/c/<slug>/attendance/manager-correction`.

### Successful Clock In

1. Authenticate as Manager A without an employee profile.
2. Verify only A1 appears.
3. Select Employee 1.
4. Verify Clock In is available and Clock Out is unavailable.
5. Enter a mandatory reason.
6. Accept server-now behavior.
7. Confirm.
8. Verify one open interval, one manual endpoint and one activity-log entry.
9. Verify no camera request, QR challenge or signing operation occurred.
10. Authenticate as Employee 1 and refresh personal status.
11. Verify the correct Clock In and absence of manager-only metadata.

### Successful Clock Out

1. Advance into a later submission window.
2. Select the same employee and branch.
3. Obtain the expected interval ID.
4. Select Clock Out.
5. Supply an earlier eligible same-day effective instant.
6. Enter a mandatory reason.
7. Confirm.
8. Verify the interval closes exactly once.
9. Verify the original start evidence is unchanged.
10. Verify the effective end and later recording instant independently.
11. Verify exactly one additional activity-log entry.

### Authorization and request validation

| Input or condition | Expected |
|---|---|
| Display-only operator | `403` |
| Manager without selected branch | `403` |
| Revoked `manageEmployees` | `403` |
| Manager self-correction | `403` |
| Missing or inactive employee profile | `404` without employee details |
| Foreign-tenant employee | `404` without employee details |
| Employee outside selected branch | `404` |
| Inactive account membership | Denied |
| Missing reason | `400` |
| Whitespace-only reason | `400` |
| One Unicode code point after trimming | Accepted when otherwise eligible |
| Exactly 500 Unicode code points | Accepted when otherwise eligible |
| 501 Unicode code points | `400` |
| Caller-supplied source, recorder or tenant | `400` |
| QR token or alternate code | `400` |
| Missing idempotency key | `400` |
| Clock Out without expected ID | `400` |
| Clock In with expected ID | `400` |
| Changed or stale expected interval | `409` |
| Open interval at inaccessible branch | Assistance without hidden details |

Include Arabic text, supplementary Unicode characters, whitespace normalization and embedded NUL cases.

### Effective-time boundaries

Use a controlled database instant and the resolved branch timezone.

| Effective instant | Expected |
|---|---|
| Omitted | Authoritative recording instant |
| Identical to recording instant | Accepted |
| Local midnight today | Accepted when chronological |
| One representable instant before local midnight | Rejected |
| One representable instant after recording time | Rejected |
| Earlier today but before the last endpoint | Rejected |
| Clock Out earlier than Clock In | Rejected |
| Today following yesterday's open interval | Accepted when chronological |
| Incorrect device timezone | Branch timezone still determines eligibility |
| Explicit UTC representation of an eligible local instant | Accepted |
| Timezone-less timestamp | Rejected |
| Request delayed across midnight | Re-evaluate after lock acquisition |
| Nonexistent local time | Interface rejects |
| Repeated daylight-saving local time | Interface requires explicit offset selection |

Repeat with missing branch timezone and missing tenant timezone to verify fallback behavior.

Verify rejection produces no attendance, endpoint, correction audit or completed retry result.

## 20. Manager Audit, Recovery and Mixed-Source Races

### Attribution matrix

Complete all four combinations in separate eligible submission windows.

| Clock In | Clock Out | Expected manual audits |
|---|---|---:|
| QR | QR | 0 |
| QR | Manual | 1 |
| Manual | QR | 1 |
| Manual | Manual | 2 |

Verify every endpoint independently.

- Correct subject and recorder.
- Correct source.
- Required or absent reason.
- Applicable signing evidence.
- Effective and recording instants.
- Original local calendar evidence.
- Correct personal history without manager-only details.

### Audit atomicity

Inject a failure into the actual activity-log insertion within the transaction.

Repeat for Clock In and Clock Out.

Verify:

- No newly opened interval following a failed Clock In.
- Original interval remains open following a failed Clock Out.
- No manual endpoint consumption.
- No committed correction audit.
- No completed retry reservation.
- No unintended signing or display changes.
- Independently committed limiter evidence survives.

Also inject a failure after the audit insertion and before successful retry completion. Require rollback of the inserted audit.

### Idempotency

1. Submit a valid manager action.
2. Suppress the successful response.
3. Retry the identical request with the same key.
4. Verify the original result and replay header.
5. Verify one endpoint and one audit.
6. Repeat after the original business date ends.
7. Repeat after revoking manager permission, employee eligibility and branch access independently.
8. Verify unauthorized replay does not disclose the stored result.
9. Change the reason, employee, branch, effective instant, action and expected interval individually under the same retained key.
10. Require `422` for changed requests by an otherwise authorized recorder.

### Genuine concurrency

Run at least 50 additional independent-connection trials using a disposable local PostgreSQL database.

Include:

- QR Clock In versus manager Clock In.
- QR Clock Out versus manager Clock Out.
- Competing managers recording the same action.
- Same-window opposite actions across sources.
- Cross-branch QR and manual Clock In.
- Stale manager Clock Out racing a replacement interval.
- Display issuance racing initial correction-window establishment.
- Configuration change racing correction-window establishment.
- Identical manager retries across application instances.
- Manager and employee roles participating in concurrent corrections to verify deterministic locking.

Require zero duplicate endpoints, double-open intervals, stale closures, duplicate audits or overwritten evidence.

Record the submitted operations, expected invariant, actual committed counts and observed conflicts.

