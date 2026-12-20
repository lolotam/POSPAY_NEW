# Data model — Salon 4.12

Proposed additions to `src/lib/db/schema.ts`. Existing identifiers, statuses and precision remain authoritative. Names below map to snake_case columns. Null extension fields identify historical rows. No inferred evidence or backfill.

## Ownership and migration

- Every new relation has required `tenant_id`, a tenant-qualified primary key, ENABLE and FORCE RLS, `tenant_isolation_policy` for `app_user`, minimum DML grants and revoked TRUNCATE, TRIGGER and REFERENCES. Maintain the isolation inventory.
- Add matching unique parent keys before composite FKs. Enforce tenant, slip, user and profile consistency and same-user payout and advance references. Check month, currency, origin and state under locks. Existing rows must remain readable. Never repair collisions by deleting records.
- Use one `drizzle/NNNN_salon_payroll.sql` numbered by the PM in merge order, matching snapshot and increasing journal timestamp. No transaction wrapper, concurrent index creation or applied-file edits. Verify both tenant deletion paths remove allocations and recoveries before parents, with other tenants intact.

## Run and slip

| Field | Storage and invariant |
|---|---|
| `Run.branchId` | Nullable UUID on `payroll_runs`, composite tenant/branch FK. Null selects company. Snapshot the selection even after transfer. |
| `Run.reviewVersion` | Positive integer for new salon runs. Start at 1, increment on reviewed replacement, require the expected version for every change. |
| `Run.posting` | Nullable JSON object until completion. Freeze the validated boolean `autoPostSales`, processing day and outcome. For true with nonzero accrual, retain mappings, voucher type/ID and entry IDs. For false, retain the skip reason. For true with zero accrual, retain a distinct zero-accrual outcome. Only posted entries receive reversal references, regardless of later setting changes. |
| `Slip.evidence` | Versioned JSON object on `salary_slips` for new salon rows. Required company and employee labels, currency, date bounds, source digest, review, computed lines, exclusions and advance detail. Validate on write and read. |
| `Slip.period` | Existing tenant, user, payroll year and month. Partial unique live key for new rows with evidence and status other than `cancelled`. Under tenant barrier also check all old and standalone slips by profile or user. |
| `Slip.amounts` | Existing headers and `salary_slip_components` use numeric(14,3), run totals numeric(16,3). Keep scale 3, currency precision and nonnegative net. Use existing day columns for divisor and remaining days. |

Store IDs, revisions, original branch, zone, date, occurrence, decision, paid flag, units, effective approved minutes per shift, review flags and confirmations with actor and time. Capture the calendar-day divisor, disjoint confirmed absence and approved unpaid dates (including covered rest days), and overtime rounded once per shift at 1× on a 480-minute day. Keep monetary JSON values as decimal strings. Store formula inputs, component flags and the calculation policy version. Exclude QR data, coordinates, raw visits, leave reasons and bank details.
Draft replacement changes the entire snapshot and related components atomically. Run `draft` may complete via `processing` in the same transaction or be cancelled. Slips move from `draft` to `submitted` or `cancelled`. Only an unpaid submitted run can move to cancellation. Preserve the submitted snapshot and cancellation actor, timestamp and reason.

## Commission and recovery

| Field | Storage and invariant |
|---|---|
| `Allocation.identity` | New `salon_payroll_allocations` keyed by tenant, slip and payout UUIDs. Require local user and same-user composite FKs to both parents. Index tenant/slip and enforce one live row per tenant/payout. |
| `Allocation.amounts` | Required currency, approved due, payable and signed difference at numeric(14,3). Due and payable positive, payable = due + difference. Reference the immutable edition. |
| `Allocation.releasedAt` | Null while allocated. Store creation actor/time, then release time and actor together once on cancellation. Retain all released rows. |
| `Recovery.identity` | Existing `advance_recovery_records`. Add nullable applied marker timestamp for this flow and unique tenant/advance/slip for marked records. Store positive amount and nonnegative balanceAfter. |
| `Recovery.reversedAt` | Nullable timestamp. Set once with reversing actor. Restore by delta against locked current balance, retaining any later recoveries and the original record. |
| `Pool.salaryBasis` | Nullable numeric(14,3) on `salon_commission_periods`, nonnegative. Tenant/user/currency/tier month is the existing key. Freeze profile Basic, including explicit zero, with source profile and sampling instant at the first eligible salary-multiple calculation each pool month. |

Keep draft candidates in evidence only. Allocate at payroll submission. Prior bank payment invalidates the stale draft until refresh. A live allocation owns settlement for payroll. The 4.6 header remains approved and payable with no bank metadata. Check under the same header lock in both writers and enforce the exclusion on a paid transition and allocation insert in the database. Do not weaken the 0160 guard.
An advance moves from `disbursed` through `partially_recovered` to `fully_recovered` according to recovered and remaining amounts. Recompute status on reversal. Prevent cancellation of an advance with live recoveries.
A pool keeps its salary basis across plan edits, voids and returns. Keep private salary data out of customer, cashier, editor and statement projections. Use the pool key in the immutable pricing evidence.
