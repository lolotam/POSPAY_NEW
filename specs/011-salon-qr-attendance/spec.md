# Feature Specification: Salon 4.7 — QR Attendance

**Feature Branch**: `feat/salon-4-7`  
**Created**: 2026-12-13  
**Status**: Clarified, manager correction approved, awaiting implementation  
**Station**: 4.7 — QR attendance for all business types  
**Migration**: `0170`  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1

## Objective

Staff clock in and out by scanning a rotating, signed QR challenge displayed at an authorized branch. Every business type with employees can use attendance.

When scanning is unavailable, an authorized manager can record a missing attendance action for another eligible employee with a mandatory reason.

Both paths preserve attributable attendance intervals, enforce current company and branch authorization, prevent duplicate transitions and support recovery from interrupted submissions.

## Dependencies

- Station 1.7 activities, branches and IANA timezone validation, merged in PR #106 (1.7), migration `0142`.
- Station 1.9 branch scope and application enforcement.
- Station 1.10 request idempotency.
- Station 2.7 shared formatting and effective timezone resolution.
- Existing tenant authentication, employee profiles, company permissions, activity logging and translations.

No existing attendance ledger, manual attendance route or HR attendance-entry workflow is assumed.

## Clarifications

### Session 2026-12-13 — owner decisions

| Decision | Binding answer |
|---|---|
| Attendance eligibility | An active tenant user with an active employee profile is required. Account-backed users also require active company membership. |
| Display authorization | Introduce `displayAttendanceQr`, restricted to authorized branches under station 1.9. |
| Permission management | Supply role defaults and existing company and custom-role override support. |
| Rotation duration | Exactly 30, 45 or 60 seconds. Default 30 seconds. |
| Rotation administration | Holders of `displayAttendanceQr` may configure rotation within their authorized scope. |
| Configuration storage | Tenant default with inexpensive branch overrides where feasible. |
| Existing windows | An issued token carries its effective duration. A settings change must preserve the active window until expiry. |

### Session 2026-12-13 — PM decisions

- Review tier is HEAVY.
- Approve `jsqr@1.4.0` as an exact pinned dependency, subject to package and license verification.
- Record dependency and license evidence in the PR body under `New dependencies`.
- Prefer native `BarcodeDetector` with QR support.
- Dynamically import `jsqr` exclusively from the active scanner fallback path, including unsupported iOS Safari environments.
- Keep the decoder outside the main and initial route bundles. Require production bundle verification.
- Provide translated recovery instructions for camera denial and camera unavailability.

### Session 2026-12-13 — PM approval of manager correction

Manager correction is approved for station 4.7.

- Self-entered attendance codes remain forbidden.
- An authorized `manageEmployees` holder may record a missing Clock In or Clock Out for another eligible employee at an authorized branch.
- Require a reason, immutable source attribution, recorder identity and transactional activity logging.
- Apply the existing attendance state machine and duplicate protections to both sources.
- Permit backdating only within the current business day.
- Use the same effective business timezone for QR attendance and manager correction.
- Corrections for earlier business days are outside station 4.7. Record them as follow-up work for stations 4.8/4.9 covering attendance reporting and payroll implications.

### Session 2026-12-13 — PM timezone clarification

The business day is the Gregorian calendar date beginning at local midnight in the effective timezone of the authorized attendance branch.

Use the branch timezone when valid and configured. Otherwise use the tenant timezone, consistent with the station 2.7 owner decision.

The existing shared resolver is authoritative:

```ts
resolveEffectiveTimeZone({
  branchTimeZone,
  tenantTimeZone,
})
```

It is exported from `src/lib/utils/date-format.ts:48` and delegates to the existing formatting layer, which uses station 1.7 IANA validation.

Reuse it unchanged. Do not introduce an attendance-specific timezone resolver.

The existing resolver's deterministic final fallback remains applicable when neither candidate is valid. `tenants.timezone` is non-null with default `Asia/Kuwait`. `branches.timezone` is nullable.

Apply the resolved timezone consistently to:

- QR Clock In and Clock Out calendar evidence.
- Manager branch selection and business-date presentation.
- Manager correction eligibility and effective-time validation.
- Local date, local time and offset evidence for each new endpoint.
- Calendar-bound acceptance tests.

