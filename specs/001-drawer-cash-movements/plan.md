# Implementation Plan — Station 3.5 · Drawer cash movements

**Branch** `drawer-cash-3-5` · **Date** 2026-12-12 · **Input** [Feature specification](spec.md)

## Summary

Record pay-ins, pay-outs, petty cash expenses and safe drops on one locked open POS shift. Each accepted handover creates one immutable movement. Only operations with automatic sales posting ON also create a balanced voucher. Combine its cash effect with trade cash kept once in the shared drawer reader. Use that result to check withdrawals and cash refunds, reconcile the count and issue a reproducible Z report.

The [seven decisions](spec.md#clarifications) govern permissions, approval, account mappings, posting, correction and rollout. This design covers FR-001–015 and SC-001–006. New movements can start on already-open shifts without importing history.

## Technical Context

| Area | Design |
| --- | --- |
| Language and platform | TypeScript 5, Next.js 16 App Router, React 19, Node.js web service and browser POS |
| Dependencies | Drizzle ORM, existing tenant and branch helpers, Zod, `@/lib/money`, next-intl, ui-sdk, existing GL and shift readers |
| Storage | PostgreSQL 18, exact numeric(16,3), one movement table, a tenant approval limit (`tenants.drawer_cash_approval_limit`, default `0.000`), nullable accounting mappings and closing metadata |
| Testing | Jest, PGlite with real migrations and tenant roles, existing component tests, manual responsive and print validation |
| Scope | One drawer per identified opening, one company currency, four original kinds, one full correction per original, no external service or job |
| Performance | Aggregate with indexed tenant/shift predicates, one grouped movement read per summary, no query per movement. Bound list reads to 100 rows. Test 1,000 movements and verify complete totals on every page. |
| Constraints | Online only, transactionally consistent, replay-safe, company time, KWD default. No secret, deployment or production work. |

## Constitution Check

Reviewed before research and again against the Phase 1 design. These are design checks. Runtime evidence belongs to implementation.

| Principle | Before research | After design |
| --- | --- | --- |
| I. Tenant isolation | Require tenant context, explicit filters and branch enforcement | Composite shift key, restrictive branch policy, checked accounts and role-aware reads. Two-tenant PGlite matrix required. |
| II. Money correctness | Preserve F3, open shift and refund caps | Exact text through posting, one drawer effect, sequence cutoff and atomic journals when enabled. Q5 B deviation for OFF recorded below. Reproduce old calculation gaps first. |
| III. Test-backed delivery | Plan persistence tests on PGlite only | [Validation guide](quickstart.md) defines fixtures, races, failure cases and four required gates. |
| IV. Migration discipline | PM owns numbering | **after the layaway migration (provisional)**, additive transactional migration, later journal timestamp, no historical backfill. |
| V. Arabic-first UI | Modern Standard Arabic and English | Both directions, all four widths, ui-sdk, company formats and print checks. |
| VI. Production and secrets | Local design only | No deployment, credentials, production database or external write. Future pushes use only `pospay`. |
| VII. Spec-driven delivery | Seven dated PM decisions recorded | Check [tasks](tasks.md), specification, plan and field coverage against the constitution before implementation. Use the [pipeline](../../docs/pospay/PIPELINE.md) and Principle VII for the heavy money and tenancy review. |

## Project Structure

### Documentation (this feature)

- [spec.md](spec.md) and [checklists/requirements.md](checklists/requirements.md) contain the stories, dated decisions and review.
- [research.md](research.md) records Phase 0 findings, source baseline and alternatives.
- [data-model.md](data-model.md), [contracts/drawer-cash.md](contracts/drawer-cash.md) and [quickstart.md](quickstart.md) define Phase 1 persistence, interfaces and validation.
- [tasks.md](tasks.md) breaks the integration sequence into tests and implementation by story.

### Source Code (repository root)

Proposed touchpoints only. Keep the existing monolith, shift transaction, permission registry and accounting engine.

| Area | Files and responsibilities |
| --- | --- |
| Persistence | `src/lib/db/schema.ts`, new PM-numbered migration and journal under `drizzle/`, `src/lib/branches/inserts.ts`, `src/lib/branches/scope-coverage.ts`. Include the branch, money and tenant registries under `src/__tests__/` and `src/lib/db/__tests__/`, and `src/lib/billing/delete-tenant.ts` for tenant lifecycle ordering. |
| Access and validation | `src/lib/auth/roles.ts`, `src/lib/validation/schemas/{pos,accounting}.ts`, `src/app/api/accounting/settings/route.ts`, `src/app/c/[slug]/accounting/settings/page.tsx`. Add `recordDrawerCash` to the registry and permission editor in `src/app/c/[slug]/settings/role-permissions/page.tsx`. Validate overrides through `src/lib/validation/schemas/role-permissions.ts`. Expose only permitted company accounts. Add a company-wide approval-limit field to the settings page backed by `src/app/api/pos/drawer-cash-settings/route.ts`, independent of accounting activation. Use `src/lib/pos/drawer-cash-approval.ts` for the server decision and in-person verification through existing tenant authentication. Use `logActivityTx` from `src/lib/utils/activity-log.ts` for transactional audit writes. |
| Movement commands | New `src/app/api/pos-opening-entries/[id]/cash-movements/route.ts`, child `[movementId]/reverse/route.ts`, and a shared `src/lib/pos/drawer-cash-movements.ts` for validation, totals and posting coordination. |
| Drawer and settlement | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, `src/app/api/sales/route.ts`, opening detail and close, closing detail and list, `src/app/api/pos-daily-summary/route.ts`. Preserve sale attribution and audit each consumer of closing rows. |
| GL | `src/lib/accounting/{auto-post,gl,validate-config}.ts`. Support exact movement and residual variance amounts through validation, posting, reversal and account balance updates. |
| Cashier and Z | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{ProductGrid,ShiftStatus,ShiftCloseModal,PaymentMethodReconciliationTable}.tsx`, `src/components/pos/DrawerCashDialog.tsx`, `src/components/pos/DrawerCashHistory.tsx` and `src/components/pos/ShiftZReport.tsx` for closing history and print. Reuse these actions for an identified active shift in `src/app/(dashboard)/pos/page.tsx`. |
| Localisation | Paired `messages/{ar,en}/posCheckout.json` and corresponding `accounting.json` and `settings.json` files. Localise controls, failures, permissions, cancellation status, print and empty states. |

Keep shared fixtures in `src/test/fixtures/drawer-cash.ts` outside Jest's test discovery paths. Test locations follow the existing suites. Put route, isolation and transaction scenarios in `src/app/api/__tests__/`, schema checks in `src/lib/db/__tests__/`, pure arithmetic in `src/lib/utils/__tests__/` and POS component checks in `src/components/pos/__tests__/`. [Tasks](tasks.md) name each suite.

## Integration sequence

1. **Establish the correct trade baseline.** Compare the intended integration head with PR #139 (station-qa-shift-prefill), locally `0858bffa`. Develop and test the movement arithmetic independently. Integrate the common reader and tests against the collector-shift version before delivery. Preserve `extraPayments`, null legacy fallback, refund grouping, credited overpayment ownership, voids, `LEGACY_HEADER_PRIOR_ROWS`, closing cutoff and `excludeSaleId`. Do not duplicate the payment migration or gate later non-cash payments.
2. **Prepare storage and settings.** Implement the [model](data-model.md) and scoped permissions. Apply tenant and branch controls to reads, writes and retry lookup. Use `withTenant` or `withTenantTransaction`, explicit tenant predicates, `scopeOf`, `visibleRow` and branch access checks. Verify the business, register association and actor. Validate settings writes under company-wide `manageAccounting`. Keep the tenant limit independent of the accounting settings row. No privileged lookup by client ID.
3. **Serialise on the existing opening.** Follow the existing hierarchy lock order where required, then lock the tenant opening for update before reading available cash. Check scope, permission and register. Resolve an existing authorised attempt before rejecting a closed shift. New requests need open status and matching custody. Never use the nullable first-use path in `checkOpenShiftForCash` as proof. For corrections, verify the target in that shift, its unreversed status and stored posting decision. Reject opening cancellation with any history under the same lock.
4. **Calculate once.** Feed a tenant- and shift-bound aggregate into `computeShiftDrawerSummary`. Keep `computeShiftKeptByMethod`, `keptByMethod`, sales counts and activity totals trade-only. For cash add net movements once to opening plus kept. Source `expectedCash` from that same `expectedByMethod.cash`. Include cash in `resolveReconciledMethods` on movement presence. Use the returned list in UI and close. Never reconstruct expected from kept alone. Pending refunds exclude the in-progress sale while retaining all committed movements.
5. **Authorise and commit once.** After replay resolution, read the tenant limit and `autoPostSales` together in one tenant-scoped database snapshot at confirmation under the opening lock. No accounting settings row means OFF. A failed read aborts. Use that decision throughout the transaction, including for reversals. Snapshot the recorder's current tenant role. Default the limit to 0.000 (Q1 option A). Only original pay-outs or safe drops by `cashier` or `pos_user` strictly over the limit require a different active, scoped `manager` or `owner` with `managePOS`. A manager or owner recording alone needs no approval. Reject explicit self-approval in the [inline approval flow](contracts/drawer-cash.md#approval-at-confirmation). Check available cash, amount and closing range in either mode.
   - Save one immutable movement and one [success audit row](data-model.md#audit-trail) together. Record the actor and role, applicable limit, approver ID and server approval time. Both approval fields stay null for exempt movements. Roll back on audit failure. Preserve evidence on retries, including after role changes. Audit limit changes and server refusals using the existing activity log, with explicit tenant scope and branch scope for refusals. OFF finishes without GL validation, GL writes or a later posting job.
   - ON requires valid accounts and an open period. Lock accounts in consistent order. For an ON original being reversed, verify and swap its historical legs. For an OFF original being reversed, invert today's valid mapping. Insert both legs and update both balances in the movement transaction. A null or skipped result, missing voucher, incomplete legs or failed update must throw and roll back all writes, including approval evidence.
   - Return only committed facts. Defer notifications until commit and scope them to the branch. Use IDs and outcome codes for diagnostics without reasons, credentials or money in broadcasts.
6. **Preserve precision.** Use `parseMoneyInput`, `compareMoney`, `addMoney`, `subMoney`, `sumMoney`, `toMinor` and `toDbAmount` from `@/lib/money`. Use bigint fils for arithmetic and exact decimal text at boundaries. Preserve per-line half-up rounding for trade. Reject client movement totals. No conversion through JavaScript numbers, including GL zero checks, reversal, variance sign and display. Preserve existing close validation for unsafe or non-round-trippable actuals. Reject movements that would make the expected cash unrepresentable by the close contract. Keep legacy numeric consumers separate from new exact fields.
7. **Freeze and report.** Compare preview sequence under lock and reject stale counts. Store the cutoff, currency and reconciliations with the close. Preserve the existing sum of actual minus expected across reconciled methods for `pos_shift_closing`. Post no movement again. Follow the existing over/short policy independently of each movement’s mode. A drawer-only movement never creates a new condition for closing. On cancellation recheck the active close under lock, retain its reconciliation and reverse its existing variance atomically. Filter out cancelled closings from active summaries. Historical Z reads by closing ID use the stored totals and bounded movement set. Restrict Z selection, detail, pagination and reprint to the opening's shift holder with POS read access or a scoped manager or owner with `managePOS`. A closing operator's identity alone grants no additional access.
8. **Expose actions and evidence.** Follow the [interface contract](contracts/drawer-cash.md). Display the limit during review. Prompt only cashiers and POS users when FR-015 requires approval. Managers and owners can confirm alone. Treat the server decision as authoritative if role or limit changes. Localise `DRAWER_APPROVAL_REQUIRED` in both languages. Show approval and posting status in history and Z. Refresh after writes and on conflicts. Preserve cash count text until explicit recount. Use the established shift controls, a closing-history action for reprint and the original closing reference. Follow the repository ui-sdk skill and local component documentation during implementation, using ui-sdk for new components where available and migrating touched controls with compatible props and exports. Keep phone tables intact with internal horizontal scroll and smaller type. Validate Arabic RTL and English LTR at 390/820/1024/1440 px and in print.

## Complexity Tracking

| Deviation | Reason | Boundary |
| --- | --- | --- |
| Principle II requires a ledger entry for each cash movement. Q5 B permits zero entries when `autoPostSales` is OFF. | PM (owner-delegated, 2026-12-12). Blocking a single-step handover would prevent cash handling without accounting. | Only station 3.5 originals and reversals confirmed while OFF. Count each once, retain the decision and never backfill. ON requires one immediate balanced journal or full rollback. No change to sales, refunds, variance or the constitution text. |

This documentation delivery leaves no persisted feature pointer, branch change, implementation, migration application or production operation.
