# Feature Specification: Salon 4.7 — QR Attendance

**Feature Branch**: `feat/salon-4-7`  
**Created**: 2026-12-13  
**Status**: Clarified, design reconciled, awaiting implementation  
**Station**: 4.7 — Salon QR attendance  
**Migration**: M-47 (number assigned by PM)  
**Review tier**: HEAVY  
**Constitution**: POSPAY_NEW 1.1.1

## Objective

Staff clock in and out by scanning a rotating, signed QR challenge displayed at an authorized salon branch.

The system records attributable attendance intervals using authoritative server time, enforces current company and branch authorization, prevents duplicate transitions and supports recovery from interrupted submissions.

## Dependencies

- Station 1.7 activities and branches, merged in PR #106 (1.7), migration `0142`.
- Station 1.9 branch scope and application enforcement.
- Station 1.10 request idempotency.
- Existing tenant authentication, employee profiles, company permissions, translations and formatting facilities.

## Clarifications

### Session 2026-12-13 — owner decisions

| Decision | Binding answer |
|---|---|
| Attendance eligibility | An active tenant user with an active `employee_profile` is required. Account-backed users also require active company membership. |
| Display authorization | Introduce `displayAttendanceQr`, restricted to authorized branches under station 1.9. |
| Permission management | Supply role defaults and existing per-company and custom-role override support. |
| Rotation duration | Exactly 30, 45 or 60 seconds. Default 30 seconds. |
| Rotation administration | Holders of `displayAttendanceQr` may configure rotation within their authorized scope. |
| Configuration storage | Tenant default with inexpensive branch overrides where feasible. |
| Existing windows | An issued token carries its effective duration. A settings change must preserve the active window until expiry. |

### Session 2026-12-13 — PM decisions

- Review tier is HEAVY.
- Approve `jsqr@1.4.0` as an exact pinned dependency, subject to package and license verification.
- Record the dependency and license evidence in the PR body under `New dependencies`.
- Prefer native `BarcodeDetector` with QR support.
- Dynamically import `jsqr` exclusively from the active scanner fallback path, including unsupported iOS Safari environments.
- Keep the decoder outside the main bundle and initial route bundles. Require a production bundle check.
- Provide translated recovery instructions for camera denial and camera unavailability.

### Session 2026-12-13 — technical resolutions

- Support branch overrides in the same settings table used for issued-window coordination.
- Company-scoped permission holders may change tenant defaults. Scoped permission holders may change their eligible branch overrides.
- Use PostgreSQL time, durable personal consumption and serialized attendance transitions.
- Use tenant-owned attendance rate counters because migration `0138` removes application-role writes to the shared platform limiter table.
- Forbid manual code entry. No approved manual representation currently preserves the signed challenge's sharing and replay characteristics. Camera recovery must retain the original scanning requirement.

## User Scenarios & Testing

### User Story 1 — Clock in at the salon branch (Priority: P1)

An eligible employee signs in, opens attendance, confirms an authorized branch, chooses Clock In and scans the displayed QR.

The employee sees the confirmed branch and recorded local date and time.

**Why this priority**: Establishing reliable attendance is the primary purpose of this station.

**Independent Test**: Seed an eligible employee, active salon branch and current issued QR window. Complete Clock In without a POS profile, cashier shift, sale or payroll operation. Verify one open interval and one consumption.

**Acceptance Scenarios**

1. Given eligible staff without an open interval, when they scan a current authorized QR, exactly one interval opens at the authoritative instant.
2. Given two eligible employees, when both scan the same QR, each receives an independent attendance record.
3. Given an activity grant, branches belonging to that active salon activity are eligible.
4. Given an existing open attendance, a second Clock In is rejected without changing the original record.
5. Given no cashier assignment or POS shift, attendance succeeds when attendance eligibility is satisfied.
6. Given native QR detection support, scanning completes without loading `jsqr`.
7. Given unavailable or unsupported native detection and an available camera, the scanner loads the local `jsqr` fallback.
8. Given denied or unavailable camera access, translated recovery instructions appear and no attendance operation is submitted.

### User Story 2 — Clock out and verify completed attendance (Priority: P1)

An employee chooses Clock Out and scans a current QR at the same branch.

The system closes the expected interval once and preserves its original start evidence.

**Why this priority**: Later attendance and payroll stations require reliable start and end pairs.

