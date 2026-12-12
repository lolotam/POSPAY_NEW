# Implementation Plan: Salon 4.6 — Commission Statement

**Branch**: `feat/salon-4-6` | **Date**: 2026-12-12 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/003-salon-commission-statement/spec.md`, including the five decisions recorded on 2026-12-12.

## Summary

Extend `commission_payouts` with an explicit payout origin, monthly salon edition, exact approved amount, disposition and bank settlement evidence. Introduce one tenant-scoped membership table linking statements to immutable station 4.5 events and carried statements.

Use company-wide management and settlement interfaces with separate effective permissions. Approve reviewed evidence only after every applicable earning timezone closes. Preserve late events through supplemental editions. Settle eligible approvals through bank transfer and the shared `postIfEnabled` accounting decision.

Keep the existing auto-service payout workflow operational and isolated from salon records.

## Technical Context

**Language/Version**: TypeScript 5, SQL, React 19.2.3.

**Primary Dependencies**: Next.js 16 App Router, Drizzle ORM 0.45, Zod 4, next-intl 4, `@ui-sdk/react`, existing commission engine, money, tenant-context, document-number, authorization and idempotency modules.

**Storage**: PostgreSQL 18 with forced tenant RLS, existing `commission_payouts`, `salon_commission_entries`, `gl_entries` and one new membership table.

**Testing**: Jest 30, PGlite 0.5.16, React Testing Library and Playwright using isolated local fixtures. Production and shared databases are excluded.

**Target Platform**: Existing POSPAY_NEW web application for authenticated company users.

**Project Type**: Single Next.js application containing API routes, database services and browser screens.

**Performance Goals**: Statement detail usable within three seconds at p95 for up to 1,000 events. Complete 1,000-event CSV export. Exactly one financial effect under twenty concurrent settlement requests.

**Constraints**: Exact bigint thousandths, six GCC currencies, tenant and company scope, immutable approved evidence, bank transfer only, atomic conditional posting, Arabic-first accessibility and unchanged auto-service behavior.

**Scale/Scope**: One company, employee, currency, attribution month and edition per statement. One primary edition and any required supplemental editions. No bulk generation, payroll integration, external bank initiation or drawer implementation.

## Constitution Check

*GATE: Required before Phase 0 and repeated after Phase 1.*

| Principle | Before research | After design | Required evidence |
|---|---|---|---|
| I. Tenant Isolation | PASS | PASS | Tenant-scoped transactions, explicit predicates, verified ownership, forced RLS, company access and two-tenant PGlite tests |
| II. Money Correctness | PASS | PASS | Exact commission helpers, final settlement rounding, atomic voucher, unique event and carry claims, no drawer effect |
| III. Test-Backed Delivery | PASS | PASS | Tests first, PGlite persistence, frontend tests, regression coverage, four scripted gates |
| IV. Migration Discipline | PASS | PASS | One PM-numbered journaled migration, transaction-safe SQL, no edit to applied migrations |
| V. Arabic-First Responsive UI | PASS | PASS | Translation files, ui-sdk, Latin digits, Gregorian dates, eight viewport-direction checks |
| VI. Production and Secret Safety | PASS | PASS | Local work only, `pospay` remote, explicit production authorization, read-only post-merge checks |
| VII. Spec-Driven Delivery | PASS | PASS | Resolved decisions, station-scoped work, independent test writer, Codex sol review, heavy debate and bot review |

### Gate interpretation

- The checks assess the proposed design. Implementation evidence remains required.
- Station 4.5 already owns commission calculation and line-level rounding. Station 4.6 aggregates that immutable evidence and applies the owner’s currency rounding rule only at settlement.
- OFF bank transfers create no cash movement. Their explicit posting outcome follows Q5 B and does not introduce an exception for drawer cash.
- No constitutional deviation is required.

## Project Structure

### Documentation (this feature)

```text
specs/003-salon-commission-statement/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── contracts/
│   ├── api.md
│   └── csv.md
├── quickstart.md
└── tasks.md
```

### Source Code (repository root)

```text
drizzle/
├── <PM_ASSIGNED>_salon_commission_statements.sql
└── meta/_journal.json

src/lib/
├── accounting/
│   ├── post-if-enabled.ts
│   ├── commission-statement.ts
│   └── gl.ts
├── auth/roles.ts
├── billing/delete-tenant.ts
├── branches/scope-coverage.ts
├── commissions/
│   ├── engine/
│   ├── rules.ts
│   ├── posting-rules.ts
│   ├── statements/
│   │   ├── access.ts
│   │   ├── money.ts
│   │   ├── repository.ts
│   │   ├── prepare.ts
│   │   ├── approve.ts
│   │   ├── pay.ts
│   │   ├── read.ts
│   │   └── csv.ts
│   └── __tests__/
├── db/
│   ├── schema.ts
│   ├── document-number.ts
│   └── test-support/replay-migrations.ts
├── idempotency/server.ts
├── navigation/module-sidebar.ts
├── storage/table-modules.ts
└── validation/schemas/salon-statements.ts

