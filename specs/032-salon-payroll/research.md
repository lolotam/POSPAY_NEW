# Research — Salon 4.12

**Baseline** `0dac8e4922997a452b9ee3bdcbe923d7a84b1203` · 2026-12-19. [Clarifications](spec.md#clarifications) record inherited constraints and the 2026-12-20 owner decisions. Technical choices remain proposals.

## R1 — Authority and reach

`src/lib/auth/roles.ts` defaults `processPayroll` to owner and hr_manager. Use the fresh actor, HR permission and company-scope pattern in `src/app/api/payroll-runs/[id]/pending-items/route.ts`. The session alone cannot account for a revoked grant. The personal list checks `viewOwnPaySlips`. Bring detail and PDF to parity and resolve tenant-local identity explicitly.
`src/lib/attendance/enablement.ts` currently admits all activities. Salon commission management uses `src/lib/commissions/salon-guard.ts`. Restrict new monthly behaviour to the stored salon company type. Preserve shared HR elsewhere and the actual activity test at sale time.

## R2 — Facts and consistency

`src/lib/attendance/{history,results}.ts` retain historical assignments, unmatched visits and corrections. Reuse [013](../013-salon-leave-overtime/contracts/period-facts.md) instead of reconstructing days from QR events. `readPayrollPeriod` opens a read snapshot per page. A preview snapshot cannot protect submission. Use its underlying `readPeriodFacts` on the locked write handle for final comparison.
`src/lib/attendance/period-protection.ts` separates `periodsProtected` from `employeePeriodsProtected`. A standalone slip lacks the run link needed by 4.9. A one-member run makes new individual payroll obey the same protection and voucher rules.

## R3 — Existing calculation

`src/app/api/payroll-runs/route.ts` passes full payment days, omits commission, skips some calculation errors and constructs month end through local midnight. `src/app/api/salary-slips/route.ts` accepts client days and commission. Replace both inputs for salon and compute month boundaries as civil dates.
`src/lib/payroll/{compute-salary-slip,formula-engine}.ts` use number contexts despite money helpers. Preserve grammar, ordering, flags and full-period components using exact rational intermediates. Applying shorter payment days and a second absence line would double-charge Basic. Keep payment days informational. D1 uses calendar days and counts confirmed absence or approved unpaid leave (including rest days) once per date. D2 pays only approved minutes at 1× on a 480-minute day, rounded once per shift.
`employee_advances` and `advance_recovery_records` exist in `src/lib/db/schema.ts`. The current calculator estimates instalments. Recording individual recoveries at submission makes cancellation and the remaining balance verifiable.

## R4 — Statement ownership

`src/lib/commissions/statements/{prepare,approve,money,pay,read,outstanding}.ts` establish period bounds, edition, approved due, settlement precision, bank transition, payable queue and cutover liability. Use the approved header and `settlementOf`, never a new sum of commission entries.
`drizzle/0160_salon_commission_statements.sql` requires a null salon `salary_slip_id` and bank evidence for paid status. `salary_slips.commission_payout_id` holds only one ID. D3 reserves nothing in draft. Allocate separately at payroll submission. An intervening bank payment requires rejection and refresh. Keep approved allocations visible as unpaid obligations to the existing switch-away guard until their liability is resolved. No fabricated paid transition.

## R5 — Accrual and cancellation

`src/app/api/payroll-runs/[id]/process/route.ts` builds numeric legs if defaults exist. Individual submit credits deductions differently and individual cancel catches reversal failure. Use one run writer for new salon documents. `src/lib/accounting/auto-post.ts` handles legacy commission payouts. Calling it would duplicate commission expense.
Follow `src/lib/accounting/{commission-statement,post-if-enabled,gl}.ts` for locked settings, mandatory ON results and `createExactGLEntries`. The existing `postIfEnabled` treats null as OFF. Under D4 the salon payroll caller must validate the locked `autoPostSales` as strictly boolean before branching, even for zero accrual. Leave the shared helper unchanged. Only nonzero ON accruals invoke it and require balanced posting. Explicit OFF records the skip reason. ON zero accrual has its own outcome without a callback or GL entries. Cancellation follows the frozen outcome. Keep `planGLReversals` before `reverseGLEntries` as in run cancellation. Require evidence for a posted original.

## R6 — Salary source

`src/lib/validation/schemas/commissions.ts` accepts multiplier text. `src/lib/commissions/rules.ts` rejects it and `posting.ts` passes null to `resolveCommissionPlan`. `engine/salary-thresholds.ts` supports hundredths, missing versus zero and a last-day selector for dated inputs. `employee_profiles.base_salary` is a current value. A later salary slip cannot price an earlier immutable sale.
D5 freezes profile Basic, including explicit zero, on the locked `salon_commission_periods` row at the first eligible salary-multiple calculation each month. Preserve the dated engine selector for callers supplying history. The unselected month-end alternative would require effective-dated salaries before sale.

## R7 — PDF

Both slip detail pages call `window.print()`. PDFKit remains a conditional server-renderer candidate pending proof of local Arabic and Latin font availability, licensing, shaping, bidi layout and deployment packaging. `package.json` has no direct PDF renderer. Prove shaping, mixed numbers, font embedding and deployment tracing before adoption. Inspect `public/fonts/ibm-plex-sans-arabic/` for coverage and licence. Package compatible fonts if the web subsets are insufficient. A browser print dialog cannot guarantee downloadable bytes.
