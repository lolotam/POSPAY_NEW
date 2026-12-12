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
| IV. Migration discipline | PM owns numbering | **after 0160 (provisional)**, additive transactional migration, later journal timestamp, no historical backfill. |
| V. Arabic-first UI | Modern Standard Arabic and English | Both directions, all four widths, ui-sdk, company formats and print checks. |
| VI. Production and secrets | Local design only | No deployment, credentials, production database or external write. Future pushes use only `pospay`. |
| VII. Spec-driven delivery | Seven dated PM decisions recorded | Phase 1 design only. The requested pre-task analysis covers spec and plan. Task coverage requires `tasks.md` and a subsequent full analysis. Use the [pipeline](../../docs/pospay/PIPELINE.md) for subsequent critique, tasks, analysis, implementation and heavy review. |

## Project Structure

### Documentation (this feature)

- [spec.md](spec.md) and [checklists/requirements.md](checklists/requirements.md) contain the stories, dated decisions and review.
- [research.md](research.md) records Phase 0 findings, source baseline and alternatives.
- [data-model.md](data-model.md), [contracts/drawer-cash.md](contracts/drawer-cash.md) and [quickstart.md](quickstart.md) define Phase 1 persistence, interfaces and validation.
- This plan covers the integration sequence. Task generation is outside this draft.

### Source Code (repository root)

Proposed touchpoints only. Keep the existing monolith, shift transaction, permission registry and accounting engine.

| Area | Files and responsibilities |
| --- | --- |
| Persistence | `src/lib/db/schema.ts`, new PM-numbered migration and journal under `drizzle/`, `src/lib/branches/inserts.ts`, `src/lib/branches/scope-coverage.ts`. Include branch and tenant test registries. |
| Access and validation | `src/lib/auth/roles.ts`, `src/lib/validation/schemas/{pos,accounting}.ts`, `src/app/api/accounting/settings/route.ts`, `src/app/c/[slug]/accounting/settings/page.tsx`. Add `recordDrawerCash` to the registry and permission editor. Expose only permitted company accounts. Add a company-wide approval-limit field to the settings page backed by `src/app/api/pos/drawer-cash-settings/route.ts`, independent of accounting activation. Reuse tenant authentication for in-person approver verification. |
| Movement commands | New `src/app/api/pos-opening-entries/[id]/cash-movements/route.ts`, child `[movementId]/reverse/route.ts`, and a shared `src/lib/pos/drawer-cash-movements.ts` for validation, totals and posting coordination. |
| Drawer and settlement | `src/lib/pos/{open-shift,shift-drawer-cash}.ts`, `src/lib/utils/pos-calculations.ts`, `src/app/api/sales/route.ts`, opening detail and close, closing detail and list, `src/app/api/pos-daily-summary/route.ts`. Preserve sale attribution and audit each consumer of closing rows. |
| GL | `src/lib/accounting/{auto-post,gl,validate-config}.ts`. Support exact movement and residual variance amounts through validation, posting, reversal and account balance updates. |
| Cashier and Z | `src/app/c/[slug]/pos/page.tsx`, `src/components/pos/{ProductGrid,ShiftStatus,ShiftCloseModal,PaymentMethodReconciliationTable}.tsx`, shared movement dialog, history and printable Z under `src/components/pos/`. Reuse these actions for an identified active shift in `src/app/(dashboard)/pos/page.tsx`. |
| Localisation | Paired `messages/{ar,en}/posCheckout.json` and `accounting.json`. Localise controls, failures, permissions, cancellation status, print and empty states. |

## Integration sequence