Previously persisted endpoint evidence remains immutable when timezone settings subsequently change.

### Session 2026-12-14 — PM migration assignment and punch policy

- The PM assigned `0170` to station 4.7. Migration `0169` is reserved for another station. Never renumber `0170` after merge.
- QR Clock In, QR Clock Out and manager correction POST must use the same `validatePunch(ctx)` policy. Routes must not repeat its checks.
- Station 4.8 adds its geofence rule to `validatePunch` without changing routes. FR-054 remains in force throughout 4.7.

### Session 2026-12-14 — owner decision on business types

- Station 4.7 covers every business type with employees, including mixed-business companies. Only `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts` decides enablement. It returns `true` for every business type in 4.7. The future module control station will use this helper for a per-company toggle. Migration `0170` stays unchanged.
- Put personal status and QR display/configuration under HR for all business types. Neither entry uses `salonOnly`. Existing permissions and employee eligibility still apply.
- Use the signed purpose `attendance`. No production tokens have been issued, so the B1 purpose `salon-attendance` needs no compatibility period.

### Implementation choices

| Choice | Selected behavior |
|---|---|
| Effective time | Optional explicit offset-bearing instant. Otherwise use authoritative database time. Never accept a future instant. |
| Reason | Between 1 and 500 Unicode code points after trimming surrounding whitespace. Reject blank reasons. |
| Manager self-correction | Forbidden. The authenticated recorder and attendance subject must differ. |
| Staff branch eligibility | Require current access to the selected branch under station 1.9. |
| Correction form | Dedicated manager-only interface with scoped branch and employee selection. |
| Correction allowance | Ten attempts per tenant and local recorder per 60 seconds. |
| Duplicate protection | Share the authoritative submission window across QR and manual actions. Manual actions carry no QR signing evidence. |

A correction creates a missing endpoint. It cannot modify or delete an existing endpoint, reopen a closed interval or insert an earlier interval into recorded history.

### Technical resolutions

- Support branch overrides in the settings table used for window coordination.
- Company-scoped permission holders may change tenant defaults. Scoped permission holders may change eligible branch overrides.
- Use PostgreSQL time, durable personal consumption and serialized attendance transitions.
- Use tenant-owned attendance rate counters because migration `0138` removes application-role writes to the shared platform limiter table.
- Forbid manual code entry, pasted challenges and uploaded attendance images.
- Keep manager correction separate from employee scanning.
- Store source, recorder, reason and recording time independently for each successful endpoint.
- Preserve instant-based QR validity and submission windows across local midnight.

## User Scenarios & Testing

### User Story 1 — Clock in at an authorized branch (Priority: P1)

An eligible employee signs in, opens attendance, confirms an authorized branch, chooses Clock In and scans the displayed QR.

The employee sees the confirmed branch and recorded local date and time.

**Why this priority**: Reliable attendance is the primary purpose of this station.

**Independent Test**: Seed an eligible employee, active retail branch with attendance enabled and current issued QR window. Complete Clock In without a POS profile, cashier shift, sale or payroll operation. Verify one open interval and one QR consumption.

**Acceptance Scenarios**

1. Eligible staff without an open interval can scan a current authorized QR and open exactly one interval.
2. Two eligible employees scanning the same QR receive independent records.
3. An activity grant covers its eligible branches when the parent activity is active and attendance is enabled, regardless of business type.
4. A second Clock In leaves an existing open interval unchanged.
5. Attendance succeeds without a cashier assignment or POS shift.
6. Native QR detection succeeds without loading `jsqr`.
7. Unsupported native detection with an available camera loads the local fallback.
8. Camera denial or unavailability produces translated recovery instructions, including manager assistance. No employee attendance submission occurs.
9. A configured branch timezone determines the recorded local date even when the tenant's local date differs.
10. A branch without a configured timezone uses the tenant timezone.

### User Story 2 — Clock out and verify completed attendance (Priority: P1)

An employee chooses Clock Out and scans a current QR at the same branch.

The system closes the expected interval once and preserves its original start evidence.

**Why this priority**: Later attendance and payroll workflows require reliable start and end pairs.

**Independent Test**: Seed an open interval and a valid later-window QR at its branch. Complete Clock Out independently of Clock In.

