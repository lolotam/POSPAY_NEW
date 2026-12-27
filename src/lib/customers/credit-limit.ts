/**
 * The credit limit of a customer and the debt it covers (R3).
 *
 * Owner decision A (2026-12-14): a credit limit that is set is a rule, not a
 * figure on a screen. A sale that puts an amount on the account of a customer
 * is refused when the money the customer would owe after it is more than the
 * limit of the customer. A NULL limit keeps ordinary sales unrestricted.
 * Outstanding grants stay reserved. New assignments need a positive limit.
 *
 * The debt of a customer is the money of every invoice of the customer that
 * is not settled yet: the product reads it with the ONE definition of the
 * money of a sale (`readSalePaymentAllocationsBatch` and `saleOutstanding`),
 * so the limit is checked against the very figure the screen of the invoice
 * and the ledger show.
 *
 * The debt of a customer is a property of the customer and not of a branch: a
 * sale of another branch is part of it, and a payment of another branch
 * settles it. The read therefore lifts the branch scope of the transaction
 * for the time of the read, and it writes nothing.
 *
 * Every amount is an exact decimal text at the decimals of the currency of the
 * company, and every operation is one of the operations of `@/lib/money`.
 */

import { and, eq, ne, isNull, sql, inArray } from 'drizzle-orm'
import { salesOrders, workOrders } from '@/lib/db/schema'
import { minorFromAmount } from '@/lib/uom/money'
import { uomError } from '@/lib/uom/errors'
import { checkBuyer, CustomerError } from './policy'
import { customers, sales, paymentEntryReferences, journalEntryItems, journalEntries, posOfflineCreditAllocations as assignments } from '@/lib/db/schema'
import { addMoney, subMoney, compareMoney, compareMoneyExact, roundMoney, sumMoney } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { COMPANY_SCOPE, withScopeElevated, type ScopeElevationClient } from '@/lib/branches/scope'
import { readSalePaymentAllocationsBatch, saleOutstanding } from '@/lib/sales/outstanding'
import type { TenantDb } from '@/lib/db/tenant-context'

/**
 * The money a customer still owes, in every branch of the company.
 *
 * This read-only aggregate keeps invoice and allocation rows inside the
 * lifted scope. The caller receives only the sum after the scope is restored.
 *
 * The invoices that were voided and the returns are left out: a voided
 * invoice was never a debt and a return is the opposite of a debt. The
 * returns that took a part of the receivable down are read with the invoices
 * they belong to, the way every other reader of the money of a sale reads
 * them.
 *
 * @param db - The handle of the caller, inside its own transaction
 * @param tenantId - The company of the customer
 * @param customerId - The customer whose debt is read
 * @param currency - The currency of the company
 */
export async function customerUnpaidBalance(
  db: TenantDb,
  tenantId: string,
  customerId: string,
  currency: string,
): Promise<string> {
  return withScopeElevated(db as unknown as ScopeElevationClient,
    () => postedDebt(db, tenantId, customerId, currency))
}

async function postedDebt(db: TenantDb, tenantId: string, customerId: string, currency: string) {
    const zero = roundMoney('0', currency)
    const saleRows = await db
      .select({
        id: sales.id,
        total: sales.total,
        paidAmount: sales.paidAmount,
        status: sales.status,
      })
      .from(sales)
      .where(and(
        eq(sales.tenantId, tenantId),
        eq(sales.customerId, customerId),
        eq(sales.isReturn, false),
        ne(sales.status, 'void'),
      ))

    if (saleRows.length === 0) return zero

    const allocations = await readSalePaymentAllocationsBatch(
      COMPANY_SCOPE,
      db,
      tenantId,
      saleRows,
      currency,
    )

    return sumMoney(saleRows.map((row) => {
      const allocationsOfSale = allocations.get(row.id)
      if (!allocationsOfSale) return zero
      return saleOutstanding(
        moneyText(row.total, currency),
        allocationsOfSale,
        currency,
      ).outstanding
    }), currency)
}

