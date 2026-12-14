# Quickstart and Verification: Salon 4.7 — QR Attendance

**Station**: 4.7  
**Migration**: `0170`  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1

This document defines implementation verification. No completed execution is claimed.

## 1. Prerequisites

- Existing POSPAY_NEW development environment.
- Installed project dependencies.
- Local isolated test environment.
- Journaled migration `0170` and schema metadata.
- Ephemeral test signing material generated in memory.
- Secure browser context and camera-equipped devices.
- Two independent synthetic tenants.

Before implementation, read relevant installed Next.js guides under `node_modules/next/dist/docs/`.

Before frontend implementation, follow the repository ui-sdk skill and read:

```text
node_modules/@ui-sdk/react/docs/llms.txt
node_modules/@ui-sdk/react/docs/core.md
node_modules/@ui-sdk/react/docs/rendering.md
```

Never use production credentials, real employee records or shared databases.

## 2. Dependency Verification

Verify exact `jsqr@1.4.0` in `package.json`, `package-lock.json` and installed metadata.

Check lockfile integrity, distributed Apache-2.0 license and required notices against the [published release license](https://unpkg.com/jsqr@1.4.0/LICENSE).

Record actual results under `New dependencies` in the implementation PR.

## 3. Fixtures

Create tenant A with:

- Active salon and retail activities.
- Active salon branches A1 and A2.
- Inactive salon branch.
- Branch under an inactive activity.
- Active retail branch A3.
- Tenant timezone `Asia/Kuwait`.
- A1 with `branches.timezone = NULL`.
- A2 with `branches.timezone = 'Asia/Dubai'`.

Create retail tenant B with an active retail activity and branch B1, independent identities, employees, settings and a distinct valid timezone.

| Identity | Configuration |
|---|---|
| Owner | Company scope |
| Display operator | `displayAttendanceQr`, A1 grant, no employee profile and no `manageEmployees` |
| Manager A | `manageEmployees`, A1 grant, no employee profile |
| Manager B | `manageEmployees`, salon activity grant |
| Manager C | Company scope, explicit `manageEmployees` denial |
| Manager D | `manageEmployees`, A1 grant, active profile for self-correction rejection |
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
| Tenant B employee | Active profile, B1 access only, no display permission |
| Tenant B operator | `displayAttendanceQr` for B1, no employee profile |
| Tenant B manager | `manageEmployees` only in B |

Include a custom role, explicit grant, explicit denial, ambiguous actor and ambiguous membership.

Provide controlled database time, an overnight interval, a closed interval and a mixed-source interval.

Keep signing material and complete challenges out of snapshots and output.

## 4. Migration and Isolation

Apply the complete journal from an empty PGlite database.

Verify:

- Four attendance tables.
- Contiguous journal entries for `0169` (reserved for another station) and `0170`.
- Agreement between the schema, `drizzle/0170_salon_qr_attendance.sql` and `drizzle/meta/0170_snapshot.json`.
- Non-null tenant ownership.
- Composite subject, recorder, branch, attendance and configuration-actor references.
- ENABLE and FORCE RLS.
- Standard policy with USING and WITH CHECK.
- No additional RESTRICTIVE branch policy.
- Cross-tenant reads, inserts and updates refused.
- Missing tenant context exposes no attendance data.
- Ordinary evidence deletion refused.
- Required indexes and constraints.
- No fabricated attendance or permission override backfill.
- Unchanged platform grants.
- Missing rotation settings resolve to 30.
- Existing branch timezone remains nullable.
- Existing tenant timezone remains non-null with its current default.

### Endpoint constraint matrix

Exercise persistence through tenant-scoped PGlite tests.

| Case | Result |
|---|---|
| QR, self-recorder, null reason, valid signing evidence | Accepted |
| QR with another recorder | Rejected |
| QR with a reason | Rejected |
| QR without signing evidence | Rejected |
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
| Second endpoint for the same interval and action | Rejected |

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
| Mixed-business tenant A | Employee 3 can use A1, A2 and A3. The salon activity grant for Employee 2 excludes A3. |
| Retail tenant B | Employee and operator can use B1 within their respective scopes |
| Inactive branch or parent activity | Excluded even with company scope |
| Missing cashier assignment | Attendance available |
| Manager with `manageEmployees` and A1 scope | A1 correction allowed |
| Manager without profile | Authorized correction allowed |
| Display-only operator | Correction denied |
| Manager without relevant branch scope | Correction denied |
| Employee lacking selected branch access | Unavailable as correction target |
| Manager selecting self | Correction denied |
| HR module or permission revoked | Subsequent correction denied |

Verify revocation takes effect in the protected operation after any preceding limiter transaction.

Check that `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts` returns `true` for every business type. Review attendance routes and queries for business-type filters. None are allowed under FR-006.

For every business type, check HR navigation without `salonOnly`. An eligible employee without `displayAttendanceQr` sees personal status only. A display operator without an employee profile sees QR display and configuration only. Verify existing permission overrides and branch scope still apply.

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
| Repeated unchanged PUT | No additional audit |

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

Repeat with a manager correction establishing the first window before issuance. Confirm issuance reuses remaining boundaries without resetting consumption.

## 7. Signing and Time

Test:

- Valid authenticated challenge with exact purpose `attendance`.
- Altered tenant, branch, duration and boundaries.
- Unsupported version or purpose, including an otherwise correctly signed B1 `salon-attendance` challenge.
- Invalid encoding and unexpected fields.
- Oversized tokens.
- Unknown and revoked keys.
- Missing or unusable signing configuration.
- Exact start, immediately before end and exact end.
- Previous and future windows.
- Independent incorrect device clocks.
- Requests delayed across expiry by lock waits.
- Inconsistent retained-window time.
- Multiple application instances.
- Normal signing-key replacement and immediate revocation.
- An established window crossing local midnight.

Verify that challenge payloads contain no employee information, session credential, signing secret or payment information.

Verify authorized manual correction operates without QR signing configuration.

## 8. Clock In and Clock Out

Open `/c/<slug>/attendance`.

### Clock In

1. Authenticate as an eligible employee.
2. Select the intended eligible branch.
3. Choose Clock In.
4. Allow camera access.
5. Scan the current QR.
6. Verify confirmed branch and effective local timestamp.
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

### Retail attendance and two-tenant isolation (PGlite)

1. In retail tenant B, issue a B1 challenge with the authorized operator or seed its issued window for route tests. Clock In as the B employee. Verify one open interval, one QR consumption and the expected ID in personal status.
2. From tenant A, verify B1 and the B interval are absent from personal status. Attempt to use B1, its QR and its interval ID independently with otherwise valid A requests. Verify A receives no B data. Check that intervals and consumptions in both tenants remain unchanged and the B interval stays open.
3. In a later window, Clock Out as the B employee with a fresh B1 QR and the expected ID. Verify one closed interval, exactly two QR consumptions and unchanged Clock In evidence. Tenant A sees neither endpoint.
4. Reverse the tenant roles using A1. Verify the same isolation for branch selection, QR submission and interval closure.

### Additional transition checks

Repeat with different branch, missing ID, stale ID, another employee's ID, no open interval, inaccessible interval, closed branch and revoked grant.

Verify another legal interval on the same local date.

Reject substitute subject, reason, source, manual timestamp, timezone and business-date fields through the QR route.

Execute the calendar matrix in §11 for both actions.

## 9. Replay, Rollback and Concurrency

| Case | Expected |
|---|---|
| Identical successful request | Original response and `Idempotent-Replay: true` |
| Authorized retry after QR expiry | Original result |
| Authorized retry after local midnight | Original evidence |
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

Verify complete attendance rollback and preserved independently committed limiter evidence.

Run at least 100 repeated or concurrent trials covering:

- Same-branch and cross-branch Clock In.
- Competing Clock Out requests.
- Opposite actions within one window.
- Concurrent display refresh.
- Concurrent settings and issuance.
- Signing-key changes.
- Duplicate submissions across application instances.
- Concurrent rate-limit counter updates.

Use PGlite for deterministic persistence scenarios.

Use disposable local PostgreSQL only for independent-connection races PGlite cannot establish.

Run the additional manager and mixed-source matrix in §20.

## 10. Rate Limiting

| Category | Requests admitted per tenant and actor per 60 seconds |
|---|---:|
| Issuance | 20 |
| Scan | 12 |
| Settings write | 10 |
| Manager correction write | 10 |

Verify:

- The next attempt exceeds the allowance.
- `429` includes positive whole-second `Retry-After`.
- Reset occurs after the counter period.
- Rejected attendance operations count toward admission.
- Limiter failure returns `503`.
- Shared networks do not combine staff allowances.
- Tenant counters remain independent.
- Thirty eligible employees can each consume one current QR.
- Changing employee or branch cannot reset a manager's allowance.
- Correction requests do not debit the subject's scan allowance.
- Selection GET does not consume correction-write allowance.
- Existing `rate_limit_attempts` grants remain unchanged.

## 11. Timezone and Calendar

**PM decision, 2026-12-13**

Exercise the existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` through QR Clock In, QR Clock Out, manager selection and manager mutation.

### Candidate precedence

| Branch timezone | Tenant timezone | Expected effective timezone |
|---|---|---|
| `Asia/Dubai` | `Asia/Kuwait` | `Asia/Dubai` |
| `NULL` | `Asia/Kuwait` | `Asia/Kuwait` |
| `NULL` | `Asia/Dubai` | `Asia/Dubai` |
| Empty string | `Asia/Dubai` | `Asia/Dubai` |
| Invalid zone | `Asia/Dubai` | `Asia/Dubai` |
| `+03:00` | `Asia/Dubai` | `Asia/Dubai` |
| `UTC+3` | `Asia/Dubai` | `Asia/Dubai` |
| `Asia/Dubai` | Invalid zone | `Asia/Dubai` |
| Invalid zone | Invalid zone | Existing resolver fallback `Asia/Kuwait` |

Use controlled test data for invalid legacy values.

`tenants.timezone` is `NOT NULL`. Do not insert a null tenant timezone into a persistence fixture or weaken the schema. Any missing-tenant-candidate scenario belongs to direct resolver-level verification.

Verify a non-Kuwait tenant fallback to detect accidental hard-coded Kuwait behavior.

### Different branch and tenant dates

Use authoritative recording instant:

```text
2026-12-12T20:05:00.000Z
```

| Branch | Effective timezone | Expected local date | Expected local time |
|---|---|---|---|
| A1 | `Asia/Kuwait` | 2026-12-12 | 23:05:00 |
| A2 | `Asia/Dubai` | 2026-12-13 | 00:05:00 |

For each branch, use separate eligible fixtures and verify:

1. QR Clock In local date, time, timezone and offset.
2. QR Clock Out local date, time, timezone and offset.
3. Manager GET `businessDate` and `timeZone`.
4. Manual Clock In using server-now behavior.
5. Manual Clock Out using a valid earlier effective instant.
6. Personal status reproduces stored evidence.
7. Unauthorized cross-tenant candidates never affect the result.

### Midnight and daylight-saving behavior

Verify:

- Exact local midnight.
- Closest earlier representable instant.
- Incorrect browser timezone and device clock.
- Multiple completed intervals per local date.
- Overnight and multi-day interval closure.
- Timezone changes between actions.
- Daylight-saving forward and backward transitions using an appropriate IANA test zone.
- Different offsets for repeated wall-clock times.
- No fixed 24-hour business-day calculation.
- Signed QR validity and consumption across local midnight.
- Original endpoint evidence after configuration changes.

For manual endpoints, assert effective instant and database recording instant independently.

## 12. Scanner Lifecycle and Browser Verification

Use a representative native-capable browser and real iOS Safari where native support is unavailable or unsuitable.

| Scenario | Expected |
|---|---|
| Native QR support | Native detection succeeds without fallback loading |
| Missing detector | Deferred decoder loads |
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

Verify the English camera-denied message.

> Camera access was denied. Allow camera access and try again, or ask your manager to record your attendance.

Verify the Arabic equivalent.

> تم رفض إذن استخدام الكاميرا. اسمح باستخدام الكاميرا وحاول مرة أخرى، أو اطلب من مديرك تسجيل حضورك أو انصرافك.

Verify absence of manual-code fields, clipboard submission, image upload and employee-controlled correction controls.

Confirm camera denial produces zero requests to both attendance mutation endpoints.

Measure camera-to-confirmation times separately for Clock In and Clock Out.

Record participant count, device/browser, successful actions, durations and percentage within ten seconds.

Require at least 95% per action.

## 13. Production Bundle

```bash
npm run build
node scripts/check-attendance-bundle.mjs
```

Verify module ownership against emitted application and route chunks.

Require positive decoder identification.

Check initial application, dashboard, display, manager correction and scanner bundles.

Verify browser network activity for:

1. Dashboard load.
2. Display setup and presentation.
3. Manager correction form and successful correction.
4. Scanner page before deliberate scanning.
5. Successful native detection.
6. Unsupported-native fallback.

Only the final scenario may load the deferred decoder.

Missing module evidence fails verification.

Do not deploy analysis-only artifacts.

## 14. Responsive and Translation Verification

Check every changed screen, operator configuration and manager correction state.

| Width | Arabic RTL | English LTR |
|---:|---|---|
| 390 px | Required | Required |
| 820 px | Required | Required |
| 1024 px | Required | Required |
| 1440 px | Required | Required |

Verify:

- No horizontal page scrolling.
- Minimum 44 px touch targets below 1024 px.
- Complete table columns with internal scrolling.
- Gregorian dates and Latin digits.
- Company date and clock preferences.
- Translated permission descriptions, controls, errors and confirmations.
- Accessible focus and visible action labels.
- Distinct uncertain and recovered outcomes.
- Camera recovery in both languages.
- No expired QR presentation.
- Scoped manager branch and employee selection.
- Reason length and required-field feedback.
- Resolved business timezone and current date guidance.
- Earlier-date and future-time rejection messages.
- Confirmation showing correct employee and action.
- Stale selection clearing and permission loss.

## 15. Audit and Privacy

Verify attendance consumption, settings-change evidence and correction audits.

Inspect sanitized diagnostic classifications.

Confirm absence of complete tokens and signing material from URLs, browser history, application logs, error reports, analytics, persistent browser storage, service-worker caches, retry response bodies and generic broadcasts.

Confirm correction reasons appear only in authorized immutable endpoint evidence and transactional activity logs.

Verify personal status, presentation, retry response bodies, unrelated employee lookups, generic diagnostics and analytics omit correction reasons and manager identities.

Confirm camera frames and location information are never transmitted or retained.

Verify `Cache-Control: private, no-store` for all seven operations and all response classes.

## 16. Tenant Deletion

Seed both tenants with attendance, QR and manual consumptions, recorder references, profiles, configuration, settings audits, correction audits, both retry scopes and counters.

Run existing authorized deletion for tenant A with normal storage triggers enabled.

Verify:

- Complete removal of tenant A attendance data.
- Removal of attendance-specific retry records and counters.
- Removal of target correction audits.
- Safe employee, recorder and branch dependency ordering.
- Unchanged tenant B records and evidence.
- Preserved billing safeguards.

The existing salon deletion fixture documents a `track_storage` issue.

A separate diagnostic ordering fixture may distinguish inherited problems.

SC-010 requires the complete normal-trigger test to pass.

## 17. Regression and Release Gates

Assert zero attendance-induced changes to POS shifts, sales, refunds, cash balances, salon commissions, salary slips, payroll runs and leave balances.

Exercise both sources.

### Targeted execution

Run the exact affected paths defined in `tasks.md`.

```bash
npx jest --maxWorkers=1 --runTestsByPath src/lib/db/__tests__/attendance-migration.pglite.test.ts src/lib/db/__tests__/attendance-rls.pglite.test.ts
```

Repeat for every applicable feature and regression suite before the full run.

### Constitutional gates

```bash
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Require zero TypeScript and ESLint errors, successful migration validation and passing Jest coverage.

Verify clean schema generation and record responsive, browser, timing, calendar and bundle evidence.

Preserve isolated rerun evidence for load-only failures according to the constitution.

## 18. Acceptance Traceability

| Criterion | Verification |
|---|---|
| SC-001 | §12 mobile timing |
| SC-002 | §10 independent employees |
| SC-003 | §9 concurrency |
| SC-004 | §§5–9 and 19 rejection matrices |
| SC-005 | §§9 and 20 recovery |
| SC-006 | §6 rotation |
| SC-007 | §§11 and 19 shared timezone and calendar |
| SC-008 | §§4–5, 8 and 19 isolation including retail tenant B |
| SC-009 | §14 responsive verification |
| SC-010 | §16 complete deletion |
| SC-011 | §17 regression |
| SC-012 | §§8–12 and 19–20 recovery |
| SC-013 | §13 bundle isolation |
| SC-014 | §§12–14 camera recovery |
| SC-015 | §6 configuration changes |
| SC-016 | §§15 and 20 transactional audit |
| SC-017 | §§4–5, 11 and 19 manager eligibility and business-date validation |
| SC-018 | §20 mixed-source concurrency |
| SC-019 | §§14 and 19–20 camera-independent correction and mixed-source evidence |

## 19. Manager Correction

Open `/c/<slug>/attendance/manager-correction`.

### Successful Clock In

1. Authenticate as Manager A without an employee profile.
2. Verify only A1 appears.
3. Select Employee 1.
4. Verify Clock In is available and Clock Out unavailable.
5. Verify tenant fallback timezone and authoritative business date.
6. Enter a mandatory reason.
7. Accept server-now behavior.
8. Confirm.
9. Verify one open interval, one manual endpoint and one activity-log entry.
10. Verify no camera request, QR challenge or signing operation occurred.
11. Authenticate as Employee 1 and refresh personal status.
12. Verify correct Clock In and absence of manager-only metadata.

### Successful Clock Out

1. Advance into a later submission window.
2. Select the same employee and branch.
3. Obtain the expected interval ID.
4. Select Clock Out.
5. Supply an earlier eligible current-business-day effective instant.
6. Enter a mandatory reason.
7. Confirm.
8. Verify exactly one closure.
9. Verify original start evidence remains unchanged.
10. Verify effective end and later recording instant independently.
11. Verify exactly one additional activity-log entry.

Repeat with Manager B and Employee 2 at A2 to establish branch timezone precedence.

### Authorization and request validation

| Input or condition | Expected |
|---|---|
| Display-only operator | `403` |
| Manager without selected branch | `403` |
| Revoked `manageEmployees` | `403` |
| Manager self-correction | `403` |
| Missing or inactive employee profile | `404` without employee details |
| Foreign-tenant employee | `404` |
| Employee outside selected branch | `404` |
| Inactive account membership | Denied |
| Missing reason | `400` |
| Whitespace-only reason | `400` |
| One Unicode code point after trimming | Accepted when eligible |
| Exactly 500 Unicode code points | Accepted when eligible |
| 501 Unicode code points | `400` |
| Caller-supplied source, recorder, tenant, timezone or business date | `400` |
| QR token or alternate code | `400` |
| Missing idempotency key | `400` |
| Clock Out without expected ID | `400` |
| Clock In with expected ID | `400` |
| Changed or stale expected interval | `409` |
| Open interval at inaccessible branch | Assistance without hidden details |

Include Arabic text, supplementary Unicode characters, whitespace normalization and embedded NUL cases.

### Effective-time boundaries

Use controlled database instants and the existing effective timezone resolver.

| Effective instant | Expected |
|---|---|
| Omitted | Authoritative recording instant |
| Identical to recording time | Accepted |
| Local midnight today | Accepted when chronological |
| Immediate predecessor of local midnight | `422 CORRECTION_OUTSIDE_BUSINESS_DAY` |
| Earlier business date less than 24 hours ago | `422 CORRECTION_OUTSIDE_BUSINESS_DAY` |
| Immediate successor of recording time | `422 CORRECTION_IN_FUTURE` |
| Future instant on another date | `422 CORRECTION_IN_FUTURE` |
| Earlier today before last endpoint | `409 INVALID_CHRONOLOGY` |
| Clock Out earlier than Clock In | `409 INVALID_CHRONOLOGY` |
| Today following yesterday's open interval | Accepted when chronological |
| Incorrect device timezone | Resolved business timezone determines eligibility |
| Explicit UTC representation of eligible local instant | Accepted |
| Timezone-less timestamp | `400 INVALID_OCCURRED_AT` |
| Request delayed across midnight | Re-evaluate after lock acquisition |
| Nonexistent local time | Interface rejects |
| Repeated daylight-saving local time | Explicit offset selection required |

### Branch-versus-tenant date proof

Use fresh independent fixtures without conflicting prior endpoints or consumed windows.

```text
recordedAt = 2026-12-12T20:05:00.000Z
occurredAt = 2026-12-12T19:59:59.999Z
```

| Branch configuration | Expected |
|---|---|
| `Asia/Dubai` branch and `Asia/Kuwait` tenant | Reject previous business date |
| Null branch and `Asia/Kuwait` tenant | Accept when chronological |
| Null branch and `Asia/Dubai` tenant | Reject previous business date |
| Invalid branch and `Asia/Dubai` tenant | Reject previous business date |

Repeat with `occurredAt = 2026-12-12T20:00:00.000Z` to verify the inclusive Dubai midnight boundary.

Run the cases for both manager actions.

Verify rejection leaves no attendance change, endpoint, correction audit or completed retry result.

## 20. Manager Audit, Recovery and Mixed-Source Races

### Attribution matrix

Complete all combinations in separate eligible submission windows.

| Clock In | Clock Out | Expected manual audits |
|---|---|---:|
| QR | QR | 0 |
| QR | Manual | 1 |
| Manual | QR | 1 |
| Manual | Manual | 2 |

Verify independently for each endpoint:

- Correct subject and recorder.
- Correct source.
- Required or absent reason.
- Applicable signing evidence.
- Effective and recording instants.
- Resolved timezone and original calendar evidence.
- Correct personal status without manager-only details.

### Audit atomicity

Inject a failure into actual activity-log insertion within the transaction.

Repeat for Clock In and Clock Out.

Verify:

- No newly opened interval following failed Clock In.
- Original interval remains open following failed Clock Out.
- No manual consumption.
- No committed correction audit.
- No completed retry reservation.
- No unintended signing or display changes.
- Independently committed limiter evidence survives.

Inject failure after audit insertion and before successful retry completion. Require rollback of the inserted audit.

### Idempotency

1. Submit a valid manager action.
2. Suppress the successful response.
3. Retry the identical request with the same key.
4. Verify original result and replay header.
5. Verify one endpoint and one audit.
6. Repeat after the original business date ends.
7. Repeat following a timezone configuration change.
8. Verify original stored calendar evidence remains unchanged.
9. Independently revoke manager permission, employee eligibility and branch access.
10. Verify unauthorized replay discloses no stored result.
11. Change reason, employee, branch, effective instant, action and expected interval individually under the same retained key.
12. Require `422` for changed requests by an otherwise authorized recorder.

### Genuine concurrency

Run at least 50 additional independent-connection trials using disposable local PostgreSQL.

Include:

- QR Clock In versus manager Clock In.
- QR Clock Out versus manager Clock Out.
- Competing managers recording the same action.
- Same-window opposite actions across sources.
- Cross-branch QR and manual Clock In.
- Stale manager Clock Out racing a replacement interval.
- Display issuance racing initial correction-window establishment.
- Configuration changes racing correction-window establishment.
- Identical manager retries across application instances.
- Concurrent corrections with overlapping manager and employee identities.
- A correction waiting on the subject lock across a business-date boundary.

Require zero duplicate endpoints, double-open intervals, stale closures, duplicate audits or overwritten evidence.

Record submitted operations, expected invariants, committed counts and observed conflicts.

