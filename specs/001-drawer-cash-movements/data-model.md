# Data model — Station 3.5

Persistence for [FR-001 through FR-015](spec.md#functional-requirements). Migration slot **after the layaway migration (provisional)**. The PM assigns the actual contiguous number in merge order.

## Drawer movement

Add one tenant table, `pos_cash_movements`. Field names in this table use `pos_cash_movements` as their task citation prefix. One immutable row represents one confirmed movement, including a compensating movement. No drafts, pending balances or mutable void flags.

| Field | Representation and invariant |
| --- | --- |
| `id` | Server UUID, immutable reference. Also the voucher ID only when `auto_post_sales` is true. |
| `tenant_id`, `branch_id`, `opening_entry_id` | Required UUIDs. Composite foreign key to the existing unique opening tuple in this order. Derive business, register and cashier from that shift. Restrict deletion. |
| `sequence` | Positive integer unique within tenant and opening, allocated as the next value while holding the opening lock. This also indexes ordered history and cutoff reads. |
| `actor_id`, `posted_at`, `posting_date` | Verified tenant member, server instant and Gregorian accounting date at company time. The actor can differ from the shift holder on correction. |
| `actor_role` | Required role from current tenant membership at confirmation. Originals allow `cashier`, `pos_user`, `manager` or `owner`. Reversals allow `manager` or `owner` only. Immutable even if membership changes later. |
| `kind` | Required constrained text, one of `pay_in`, `pay_out`, `petty_cash`, `safe_drop`. A reversal copies the original kind. |
| `amount`, `currency` | Positive finite numeric(16,3), required three-letter company GCC currency. Exact decimal text at all boundaries. |
| `reason` | Required trimmed text, 1–250 characters. No HTML interpretation. |
| `auto_post_sales` | Required boolean snapshot of the effective switch for this operation. True requires one complete voucher. False requires zero GL legs. Never infer OFF from missing legs. |
| `approval_limit` | Exact nonnegative numeric(16,3) snapshot required for original pay-outs and safe drops only. Null otherwise. |
| `approved_by_id`, `approved_at` | Required together only for original `pay_out` or `safe_drop` by `cashier` or `pos_user` with `amount > approval_limit`. Both null in every other case, including manager and owner recordings. Store a distinct, verified in-scope manager or owner UUID and the server approval instant. Enforce both branches of the role, kind, reversal, limit and identity checks with explicit null tests. Never store credentials. |
| `reversal_of_id` | Null for originals. Otherwise a distinct earlier original in the same tenant and shift, enforced with a composite self-reference and a unique non-null reversal target. No chains. |
| `idempotency_key` | Required UUID unique per tenant and actor. Compare the stored shift, action, kind, canonical amount, trimmed reason and target as applicable. Verify the named profile against the opening. |

Add the corresponding unique parent tuple for the self-reference and a tenant/branch/opening index for scoped reads. Verify actor and approver membership and every referenced ID inside the tenant transaction. Restrict normal application access to select and insert on movements. Apply tenant RLS with read and write checks, plus the restrictive branch policy pattern in `drizzle/0150_branch_rls_operational.sql`. Also filter tenant and shift explicitly. Include branch writer, scope coverage, money column, schema and tenant lifecycle registries where applicable.

### Audit trail

For every accepted movement use `logActivityTx` in the same transaction to append one `activity_logs` row. Set `tenant_id` from context, `user_id` to the recorder, `action` to `create` and `entity_type` to `pos_cash_movement`. Set `entity_id` to the movement UUID. Copy the movement's branch, opening, role, limit and approval pair into `metadata` as `branchId`, `openingEntryId`, `actorRole`, `approvalLimit`, `approvedById` and `approvedAt`. Preserve nulls and the exact server instant. Exclude credentials and reason. A failed audit insert aborts the movement and any posting. Replay creates no new audit row. Record approval refusals separately as `reject` against the shift with the outcome code, never as successful approvals.

## Tenant approval limit

Add `tenants.drawer_cash_approval_limit` (API `drawerCashApprovalLimit`), finite numeric(16,3) NOT NULL DEFAULT 0.000, nonnegative in company currency. Validate precision and range before storage, with no rounding. One value applies across branches. No accounting setup is required. Scope reads and updates by the authenticated tenant's primary key inside tenant context. Audit changes with actor, tenant, prior and new amount and server time. The default requires approval for every positive original pay-out or safe drop recorded by a cashier or POS user. Managers and owners recording on their own shifts need no second person.

## Accounts and vouchers

Read the tenant limit and `accounting_settings.auto_post_sales` together for each new command at confirmation. An absent settings row means OFF. A read error aborts. OFF saves the movement without account or period checks, voucher, balance updates or deferred GL work. The following mapping and posting rules apply when ON.

Extend `accounting_settings` with three nullable company account UUID references. Use Drizzle property names for these account references and `accounting_settings.defaultCashAccountId` in task citations. Only the mapping for the requested kind is required alongside valid cash and posting configuration.

| Kind | Debit | Credit | Movement effect |
| --- | --- | --- | --- |
| `pay_in` | Drawer | `drawerTransferAccountId` | In |
| `pay_out` | `drawerTransferAccountId` | Drawer | Out |
| `petty_cash` | `drawerExpenseAccountId` | Drawer | Out |
| `safe_drop` | `drawerSafeAccountId` | Drawer | Out |
| Full reversal | Original credit account, or mapped credit if original was OFF | Original debit account, or mapped debit if original was OFF | Opposite of original |

Drawer is the effective cash tender asset and must agree with `defaultCashAccountId`. Clearing is a current asset, safe a separate cash asset, expense an expense account. Require distinct, active, non-group company accounts in the same currency. Check mappings at configuration and when used. For a posted original, a reversal validates the historical accounts directly, independently of current mappings. Never default to bank, revenue, receivables or over/short. Validate any cost centre and the current fiscal year in the same tenant. Require an open period covering the posting date and a successful two-leg write.

Reuse `gl_entries` with `gl_entries.voucher_type` set to `pos_cash_movement` and `gl_entries.voucher_id` set to the movement ID. Store exact numeric(16,3) `gl_entries.debit` and `gl_entries.credit` with zero on the unused side. Resolve shift and branch through that movement. Do not place free-text reasons in company-wide voucher labels. Require one debit and one equal credit, each positive on only one side. Enforce at most one leg per side for this voucher type with tenant/voucher partial uniqueness. The transaction checks both legs and account updates before committing. A missing expected journal, skipped posting, incomplete pair or failed balance update aborts the transaction. For an ON reversal of an ON original, use the original voucher only. Reject missing, mismatched or unusable original legs. For an ON reversal of an OFF original, swap the current mapping for the original kind. An OFF reversal leaves any original voucher untouched. Never backfill or erase a voucher when settings change.

## Totals and identity

- Derive direction from kind and reversal link. Original totals by kind exclude compensations. Split corrections into in and out. Gross in is original pay-ins plus corrections in. Gross out is the three original outflow categories plus corrections out. Net is gross in less gross out. Count originals and reversals separately from sales.
- No stored running cash balance. Read exact amounts directly, never through a lossy JSON numeric aggregate. Aggregate for the whole shift independently of history pagination. Refuse overflow of a stored amount, running account balance or closing amount and roll back.
- A duplicate request returns the existing movement after current authorisation, without a new approval or posting decision. Credentials are never part of the replay comparison. Concurrent unique-key collisions roll back the losing transaction before a scoped reread. A changed request conflicts. A different key on the same reversed target conflicts.

## Closing snapshot and lifecycle

Add nullable `pos_closing_entries.movement_through_sequence` (integer) and `pos_closing_entries.drawer_currency` (three-letter GCC currency) to `pos_closing_entries`. Under the shift lock store the maximum sequence, zero for an empty new close, and the company currency. A legacy null cutoff always means no movement rows even after reopening. A non-null cutoff includes all and only that shift's rows through it. Never filter the original by a later reversal outside the cutoff.

| Transition | Invariant |
| --- | --- |
| Open to confirmed movement | Lock shift, check scope and identity, replay if appropriate, check state and approval, calculate, save and conditionally journal in one transaction. Shift stays open. |
| Open to cancelled opening | Refuse any movement history including fully reversed history. Existing sales restrictions also apply. |
| Open to closed | Compare preview sequence, require actuals, persist closing and reconciliation, post residual variance under existing rules and close together. |
| Closed to reopened | Cancel only the active closing using existing hierarchy and access checks. Retain its reconciliation rows. Reverse its recorded variance once if present. Movement rows and vouchers remain untouched. |
| Reopened to closed | New closing ID and cutoff, same immutable history plus subsequent entries. Exclude cancelled closings from active totals. |

Preserve null currency for legacy records and use only historical currency evidence when available. Use saved opening, expected and actual amounts by method and saved closing sales totals. For Z, derive trade cash kept from saved expected cash less saved opening cash less included movement net. Show zero movement totals for legacy records, preserve the legacy reconciliation method list and mark missing historical counts unavailable. Never invent previously deleted rows.

## Migration boundaries

Use one new numbered Drizzle migration and a later journal timestamp with matching schema metadata. Use ordinary transactional DDL without transaction wrappers or concurrent index creation. No changes to applied migrations, payment attribution, historical amounts, opening balances, chart seeds or account mappings. No backfill. Mappings are required only for operations that use them with posting ON. An open shift retains its opening and trade history. Reject mixed currencies within a shift. Never deploy an older cash reader against new live movements. On rollback stop new handovers, retain every row and voucher and restore a compatible reader before resuming reconciliation.