**Acceptance Scenarios**

1. A valid later-window scan closes the expected open interval exactly once.
2. Clock Out without an open interval creates no record.
3. An authorized QR from a different branch leaves the original interval open.
4. An interval crossing local midnight closes with chronological instants and independently resolved endpoint dates.
5. A later Clock In on the same local date creates a separate interval.
6. An old Clock Out request cannot close a newer interval.
7. A QR Clock Out can close a manually opened interval while preserving its original attribution.
8. A timezone change between endpoints affects only the newly recorded endpoint.
9. QR validity remains governed by the authenticated submission window across local midnight.
10. In a retail tenant, the employee clocks in and then clocks out at the same branch in a later window. One closed interval has two QR consumptions. Another tenant cannot see or close it.

### User Story 3 — Display and configure the rotating branch QR (Priority: P1)

An authorized operator selects an eligible branch and starts an attended QR presentation.

The display shows branch identity, challenge and remaining validity. Configuration remains outside active presentation.

**Why this priority**: Employees require a current branch challenge without individual management intervention.

**Independent Test**: Use an authorized operator without an employee profile. Observe automatic issuance, configuration changes and expiry using controlled time without attendance records.

**Acceptance Scenarios**

1. The operator sees authorized branches of any business type, including retail, when the branch and its parent activity are active and attendance is enabled.
2. Expired challenges disappear before replacements are presented.
3. Changing branches clears the previous QR and discards stale responses.
4. Revoked permission, invalid membership, inactive branch or expired session stops subsequent issuance.
5. Network or signing failure cannot extend challenge validity.
6. Only numeric values 30, 45 and 60 are accepted.
7. A scoped operator may configure an authorized branch but cannot change the tenant default.
8. Existing issued windows remain valid after configuration changes.
9. Concurrent displays receive the same branch window.
10. Presentation reveals no employee information or unrelated management controls.
11. In a retail company, an operator with `displayAttendanceQr` can open QR display and configuration from HR without an employee profile. An employee without this permission cannot.

### User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2)

An employee establishes the actual outcome of a repeated scan or lost response without recording another action.

**Why this priority**: Mobile connectivity and repeated camera callbacks must preserve attendance accuracy.

**Independent Test**: Submit a valid action, suppress its response and retry the identical request. Verify one committed transition and recovery of the original result.

**Acceptance Scenarios**

1. An identical authorized retry returns the original committed result.
2. Concurrent equivalent requests commit at most one transition.
3. An already consumed personal window cannot perform the opposite action.
4. Offline operation produces no queued attendance submission.
5. An uncertain operation offers status refresh and, while available, an identical retry.
6. Revoked membership, profile or branch grant prevents replay disclosure.
7. Changed action, QR, branch or expected interval using a retained key is refused.
8. Failed mutation leaves no personal consumption, completed retry result or partial attendance change.
9. An authorized committed replay after midnight preserves the original calendar evidence.

### User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2)

An employee checks current status and the latest authorized attendance action.

**Why this priority**: Employees need an authoritative personal status after returning to the application.

**Independent Test**: Seed records for multiple employees, branches and tenants. Compare visible results with the authenticated employee's current authorization.

**Acceptance Scenarios**

1. Accessible open attendance returns its branch and recorded start evidence.
2. Closed attendance returns Clocked Out and the latest authorized action.
3. Inaccessible open attendance produces an assistance-required state without exposing inaccessible details.
4. Another employee's identifier cannot be used through personal attendance routes.
5. A resolved empty scope returns no branch data or permitted attendance actions.
6. An unresolved scope fails closed.
7. Historical local evidence survives timezone and presentation preference changes.
8. A manager-recorded endpoint appears in authorized personal status without exposing manager identity or correction reason.
9. Eligible employees of any business type can open personal status from HR without display, HR management or payroll permissions.

### User Story 6 — Record missing attendance for an employee (Priority: P2)

An employee cannot use the scanner because camera access is denied or the camera is broken.

A manager holding `manageEmployees` for the branch selects the eligible employee, chooses the missing Clock In or Clock Out, supplies a reason and confirms the effective time.

**Why this priority**: Camera failure must not cause attendance loss or introduce employee-controlled alternative entry.

