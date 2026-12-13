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
| Display operator | `displayAttendanceQr`, A1 grant, no employee profile |
| Employee 1 | Active profile and A1 grant |
| Employee 2 | Active profile and salon activity grant |
| Employee 3 | Active profile and company scope |
| Employee 4 | Missing employee profile |
| Employee 5 | Suspended profile |
| Employee 6 | Inactive local user |
| Employee 7 | Active profile and empty scope |
| Employee 8 | Inactive membership |
| Employee 9 | Active profile without POS assignment |
| Tenant B employee | Eligible only in B |

Include a custom role, explicit grant, explicit denial, ambiguous actor fixture and ambiguous membership fixture.

Keep test signing material and complete challenges out of snapshots and output.

## 4. Migration and Isolation

Apply the complete journal from an empty PGlite database.

Verify:

- All four attendance tables exist.
- Schema matches migration and snapshot.
- Non-null tenant ownership.
- Composite user, branch, attendance and configuration-actor references.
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
8. Refresh status.
9. Attempt another Clock In and verify refusal.

### Clock Out

1. Advance to a later valid window.
2. Obtain the expected interval ID from personal status.
3. Choose Clock Out.
4. Scan the same branch QR.
5. Verify exactly one closure.
6. Verify original start evidence remains unchanged.
7. Verify the second consumption.
8. Refresh and verify Clocked Out.

Repeat with different branch, missing ID, stale ID, another employee's ID, no open interval, inaccessible interval, closed branch and revoked grant.

Verify another legal interval on the same local date.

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
| Same window without a key | No additional transition |
| Different eligible employees | Independent transitions |
| Retry after retention cleanup | Current freshness and transition rules |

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

## 10. Rate Limiting

Verify independent per-tenant, per-actor categories.

| Category | Requests admitted per 60 seconds |
|---|---:|
| Issuance | 20 |
| Scan | 12 |
| Settings write | 10 |

Verify:

- Next attempt exceeds the allowance.
- `429` includes a positive whole-second `Retry-After`.
- Reset occurs after the counter period.
- Rejected attendance operations count toward admission.
- Limiter failure returns `503`.
- Shared networks do not combine staff allowances.
- Another tenant's counters remain independent.
- Thirty eligible employees can each consume one current QR.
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

## 12. Scanner Lifecycle and Browser Verification

Use a representative native-capable browser and real iOS Safari where native QR support is unavailable or unsuitable.

| Scenario | Expected |
|---|---|
| Native QR support | Native detection succeeds without fallback loading |
| Missing native detector | Deferred decoder loads |
| Unsupported QR format | Deferred decoder loads |
| Native initialization failure | Deferred decoder loads |
| Empty camera frame | Continue detection without unnecessary fallback |
| Camera permission denied | Translated restoration instructions and retry |
| Camera unavailable | Translated device guidance and status access |
| Decoder load failure | Translated recoverable failure |
| Cancellation | Stop camera tracks and callbacks |
| Navigation, unmount or visibility loss | Release tracks and invalidate callbacks |
| Repeated decode | One submission |
| Unrelated decoded URL | No navigation |
| Offline | No attendance queue |
| Lost response | Uncertain outcome until verified |

Verify absence of manual-code fields, clipboard submission, image upload and alternative attendance controls.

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

Check initial application, dashboard, display and scanner route bundles.

Verify browser network activity for:

1. Dashboard load.
2. Display setup and presentation.
3. Scanner page before deliberate scanning.
4. Successful native detection.
5. Unsupported-native fallback.

Only the final scenario may load the deferred decoder implementation.

Missing module evidence is a failed verification.

Do not deploy analysis-only artifacts.

## 14. Responsive and Translation Verification

Check every changed screen and operator configuration state.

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

## 15. Audit and Privacy

Verify attendance consumption and settings-change evidence.

Inspect sanitized diagnostic classifications.

Confirm absence of complete tokens and signing material from URLs, browser history, application logs, error reports, analytics, persistent browser storage, service-worker caches, retry response bodies and generic broadcasts.

Confirm camera frames and location information are never transmitted or retained.

Verify `Cache-Control: private, no-store` for all five operations and all response classes.

## 16. Tenant Deletion

Seed both tenants with attendance, consumptions, profiles, configuration, settings audits, retry results and counters.

Run the existing authorized deletion flow for tenant A with normal storage triggers enabled.

Verify:

- Complete removal of tenant A attendance data.
- Complete removal of attendance-specific retry records and counters.
- Safe employee and branch dependency ordering.
- Unchanged tenant B records and evidence.
- Preserved billing deletion safeguards.

The existing salon deletion fixture documents a `track_storage` issue.

A separate diagnostic ordering fixture may distinguish inherited problems.

SC-010 requires the complete normal-trigger test to pass.

## 17. Regression and Release Gates

Assert zero attendance-induced changes to POS shifts, sales, refunds, cash balances, salon commissions, salary slips, payroll runs and leave balances.

### Targeted execution

Run the exact affected paths defined in `tasks.md` using:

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
| SC-004 | §§5–9 rejection matrices |
| SC-005 | §9 recovery |
| SC-006 | §6 rotation |
| SC-007 | §11 calendar |
| SC-008 | §§4–5 isolation |
| SC-009 | §14 responsive verification |
| SC-010 | §16 complete deletion |
| SC-011 | §17 regression |
| SC-012 | §§8–12 recovery |
| SC-013 | §13 bundle isolation |
| SC-014 | §§12–14 camera recovery |
| SC-015 | §6 configuration changes |

