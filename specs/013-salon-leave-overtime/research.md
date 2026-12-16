# Research: Salon 4.9 — Leave and Overtime

**2026-12-16** · [Binding decisions](spec.md#decisions) · Merged 4.7 and 4.8 baseline

## 1. Eligibility and approval

`src/lib/attendance/enablement.ts` currently enables all activities. Use `isAttendanceEnabledFor` at company and verified activity scope. In `access.ts`, `resolveActor` checks active tenant and local identity, and `eligibleEmployee` checks the profile too. In `history.ts`, `eligibleBranches` intersects active, enabled branch scope. Neither the draft journey's salon label nor 4.13 document eligibility limits this feature.

The 2026-12-16 owner card routes transferred pending leave to the current branch. `src/lib/branches/scope.ts` and `eligibleBranches` resolve live company, activity and branch grants. `employee_profiles` has no single assignment field. Keep [decision authority](contracts/leave.md#pending-requests-after-transfer) separate from the immutable branch on attendance evidence.

`src/lib/auth/require-fresh-permission.ts` already checks past corrections in a single snapshot. Extend the same reader for `approveLeaveOvertime` in T015a by selecting the personal source per permission at lines 386–404 and 530–536. 4.8 T018a is resource access and replay. Preserve the actual owner invariant, custom/base precedence, explicit denial over personal grants, active identity and module closure. A missing role grant is distinct from a denial. Use separate personal rows following `attendance/past-grants.ts` and `attendance/policy.ts`. The owner may grant a role or person who is not a branch manager. Approval never supplies branch scope or HR balance administration.

## 2. Company types and quantities

A company defines the catalogue. Each employee/type/calendar year has one HR-entered opening inclusive of carryover across all branches. Every type needs a balance, including unpaid types. Missing and zero remain distinguishable. Record adjustments and exact reversals as signed movements. No automatic grants, rollover job, negative balance, borrowing or pending debit. Approvers see scoped quantities without other branches' history. Apply [company HR authority and retirement](contracts/allowances.md), including independent `manageLeaveBalances` delegation and plain case-sensitive name uniqueness after trimming. The 2026-12-16 owner card keeps prior-year cancellation credits in the original allowance. Entered carryover is an HR input, never recalculated from later reversals.

## 3. Counting and roster dependencies

**Decision** — Persist one date claim per inclusive branch-local date, with optional occurrence. Snapshot binding separately from attendance. Use the shared resolver from `src/lib/utils/date-format.ts` for the current cut-off. Keep 012 working dates on matched shifts. `src/lib/attendance/roster.ts` publishes, replaces and cancels through `writeRoster`. Bind to `attendanceOccurrences` by `workingDate` and use preserved `endDate`, offsets and instants. `attendance_occurrences_day` allows one active occurrence per tenant/user/working date. Neither a shift nor a mutable template is needed for a day off.

**Reason** — Days off count even without an occurrence. Date claims enforce exclusivity across types and branches. Rebind pending dates on approval including new shifts or days off. Refuse a roster change only for work at another branch. An approved day must not silently switch branches or gain an uncovered shift. The seven-date submission limit is a calendar rule independent of elapsed hours and of the correction policy.

**Alternative rejected** — Joining only scheduled days loses holiday units. Dividing seconds by 86400 fails at daylight-saving transitions. A shift-only unique index cannot protect days off.

## 4. Concurrency and payroll

**Decision** — Use [atomic transition order](data-model.md#atomic-transition-order). `period-protection.ts` uses a shared transaction advisory barrier for attendance and an exclusive barrier for payroll. Take `lockAttendancePeriods` in a separate statement before users, read attendance under the subject lock and take relevant 4.9 locks. Check `employeePeriodsProtected` after waits against all affected dates except pending withdrawal and rejection, which still take the barrier. Use ordered advisory keys for immutable and missing rows. No new privileges on existing or global tables.

**Reason** — Approvers in different branches can spend the same allowance. Separate request locks do not serialise them. Current `payroll_runs` may progress from draft to completed in `src/app/api/payroll-runs/[id]/process/route.ts`. `salary_slips` uses `submitted` and nullable `paid_at`. `src/lib/attendance/period-protection.ts:33–37` protects the entire tenant month even for filtered runs because current department and employment filters can change. Keep that rule for 4.8. Under [Q3 and Q4](spec.md#decisions) protect only employees with slips linked to processing or completed runs for the month in 4.9 and apply no cancellation lookback. No additional period status or action.

**Alternative rejected** — A preflight payroll check, browser balance arithmetic or deducting pending requests. A failed audit must also undo any notice. Use `src/lib/idempotency/server.ts` and `src/lib/utils/activity-log.ts` within the same transaction.

## 5. Delivery to the account inbox

**Decision** — Use a tenant event claim and narrow publication trigger following `drizzle/0165_salon_staff_documents.sql`. Render generic recipient-localised copy via `src/app/api/account/notifications/route.ts`. Keep decisions in personal history for local-only users.

**Reason** — `account_notifications` has an account ID and no tenant column. Migration 0138 restricts direct app writes. `src/lib/staff-documents/notification-copy.ts` demonstrates locale-aware rendering. Account inbox items can be dismissed. Retaining a claim prevents duplicate publication after dismissal. A claim ties cleanup to a verified owner.

**Alternative rejected** — Granting platform access, calling the generic POST with employee details, matching by message, or assuming a trigger runs during account deletion's replica sweep. Require explicit ordered removal in both paths.

## 6. Extra time and corrections

**Decision** — `readAttendanceFacts` in `src/lib/attendance/results.ts` uses `resultHistory` and `projectResults`. Only `complete` with a real occurrence qualifies. Use integer microseconds from `workedUs` minus `scheduledUs`, clamp then floor once. `gapsUs` is already excluded from work. Even a closed `without_shift` visit goes to review only. Persist only full approval, positive partial approval with a mandatory reason or rejection with a reason. Compare source revisions on writes and reads. Reuse the projection through `readAttendanceFactsBatch` for queues. The 4.8 past-correction path records time evidence. It does not by itself create a shift. Keep Q5 informational until an authorised 4.8 roster publication adds a past shift. Recompute eligibility and the digest. `SHIFT_STARTED` still guards replacement and cancellation.

**Reason** — The [011 model](../011-salon-qr-attendance/data-model.md) distinguishes `occurred_at` and `recorded_at`. One interval can have QR and manual ends. 012 also supplies complete gap adjustments. Its projection avoids double counting. Minutes alone cannot identify equivalent evidence after correction. Coverage and its cancellation must both change decision validity. Only approved and cancelled leave events enter the v1 digest. Pending claims block eligibility separately. Preserve decision history via reasoned successors in open periods only.

**Alternative rejected** — Counting time after the scheduled finish, independently flooring each visit, subtracting lateness twice, or caching an approval by date alone. No scheduler is needed to generate proposals.

## 7. Payroll handoff

**Decision** — A single read model serves review and future 4.12. Keep a nullable occurrence for leave-only days, distinct unmatched evidence and a replaceable result version. Use scoped tombstones for cancelled sources. `src/lib/attendance/limits.ts` supplies `MAX_ROSTER_DAYS` (366), `exceedsRosterDays` and `MAX_ATTENDANCE_PAGE_SIZE` (50). `MAX_ROSTER_EMPLOYEES` (100) and `MAX_ROSTER_ASSIGNMENTS` (1,000) are roster batch limits. None changes the seven-day leave window.

`src/lib/attendance/results.ts:135` rejects an inactive subject and `history.ts:184–189` joins active identities, branches and present subject scope. Neither is a historical authorisation rule. Use a separate `readHistoricalAttendanceFacts` path under current caller authority to preserve pre-termination work, A history after transfer to B and closed branches. A signed `asOf` fixes the projection clock only. Read scoped leave and decisions together in one statement, detect changed snapshots and promise stability only for unchanged finished dates.

**Reason** — `src/lib/db/schema.ts` has salary slip period dates, `total_working_days` and `payment_days`. `src/lib/payroll/compute-salary-slip.ts` already consumes payroll inputs. They do not define attendance policy or justify converting new facts to payment days here.

**Alternative rejected** — Updating salary slips, introducing a payroll export ledger or deriving an absence while leave is pending. The only processing UI addition is a read-only monthly pending warning explaining the 4.12 pay boundary.

## 8. Integration constraints

The provisional migration is `drizzle/0175_salon_leave_overtime.sql`, journal `idx: 175`. Verified [0174 on main](https://github.com/lolotam/POSPAY_NEW/blob/main/drizzle/meta/0174_snapshot.json#L2) has `id` `87f59c5a-c380-45d7-9f2b-2b1333e02159`. Use it as `0175_snapshot.json` `prevId`. At merge-time rebase renumber to the next free slot as for 0174 and refresh the parent from the immediate predecessor. Never create filler migrations. Every CHECK and enum belongs in `src/lib/db/schema.ts` and SQL. Require no changes from `npm run db:generate` and run every application write and lock path under `SET ROLE app_user`.

Verified [`main` presentation.ts lines 3–6](https://github.com/lolotam/POSPAY_NEW/blob/main/src/components/attendance/presentation.ts#L3-L6) on 2026-12-16, blob `4a99f54a2102db931bad9e6d9e258d848ac9a0c1`. It exports `touchTarget` with `min-h-[44px] min-w-[44px]` and `button` uses it. This task checkout still has `min-h-11 min-w-11`, only 38.5px at the 14px root. Verify the integrated export in foundation, assert both classes and measure actual controls at all four widths in both directions.