src/app/api/
├── salon-statements/
│   ├── route.ts
│   ├── staff/route.ts
│   ├── payable/route.ts
│   └── [id]/
│       ├── route.ts
│       ├── approve/route.ts
│       ├── pay/route.ts
│       └── export/route.ts
├── commission-payouts/
│   ├── route.ts
│   ├── options/route.ts
│   └── [id]/route.ts
├── my/commissions/route.ts
└── __tests__/

src/app/c/[slug]/
├── settings/salon-statements/
│   ├── page.tsx
│   └── [id]/page.tsx
└── accounting/commission-settlements/page.tsx

src/components/commissions/
├── StatementEvidence.tsx
├── StatementApproval.tsx
└── StatementSettlement.tsx

messages/
├── ar/commissions.json
├── en/commissions.json
├── ar/nav.json
└── en/nav.json

e2e/tests/
└── salon-commission-statements.spec.ts
```

**Structure Decision**: Use the existing application, shared payout table and immutable commission ledger. Keep statement operations together under `src/lib/commissions/statements/`. Accounting owns conditional posting and the journal implementation. New API routes provide an explicit salon boundary.

## Phase 0 — Research

See [research.md](./research.md).

Resolve the following before design implementation.

1. Identify the existing commission ledger attribution, immutability and monetary precision.
2. Inventory every current payout reader, writer, aggregate and numbering dependency.
3. Establish the shared layaway posting contract and its implementation status.
4. Resolve approval concurrency, supplemental editions and carry consumption.
5. Identify accounting paths requiring exact decimal support and strict tenant validation.
6. Confirm authorization, responsive UI and test conventions.

All five owner/PM decisions are settled. The remaining choices are technical implementation decisions documented in the research artifact.

## Phase 1 — Data model and contracts

See [data-model.md](./data-model.md), [contracts/api.md](./contracts/api.md), [contracts/csv.md](./contracts/csv.md) and [quickstart.md](./quickstart.md).

### 1. Persistence and compatibility

Extend `commission_payouts` using a discriminator defaulting existing and legacy-created rows to `legacy`.

Add `salon_statement_lines` as the single relationship table for event membership and carry evidence.

The approved source statement itself records its outgoing carry. An approved destination line records consumption. Outstanding balances are derived from approved carried statements without a claimed destination.

Enforce the following at the database boundary.

- Tenant-qualified relationships.
- One salon edition per employee, currency and month.
- At most one active draft per employee, currency and month.
- At most one approved claim for each event and carry source.
- Immutable approved financial evidence and immutable paid records.
- Conditional salon lifecycle and payment constraints without changing legacy cancellation behavior.

Preserve the shared document-number series across all origins.

Update tenant erasure ordering and storage metadata for the new membership table.

### 2. Preparation

Run preparation inside `withTenantTransaction`.

1. Resolve authenticated company, membership, effective permission and company-wide scope.
2. Validate employee and currency under tenant ownership.
3. Acquire a transaction advisory lock keyed by company, employee and currency. Use a dedicated statement namespace.
4. Find and lock any existing matching draft.
5. Select eligible station 4.5 events using recorded `statement_month`, excluding approved claims.
6. Select outstanding carries with an earlier eligible month/edition.
7. Return an empty result when no new events exist. Preserve outstanding carry.
8. Build exact totals and review evidence.
9. Refresh the draft membership or allocate the next edition using the existing `DOCUMENT_SERIES.commissionPayout`.
10. Return the resulting draft and its review digest.

The shared series continues numbering both legacy and salon records. Preparation never changes the station 4.5 ledger.

### 3. Approval and concurrency

The statement advisory lock serializes preparation and approval for the employee/currency stream across attribution months. Its scope prevents concurrent approvals consuming the same carry.

For approval:

1. Reserve or authorize replay of the operation.
2. Acquire the employee/currency advisory lock and lock the payout header.
3. Sample the server operation clock in a separate statement after acquiring locks.
4. Read the current eligible events, applicable timezones and outstanding carries under one consistent query snapshot.
5. Compare the current candidate, persisted draft membership and submitted review digest.
6. Refuse any mismatch, including equal-total membership changes.
7. Require the sampled instant to be at or after month close in every applicable recorded `posting_zone`.
8. Claim event and carry memberships under unique database constraints.
9. Persist the approver, approval time, exact amount and disposition.
10. Commit the complete operation or roll back all effects.

An event visible in the approval candidate must be reviewed. An event committed after that candidate snapshot remains unclaimed and is eligible for a supplemental statement.

Do not take update locks on immutable `salon_commission_entries`. Its tenant role intentionally lacks update privileges.

### 4. Money and carry-forward

Use `parseMoney`, `assertMoney`, `MINOR_PER_UNIT` and `formatMinorUnits` for exact commission values.

Keep current earnings, deductions, carry and approved amount as bigint thousandths through computation.

Classify results using the exact amount and the currency’s half-up settlement threshold.

| Result | Approval disposition | Payment |
|---|---|---|
| Negative | `carry_forward` | Refused |
| Exact zero | `closed_zero` | Refused |
| Positive rounding to zero | `carry_forward` | Refused |
| Positive with a nonzero rounded amount | `payable` | Allowed once |

When earlier carry is consumed, link it to the new approved statement. If the combined result remains negative or below payable precision, the new statement becomes the sole outgoing source for the resulting balance.

Preserve the original approval and carry chain.

A carried source consumed by a later approval cannot be reused in any other statement. Draft previews confer no ownership.

### 5. Settlement and accounting

Use the existing idempotency machinery and current access checks. An authorized replay returns the stored response before taking a new settings snapshot.

For a new payment:

1. Validate the transfer reference and company-wide accounting permission.
2. Obtain the tenant accounting settings snapshot once in the payment transaction, locking an existing row with `FOR UPDATE`.
3. Lock the payout header and revalidate origin, state, disposition, currency and actor.
4. Recompute the payable amount from frozen evidence.
5. Resolve the effective setting exclusively through `postIfEnabled`.
6. On ON, validate the configured accounts and fiscal year under tenant-qualified locks, then post the exact balanced voucher.
7. On OFF, record the explicit skip outcome without invoking the journal callback.
8. Persist settlement evidence and transition to PAID within the same transaction.
9. Dispatch applicable notifications only after commit.

A successful empty settings read means OFF. A failed settings read aborts payment.

Use an enabled `bank_transfer` mapping when configured. If no mapping exists, use the configured bank default. Reject disabled or incompatible mappings, Cash substitutions, invalid currencies, inactive accounts, group accounts and foreign resources.

Use the configured commission cost account represented by the existing `defaultCOGSAccountId` convention. Validate the accounting posting date against the current open fiscal year.

The existing legacy `postCommissionPayoutToGL` skips some failed configurations and accepts floating-point amounts. The salon payment path requires a strict transaction-bound callback. Extend shared GL support for exact decimal input, explicit tenant predicates, complete account validation and deferred notifications while preserving existing callers.

### 6. Authorization and legacy separation

| Operation | Permission | Scope |
|---|---|---|
| Staff selection, history, preparation, detail | `manageCommissions` | Company |
| Approval and CSV | `manageCommissions` | Company |
| Settlement queue and bank confirmation | `manageAccounting` | Company |

A dual-permission actor may approve and pay.

The settlement queue contains only the information required to identify and pay an approved payable statement. Full event details remain restricted to commission managers.

Register all new handlers as company-only routes in `src/lib/branches/scope-coverage.ts`.

Apply explicit tenant and `legacy` origin predicates to all legacy payout queries, counts, summaries and updates. Preserve existing response shapes.

### 7. CSV and presentation

Generate CSV on the server from the authorized persisted statement.

Use the same evidence projection and exact totals as the detail screen. Fetch all lines independently of display pagination.

Implement the management screens in Settings and the settlement queue in Accounting. Use the existing navigation permission model.

Before frontend implementation, read `.agents/skills/ui-sdk/SKILL.md`, `node_modules/@ui-sdk/react/docs/llms.txt`, the relevant `core.md` sections and `rendering.md`.

Use translations for all new text. Preserve numeric signs and Latin digits in both directions. Keep every table column and contain overflow inside the table wrapper.

### 8. Migration and delivery

Use `drizzle/<PM_ASSIGNED>_salon_commission_statements.sql` as the planning placeholder.

The PM assigns the final contiguous number in merge order. Register its journal entry with a strictly newer `when`.

The migration must run inside the existing pending-migrations transaction without its own `BEGIN` or `COMMIT`. Make classification of existing payouts idempotent. Record its scope under **Data change** in the PR.

Do not modify applied migrations or run database migration, push or seed commands against shared or production databases.

### 9. Verification and review

Tests precede implementation within each task phase.

- MiniMax implements the production code.
- Gemini Hydrogen writes the independent tests for MiniMax’s implementation.
- Run one money-station plan critique before implementation through the pipeline’s designated spec-review route.
- The lead runs all four scripted gates before code review.
- Codex `gpt-6.2-sol`, medium effort, performs the independent read-only code review.
- Apply the constitution’s heavy-review debate requirement, with M4 participating in findings debate under the lead’s independent adjudication. MiniMax-family output cannot serve as the independent implementation review.
- Re-run all four gates after fixes.
- Maximum three local review rounds. A fourth needs owner authorization.
- The PM requests the GitHub Codex bot review and coordinates merge after the required checks and dispositions.

Only the lead commits. The PM assigns migrations and merges. Production changes require separate contemporaneous authorization.

## Phase 2 — Task generation

The implementation sequence is maintained in [tasks.md](./tasks.md).

Complete the Spec Kit analysis before `/speckit-implement`.

## Complexity Tracking

No constitutional violations or additional infrastructure exceptions are required.

The new membership table supports two present-day requirements: immutable event claims and traceable, uniquely consumed carry-forward.
