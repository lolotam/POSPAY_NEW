# Research: Salon 4.6 — Commission Statement

**Date**: 2026-12-12  
**Branch**: `feat/salon-4-6`  
**Baseline inspected**: `cb852858` plus the supplied feature specification.

## R01 — Canonical earnings and attribution

**Decision**: Read `salon_commission_entries` using its recorded `tenant_id`, `user_id`, `currency` and `statement_month`.

**Rationale**: The ledger already distinguishes earning attribution from pooled tier progress. Reversals preserve the original earning’s timezone and identify the parent earning. Its signed commission amount and source relationships provide the required evidence.

The existing `sc_statement` index supports the statement lookup and deterministic ordering by `posted_at`, `id`.

**Alternatives considered**:

- Recalculate commission from current plans. This would change historical entitlements.
- Group by `progress_month`. This would put reversals into the wrong statement period.
- Derive the month from the current branch timezone. This would change historical attribution after configuration changes.

**Evidence**:

- `drizzle/0158_salon_automatic_commission.sql:164-205,256-282,329-330,379-449`
- `src/lib/commissions/posting.ts:698-721,917-932`
- `src/lib/commissions/reversals.ts:324-338`
- `src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts:438-456`

## R02 — Shared payout identity

**Decision**: Extend `commission_payouts` with an explicit origin and conditional salon fields. Retain the existing payout status enum, numbering and audit columns.

**Rationale**: The header already contains period dates, employee, total, event count, creator, approver, payer, transfer evidence and salary-slip reference. Its existing `total_amount` supports scale-three values.

Use `total_amount` for the exact amount due after carry. Derive gross earnings, deductions and current net from immutable included events.

Add the actual settled amount separately.

**Alternatives considered**:

- Create an independent salon payout header. This would duplicate the required shared identity and lifecycle.
- Identify salon rows by a missing legacy commission link. This would make classification ambiguous.
- Store salon events in `commissions`. This would mix different entitlement owners.

**Evidence**:

- `src/lib/db/schema.ts:3304-3342`
- `src/lib/db/document-number.ts:67-74`
- `docs/pospay/specs/salon.md:166-167`

## R03 — Membership and carry

**Decision**: Use one relationship table containing either an event reference or a reference to an earlier carried statement.

**Rationale**: Approved event claims must remain unique and traceable. The approved carried statement already provides an immutable amount and identity. A unique claimed reference to that statement establishes consumption without maintaining a separate mutable balance.

Draft memberships remain previews. A partial unique index on claimed carry sources provides the final double-recovery safeguard.

Examples:

| Statement | Current net | Carry in | Due | Result |
|---|---:|---:|---:|---|
| November | −5.000 | 0.000 | −5.000 | Carry −5.000 |
| December | 3.000 | −5.000 | −2.000 | Consume November and carry −2.000 |
| January | 8.000 | −2.000 | 6.000 | Payable 6.000 |

The January statement references December. November remains traceable through December.

An older month approved after a newer frozen statement never changes that newer statement. Its outgoing carry remains available to the next eligible approval.

**Alternatives considered**:

- Maintain a mutable employee balance. This makes historical recovery difficult to reconcile.
- Mark a carried statement PAID. This would falsely represent a disbursement.
- Attach carry to the first draft opened. Abandoned drafts could indefinitely reserve it.
- Generate monthly carry-only payouts. This conflicts with the empty-month requirement.

**Technical interpretation**: The next eligible destination is the next approval containing new events with a later month or a higher edition of the same month.

## R04 — Approval cutoff and supplemental editions

**Decision**: Compare a post-lock server instant with the following month’s local midnight in every distinct applicable `posting_zone` associated with the employee’s recorded month and currency.

**Rationale**: The ledger preserves the earning timezone on both earnings and reversals. A company timezone and the event branch’s current timezone cannot reliably represent all earning calendars.

For November 2026:

| Timezone | First instant of December in UTC |
|---|---|
| `Asia/Dubai` | `2026-11-30T20:00:00Z` |
| `Asia/Kuwait` | `2026-11-30T21:00:00Z` |

A statement covering both is eligible at `21:00:00Z`, inclusive.

For supplemental editions, include zones from the complete recorded employee/currency/month stream when checking the cutoff. Only unclaimed events belong to the new edition.

Use PostgreSQL timezone conversion against recorded IANA identifiers and reject invalid timezone evidence.

**Alternatives considered**:

- Approve open months and modify approvals later. This violates frozen evidence.
- Defer late events to the next calendar month. This changes attribution.
- Reopen the primary statement. This weakens previously approved evidence.