**Independent Test**: Seed an eligible employee, authorized manager and active branch with attendance enabled without starting a QR display. Record a manual Clock In. In a later submission window, record a manual Clock Out. Verify one completed interval, two immutable manual endpoints and two transactional activity-log entries.

**Acceptance Scenarios**

1. A manager with current `manageEmployees` and branch access can record Clock In for another eligible employee.
2. A manager without an employee profile can perform the authorized correction.
3. A manager can close the expected open interval at its original branch.
4. An employee, display-only operator or manager without branch access cannot submit a correction.
5. A manager cannot record their own attendance through the correction route.
6. Missing, blank or overlength reasons are rejected without attendance or audit mutations.
7. Inactive users, missing or inactive profiles, invalid memberships and out-of-scope employees are unavailable.
8. An earlier instant on the current effective business date is accepted when chronological and otherwise eligible.
9. Previous-business-day, future and chronologically invalid instants are refused.
10. An overnight open interval may receive a current-business-day Clock Out.
11. A duplicate action, stale Clock Out or competing QR submission cannot create a second transition or overwrite evidence.
12. Mixed QR and manual endpoints preserve their independent attribution.
13. Failed activity-log insertion rolls back attendance, endpoint evidence and successful retry evidence.
14. An authorized identical retry returns the original result without a second audit entry.
15. Revoked manager permission or branch access prevents subsequent writes and replay disclosure.
16. Correction requires neither a camera nor QR signing.
17. An inaccessible open interval produces assistance without disclosing its branch or timestamps.
18. Branch-local midnight is inclusive. An immediate predecessor belongs to the previous business day and is rejected.
19. Tenant timezone determines eligibility when the authorized branch has no valid configured timezone.
20. Different branch and tenant calendar dates are resolved in favor of the configured branch timezone.
21. A request delayed across midnight is evaluated against authoritative time after lock acquisition.
22. An authorized replay of an already committed correction after midnight returns the original result without creating another action.

## Edge Cases

| Case | Required outcome |
|---|---|
| Malformed, unrelated or altered QR | Reject without navigation or mutation |
| Previous or future QR window | Require a fresh scan |
| Exact expiry | Start inclusive, end exclusive |
| Incorrect employee or display clock | Database time remains authoritative |
| Inconsistent authoritative time | Fail closed |
| Same person scanning repeatedly | One successful transition per company, subject, branch and submission window |
| Multiple eligible people | Independent personal consumptions |
| Concurrent displays | Share the established branch window |
| Expired screenshot | Reject |
| Live screenshot shared remotely | Document the residual limitation |
| Settings change during a window | Preserve that window and apply configuration subsequently |
| Retry after expiry or midnight | Recover an authorized committed result only |
| Missing retry key on QR | Enforce station 1.10 optional-header behavior and durable constraints |
| Missing retry key on correction | Reject before mutation |
| Cross-branch Clock In race | At most one open interval |
| Stale Clock Out | Never close a replacement interval |
| QR differs from confirmed branch | Refuse without changing branch |
| Inactive branch or activity | Stop new operations and preserve history |
| Revoked identity or scope | Deny affected operations and result disclosure |
| Camera denied or unavailable | Localized recovery, status refresh and manager assistance |
| Native decoder unsupported | Scan-only dynamic `jsqr` fallback |
| Decoder failure | Offer localized recovery without attendance submission |
| Employee-entered code or image | Unavailable |
| Manager correction without a display | Establish the shared window without signing |
| Already consumed correction window | Refuse either action |
| Missing branch timezone | Resolve the tenant timezone through the shared resolver |
| Invalid stored timezone candidate | Apply existing resolver validation and fallback behavior |
| Branch and tenant dates disagree | Use the resolved branch date |
| Local midnight during a lock wait | Re-evaluate using post-lock database time |
| Clock Out for yesterday's open interval | Allow a chronological current-business-day endpoint |
| QR window crosses local midnight | Preserve signed window boundaries |
| Daylight-saving transition | Compare actual instants and resolved Gregorian dates |
| Failed correction audit | Roll back all correction effects |
| Offline before submission | Do not submit or queue |
| Lost response | Show uncertain outcome until confirmed |
| Forgotten Clock Out | Preserve the open interval until authorized closure |
| Timezone changes | Preserve recorded endpoint evidence |
| Missing signing configuration | Refuse new QR operations. Independently authorized corrections remain available. |