**Independent Test**: Seed an open interval and a valid later-window QR at its branch. Complete Clock Out without exercising Clock In.

**Acceptance Scenarios**

1. A valid later-window scan closes the expected open interval exactly once.
2. Clock Out without an open interval creates no record.
3. An authorized QR from a different branch leaves the original interval open.
4. An interval crossing local midnight closes with chronological instants and independent local-date evidence.
5. A later Clock In on the same local date creates a separate interval.
6. An old Clock Out request cannot close a newer interval.

### User Story 3 — Display and configure the rotating branch QR (Priority: P1)

An authorized operator selects an eligible branch and starts an attended QR presentation.

The display shows branch identity, challenge and remaining validity. Configuration remains outside active presentation.

**Why this priority**: Staff require a current branch challenge without individual management intervention.

**Independent Test**: Use an authorized operator without an employee profile. Observe automatic issuance, configuration changes and expiry using controlled time without attendance records.

**Acceptance Scenarios**

1. Only active, authorized salon branches are offered.
2. The expired challenge disappears before its replacement is presented.
3. Changing branches immediately clears the previous QR and discards stale responses.
4. Revoked permission, invalid membership, inactive branch or expired session stops subsequent issuance.
5. Network or signing failure cannot extend challenge validity.
6. Only numeric values 30, 45 and 60 are accepted.
7. A scoped operator may configure an authorized branch but cannot change the tenant default.
8. Existing issued windows remain valid after configuration changes.
9. Concurrent displays receive the same branch window.
10. Presentation reveals no employee information or unrelated management controls.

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
6. A revoked membership, profile or branch grant prevents replay disclosure.
7. A changed action, QR, branch or expected interval using a retained key is refused.
8. A failed mutation leaves no personal consumption, completed retry result or partial attendance change.

### User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2)

An employee checks their current status and latest authorized attendance action.

**Why this priority**: Staff need an authoritative personal status after returning to the application.

**Independent Test**: Seed records for multiple employees, branches and tenants. Compare each visible result with the authenticated employee's current authorization.

**Acceptance Scenarios**

1. Accessible open attendance returns its branch and recorded start evidence.
2. Closed attendance returns Clocked Out and the latest authorized action.
3. An inaccessible open attendance produces an assistance-required state without disclosing inaccessible details.
4. Another employee's identifier cannot be used to read or change attendance.
5. A resolved empty scope returns no branch data or permitted attendance actions.
6. An unresolved scope fails closed.
7. Historical local evidence survives timezone and presentation preference changes.

## Edge Cases

| Case | Required outcome |
|---|---|
| Malformed or unrelated QR | Reject without navigation or mutation. |
| Altered signature, purpose, company, branch or window | Reject without trusting altered claims. |
| Previous or future window | Require a fresh scan. |
| Exact expiry | Start inclusive, end exclusive. |
| Incorrect device clock | Use authoritative database time. |
| Incorrect display clock | Countdown cannot extend the issued window. |
| Inconsistent authoritative time | Fail closed. |
| Same person scanning repeatedly | One successful transition per company, user, branch and window. |
| Multiple eligible people | Independent personal consumptions. |
| Concurrent displays | Share the established branch window. |
| Expired screenshot | Reject. |
| Live screenshot shared remotely | Another eligible user may succeed within the active window. Document the limitation. |
| Settings change during a window | Preserve the issued window and apply the configuration to the next window. |
| Retry after expiry | Recover an authorized committed result only. |
| Missing retry key | Enforce all current transition and consumption constraints. |
| Cross-branch Clock In race | At most one open interval. |
| Stale Clock Out | Never close a replacement interval. |
| QR differs from confirmed branch | Refuse without silently changing branch. |
| Inactive branch or activity | Stop new operations there and preserve history. |
| Revoked identity or scope | Deny affected operations and result disclosure. |
| Camera denied | Localized permission-restoration guidance, retry and status refresh. |
| Camera unavailable | Localized device/browser guidance, retry and another supported camera-equipped device. |
| Native decoder unsupported | Use scan-only dynamic `jsqr` fallback. |
| Decoder initialization failure | Offer localized recovery without attendance submission. |
| Manual entry or image upload | Unavailable. |
| Offline before submission | Do not submit or queue. |
| Lost response | Show uncertain outcome until confirmed. |
| Forgotten Clock Out | Preserve the open record. |
| Timezone changes | Preserve recorded endpoint evidence. |
| Missing signing configuration | Fail closed for new issuance and transitions. |