**Evidence**:

- Owner/PM Q2 A, 2026-12-12.
- `src/lib/commissions/posting-rules.ts:85-116`
- `src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts:438-456`

## R05 — Consistency and concurrent operations

**Decision**: Serialize statement preparation and approval using a transaction advisory lock for the employee/currency stream, then lock the applicable header and use conditional state updates.

Calculate review evidence from one candidate snapshot. Include event identifiers, signed amounts, carry sources and exact totals in the review digest.

**Rationale**: The existing ledger is append-only. Its application role lacks ordinary update privileges. Approval must handle additional activity without modifying the ledger or depending on an unrelated tier-period lock.

The candidate query is the approval linearization point for event membership. Events appearing after that snapshot are eligible for subsequent editions.

Use unique claimed memberships and conditional header transitions as database safeguards even when requests arrive without an idempotency key.

**Alternatives considered**:

- Compare totals alone. Two different event sets can have the same total.
- Lock ledger rows using `FOR UPDATE`. The tenant role lacks the necessary privileges and future inserts would remain possible.
- Use the existing salon rules lock alone. Reversals use different locking paths.

**Evidence**:

- `drizzle/0158_salon_automatic_commission.sql:379-449`
- `src/lib/commissions/posting-rules.ts:60-116`
- `src/lib/commissions/reversals.ts:285-344`
- `src/lib/idempotency/server.ts:138-226,417-447`

## R06 — Exact money and settlement rounding

**Decision**: Use the commission engine’s fixed-scale helpers for reading and adding event amounts.

- `parseMoney` converts decimal strings to bigint thousandths.
- `assertMoney` validates the `numeric(14,3)` range.
- `formatMinorUnits` produces exact three-decimal text.
- `currencyDecimals` determines final settlement precision.
- `roundMoney` applies the final currency rounding to the exact amount due.

Preserve canonical decimal strings through JSON, CSV, SQL and accounting boundaries.

**Rationale**: Currency-aware `toMinor(value, 'SAR')` rounds to two decimals. Applying it to a SAR commission event would discard evidence prematurely.

| Input | Exact total | Payment | Difference |
|---|---:|---:|---:|
| SAR 1.005 + 1.005 | 2.010 | 2.01 | 0.000 |
| SAR 10.005 | 10.005 | 10.01 | +0.005 |
| SAR 10.004 | 10.004 | 10.00 | −0.004 |
| SAR 0.004 | 0.004 | None | Carry 0.004 |
| SAR 0.005 | 0.005 | 0.01 | +0.005 |
| KWD 0.001 | 0.001 | 0.001 | 0.000 |

Validate the amount again after rounding. An exact SAR 99,999,999,999.999 fits the header before rounding and exceeds its capacity after rounding.

**Alternatives considered**:

- Use JavaScript `number` or floating-point arithmetic. This violates the constitution.
- Round each event to currency precision. This violates the salon commission contract.
- Discard positive sub-unit balances. This loses employee entitlement.

**Evidence**:

- `src/lib/commissions/engine/domain.ts:12-73`
- `src/lib/commissions/engine/index.ts:5-7`
- `src/lib/commissions/rules.ts:175`
- `src/lib/money/money.ts:293-311,564-594`
- `src/lib/money/currencies.ts:37-48`
- `docs/pospay/specs/salon.md:88,246`

## R07 — Shared conditional accounting posting

**Decision**: Import `postIfEnabled` from `src/lib/accounting/post-if-enabled.ts`. Supply that shared implementation if no earlier station has landed it.

**Canonical cross-station contract**: Local `lay-cash` worktree, `docs/pospay/specs/station-layaway-cash.md`, P1, P4 and R05, lines 29, 32 and 122–129, dated 2026-12-12.

R05 identifies the corresponding station 3.5 decision in `specs/001-drawer-cash-movements/spec.md`, Q5 B and FR-010/011, on `drawer-cash-3-5`.

**Discovery status**: The layaway specification is present in the sibling worktree. It is absent from the inspected salon checkout. The proposed `post-if-enabled.ts` implementation was absent from the inspected salon, layaway and drawer worktrees.

**Shared behavior**:

1. Check authorized replay first.
2. Read the tenant’s `accounting_settings` once in the transaction.
3. Lock the settings row with `FOR UPDATE` when present.
4. A successful empty read fixes OFF for that operation.
5. A failed read aborts the operation.
6. Pass the snapshot and a transaction-bound posting callback to the shared helper.
7. Only the helper decides from `auto_post_sales`.
8. ON requires successful immediate balanced posting or rollback.
9. OFF skips the callback and accounting prerequisites.
10. Return the effective setting for durable evidence.
11. No downstream posting helper reads the setting again.
12. Replays and subsequent switches do not backfill an OFF settlement.

Salon owns its bank and cost journal legs. The helper owns only the shared decision and successful callback contract.

**Alternatives considered**:

- Add a salon-specific auto-post switch. This duplicates the shared rule.
- Store no reason when a voucher is absent. This makes a deliberate skip indistinguishable from a posting failure.
- Block settlements while auto-post is OFF. This contradicts Q5 B.

## R08 — Strict commission accounting

**Decision**: Use a transaction-bound salon commission posting callback with exact decimal support in shared GL primitives.

Require:

- Current tenant settlement currency.
- An active, eligible cost account.
- An active, eligible Bank payment account.
- An enabled compatible transfer mapping when configured.
- A valid open fiscal year covering the server payment business date.
- Tenant-qualified account and fiscal-year queries.
- Exactly two balanced GL legs sharing the statement voucher identity.
- Exact account balance updates.
- Notifications after commit.

**Rationale**: `postCommissionPayoutToGL` accepts a number, reads configuration internally, can return without posting and can select Cash as a fallback. The current GL implementation includes numeric coercion and account lookups by ID.

Station 4.6 requires successful ON posting and an actual bank credit.

**Alternatives considered**:

- Call the legacy function unchanged. Its current contract cannot prove mandatory posting.
- Copy the entire accounting engine. This duplicates fiscal, balancing and persistence behavior.
- Post outside the settlement transaction. A failed journal could leave a paid statement.

**Evidence**:

- `src/lib/accounting/auto-post.ts:2058-2139`
- `src/lib/accounting/gl.ts:16-19,84-201`
- `src/lib/db/schema.ts:6726-6855,7154-7169`

## R09 — Authorization and compatibility

**Decision**: Protect management and settlement with separate route guards and projections.

Call `requireCompanyScreen(scopeOf(session))` before tenant business reads or cache lookup. Resolve effective permissions using existing role and custom-role behavior.

Filter every legacy payout query and mutation by the authenticated tenant and `legacy` origin. Preserve the shared numbering query across origins.

**Rationale**: Current legacy payout history and employee self-service read the shared header. Without explicit separation, salon payroll information could appear in unrelated screens.

**Alternatives considered**:

- Require both permissions for payment. This would exclude authorized accounting-only payers.
- Show the full commission statement to accounting-only payers. This exceeds the evidence needed for payment.
- Permit partial branch statements. This could produce incomplete company-wide settlement.

**Evidence**:

- `src/lib/auth/roles.ts:99-125,466-526`
- `src/lib/branches/scope.ts:149-169`
- `src/lib/branches/scope-coverage.ts:379-391,891`
- `src/app/api/commission-payouts/route.ts`
- `src/app/api/commission-payouts/[id]/route.ts`
- `src/app/api/my/commissions/route.ts`

## R10 — Export, UI and validation

**Decision**: Produce a complete server-side UTF-8 CSV with explicit record types and a deterministic evidence order.

Use shared projections for financial values. Present the statement through Settings and the minimal settlement queue through Accounting.

Use PGlite for persistence. Run browser validation against isolated fixtures. Exercise deterministic approval and payment interleavings in addition to concurrent request submissions.

**Rationale**: Client pagination cannot guarantee a complete export. A PGlite instance serializes database operations on one embedded session, so concurrent request submission alone cannot demonstrate physical multi-backend lock waits.

Verify lock acquisition order, guarded writes, unique constraints, rollback and controlled interleavings directly. Report the environment limitation accurately.

**Alternatives considered**:

- Export the rendered table. This would omit other pages.
- Replace mobile tables with cards. This violates the responsive UI constitution.
- Use shared production-like databases for acceptance tests. This violates project test restrictions.

**Evidence**:

- `.specify/memory/constitution.md`, Principles III and V.
- `src/lib/commissions/posting-rules.ts:85-116`
- `src/lib/db/test-support/replay-migrations.ts`
- `src/lib/navigation/module-sidebar.ts`
- `messages/ar/commissions.json`
- `messages/en/commissions.json`

## Research conclusion

All five product decisions have an implementation path.

The shared accounting helper requires a landing-time presence check. Its absence is covered by a shared implementation task and does not require a new owner decision.