/**
 * Whether a sale breaks the credit limit of a customer.
 *
 * The limit is the ceiling of the debt of the customer, and the sale adds its
 * own on-account part to it. A limit that is not set (NULL) never breaks.
 *
 * @param unpaidBalance - The money the customer owes today
 * @param saleOnAccount - The part of the sale that is put on the account
 * @param creditLimit - The limit of the customer, or null when there is none
 * @param currency - The currency of the company
 */
export function breaksCreditLimit(
  unpaidBalance: string,
  saleOnAccount: string,
  creditLimit: string | null | undefined,
  currency: string,
): boolean {
  if (creditLimit === null || creditLimit === undefined) return false
  const projected = addMoney(unpaidBalance, saleOnAccount, currency)
  return compareMoney(projected, creditLimit, currency) > 0
}

function parseHoldTransition(
  currency: string,
  release?: string,
  nextHold?: string,
  sourceCurrency?: string | null,
): { releaseAmount: string; nextHoldAmount: string } | null {
  const rawRelease = release ?? '0'
  const rawNextHold = nextHold ?? '0'
  if (compareMoneyExact(rawRelease, '0') < 0 || compareMoneyExact(rawNextHold, '0') < 0) {
    return null
  }
  const hasHoldTransition =
    compareMoneyExact(rawRelease, '0') > 0 || compareMoneyExact(rawNextHold, '0') > 0
  if (hasHoldTransition && sourceCurrency !== currency) return null
  const releaseAmount = roundMoney(rawRelease, currency)
  const nextHoldAmount = roundMoney(rawNextHold, currency)
  if (compareMoneyExact(rawRelease, releaseAmount) !== 0 || compareMoneyExact(rawNextHold, nextHoldAmount) !== 0) {
    return null
  }
  return { releaseAmount, nextHoldAmount }
}

type Buyer = { tenantId: string; customerId: string; currency: string }

/** R3-OFFLINE-RESERVATIONS. Writers hold the customer FOR UPDATE or FOR NO KEY UPDATE
 * through commit. Read-only snapshots hold FOR SHARE while checking eligibility.
 */
/** The ONE bounded company read behind `creditCapacity` and `companyExposure`:
 * offline remainders O, both hold families H and posted debt D, each summed
 * independently inside a single scope elevation. */
async function readCompanyExposureTotals(db: TenantDb, tenantId: string, customerId: string, currency: string): Promise<{
  posted: string
  held: string
  reserved: { amount: string; consumed: boolean; incompatible: boolean }
}> {
  return withScopeElevated(db as unknown as ScopeElevationClient, async () => {
    // `bool_or` answers NULL over zero rows, so both diagnostics are
    // coalesced to false here: an empty allocation set is valid, and the
    // callers (`creditCapacity` falsy checks and `companyExposure`'s boolean
    // contract) never see a null flag.
    const [row] = await db.select({
      amount: sql<string>`coalesce(sum(${assignments.assignedAmount} - ${assignments.consumedAmount}
        - ${assignments.releasedAmount}), 0)::text`,
      consumed: sql<boolean>`coalesce(bool_or(${assignments.consumedAmount} > 0), false)`,
      incompatible: sql<boolean>`coalesce(bool_or(${assignments.currency} <> ${currency} or
        ${assignments.assignedAmount} < ${assignments.consumedAmount} + ${assignments.releasedAmount}), false)`,
    }).from(assignments).where(and(eq(assignments.tenantId, tenantId),
      eq(assignments.customerId, customerId), isNull(assignments.reconciledAt)))
    async function commitments(t: typeof salesOrders | typeof workOrders) {
      const [sum] = await db.select({
        amount: sql<string>`coalesce(sum(${t.creditHeld}),0)::text`,
        invalid: sql<boolean>`coalesce(bool_or(${t.creditCurrency} is distinct from ${currency}), false)`,
      }).from(t).where(and(eq(t.tenantId, tenantId), eq(t.customerId, customerId), sql`${t.creditHeld} > 0`))
      return sum
    }
    const orders = await commitments(salesOrders)
    const work = await commitments(workOrders)
    return {
      posted: await postedDebt(db, tenantId, customerId, currency),
      held: addMoney(orders.amount, work.amount, currency),
      reserved: {
        amount: row.amount,
        consumed: row.consumed,
        incompatible: row.incompatible || orders.invalid || work.invalid,
      },
    }
  })
}