## Requirements

### Eligibility, identity and branch scope

- **FR-001**: Support active salon branches of active salon activities, including mixed-business tenants.
- **FR-002**: Require an authenticated company session, existing active local user and active membership for account-backed sessions.
- **FR-003**: Derive the attendance subject exclusively from the authenticated identity. Never provision, link or substitute an employee during attendance.
- **FR-004**: Require an existing active `employee_profiles` row for personal attendance and clock operations.
- **FR-005**: Apply current station 1.9 company, activity and direct branch scope. Fail closed when authorization cannot be resolved.
- **FR-006**: Independently verify tenant ownership, active branch, active parent activity and salon business type.
- **FR-007**: Require fresh `displayAttendanceQr` permission for issuance and configuration. Seed `owner`, `manager` and `hr_manager`. Preserve existing company and custom-role overrides and owner semantics.
- **FR-008**: Display access grants no employee-management, payroll or colleague attendance access.
- **FR-009**: Attendance works independently of POS profiles, warehouse assignments, cashier permissions and POS shifts.

### QR issuance and verification

- **FR-010**: An authorized operator can present branch name, branch code, current QR and remaining validity.
- **FR-011**: Automatically rotate aligned windows using exactly 30, 45 or 60 seconds, default 30. Support tenant defaults and authorized branch overrides. Changes apply to subsequent windows.
- **FR-012**: Authenticate version, purpose, signing-key identity, tenant, branch, start, end and effective window length.
- **FR-013**: Use dedicated server-only attendance signing material.
- **FR-014**: Accept new actions only for authentic challenges matching the current tenant, confirmed branch and established branch window.
- **FR-015**: Apply `window_start <= server_now < window_end` without additional grace windows. Device time has no authority.
- **FR-016**: Reject missing, malformed, unsupported, forged, expired, future or incorrectly scoped challenges without attendance mutation.
- **FR-017**: Exclude employee information, salaries, session credentials and signing material from QR payloads.
- **FR-018**: Reauthorize every issuance. Clear expired challenges even when refresh fails.
- **FR-019**: Support coordinated signing-key rotation, bounded previous-key verification and immediate compromised-key revocation.

### Attendance transitions

- **FR-020**: Require deliberate Clock In or Clock Out selection and branch confirmation. Repeated decoding must never toggle the action.
- **FR-021**: Successful Clock In creates one open interval and one personal consumption.
- **FR-022**: Permit at most one open interval per company and user, including concurrent cross-branch submissions.
- **FR-023**: Clock Out closes only the expected open attendance of the authenticated person at the same branch.
- **FR-024**: Reject missing, closed, changed or mismatched target intervals and negative chronology.
- **FR-025**: Permit multiple completed intervals on one local date.
- **FR-026**: Permit overnight and multi-day intervals without automatic closure, splitting, rounding or duration adjustment.
- **FR-027**: Record authoritative instants, timezone, Gregorian local date, local time and UTC offset independently for each endpoint. Resolve valid branch timezone, tenant timezone, then `Asia/Kuwait`.
- **FR-028**: Preserve historical evidence through subsequent employee, timezone, grant and branch changes.

### Replay protection, concurrency and retries

- **FR-029**: Permit one successful transition per tenant, employee, branch and window regardless of action, device, display, signing key or retry key.
- **FR-030**: Independent eligible employees may consume the same challenge.
- **FR-031**: Generate one distinct UUID idempotency key per deliberate action and retain it for identical retries.
- **FR-032**: An identical committed retry returns the original response while retained, after current identity, membership, eligibility and stored-resource authorization. Original QR freshness is unnecessary for this replay.
- **FR-033**: Refuse changed intent, resources or QR evidence under the same retained key. Never release another actor's result.
- **FR-034**: Commit the attendance interval change, personal consumption and applicable successful retry result in one transaction. Roll back all attendance effects on failure.
- **FR-035**: Preserve database-enforced duplicate protection without a key, with another key or after retry retention expires.
- **FR-036**: Preserve single-open and personal-window guarantees across application replicas and concurrent devices.
- **FR-037**: Enforce separate atomic issuance, scan and settings-write allowances by tenant and local actor. Return actionable retry timing. Fail closed when allowance cannot be established.