1. **Establish the correct trade baseline.** Compare the intended integration head with PR #139 (station-qa-shift-prefill), locally `0858bffa`. Develop and test the movement arithmetic independently. Integrate the common reader and tests against the collector-shift version before delivery. Preserve `extraPayments`, null legacy fallback, refund grouping, credited overpayment ownership, voids, `LEGACY_HEADER_PRIOR_ROWS`, closing cutoff and `excludeSaleId`. Do not duplicate the payment migration or gate later non-cash payments.
2. **Prepare storage and settings.** Implement the [model](data-model.md) and scoped permissions. Apply tenant and branch controls to reads, writes and retry lookup. Use `withTenant` or `withTenantTransaction`, explicit tenant predicates, `scopeOf`, `visibleRow` and branch access checks. Verify the business, register association and actor. Validate settings writes under company-wide `manageAccounting`. Keep the tenant limit independent of the accounting settings row. No privileged lookup by client ID.
3. **Serialise on the existing opening.** Follow the existing hierarchy lock order where required, then lock the tenant opening for update before reading available cash. Check scope, permission and register. Resolve an existing authorised attempt before rejecting a closed shift. New requests need open status and matching custody. Never use the nullable first-use path in `checkOpenShiftForCash` as proof. For corrections, verify the target in that shift, its unreversed status and stored posting decision. Reject opening cancellation with any history under the same lock.
4. **Calculate once.** Feed a tenant- and shift-bound aggregate into `computeShiftDrawerSummary`. Keep `computeShiftKeptByMethod`, `keptByMethod`, sales counts and activity totals trade-only. For cash add net movements once to opening plus kept. Source `expectedCash` from that same `expectedByMethod.cash`. Include cash in `resolveReconciledMethods` on movement presence. Use the returned list in UI and close. Never reconstruct expected from kept alone. Pending refunds exclude the in-progress sale while retaining all committed movements.
5. **Authorise and commit once.** After replay resolution, read the tenant limit and `autoPostSales` together in one tenant-scoped database snapshot at confirmation under the opening lock. No accounting settings row means OFF. A failed read aborts. Use that decision throughout the transaction, including for reversals. Enforce FR-015 before acceptance with the [inline approval flow](contracts/drawer-cash.md#approval-at-confirmation). Check available cash, amount and closing range in either mode.
   - Save one immutable movement with the applicable approval evidence and posting mode. Audit limit changes and server refusals using the existing activity log, with explicit tenant scope and branch scope for refusals. OFF finishes without GL validation, GL writes or a later posting job.
   - ON requires valid accounts and an open period. Lock accounts in consistent order. For an ON original being reversed, verify and swap its historical legs. For an OFF original being reversed, invert today's valid mapping. Insert both legs and update both balances in the movement transaction. A null or skipped result, missing voucher, incomplete legs or failed update must throw and roll back all writes, including approval evidence.
   - Return only committed facts. Defer notifications until commit and scope them to the branch. Use IDs and outcome codes for diagnostics without reasons, credentials or money in broadcasts.
6. **Preserve precision.** Use `parseMoneyInput`, `compareMoney`, `addMoney`, `subMoney`, `sumMoney`, `toMinor` and `toDbAmount` from `@/lib/money`. For calculations use exact text or bigint minor units. No conversion through JavaScript numbers, including GL zero checks, reversal, variance sign and display. Preserve existing close validation for unsafe or non-round-trippable actuals. Reject movements that would make the expected cash unrepresentable by the close contract. Keep legacy numeric consumers separate from new exact fields.
7. **Freeze and report.** Compare preview sequence under lock and reject stale counts. Store the cutoff, currency and reconciliations with the close. Preserve the existing sum of actual minus expected across reconciled methods for `pos_shift_closing`. Post no movement again. Follow the existing over/short policy independently of each movement’s mode. A drawer-only movement never creates a new condition for closing. On cancellation recheck the active close under lock, retain its reconciliation and reverse its existing variance atomically. Filter out cancelled closings from active summaries. Historical Z reads by closing ID use the stored totals and bounded movement set.
8. **Expose actions and evidence.** Follow the [interface contract](contracts/drawer-cash.md). Display the limit during review. For original pay-outs and safe drops strictly above it, require a different in-scope manager or owner with `managePOS` to approve at confirmation. Localise `DRAWER_APPROVAL_REQUIRED` in both languages. Show approval and posting status in history and Z. Refresh after writes and on conflicts. Preserve cash count text until explicit recount. Use the established shift controls, a closing-history action for reprint and the original closing reference. Follow the repository ui-sdk skill and local component documentation during implementation, using ui-sdk for new components where available and migrating touched controls with compatible props and exports. Keep phone tables intact with internal horizontal scroll and smaller type. Validate Arabic RTL and English LTR at 390/820/1024/1440 px and in print.

## Complexity Tracking

| Deviation | Reason | Boundary |
| --- | --- | --- |
| Principle II requires a ledger entry for each cash movement. Q5 B permits zero entries when `autoPostSales` is OFF. | PM (owner-delegated, 2026-12-12). Blocking a single-step handover would prevent cash handling without accounting. | Only station 3.5 originals and reversals confirmed while OFF. Count each once, retain the decision and never backfill. ON requires one immediate balanced journal or full rollback. No change to sales, refunds, variance or the constitution text. |

No branch creation, persisted Spec Kit pointer outside `specs/`, implementation, migration application or production operation is part of this delivery.