## Requirements

### Eligibility, identity and branch scope

- **FR-001**: Support attendance for every business type with employees, including mixed-business tenants.
- **FR-002**: Require an authenticated company session, existing active local user and active membership for account-backed sessions.
- **FR-003**: Derive personal attendance exclusively from authenticated identity. Only dedicated manager correction may select another subject. Never provision or link employees.
- **FR-004**: Require an existing active `employee_profiles` row for every attendance subject and personal attendance read.
- **FR-005**: Apply current station 1.9 company, activity and direct branch scope. Fail closed when authorization cannot be resolved.
- **FR-006**: Independently verify tenant ownership, active branch and active parent activity. Check attendance enablement only through `isAttendanceEnabledFor(tenant/activity)` in `src/lib/attendance/enablement.ts` for branch selection, reads, writes and replay authorization. It returns `true` for all business types in 4.7. No attendance route or query may hard-code `businessType = 'salon'` or any business-type filter.
- **FR-007**: Require fresh `displayAttendanceQr` permission for issuance and configuration. Seed `owner`, `manager` and `hr_manager`. Preserve company and custom-role overrides and owner semantics.
- **FR-008**: Display access grants no employee-management, payroll or colleague attendance access.
- **FR-009**: Attendance works independently of POS profiles, warehouse assignments, cashier permissions and POS shifts.

### QR issuance and verification

- **FR-010**: An authorized operator can present branch name, branch code, current QR and remaining validity.
- **FR-011**: Automatically rotate aligned windows using exactly 30, 45 or 60 seconds, default 30. Support tenant defaults and authorized branch overrides. Changes apply to subsequent windows.
- **FR-012**: Authenticate version, exact purpose `attendance`, signing-key identity, tenant, branch, start, end and effective window length.
- **FR-013**: Use dedicated server-only attendance signing material.
- **FR-014**: Accept new personal QR actions only for authentic challenges matching the current tenant, confirmed branch and established branch window.
- **FR-015**: Apply `window_start <= server_now < window_end` without additional grace windows. Device time and local calendar boundaries cannot extend or reset a window.
- **FR-016**: Reject missing, malformed, unsupported, forged, expired, future or incorrectly scoped challenges without attendance mutation.
- **FR-017**: Exclude employee information, salaries, session credentials and signing material from QR payloads.
- **FR-018**: Reauthorize every issuance. Clear expired challenges even when refresh fails.
- **FR-019**: Support coordinated signing-key rotation, bounded previous-key verification and immediate compromised-key revocation.

### Attendance transitions

- **FR-020**: Require deliberate Clock In or Clock Out selection and branch confirmation. Repeated decoding must never toggle the action.
- **FR-021**: Successful Clock In creates one open interval and one immutable personal action consumption.
- **FR-022**: Permit at most one open interval per company and subject, including concurrent cross-branch submissions.
- **FR-023**: Clock Out closes only the expected open attendance belonging to the validated subject at the same branch.
- **FR-024**: Reject missing, closed, changed or mismatched target intervals and chronologically invalid transitions.
- **FR-025**: Permit multiple completed intervals on one local date.
- **FR-026**: Permit overnight and multi-day intervals without automatic closure, splitting, rounding or duration adjustment.
- **FR-027**: Record the effective instant, timezone, Gregorian local date, local time and UTC offset independently for each QR or manual endpoint. Resolve the authorized branch timezone with tenant fallback through existing `resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone })` in `src/lib/utils/date-format.ts`. Use the same resolution for every station 4.7 business-date calculation. Introduce no additional timezone resolver.
- **FR-028**: Preserve historical evidence through subsequent employee, timezone, grant and branch changes.

### Replay protection, concurrency and retries