### Staff experience and privacy

- **FR-038**: Provide personal status, eligible branches, permitted actions and the latest authorized successful action.
- **FR-039**: Confirm the action, branch and recorded local timestamp. Identify recovered results separately from newly committed actions.
- **FR-040**: Translate loading, camera denial, camera unavailable, decoder failure, invalid QR, expired QR, unavailable branch, access denial, duplicate attendance, missing attendance, branch mismatch, consumed window, throttling, offline, uncertain outcome, assistance and service failure states.
- **FR-041**: Require online confirmation. Never queue scans, backdate actions or indicate success before confirmation.
- **FR-042**: Request camera access only after explicit intent. Stop all media tracks on completion, cancellation, navigation, unmount and visibility loss. Never record, upload or retain frames.
- **FR-043**: Active presentation exposes no employee identity, account controls, attendance history, unrelated notifications or management controls.
- **FR-044**: Support Arabic RTL and English LTR through existing translations, Latin digits, Gregorian dates and company date and clock preferences.
- **FR-045**: Verify all changed screens at 390, 820, 1024 and 1440 px in both directions. Prevent horizontal page scrolling. Provide touch targets of at least 44 px below 1024 px. Preserve table columns with internal horizontal scrolling where applicable.

### Tenant isolation, audit and lifecycle

- **FR-046**: Use authenticated tenant contexts and explicit tenant predicates for attendance operations. Validate every client-supplied resource against current ownership and scope.
- **FR-047**: Every new tenant table requires non-null `tenant_id`, ENABLE and FORCE RLS, and standard `tenant_isolation_policy` with USING and WITH CHECK for `app_user`. Introduce no RESTRICTIVE branch policy.
- **FR-048**: Use composite tenant-user, tenant-branch and tenant-attendance foreign keys for all applicable references.
- **FR-049**: Register attendance tables and handlers in the applicable tenant isolation and branch scope inventories. Preserve existing exemption boundaries.
- **FR-050**: Preserve attributable attendance evidence and atomic settings audits. Distinguish invalid signatures, replay, denied scope, throttling and signing failures through sanitized diagnostics.
- **FR-051**: Ordinary staff and display operators cannot edit, delete or backdate historical evidence. Preserve records after ordinary deactivation.
- **FR-052**: Authorized tenant deletion removes attendance records, consumption, settings, counters, applicable retries and dependent feature data in foreign-key-safe order while preserving other tenants.
- **FR-053**: Keep signing secrets and complete challenges out of URLs, logs, analytics, persistent browser storage, caches, error reports and stored retry responses.
- **FR-054**: Collect no coordinates or location permissions. Make no claim of physical-presence verification.

### Scanner and dependency requirements

- **FR-055**: Prefer native `BarcodeDetector` when QR support is available. Fall back to local `jsqr` when native detection is unsupported or cannot initialize or operate reliably, including applicable iOS Safari environments.
- **FR-056**: Pin `jsqr` to exactly `1.4.0`. Verify the installed package and license against the published release. Record the evidence under `New dependencies` in the PR.
- **FR-057**: Dynamically import `jsqr` only inside the active scanner fallback path. Exclude it from main, shared initial, scanner initial and unrelated route bundles. Require production build evidence.
- **FR-058**: On camera denial or unavailability, provide translated guidance, retry, personal status refresh and another supported camera-equipped device as recovery options. Forbid manual entry, pasted challenges, image uploads and alternative attendance submission paths.
- **FR-059**: A permission holder with company scope can configure the tenant default. A permission holder with branch scope can configure authorized branch overrides or restore inheritance. Record actual changes atomically without duplicating unchanged-setting audit events.
- **FR-060**: Serve attendance API responses, including errors and replays, with `Cache-Control: private, no-store`.

## Key Entities

- **Company user** — existing tenant-local attendance identity.
- **Employee profile** — existing employment eligibility record.
- **Activity and branch** — existing salon activity and operational site.
- **Branch scope** — current authenticated company, activity or branch authorization.
- **Attendance record** — one open or completed interval with immutable endpoint evidence.
- **Personal window consumption** — durable successful action and replay-prevention evidence.
- **Attendance QR settings** — tenant defaults, branch overrides and established branch windows.
- **Attendance rate limit** — tenant-local actor and operation counter.
- **Attendance retry result** — station 1.10 reservation and successful response.
- **Settings audit** — existing activity-log evidence for configuration changes.