export async function creditCapacity(db: TenantDb, {
  tenantId, customerId, currency, limit, increase, mode, release, nextHold, sourceCurrency,
}: Buyer & {
  limit: string | null; increase: string; mode: 'sale' | 'allocation' | 'reserved';
  release?: string; nextHold?: string; sourceCurrency?: string | null;
}) {
  const { reserved, held, posted } = await readCompanyExposureTotals(db, tenantId, customerId, currency)
  const zero = roundMoney('0', currency)
  const hold = parseHoldTransition(currency, release, nextHold, sourceCurrency)
  if (!hold) return null
  const { releaseAmount, nextHoldAmount } = hold
  if (compareMoney(releaseAmount, held, currency) > 0) return null
  // Debt already transferred to O cannot fund a fresh assignment before reconciliation.
  if (mode === 'allocation' && reserved.consumed) return null
  if (reserved.incompatible) return null
  const exposure = sumMoney([posted, reserved.amount, held], currency)
  const totals = { posted, held, reserved: roundMoney(reserved.amount, currency) }
  if (limit === null) return mode === 'allocation' ? null : { ...totals, remaining: null }
  if (mode === 'allocation' && compareMoney(limit, zero, currency) <= 0) return null
  // Exact replacement check: E - R + H' + I <= L. A zero-increase sale probe
  // renews an offline snapshot; never renew above the limit.
  const baseExposure = subMoney(exposure, releaseAmount, currency)
  const projectedIncrease = addMoney(nextHoldAmount, increase, currency)
  const createsDebt = compareMoney(increase, zero, currency) > 0
  const increasesHold = compareMoney(nextHoldAmount, releaseAmount, currency) > 0
  if ((mode !== 'reserved' || createsDebt || increasesHold) &&
      breaksCreditLimit(baseExposure, projectedIncrease, limit, currency)) return null
  const remaining = compareMoney(limit, exposure, currency) > 0 ? subMoney(limit, exposure, currency) : zero
  return { ...totals, remaining }
}

/** Station 6.8 (031 T018): the plain D + O + H totals of one customer from the
 * same ONE bounded company read that `creditCapacity` uses — no second
 * elevation, no per-invoice queries, no writes. `offlineConsumed` and
 * `incompatible` carry the validity diagnostics of the offline remainders so
 * the summary and the PATCH warning fail closed instead of silently summing
 * rows whose consumed share moved into debt or whose currency does not match
 * the company. `creditCapacity` keeps its exact signatures and behavior. */
export async function companyExposure(db: TenantDb, {
  tenantId, customerId, currency,
}: Buyer): Promise<{
  debt: string
  offline: string
  holds: string
  offlineConsumed: boolean
  incompatible: boolean
}> {
  const { posted, held, reserved } = await readCompanyExposureTotals(db, tenantId, customerId, currency)
  return {
    debt: posted,
    offline: roundMoney(reserved.amount, currency),
    holds: held,
    offlineConsumed: reserved.consumed,
    incompatible: reserved.incompatible,
  }
}

/** Caller holds UPDATE or NO KEY UPDATE on the customer before the invoice counter. */
export async function guardReservedInvoice(db: TenantDb, {
  tenantId, customerId, total, paid, currency, supplied, clientTotal, release, nextHold, sourceCurrency,
}: Omit<Buyer,'customerId'> & {
  customerId?:string|null; total:string; paid:string; supplied?:string|null; clientTotal?:string|number;
  release?: string; nextHold?: string; sourceCurrency?: string | null;
}) {
  const gross = minorFromAmount(total, currency)
  const deferred = gross > minorFromAmount(paid, currency)
  checkBuyer(customerId, deferred, 'source', supplied)
  if (clientTotal !== undefined && gross !== minorFromAmount(clientTotal, currency)) throw uomError('UOM_TOTAL_MISMATCH')
  if (!customerId) return
  const [buyer] = await db.select({ limit: customers.creditLimit, status: customers.blockStatus }).from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, customerId), isNull(customers.archivedAt)))
  if (!buyer) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')
  if (buyer.status === 'full') throw new CustomerError('CUSTOMER_FULLY_BLOCKED')
  const zero = roundMoney('0', currency)
  const hold = parseHoldTransition(currency, release, nextHold, sourceCurrency)
  if (!hold) throw new CustomerError('CREDIT_LIMIT_EXCEEDED')
  const { releaseAmount, nextHoldAmount } = hold
  const increasesHold = compareMoney(nextHoldAmount, releaseAmount, currency) > 0
  if (!deferred && !increasesHold) return
  if (buyer.status === 'credit_only') throw new CustomerError('CUSTOMER_CREDIT_BLOCKED')
  const increase = deferred ? subMoney(total, paid, currency) : zero
  if (!await creditCapacity(db, {
    tenantId, customerId, currency, limit: buyer.limit, increase, mode: 'reserved',
    release, nextHold, sourceCurrency,
  })) {
    throw new CustomerError('CREDIT_LIMIT_EXCEEDED')
  }
}