- **FR-029**: Permit one successful transition per tenant, employee, branch and authoritative submission window across both sources, regardless of action, device, display, recorder, signing key or retry key.
- **FR-030**: Independent eligible employees may consume the same challenge.
- **FR-031**: Generate one distinct UUID idempotency key per deliberate action and retain it for identical retries.
- **FR-032**: Return an identical retained committed result after current identity, membership, eligibility and stored-resource authorization. Do not reapply original QR freshness or correction-date eligibility to committed results.
- **FR-033**: Refuse changed intent, resources or evidence under the same retained key. Never release another actor's result.
- **FR-034**: Commit interval change, endpoint consumption, applicable correction audit and successful retry result in one transaction. Roll back attendance effects on failure.
- **FR-035**: Preserve database-enforced duplicate protection independently of retry retention and key changes.
- **FR-036**: Preserve single-open and personal-window guarantees across replicas, concurrent devices and both submission sources.
- **FR-037**: Enforce separate atomic issuance, scan, settings-write and correction-write allowances by tenant and local actor. Return actionable retry timing. Fail closed when allowance cannot be established.

### Staff experience and privacy

- **FR-038**: Provide personal status, eligible branches, permitted actions and latest authorized successful action from either source. Under HR for every business type, show personal status to eligible employees and QR display/configuration to `displayAttendanceQr` holders within scope. Neither entry uses `salonOnly`.
- **FR-039**: Confirm action, branch and effective local timestamp. Identify recovered results separately from newly committed actions.
- **FR-040**: Translate loading, camera, decoder, invalid QR, expiry, branch, access, duplicate attendance, missing attendance, consumed window, throttling, offline, uncertain outcome, assistance, correction validation and service failure states.
- **FR-041**: Require online confirmation. Never queue attendance actions, backdate employee QR actions or indicate success before confirmation.
- **FR-042**: Request camera access only after explicit intent. Stop media tracks on completion, cancellation, navigation, unmount and visibility loss. Never record, upload or retain frames.
- **FR-043**: Active presentation exposes no employee identity, account controls, attendance history, unrelated notifications or management controls.
- **FR-044**: Support Arabic RTL and English LTR through existing translations, Latin digits, Gregorian dates and company date and clock preferences.
- **FR-045**: Verify every changed screen at 390, 820, 1024 and 1440 px in both directions. Prevent horizontal page scrolling. Provide touch targets of at least 44 px below 1024 px. Preserve table columns with internal scrolling.

### Tenant isolation, audit and lifecycle

- **FR-046**: Use authenticated tenant contexts and explicit tenant predicates. Validate every client-supplied resource against current ownership and scope.
- **FR-047**: Every new tenant table requires non-null `tenant_id`, ENABLE and FORCE RLS, and standard `tenant_isolation_policy` with USING and WITH CHECK for `app_user`. Introduce no RESTRICTIVE branch policy.
- **FR-048**: Use composite tenant-user, tenant-branch, tenant-recorder and tenant-attendance foreign keys for applicable references.
- **FR-049**: Register attendance tables and handlers in applicable tenant isolation and branch scope inventories. Preserve existing exemption boundaries.
- **FR-050**: Preserve attributable attendance evidence and atomic settings audits. Distinguish invalid signatures, replay, denied scope, throttling and signing failures through sanitized diagnostics.
- **FR-051**: Ordinary staff and display-only operators cannot edit, delete or backdate historical evidence. Preserve records after ordinary deactivation. Manager correction cannot alter an existing endpoint.
- **FR-052**: Authorized tenant deletion removes attendance records, consumptions, settings, counters, correction audits, applicable retries and dependent feature data in foreign-key-safe order while preserving other tenants.
- **FR-053**: Keep signing secrets and complete challenges out of URLs, logs, analytics, persistent browser storage, caches, error reports and stored retry responses.
- **FR-054**: Collect no coordinates or location permissions. Make no claim of physical-presence verification.

### Scanner and dependency requirements

- **FR-055**: Prefer native `BarcodeDetector` with QR support. Fall back to local `jsqr` when native detection is unsupported or fails operationally, including applicable iOS Safari environments.
- **FR-056**: Pin `jsqr` to exactly `1.4.0`. Verify the installed package and license against the published release. Record evidence under `New dependencies` in the PR.
- **FR-057**: Dynamically import `jsqr` only inside the active scanner fallback path. Exclude it from main, shared initial, scanner initial and unrelated route bundles. Require production build evidence.
- **FR-058**: On camera denial or unavailability, provide translated guidance, retry, personal status refresh, another supported camera-equipped device and explicit manager assistance. Forbid self-entered codes, pasted challenges, image uploads and employee-controlled alternatives.
- **FR-059**: A company-scoped permission holder can configure the tenant default. A branch-scoped permission holder can configure authorized branch overrides or restore inheritance. Audit actual changes atomically without duplicating unchanged-setting events.
- **FR-060**: Serve attendance API responses, including errors and replays, with `Cache-Control: private, no-store`.