## Success Criteria

| ID | Measurable outcome |
|---|---|
| SC-001 | At least 95% of eligible participants complete each action within 10 seconds of presenting a valid QR to an authorized camera. Measure Clock In and Clock Out separately. |
| SC-002 | Thirty eligible employees scanning one current branch QR on a shared network each record exactly one intended action. |
| SC-003 | At least 100 repeated and concurrent submission trials produce zero duplicate transitions, double-open intervals or unintended opposite actions. |
| SC-004 | All tested forged, expired, future, foreign-company, unauthorized and ineligible submissions produce zero attendance changes. |
| SC-005 | All tested authorized identical retries of retained committed operations recover the original result without another transition. |
| SC-006 | Twenty consecutive automatic rotations at each supported duration produce no accepted expired challenge or overlapping branch window. |
| SC-007 | Every tested midnight boundary, timezone change, daylight-saving transition and incorrect device clock preserves expected endpoint evidence. |
| SC-008 | Two-tenant persistence tests produce zero unauthorized reads, writes, references, replays or deletions. |
| SC-009 | Every changed screen passes all eight viewport and language-direction combinations with translated states. |
| SC-010 | The complete authorized deletion flow removes target attendance data with normal triggers enabled and preserves the surviving tenant. |
| SC-011 | Attendance produces zero changes to cashier shifts, sales, refunds, cash balances, commissions, payroll or leave balances. |
| SC-012 | Every tested rejection and interrupted submission provides a recoverable outcome without false success. |
| SC-013 | The production build contains zero `jsqr` modules in main or initial route bundles. Native successful scanning loads zero fallback chunks. Unsupported-native scanning loads the deferred decoder and succeeds. |
| SC-014 | Camera denial, unavailability and decoder failure produce translated recovery in both languages, zero attendance submissions and zero manual-entry paths. |
| SC-015 | All six directed changes among 30, 45 and 60 seconds preserve active windows. Unauthorized settings changes and invalid durations produce zero configuration mutations. |

## Operational Assumptions

- Employees use authenticated, online, camera-equipped devices.
- Branch displays are attended and authenticated.
- Different eligible employees share a current challenge.
- The opposite action at the same branch requires a later unconsumed window.
- A forgotten Clock Out, revoked scope or inactive branch can require operational assistance.
- No existing employee attendance ledger needs migration or backfill.
- A valid QR can be shared remotely within its validity window. Station 4.7 cannot establish physical presence.

## Product Boundaries

### Included

- Authenticated personal Clock In and Clock Out.
- Rotating attended branch QR display.
- Tenant rotation defaults and branch overrides.
- Personal status and latest authorized action.
- Signed-window verification, isolation, concurrency protection, throttling and safe retries.
- Arabic and English responsive interfaces.
- Camera recovery and scan-only decoder fallback.
- Attendance evidence and tenant lifecycle integration.

### Excluded

- Station 4.8 geolocation, geofencing, schedules, lateness and early departure.
- Station 4.9 leave, overtime and approvals.
- Station 4.12 payroll calculations and deductions.
- Cashier shift management and POS assignments.
- Manual attendance, code entry, pasted challenges, uploaded images, corrections, backdating and manager overrides.
- Workforce reports, exports and employee ranking.
- Biometrics, device fingerprinting and unattended kiosks.
- Offline attendance.
- Guaranteed prevention of live remote QR sharing.

## Handoff

Station 4.8 receives preserved identity, branch, chronological instants and local calendar evidence.

Station 4.9 may consume completed intervals under its own authorization and rules.

Station 4.12 owns attendance-to-payroll conversion. Original QR attendance evidence remains unchanged.

## Constitution Check

Apply POSPAY_NEW 1.1.1 Principles I–VII.

- Require two-tenant PGlite persistence coverage.
- Permit disposable local PostgreSQL only for genuine concurrency races.
- Apply M-47 with PM-assigned numbering, contiguous journal, increasing `when`, applicable snapshot and clean schema generation.
- Follow ui-sdk and installed Next.js documentation before implementation.
- Require targeted Jest execution and the complete constitutional gates.
- Follow HEAVY independent review requirements.
- Preserve owner authority over production, signing configuration and deployment.

