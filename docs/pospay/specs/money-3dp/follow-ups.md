# Money-3dp follow-up tasks
> Scoped source for [MONEY](../../../modules/money/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../../management/PROJECT-STATUS.json).
Found while writing the PR 5 money correctness tests (2026-12-04). The owner decided to track them as separate follow-up tasks; none is fixed by Task-1.

| # | Issue | Where | Why it is separate |
|---|---|---|---|
| F1 | The sale route stores the client's document total (`sales.total`) without checking it against the stored lines; the document discount is never distributed to `sale_items`. FR-013 (document total equals the sum of its stored lines) is not enforced by the server. | `src/app/api/sales/route.ts` (total written from the request) | Needs a server-side total rule (inclusive/exclusive tax, discount allocation): a client/server contract change. |
| F2 | The sale route accepts a subtotal and a tax that differ from its own calculation by up to 0.05 and 0.50. The POS client taxes the discounted line while the server taxes the undiscounted line. | `src/app/api/sales/route.ts`, `src/app/c/[slug]/pos/page.tsx` (tax on discounted line) | Tightening the tolerance without aligning the two calculations would reject valid carts. |
| F3 | The expected cash of a POS shift adds the sale header and then every payment row of the same sale, so a sale can be counted twice. | `src/app/api/pos-opening-entries/[id]/close/route.ts` | Fixing it changes every merchant's expected drawer; needs its own tests and owner sign-off. |
| F4 | Commission rates have no threshold column; the commissions API commissions the whole line, while payroll passes a qualifying base. | `commission_rates` table, `src/app/api/commissions/**` | Schema change (new column, migration slot) and product rule. |
| F5 | Drizzle relational queries return `numeric` relations through a JSON aggregate, which turns them into JSON numbers and can lose the last digit on wide amounts. PR 5 fixed the daily-summary route; other routes that read money through relational `with:` queries were not audited. | routes using `db.query.*.findMany({ with: ... })` on money columns | Needs a repository-wide audit. |
| F6 | Screen code still rounds with `Math.round(x * 100) / 100` in 15 files that are not on the allowlist (found by the quickstart §3 grep on 2026-12-04 after PR 5). On a KWD screen this drops the third decimal before display or before sending to the server. | see the list below | Screen sweep; each site must be judged money vs non-money and moved to the money module or allowlisted. |

F6 sites:
  - `src/app/account/plans/page.tsx:276`
  - `src/hooks/use-currency-display.ts:109`
  - `src/app/c/[slug]/accounting/payment-entries/new/page.tsx:350`
  - `src/app/c/[slug]/accounting/payment-entries/new/page.tsx:357`
  - `src/app/c/[slug]/accounting/journal-entries/new/page.tsx:211`
  - `src/app/(dashboard)/purchase-orders/[id]/page.tsx:647`
  - `src/app/(dashboard)/purchases/[id]/page.tsx:1019`
  - `src/app/c/[slug]/accounting/recurring-entries/[id]/page.tsx:324`
  - `src/app/c/[slug]/accounting/reports/balance-sheet/page.tsx:111`
  - `src/app/c/[slug]/accounting/payment-reconciliation/page.tsx:133`
  - `src/app/(dashboard)/sales/[id]/page.tsx:805`
  - `src/app/c/[slug]/accounting/recurring-entries/new/page.tsx:230`
  - `src/app/c/[slug]/accounting/reports/expense-report/page.tsx:132`
  - `src/app/account/companies/new/page.tsx:300`
  - `src/app/c/[slug]/stock/departments/page.tsx:75`
  - `src/app/(dashboard)/pos/page.tsx:734`

Work-order creation rounding a SAR `1.235` price (found in the same pass) is fixed in PR 5: the route now rejects it with 400.