### Manager correction

- **FR-061**: Provide a dedicated manager correction operation and scoped selection interface. Require fresh `manageEmployees` permission and current station 1.9 access to the selected active branch with attendance enabled under FR-006 for reads, writes and replay disclosure.
- **FR-062**: Require another existing active tenant user with an active employee profile, applicable active membership and current authorization to work at the selected branch. Reject self-correction and cross-tenant, unavailable or ambiguous targets.
- **FR-063**: Require explicit action, branch, employee and trimmed reason of 1–500 Unicode code points. Clock Out additionally requires the expected attendance ID. Reject unknown fields and caller-supplied source, recorder or tenant identity.
- **FR-064**: Capture authoritative database recording time after blocking locks. Accept an optional effective instant only when it is no later than recording time and belongs to the same Gregorian business date as recording time in the timezone resolved under FR-027. Require append-only chronological order. Reject every earlier business date, including requests delayed across midnight. Do not use a rolling 24-hour allowance.
- **FR-065**: Persist immutable endpoint attribution. QR actions use `source='qr'`, the employee as `recorded_by`, a null reason and identical recording and effective times. Manager actions use `source='manual'`, the authenticated manager as `recorded_by`, a mandatory reason and independently preserved recording time.
- **FR-066**: Await `logActivityTx` from `src/lib/utils/activity-log.ts` inside the correction transaction. Record tenant, recorder, employee, branch, interval, action, effective time, recording time and reason. Failed audit prevents commitment. Authorized replay produces no additional audit.
- **FR-067**: Apply the common subject lock, single-open rule, expected-interval closure, shared submission-window uniqueness, transactional idempotency and chronological protections. An active display or signed QR is unnecessary for correction.
- **FR-068**: Provide translated manager selection, reason, effective business timezone and date, confirmation, recovery and validation states. Return minimum scoped employee and interval information. Keep reasons and recorder identities out of personal attendance, QR presentation, generic diagnostics and stored retry responses.

## Key Entities

- **Company user** — existing tenant-local actor or attendance subject.
- **Employee profile** — existing employment eligibility.
- **Activity and branch** — existing parent activity and operational site of any business type.
- **Branch scope** — current company, activity or branch authorization.
- **Attendance record** — one open or completed interval with endpoint evidence.
- **Personal window consumption** — one immutable QR or manual action with independent attribution and shared submission-window protection.
- **Attendance QR settings** — tenant defaults, branch overrides and coordinated windows.
- **Attendance rate limit** — tenant-local actor and operation counter.
- **Attendance retry result** — station 1.10 reservation and successful response.
- **Activity log** — transactional evidence for settings and corrections.

