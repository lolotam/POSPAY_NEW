# R1–R3 — Implementation plan

**Migration: none.** Existing shift pointers, loyalty transactions and `customers.creditLimit` are sufficient.

## 1. R1 — Attribute collections

In `src/app/api/sales/[id]/payments/route.ts:523–578,917–937`:

- Separate positive money collection detection from `takesCash`.
- Reuse the tenant-filtered invoice branch lookup and `findOpenShiftOfCashier` (`src/lib/branches/operations.ts:713`). Never use an unrelated branch’s shift.
- Run `findLatestShiftOfCashier` and existing refusal branches only for cash.
- Assign `collectorShiftId = openShift?.id ?? null` to the money payment row. Leave store-credit rows untouched.
- Preserve lock order: shift, branch bills, sale, customer.
- Verify `loadShiftDrawerEntry` and `computeShiftDrawerSummary` in `src/lib/pos/shift-drawer-cash.ts:133–252,268–396`. Existing `extraPayments` handling should suffice.
- Use the existing GL writer at `:1051–1068` for money receipts, gated by `postIfEnabled` on the transaction's accounting settings. An enabled posting failure rolls back the collection.

## 2. R2 — Replace loyalty calculations

In `src/app/api/sales/route.ts:1821–1825,4095–4101,4150–4205`:

- Add small exact arithmetic helpers using `bigint` and decimal strings. Reuse money normalization from `src/lib/money/money.ts:293–313,498–534`.
- Parse normalized three-decimal money into integer thousandths, program factors into ten-thousandths and tier rates into hundredths (`src/lib/db/schema.ts:1328–1329,3415–3416`).
- Earn by integer division of the complete product by `1000 × 10000 × 100`. Use nullish defaults to retain zero.
- Replace redemption’s chained `mulMoney` calls with one exact product and final minor-unit floor. Convert back using `fromMinor`.
- Reuse the locked original sale and non-void `existingReturns` at `:2379–2455`. Carry prior return IDs and totals forward to the reversal calculation.
- Sum tenant/customer-filtered `earn` rows for `returnAgainst` and absolute `reversal` points for prior return IDs. Preserve authorized cross-branch return visibility.
- Calculate cumulative target using integer division. Use the server-calculated current return total at `:2950`. Insert the delta against `newSale.id`, preserving customer balance safeguards.

## 3. R3 — Serialize credit-limit checks

In `src/app/api/sales/route.ts:2055–2076,2281–2307`:

- Derive the new debt from `tenderPlan.onAccountTotal` (`src/lib/sales/tenders.ts:147,250`) or the positive legacy remainder `totalAmount − actualPaidAmount`. Exclude returns.
- Extend `customerRowChanges` for positive debt. Have `lockCustomerRow()` select `creditLimit` alongside `id`, retaining both customer and tenant predicates.
- After acquiring `FOR UPDATE`, read that customer’s tenant-wide non-void, non-return invoices inside the same transaction. Reuse `readSalePaymentAllocationsBatch` and `saleOutstanding` (`src/lib/sales/outstanding.ts:638,1006`) to account for collections, allocations and returns.
- Sum outstanding amounts with `sumMoney`. Compare using `compareMoney` before `tx.insert(sales)` at `:3189`. Skip the balance query for null limits.
- Return the existing transaction error-response shape with HTTP 409 and `CREDIT_LIMIT_EXCEEDED`. Use `errorResponse` from `src/lib/errors/response.ts:46`, preserving the code for legacy clients.
- Register `CREDIT_LIMIT_EXCEEDED` with empty params beside `SALE_INSUFFICIENT_CREDIT`:

  | File | Anchor | Entry |
  |---|---:|---|
  | `src/lib/errors/catalogue.ts` | 226 | `{ params: {} }` |
  | `src/lib/errors/message-keys.ts` | 148 | `codes.CREDIT_LIMIT_EXCEEDED` |
  | `messages/en/errors.json` | 153 | This sale would exceed the customer's credit limit. |
  | `messages/ar/errors.json` | 153 | تتجاوز هذه العملية الحد الائتماني للعميل. |

