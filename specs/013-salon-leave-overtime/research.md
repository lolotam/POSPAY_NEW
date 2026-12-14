# Research: Salon 4.9 — Leave and Overtime

**2026-12-14** · Phase 0 · [Owner decisions](spec.md#clarifications) Q1–Q8 and [4.8 Q8](../012-salon-location-shifts-lateness/spec.md#clarifications).

## 1. Eligibility and approval

**Decision** — Qualify each active salon activity and branch, including in mixed companies. Follow 012 employee eligibility and use one new `approveLeaveOvertime` role permission in HR. Require separate company-scope HR authority for types and balances. Reuse `src/lib/auth/roles.ts`, `require-fresh-permission.ts`, `src/lib/branches/scope.ts` and the existing built-in and custom role editors.

**Reason** — `manageEmployees` includes managers by default. The owner chose owner and HR as initial approvers. A company-wide grant does not waive self-decision checks. The 4.13 guard in `src/lib/staff-documents/access.ts` checks the company business type and allows users without profiles. Here the branch join and active profile are required.

**Alternative rejected** — Reusing `approveAdvances`, staff file access, the cached menu or a tenant salon label. None proves the required authority. The profile status `on_leave` has no dates or approver.

## 2. Company types and quantities

**Decision** — No seeds. Model paid and limited as independent flags. Preserve the applied type and use one immutable opening per local employee/type/year plus signed movements. Store integers, including explicit zero. Include carryover in the amount entered by HR.

**Reason** — A balance follows an employee across branches. A single mutable remainder would obscure cancellation and adjustments. A missing row differs from an unlimited category. Reasons belong in private evidence. Approvers see relevant quantities without other branches' history.

**Alternative rejected** — Annual/sick/unpaid enums, automatic anniversary accrual, a carryover job, negative balances, branch pots and a credit on pending withdrawal. None is authorised by the cards.

## 3. Counting and roster dependencies

**Decision** — Persist one date claim per inclusive branch-local date, with optional occurrence. Snapshot binding separately from attendance. Use the shared resolver from `src/lib/utils/date-format.ts` for the current cut-off. Keep 012 working dates on matched shifts. Reuse the [012 roster contract](../012-salon-location-shifts-lateness/contracts/roster.md).

**Reason** — Days off count even without an occurrence. Date claims enforce exclusivity across types and branches. A new shift during pending review changes binding only. An approved day must not silently switch branches or gain an uncovered shift. Seven dates is a calendar rule independent of elapsed hours and of the correction policy.

**Alternative rejected** — Joining only scheduled days loses holiday units. Dividing seconds by 86400 fails at daylight-saving transitions. A shift-only unique index cannot protect days off.

## 4. Concurrency and payroll

**Decision** — Use the shared 012 subject lock, ordered year locks, conditional state transitions, partial unique date claims and one transaction for decisions. Reuse [012 period protection](../012-salon-location-shifts-lateness/contracts/results.md#period-protection) for all mutations affecting dated facts. Re-read protection after waits and deny uncertain coverage.

**Reason** — Different branch managers can spend the same allowance. Separate request locks do not serialise them. Current `payroll_runs` may progress from draft to completed in `src/app/api/payroll-runs/[id]/process/route.ts`. `salary_slips` uses `submitted` and nullable `paid_at`. Block every affected period through formal reopening. No additional period status or action.

**Alternative rejected** — A preflight payroll check, browser balance arithmetic or deducting pending requests. A failed audit must also undo any notice. Use `src/lib/idempotency/server.ts` and `src/lib/utils/activity-log.ts` within the same transaction.

## 5. Delivery to the account inbox

**Decision** — Use a tenant event claim and narrow publication trigger following `drizzle/0165_salon_staff_documents.sql`. Render generic recipient-localised copy via `src/app/api/account/notifications/route.ts`. Keep decisions in personal history for local-only users.

**Reason** — `account_notifications` has an account ID and no tenant column. Migration 0138 restricts direct app writes. `src/lib/staff-documents/notification-copy.ts` demonstrates locale-aware rendering. Account inbox items can be dismissed. Retaining a claim prevents duplicate publication after dismissal. A claim ties cleanup to a verified owner.

**Alternative rejected** — Granting platform access, calling the generic POST with employee details, matching by message, or assuming a trigger runs during account deletion's replica sweep. Require explicit ordered removal in both paths.

## 6. Extra time and corrections

**Decision** — Use the 012 projection, exact elapsed lengths, stable source revisions and immutable decisions. Derive pending only on a fully eligible positive difference. Compare versions at decision and read. Permit a reasoned reduction to positive whole minutes. Keep full approval and rejection explicit.

**Reason** — The [011 model](../011-salon-qr-attendance/data-model.md) distinguishes `occurred_at` and `recorded_at`. One interval can have QR and manual ends. 012 also supplies complete gap adjustments. Its projection avoids double counting. Minutes alone cannot identify equivalent evidence after correction. Coverage and its cancellation must both change decision validity.

**Alternative rejected** — Counting time after the scheduled finish, independently flooring each visit, subtracting lateness twice, or caching an approval by date alone. No scheduler is needed to generate proposals.

## 7. Payroll handoff

**Decision** — A single read model serves review and future 4.12. Keep a nullable occurrence for leave-only days, distinct unmatched evidence and a replaceable result version. Use scoped tombstones for cancelled sources.

**Reason** — `src/lib/db/schema.ts` has salary slip period dates, `total_working_days` and `payment_days`. `src/lib/payroll/compute-salary-slip.ts` already consumes payroll inputs. They do not define attendance policy or justify converting new facts to payment days here.

**Alternative rejected** — Updating salary slips, introducing a payroll export ledger or deriving an absence while leave is pending. No rates, money or payroll action belongs in this station.
