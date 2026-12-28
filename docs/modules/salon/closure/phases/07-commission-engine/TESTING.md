# SAL-P07-RULE · TESTING

[Plan](../../SALON-MASTER-PLAN.md) · [Scope](README.md) · [Status](STATUS.md) · [Tasks](TASKS.md) · [Tests](TESTING.md) · [Review](REVIEW.md) · [Acceptance](ACCEPTANCE.md) · [Trace](../../TRACEABILITY.json)

## 2026-12-28 · Isolated candidate

07.01–07.03 in the [field guide](../../SALON-TESTING-AND-FIXING.md). Commission engine checks share the combined QA run with phases 06 and 08. The first 75 files across 06–08 returned 1,113/1,124. All 11 setup-timeout cases passed alone without a timeout change. The shared void/commission order check passed 2/2. Two statement and GL interleaving files passed 5/5. See `executionEvidence.phases.SAL-P07-RULE` in the trace for matching receipts. File overlap does not prove manual cases.

[Run ledger](../../SALON-TESTING.md) · [Current matrix](../../SALON-STATUS.md)

## Reconciliation · 2026-12-28

Path evidence 70/70 (100.0%) across earlier runs. Every phase path has at least one historical pass. This does not establish correctness on an integrated candidate. [Run boundaries](../../SALON-TESTING.md).

Test rounding, plan changes, stale inputs and late clawback on a sale with gift and ordinary lines.

comm78 on 56d90481 exercises engine and event paths. No live approval or payout inferred. On 56d90481 the shared comm78 and commissionUI08 runs passed 415 and 179 cases respectively.

Use [controlled environments](../../SALON-TESTING.md). Seed separate disposable companies A and B with restricted staff, owner and revoked user. Exercise `src/app/c/[slug]/settings/commission-plans/page.tsx`.

1. Configure effective plan and service override. Sell with two staff, verify each earned share and a partial refund against frozen basis.
2. Stale editor version, missing plan, replayed reversal and cross-branch grant must not duplicate or leak earnings.
3. Compare read-back, persisted records and audit before and after. Attach sanitized input, expected and actual results with SHA. Repeat affected browser workflows in both directions. Never count a skipped suite.

## Related test leads

Use the applicable command in the testing index after checking each fixture guard. Full package associations live in TRACEABILITY.json.

- `src/app/api/__tests__/commission-plans.pglite.test.ts`
- `src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts`
- `src/app/api/__tests__/money-commissions.pglite.test.ts`
- `src/app/c/[slug]/my/commissions/__tests__/layout.test.tsx`
- `src/app/c/[slug]/settings/commission-plans/[id]/__tests__/page.test.tsx`
- `src/app/c/[slug]/settings/commission-plans/__tests__/page.test.tsx`
- `src/app/c/[slug]/settings/commissions/__tests__/layout.test.tsx`
- `src/components/commissions/__tests__/errors.test.ts`
- `src/components/commissions/__tests__/payroll-allocation.test.tsx`
- `src/components/commissions/__tests__/plan-body.test.ts`
- `src/components/commissions/__tests__/plan-form-dialog.percent.test.tsx`
- `src/components/commissions/__tests__/plan-percent-required.test.ts`
- `src/components/commissions/__tests__/plan-rule-editor.test.tsx`
- `src/components/commissions/__tests__/plan-scope.test.ts`
- `src/components/commissions/__tests__/salon-4-6-approval.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-detail-pagination.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-detail-settlement.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-detail-status.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-settlement.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-stale-answers.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-statements-list.test.tsx`
- `src/components/commissions/__tests__/salon-4-6-touch-targets.test.tsx`
- `src/components/commissions/__tests__/settlement-feedback.test.tsx`
- `src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts`
- `src/lib/commissions/__tests__/salary-multiple.pg.test.ts`
- `src/lib/commissions/__tests__/salary-multiple.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-activation.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-cutover.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-migration-0158.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-override-delete.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-posting.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-csv.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-money.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts`
- `src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts`
- `src/lib/commissions/engine/__tests__/coverage-accumulation.test.ts`
- `src/lib/commissions/engine/__tests__/coverage-comparison.test.ts`
- `src/lib/commissions/engine/__tests__/d55-salon-plan.test.ts`
- `src/lib/commissions/engine/__tests__/d55-salon-staff-plans.test.ts`
- `src/lib/commissions/engine/__tests__/d55-showcase-plans.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-matrix.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-packages.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-period.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-tiers.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-transitions.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-validation.test.ts`
- `src/lib/commissions/engine/__tests__/engine-ii-versions-salary.test.ts`
- `src/lib/commissions/engine/__tests__/invoice-discount.test.ts`
- `src/lib/commissions/engine/__tests__/line-commission.test.ts`
- `src/lib/commissions/engine/__tests__/line-order-and-shares.test.ts`
- `src/lib/commissions/engine/__tests__/line-sequence.test.ts`
- `src/lib/commissions/engine/__tests__/marginal-tiers.test.ts`
- `src/lib/commissions/engine/__tests__/period-input-assembly.test.ts`
- `src/lib/commissions/engine/__tests__/plan-commissionable-lines.test.ts`
- `src/lib/commissions/engine/__tests__/plan-wire.test.ts`
- `src/lib/commissions/engine/__tests__/posting-basis.test.ts`
- `src/lib/commissions/engine/__tests__/service-rule.test.ts`
- `src/lib/commissions/engine/__tests__/validation-exports.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.my-commissions.test.ts`
- `src/lib/navigation/__tests__/module-sidebar.settings-commissions.test.ts`
- `src/lib/validation/schemas/__tests__/commission-plan-percent.test.ts`
- `src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts`
- `src/lib/uom/__tests__/commissions.pglite.test.ts`

[Scoped receipt](../../SALON-TESTING.md#2026-12-28-scoped-rechecks) — comm78, commissionUI08. Count only applicable cases. Browser and phase acceptance remain open.