### Lock order

Acquire any shift first, then the branch-bill lock where applicable, then an
existing source document, then the customer. Gift cards, invoice numbering,
and posting follow the customer. The R3 outstanding read uses ordinary
reads of invoices, allocations and returns while holding the customer lock.

| Writer | Locks relevant to the credit-limit check, in acquisition order |
|---|---|
| `POST /api/sales` | Shift if available or required, branch-bill lock for restaurant bills, source document if present, customer, gift cards if used, invoice counter, ledger. |
| `POST /api/sales/[id]/payments` | Collector shift when assigned, branch-bill lock, invoice, customer for store credit or credited overpayment, ledger. |
| `POST /api/layaways` | Layaway-number lock, customer FK key-share on layaway insert, deposit ledger. The layaway counter uses a separate advisory key from the invoice counter. |
| `POST /api/layaways/[id]/payments` | Layaway, instalment ledger. No customer or shift lock. |
| `POST /api/layaways/[id]/complete` | Layaway, customer key-share, invoice counter, settlement ledger. No shift lock. |
| `POST /api/layaways/[id]/forfeit` | Layaway, accounting-settings share lock, customer update lock for a refund to store credit, forfeiture ledger. The posting plan declares its account locks before the refund and acquires them only when posting. No shift lock. |
| Gift-card sale, issuance and reload | POS gift-card sales follow the POS sale order, with existing card rows locked after the customer. Standalone issuance takes a customer FK key-share if assigned. Reload locks the card and posts without locking a customer or shift. |
| Sale returns | Shift when resolved, original invoice for a linked return, customer, any gift cards, return counter, ledger. Unlinked returns omit the original invoice lock. |

## 4. Targeted regression tests

Use real POST handlers, existing `validateBody()` schemas and synthetic PGlite tenants. Write failing regressions first.

Under `src/app/api/__tests__/`:

| Suite | Cases |
|---|---|
| Extend `qa-shift-collector-drawer.pglite.test.ts` | Card/KNET with matching shift, absent or closed shift, wrong branch, unchanged cash errors, store-credit exclusion, method total counted once, unchanged drawer cash. |
| Add `loyalty-exact.pglite.test.ts` | `0.290 × 100 = 29` floating-point edge, fractional factors/rates, zero rates, redemption below a minor-unit boundary, three equal returns reversing `3+3+4`, full remainder after partial, zero total, no excess reversal. |
| Add `sales-credit-limit.pglite.test.ts` | Over-limit 409 with no sale or payment, equality, null, zero, split and legacy debt, prior collections and returns, tenant isolation, two competing requests with only one accepted. |

Run only these suites plus existing `loyalty-redeem-lock.pglite.test.ts` and `qa-shift-collection-due.pglite.test.ts`, using Jest `--ci --maxWorkers=1 --runTestsByPath`.

For concurrency, issue two distinct real-route requests with `Promise.all`. Assert one success, one `CREDIT_LIMIT_EXCEEDED` and the final outstanding balance. PGlite serializes database execution, so this establishes the outcome without independently proving PostgreSQL lock contention.

The orchestrator runs `npx jest src/__tests__/deadlock/r3-credit-limit-order.pg.test.ts --maxWorkers=1` against a disposable, already migrated PostgreSQL 18 database supplied through `R3_PG_URL`. The suite uses independent connections for ten competing-sale races and an interleaved sale and collection. The negative-control test downgrades the customer lock to `FOR KEY SHARE` in the test pool and holds both sales after their debt reads, before either can acquire the invoice counter.

## 5. Delivery

Report changed files, targeted test counts and remaining verification limits. No production queries, backfill, migration or offline changes. Full project gates remain with CI.