/** Financial writers serialize invoice state first, then all affected buyers in UUID order.
 * A reversal can put an account over its revised limit. Preserve that evidence and let
 * the next capacity check read the committed ledger instead of adjusting a second balance.
 */
export async function lockInvoiceExposure(db: Pick<TenantDb, 'select'>, tenantId: string, ids: string[]) {
  if (!ids.length) return
  const invoices = await db.select({ buyer: sales.customerId }).from(sales)
    .where(and(eq(sales.tenantId, tenantId), inArray(sales.id, ids))).orderBy(sales.id).for('update')
  const buyers = [...new Set(invoices.flatMap(row => row.buyer ? [row.buyer] : []))]
  if (buyers.length) await db.select({ id: customers.id }).from(customers)
    .where(and(eq(customers.tenantId, tenantId), inArray(customers.id, buyers))).orderBy(customers.id).for('update')
}

export async function lockJournalExposure(db: Pick<TenantDb, 'select'>, tenantId: string, entryId: string) {
  const refs = await db.select({ id: paymentEntryReferences.referenceId }).from(paymentEntryReferences)
    .innerJoin(journalEntryItems, and(eq(journalEntryItems.tenantId, tenantId),
      eq(journalEntryItems.id, paymentEntryReferences.sourceJeItemId)))
    .where(and(eq(paymentEntryReferences.tenantId, tenantId), eq(journalEntryItems.journalEntryId, entryId),
      eq(paymentEntryReferences.referenceType, 'sale')))
  await lockInvoiceExposure(db, tenantId, refs.map(ref => ref.id))
}

/** Payment entries precede journal parents, then invoices and their buyers.
 * Discover immutable item ownership first. Recheck status under the parent lock.
 */
export async function lockReconciliationJournals(db: Pick<TenantDb, 'select'>, tenantId: string,
  rows: Array<{ sourceJeItemId?: string | null; referenceType: string; referenceId: string }>) {
  const ids = new Set<string>()
  for (const row of rows) {
    if (row.sourceJeItemId) ids.add(row.sourceJeItemId)
    if (row.referenceType === 'journal_entry') ids.add(row.referenceId)
  }
  const locked = new Map<string, { id: string; status: string }>()
  if (!ids.size) return locked
  const items = await db.select({ id: journalEntryItems.id, parent: journalEntryItems.journalEntryId })
    .from(journalEntryItems).where(and(eq(journalEntryItems.tenantId, tenantId), inArray(journalEntryItems.id, [...ids])))
  if (!items.length) return locked
  // Station 0189: reconcile and unreconcile change neither the keys of the
  // parents nor remove the parents, so NO KEY UPDATE is enough, and it stays
  // compatible with RI_FKey_noaction_del (KEY SHARE) of DELETE
  // fiscal-years/[id], since a journal entry names its fiscal year.
  const parents = await db.select({ id: journalEntries.id, status: journalEntries.status }).from(journalEntries)
    .where(and(eq(journalEntries.tenantId, tenantId), inArray(journalEntries.id, items.map(item => item.parent))))
    .orderBy(journalEntries.id).for('no key update')
  const byId = new Map(parents.map(parent => [parent.id, parent]))
  for (const item of items) {
    const parent = byId.get(item.parent)
    if (parent) locked.set(item.id, parent)
  }
  return locked
}
