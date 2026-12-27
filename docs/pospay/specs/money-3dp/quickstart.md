# Quickstart: validating money-3dp
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
How to prove each PR works. Details of types and API are in [data-model.md](./data-model.md) and
[contracts/money-module.md](./contracts/money-module.md); the column list is
[column-inventory.md](./column-inventory.md).

## Prerequisites

- Worktree `F:\Dev\Worktrees\POSPAY_NEW\money-3dp`, branch `feat/money-3dp`, rebased on `pospay/main`.
- `npm ci` done in the worktree. No `.env` is needed for any step below except the optional step 6.
- Never run `db:migrate`, `db:push`, `db:seed*`, `npm run dev` or `npm start` against anything but a local throwaway database.

## 1. The four gates (every code PR)

```
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
npx jest --ci
```

Expected: all four exit 0. "Green" means all four. They are run and reported for PR 1 too, although it is docs-only and hosted CI skips the code jobs (`ci-gate` still reports).

## 2. PR 2: defaults

```
npx jest src/__tests__/migrations-from-empty.pglite.test.ts
npx jest src/lib/money
rg -n "'LKR'|Asia/Colombo" src/lib/db/schema.ts
```

Expected: migrations apply from empty with zero failures; the catalog test reports `'KWD'` as the default of every currency column PR 2 changed and `'Asia/Kuwait'` for the two time-zone columns; the last command prints only the billing defaults the owner chose to keep, or nothing.

Remaining-occurrence check (the allowed list is in plan.md, "Exclusions"):

```
rg -l "LKR" src scripts e2e
rg -n "Asia/Colombo" src
```

## 3. PR 3: money module

```
npx jest src/lib/money src/lib/utils
```

Expected: every example in the contract's section 5 passes, including the signed half-up cases.

No hard-coded two decimals on money paths (each command should print only lines on the reviewed allowlist in the PR description: percentages, quantities, hours, file sizes, the PayHere wire format):

```
rg -n "toFixed\(2\)" src
rg -n "Math\.round\([^\n]*\* ?100\) ?/ ?100" src
rg -n "FractionDigits: ?2" src
rg -n -i "AS numeric\(\d+, ?2\)|round\([^\n]*, ?2\)" src
rg -n "formatCurrency\([^,()]*\)|roundCurrency\([^,()]*\)" src
```

The last command lists helper calls made without a currency (352 and 139 lines today). After PR 3 each remaining one is either a non-money value or on the allowlist with a reason; a money path must pass its currency.

Owned files untouched:

```
git diff --stat pospay/main -- src/components/ui src/app/globals.css "src/app/(landing)" src/app/layout.tsx "src/app/c/[slug]/layout.tsx" src/components/layout docs/pospay/DESIGN_SYSTEM.md
```

Expected: empty.

## 4. PR 4: scale migration

```
npm run validate:migrations
npx jest src/__tests__/migrations-from-empty.pglite.test.ts
npx jest src/lib/db/__tests__/money-columns.pglite.test.ts
```

Expected: no duplicate migration number; all migrations apply from empty; the catalog test finds zero money columns below scale 3, finds every scale-2 numeric column on the non-money allowlist taken from the inventory, and finds `pos_closing_reconciliation.difference` present, generated, at scale 3.

## 5. PR 5: money correctness

```
npx jest --ci -t "money"
npx jest src/lib/money src/app/api/__tests__/money-
```

Expected outcomes (KWD unless stated):

| Scenario | Expected |
|---|---|
| Sale lines 0.005 + 1.235 + 10.999 | total 12.239, read back unchanged |
| 3 × 1.235 with 5 % tax | net 3.705, tax 0.185, total 3.890 |
| Tax-inclusive 10.999 at 5 % | net 10.475, tax 0.524 |
| 0.011 gross with two 5 % inclusive taxes | net 0.010, taxes 0.001 and 0.000 (0.001 in total, not 0.002) |
| Three partial returns of 1 unit from a 3-unit line of 1.000 | 0.333, 0.333, 0.334: exactly the stored line |
| Pro-rated 100.000 for 10 of 30 days | 33.333 |
| 1.235 entered for a SAR company | rejected: too many decimals |
| PR 3 only (columns still scale 2): a KWD sale with a 0.005 line | refused before any row is written |
| Document discount 1.000 over three equal lines | 0.334, 0.333, 0.333 |
| Split payment 4.000 + 6.999 on 10.999 | paid in full, zero outstanding |
| Refund of one line | equals the stored line total; balances move by exactly that amount |
| Commission 5 % on 500 | 25.000 |
| Salary slip from fils components | net = gross − deductions; run total = sum of slips |
| Report sum over the rows above | equals the hand-added sum, difference 0.000 |
| Same sale for a SAR tenant | every stored amount has a zero third decimal; display has two decimals |
| −0.0005 rounded | −0.001 |

## 6. Optional: try the migration on a real PostgreSQL (throwaway only)

Only if the owner asks for it. Use a new container and port and a new `.env` in this worktree; never the
main checkout's `.env`, never the container `pospay-uisdk-pg` (port 55430).

```
docker run -d --name pospay-money-pg -e POSTGRES_PASSWORD=<generated> -p 127.0.0.1:55431:5432 postgres:16
```

Before any command that can reach a database (and before `npm run db:generate`):

1. Start from a clean shell: `DATABASE_URL_ADMIN` and `DATABASE_URL` must not be inherited. `drizzle.config.ts` line 10 uses `DATABASE_URL_ADMIN` first and only then `DATABASE_URL`, so checking `DATABASE_URL` alone proves nothing.
2. Put only the throwaway URL in this worktree's own `.env`, in the variable Drizzle will actually use.
3. Resolve the effective value the same way Drizzle does (`DATABASE_URL_ADMIN || DATABASE_URL`, after `dotenv`), parse it, and print only host, port and database name, never the password. Abort unless they are `127.0.0.1`, `55431` and the task's own database.
4. For `npm run db:generate`, both variables stay unset: generation must not have a database to reach.

Then create the `app_user` role (`CREATE ROLE app_user NOLOGIN;`) and run `npm run db:migrate`. Remove the container afterwards.
