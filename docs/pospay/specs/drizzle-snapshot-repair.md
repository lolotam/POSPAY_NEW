# Drizzle snapshot repair
> Scoped source for [OPS](../../modules/operations/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Status: implemented on `fix/drizzle-snapshot-repair`. Owner decision via the project manager, 2026-12-04: build the snapshot from `schema.ts`.

## Problem

`npm run db:generate` failed with `drizzle\meta\0109_snapshot.json data is malformed`, and the same error for 0110 through 0116. Those nine files (0109–0117) were hand-written stubs with no tables:

- 0109–0116 had no `id` or `prevId`, so drizzle-kit rejected them.
- 0117 was valid but empty, so a generate run against it would have re-emitted the whole schema.

No snapshot existed for 0118–0131. This was F11 in `DEBUGGING_PLAN.md`.

## Change

- Delete `drizzle/meta/0109_snapshot.json` through `0117_snapshot.json`.
- Add `drizzle/meta/0131_snapshot.json`: the snapshot that `drizzle-kit generate` (0.31.x) writes for `src/lib/db/schema.ts`.
  - It was generated offline into an empty scratch folder; its SQL output was thrown away.
  - `prevId` is the `id` of `0015_snapshot.json`, the last real snapshot, so the chain stays unbroken.
  - `id` is a new UUID.
- No migration SQL, no `_journal.json` entry and no `schema.ts` line changes.
- `src/__tests__/migrations-integrity.test.ts` gains a check that every snapshot parses, carries an `id` and a `prevId`, and links into one unbroken chain. A malformed stub like 0109–0117 now fails CI.
- drizzle-kit does not need a snapshot for every journal entry. `generate` diffs against the newest snapshot and names the next migration from the journal.
- `drizzle-kit drop` is only safe for a generated, uncommitted migration after 0131:
  - For a migration with no snapshot (0005–0007, 0012, 0016–0130) it would delete the SQL file, then fail on the missing snapshot before it updates the journal.
  - Dropping 0131 itself would make `generate` diff against 0015 again.
  - Never drop an applied migration; add a new one instead.

## Acceptance

Both checks below were run on the branch:

1. **Empty diff.** `npm run db:generate` with no database variables set prints `No schema changes, nothing to migrate` and writes nothing.
2. **Probe.** A throwaway column added to `workspace_configs` in `schema.ts` produced:
   - `drizzle/0132_probe.sql` with exactly one statement: `ALTER TABLE "workspace_configs" ADD COLUMN "probe_column" varchar(10);`
   - `0132_snapshot.json`, with `prevId` set to the new 0131 snapshot.

   The probe was then reverted, and `_journal.json` is byte-identical to the base commit `d8edc44`.

> **Until the drift follow-up below lands, read every migration that `db:generate` makes by hand before
> you commit it.** See [Warning](#warning).

## Drift found (follow-up, not fixed here)

A snapshot built from `schema.ts` hides any difference between `schema.ts` and the database that migrations 0000–0131 actually build. To measure that difference, all 132 migrations were applied to a throwaway Postgres 16 container. The database was then read back with `drizzle-kit pull` and compared with the `schema.ts` snapshot.

The comparison reports **428 raw results**: 210 tables in `schema.ts`, 211 in the database. One of them is a false positive (see the default row below), so there are **427 real differences**. The full raw list is in [`snapshot-repair-drift.txt`](snapshot-repair-drift.txt).

| Kind | Count | Notes |
|---|---|---|
| Index or unique constraint only in the database | 355 | Created by SQL migrations and never declared in `schema.ts`. 28 of them are unique, e.g. `customers (tenant_id, email)`, `customers (tenant_id, phone)`, `categories (tenant_id, name)`, `accounts (google_id)`. |
| Column NOT NULL in `schema.ts`, nullable in the database | 47 | Mostly `pos_profiles`, `pos_closing_entries`, `pos_opening_entries`, `pos_profile_payment_methods`, `pos_profile_users`, `loyalty_programs`, `notification_*`, `email_settings`, `sms_settings`, and `sale_items.tax_amount` / `tax_rate`. |
| Foreign key differences | 17 | 9 FKs exist only in the database, e.g. `account_tenants.custom_role_id`, `employee_profiles.salary_structure_id`, three self-references on `files`, `sales.restaurant_order_id`, `restaurant_tables.current_order_id` / `table_group_id`, `payment_deposits.pending_company_id`. 4 FKs differ in `onDelete`: `insurance_estimate_attachments.estimate_id` and `tenant_usage.tenant_id` are cascade in the database; `pos_closing_entries.cancelled_by` and `pos_opening_entries.cancelled_by` are set null in the database. Each `onDelete` difference counts twice, once per side. |
| Column type | 3 | `insurance_estimates.work_order_ids` is `uuid[]` in the database and `text[]` in `schema.ts`. `tenant_usage.created_at` and `updated_at` are `timestamp with time zone` in the database and `timestamp` in `schema.ts`. |
| Column default | 2 (+1 false positive) | `accounts.date_format` defaults to `MM/DD/YYYY` in the database and `DD/MM/YYYY` in `schema.ts`. `held_sales.expires_at` has the default `now() + 24h` only in the database. The `insurance_estimates.work_order_ids` line is a false positive: both sides default to an empty array (`schema.ts` `default([])`, migration 0021 `DEFAULT '{}'`); `drizzle-kit pull` prints the database default as `'{""}'`. |
| Enum values | 1 | `purchase_order_status` has `pending_approval`, `approved`, `ordered` and `received` in the database only. |
| Table only in the database | 1 | `rate_limit_attempts`. |
| Column only in the database | 1 | `pos_closing_reconciliation.difference`. |

The riskiest items are:

- the 47 nullability mismatches: the code assumes NOT NULL, but the database accepts null;
- the `uuid[]`/`text[]` mismatch on `insurance_estimates.work_order_ids`;
- the extra enum values of `purchase_order_status`, which TypeScript does not know about;
- the database-only `rate_limit_attempts` table and the database-only `pos_closing_reconciliation.difference` column.

Follow-up: **align `schema.ts` with the migrated database.** It needs its own station, spec and full review. It is not part of this change.

## Warning

**Until that follow-up lands, read every migration that `db:generate` makes by hand before you commit it.** Generate diffs against `schema.ts`, not against the real database. A schema change near any item above can emit SQL that the database cannot run, or SQL that silently changes nothing, for example:

- a NOT NULL that already "exists";
- an FK that already exists under another `onDelete`;
- an index the migrations already created.

## How the check was run

- Container `pospay-snapfix-pg` (postgres:16-alpine, 127.0.0.1 only), created for this check and removed afterwards.
- `CREATE ROLE app_user NOLOGIN;`, then `drizzle-kit migrate` with `DATABASE_URL` and `DATABASE_URL_ADMIN` pointing at that container. All 132 migrations applied.
- `npx drizzle-kit pull --dialect postgresql --url postgres://postgres:<password>@127.0.0.1:<port>/<db> --out <scratch>` read the database back into a snapshot. With these flags drizzle-kit does not read `drizzle.config.ts` or `.env`.
- A script compared the two snapshots. Its output is `snapshot-repair-drift.txt`.
  - Indexes and unique constraints are matched by column list and uniqueness only. The comparison does not see:
    - a `uniqueIndex` in `schema.ts` that is a `UNIQUE` constraint in the database (`custom_roles`, `setup_progress`);
    - partial-index `WHERE` clauses (migrations 0107, 0108);
    - index methods such as `USING GIN` (migration 0021).
  - The alignment follow-up must check those by hand.
  - Compared: columns, types, nullability, normalized defaults, primary keys, FKs, indexes and unique constraints, enums.
  - Not compared: RLS policies, triggers, functions and check constraints.
