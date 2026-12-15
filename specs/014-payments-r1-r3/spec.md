# R1–R3 — Payment correctness

One medium PR. Existing schema. No migration or historical backfill.

## Scope

Correct online late collections, loyalty arithmetic and customer credit-limit enforcement. The offline guest-cash lane remains unchanged (`specs/006-offline-pos/implementation-evidence.md:133,145,191`).

## R1 — Late electronic collections

`src/app/api/sales/[id]/payments/route.ts:523–578,917–937`

- Attribute every positive non-store-credit collection to the collector’s open shift in the invoice’s branch.
- Card, KNET, bank transfer and other electronic methods succeed without an open shift, with `posOpeningEntryId = null`.
- Preserve cash refusals: HTTP 400 `OPEN_SHIFT_REQUIRED` and HTTP 409 `SHIFT_NOT_OPEN`.
- Store-credit application remains unassigned.
- A stamped electronic receipt contributes exactly once to the collector’s method total. It never increases `expectedCash` or duplicates the invoice shift’s total.
- Preserve idempotency and the existing GL voucher contents. Late money receipts use `postIfEnabled` so an enabled posting failure rolls back the collection and a disabled posting leaves the receipt without a voucher.
- Same-day POS checkout (`POST /api/sales`) already allowed card-only and KNET-only sales without an open shift, provided no shift was explicitly supplied. The sale and its payment row have `posOpeningEntryId = null`. R1 changes shift attribution only for late collections. The cash shift requirement and the validation of an explicitly supplied shift still apply.

## R2 — Exact loyalty arithmetic

`src/app/api/sales/route.ts:1796–1825,4073–4105,4150–4205`

- Earn `floor(abs(saleTotal) × collectionFactor × earnRate)` using exact decimal arithmetic. Floor once, after multiplication. Preserve explicit zero rates.
- Redeem integer points using exact `points × redeemRate × conversionFactor`. Floor once at the final currency minor unit. Preserve three-decimal storage and existing customer, balance and tier checks.
- For linked returns, calculate:

  ```
  target = min(earned, floor(earned × cumulativeReturned / originalTotal))
  delta  = max(0, target − alreadyReversed)
  ```

- Use absolute monetary totals. Include the current return once and exclude voided returns. A zero original total produces zero reversal.
- Sum original `earn` rows and previous `reversal` rows linked through return sale IDs. Record only positive deltas as negative points against the current return.
- A complete return reverses exactly the original earned points. Never over-reverse.

## R3 — Enforce customer credit limits

`src/app/api/sales/route.ts:2055–2076,2281–2307,3189`  
`src/lib/db/schema.ts:1388`

- Enforce `customers.creditLimit` on every non-return sale creating a positive receivable, including split tenders and legacy unpaid or partially paid sales.
- Lock the tenant’s customer row `FOR UPDATE` before reading the outstanding balance or inserting the sale.
- Refuse when `existingOutstanding + newOnAccountAmount > creditLimit`.
- Return HTTP 409 `CREDIT_LIMIT_EXCEEDED`, with English and Arabic catalogue messages. Persist no sale or associated financial writes.
- Equality passes. Null means unlimited. Zero prohibits new debt.
- Preserve `ON_ACCOUNT_NEEDS_CUSTOMER` and existing store-credit checks. Store credit is distinct from customer debt.
- Concurrent sales must never collectively exceed the limit.

## Constitution Check

Complies with `.specify/memory/constitution.md` v1.1.1, Principles I–IV. Explicit tenant predicates, existing authenticated tenant transactions, exact money, regression-first PGlite route tests and no schema changes. No offline capability expansion.

