# R1–R3 — Acceptance criteria

A task is accepted only when every line below holds and is shown by a named test (or a named check) in the PR.

## R1 — Late electronic collection

1. A late card, KNET or bank-transfer collection (`POST /api/sales/[id]/payments`) taken while the collector has an
   open shift in the invoice's branch is stamped with that shift (`pos_opening_entry_id`).
2. The same collection with no open shift succeeds (200) and the pointer stays null.
3. A late cash collection with no open shift is still refused, as today.
4. The shift report counts the stamped card/KNET amount in its per-method total and never in drawer cash.
5. Store-credit rows are unchanged.
6. Same-day POS sales (`POST /api/sales`) behave exactly as before; any difference is listed in the PR as a behaviour change.
7. The ledger posting of a late collection goes through `postIfEnabled`; with posting ON and a missing account it refuses, and nothing is saved.

## R2 — Exact loyalty arithmetic

1. Earned points use exact 3-decimal money arithmetic (no floats) and are floored once. A case whose float result would be x.999… earns x+1 (the exact value).
2. Fractional earn rates and collection factors give the exact floor; a zero amount or rate earns 0.
3. Redemption converts points to money with exact `points × redeemRate × conversionFactor` and floors once at the final currency minor unit (spec.md R2). *(Changed by PM approval 2026-12-15.)*
4. Reversals are cumulative: three returns of 1/3 each reverse exactly the points earned (10, not 9).
5. A full return after a partial return reverses only the remainder.
6. The total reversed never exceeds the points earned.

## R3 — Customer credit limit

1. A non-null `credit_limit` is enforced on any sale with an on-account amount: unpaid on-account balance plus this sale's on-account part above the limit gives 409 `CREDIT_LIMIT_EXCEEDED`, with Arabic and English messages, and no sale row is saved.
2. A sale that lands exactly at the limit passes.
3. A null limit means unlimited.
4. Sales with no on-account part are not affected.
5. Real PostgreSQL (throwaway PG18): two concurrent on-account sales that together exceed the limit result in exactly one 200 and one 409, in 10 out of 10 runs. The same test fails on the old code (negative check).
6. Real PostgreSQL: an on-account sale concurrent with a payment on the same customer finishes with no deadlock (no 40P01).
7. The lock order against the other writers that lock the customer or the shift (payments, layaway, gift card, returns) is written down, and the new lock follows it.

## Every task

- Every tenant-table query filters `tenantId`; request bodies go through `validateBody()`.
- No migration.
- Targeted PGlite tests pass with `--maxWorkers=1`; eslint shows 0 errors on touched files; CI is green.
- Carbon review rounds end with no open P1 or P2; `@codex review` on the PR raises no P1 or P2; there are 0 open threads.