## Success Criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | At least 95% of eligible participants complete each action within 10 seconds of presenting a valid QR to an authorized camera. Measure Clock In and Clock Out separately. |
| SC-002 | Thirty eligible employees scanning one current branch QR on a shared network each record exactly one intended action. |
| SC-003 | At least 100 repeated and concurrent submission trials produce zero duplicate transitions, double-open intervals or unintended opposite actions. |
| SC-004 | All tested forged, expired, future, foreign-company, unauthorized and ineligible submissions produce zero attendance changes. |
| SC-005 | All tested authorized identical retries of retained committed operations recover the original result without another transition. |
| SC-006 | Twenty consecutive automatic rotations at each supported duration produce no accepted expired challenge or overlapping branch window. |
| SC-007 | All tested branch overrides, tenant fallbacks, differing branch and tenant dates, midnight boundaries, timezone changes, daylight-saving transitions and incorrect device clocks preserve expected endpoint evidence for both sources. |
| SC-008 | Two-tenant PGlite tests including a retail tenant produce zero unauthorized reads, writes, references, replays or deletions. |
| SC-009 | Every changed screen passes all eight viewport and language-direction combinations with translated states. |
| SC-010 | Complete authorized deletion removes target attendance data with normal triggers enabled and preserves the surviving tenant. |
| SC-011 | Attendance produces zero changes to cashier shifts, sales, refunds, cash balances, commissions, payroll or leave balances. |
| SC-012 | Every tested rejection and interrupted submission provides a recoverable outcome without false success. |
| SC-013 | Production builds contain zero `jsqr` modules in main or initial route bundles. Native successful scanning loads zero fallback chunks. Unsupported-native scanning loads the deferred decoder and succeeds. |
| SC-014 | Camera denial, unavailability and decoder failure produce translated recovery in both languages, zero automatic attendance submissions and zero employee manual-code paths. Denial and unavailability explicitly direct staff to their manager. |
| SC-015 | All six directed changes among 30, 45 and 60 seconds preserve active windows. Unauthorized settings changes and invalid durations produce zero configuration mutations. |
| SC-016 | Every successful manual action creates exactly one correctly attributed endpoint and one matching activity-log entry. Failed audits leave zero committed correction effects. |
| SC-017 | Unauthorized recorders, ineligible subjects, self-corrections, invalid reasons, future instants, earlier business dates and chronology violations produce zero attendance or correction-audit mutations. Verify the bound for both branch override and tenant fallback, including a lock wait across midnight. |
| SC-018 | At least 50 additional mixed-source and competing-manager concurrency trials produce zero duplicate endpoints, double-open intervals, stale closures, duplicate audits or rewritten evidence. |
| SC-019 | Both manager actions succeed without a camera or active QR display. All four source combinations preserve independent endpoint evidence and produce correct personal status without exposing correction reasons or recorder identities. |

## Operational Assumptions

- Employees normally use authenticated, online, camera-equipped devices.
- Branch displays are attended and authenticated.
- Different eligible employees share a current challenge.
- The opposite action at the same branch requires a later unconsumed submission window.
- A manager can assist employees whose cameras are unavailable.
- No existing employee attendance ledger requires migration or backfill.
- A valid QR can be shared remotely within its validity window. Station 4.7 cannot establish physical presence.

## Product Boundaries

### Included

- Authenticated personal QR Clock In and Clock Out.
- Rotating attended branch QR display.
- Tenant rotation defaults and branch overrides.
- Personal status and latest authorized action.
- Signed-window verification, isolation, concurrency protection, throttling and safe retries.
- Arabic and English responsive interfaces.
- Camera recovery and scan-only decoder fallback.
- Approved manager-recorded missing attendance with mandatory reason, current-business-day effective time and transactional audit.
- Attendance evidence and tenant lifecycle integration.

### Excluded

- Corrections effective before the current business day.
- Editing, deleting, replacing or reopening historical attendance endpoints.
- Bulk adjustments and manager self-correction.
- Geolocation, geofencing, schedules, lateness and early departure.
- Leave, overtime and approval workflows.
- Payroll calculations and deductions.
- Cashier shift management and POS assignments.
- Employee-entered attendance codes, pasted challenges and uploaded images.
- Workforce reports, exports and employee ranking.
- Biometrics, device fingerprinting and unattended kiosks.
- Offline attendance.
- Guaranteed prevention of live remote QR sharing.

## Handoff

**4.8/4.9 follow-up — attendance reports and payroll**

Evaluate corrections affecting earlier business days under the later attendance reporting and payroll requirements. Define authorization, audit, reporting adjustments and payroll-period treatment before enabling historical corrections.

Station 4.7 provides preserved identity, branch, chronological instants, source attribution, recording instants and immutable calendar evidence. It grants no historical correction authority.

Subsequent payroll implementation retains its own roadmap scope and approval requirements.

## Constitution Check

Apply POSPAY_NEW 1.1.1 Principles I–VII.

- Require two-tenant PGlite persistence coverage.
- Permit disposable local PostgreSQL only for genuine concurrency races.
- Apply `0170` with PM-assigned numbering, contiguous journal, increasing `when`, applicable snapshot and clean schema generation.
- Follow ui-sdk and installed Next.js documentation before implementation.
- Require targeted Jest execution and the complete constitutional gates.
- Follow HEAVY independent review requirements.
- Preserve owner authority over production, signing configuration and deployment.
- Reuse the existing timezone resolver without modifying its shared behavior.

