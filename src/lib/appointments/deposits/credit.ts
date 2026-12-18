import { and, eq } from 'drizzle-orm'
import { customerCreditTransactions, customers } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { fromMinor, toMinor } from '@/lib/money/money'
import { sumMoney } from '@/lib/money'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { createExactGLEntries } from '@/lib/accounting/gl'

export async function convertDepositCredit(tx: TenantDb, input: {
  tenantId: string; customerId: string; sourceId: string; actorId: string; eventId: string
  amount: string; currency: string
  /**
   * The share of every receipt that funds the credit.
   *
   * A receipt that WAS booked carries the liability of the customer: the
   * money moves from that liability to the liability of the store credit of
   * the customer. A receipt that was NEVER booked carries no voucher: the
   * money is booked now, on the account it came in through, against the
   * liability of the store credit of the customer.
   */
  allocations: { accountId: string | null; amount: string; posted: boolean }[]
  date: string
}) {
  const key = and(eq(customers.tenantId, input.tenantId), eq(customers.id, input.customerId))
  const [customer] = await tx.select({ balance: customers.balance }).from(customers).where(key).for('update')
  if (!customer) throw new Error('DEPOSIT_CHECKOUT_BALANCE')
  const balance = fromMinor(toMinor(customer.balance ?? '0', input.currency) + toMinor(input.amount, input.currency),
    input.currency)
  const settings = await readCustomerAdvancesAccount(tx, input.tenantId)
  // The row of the credit is written BEFORE the voucher: the insert takes the
  // lock of the counter of the company, and the counter comes before the
  // accounts of the ledger in the order of the locks.
  const [credit] = await tx.insert(customerCreditTransactions).values({
    tenantId: input.tenantId, customerId: input.customerId, type: 'add', amount: input.amount,
    balanceAfter: balance, referenceType: 'service_deposit', referenceId: input.sourceId, createdBy: input.actorId,
  }).returning({ id: customerCreditTransactions.id })
  if (settings?.autoPostSales) {
    const target = settings.advanceAccountId
    // Station 4.11 (Carbon round 4, finding 4): a company that books its
    // sales needs an account for EVERY receipt that funds the credit, and it
    // needs the Customer Advances account of the company. A receipt whose
    // account is missing is REFUSED here (DEPOSIT_GL_ACCOUNTS_MISSING), never
    // dropped in silence: the money of the customer would leave the deposit
    // without a voucher, and the ledger would carry a debit on Customer
    // Advances with no credit against it.
    if (!target || !input.allocations.length || input.allocations.some(part => !part.accountId)) {
      throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
    }
    // The money of a receipt that WAS booked moves from the liability it was
    // booked on to the liability of the store credit of the customer: the
    // money of the customer stays outstanding (FR-005). The money of a
    // receipt that was NEVER booked carries no voucher, so it is booked now,
    // on the account it came in through, against the liability of the store
    // credit of the customer.
    const booked = input.allocations.filter(part => part.accountId && part.posted && part.accountId !== target)
    const collected = input.allocations.filter(part => part.accountId && !part.posted)
    const legs = [...booked, ...collected]
    if (legs.length) {
      const liability = (account: { currency: string; root_type: string } | null) => {
        if (!account || account.currency !== input.currency || account.root_type !== 'liability') {
          throw new Error('DEPOSIT_GL_ACCOUNTS_INVALID')
        }
      }
      const asset = (account: { currency: string; root_type: string } | null) => {
        if (!account || account.currency !== input.currency || account.root_type !== 'asset') {
          throw new Error('DEPOSIT_GL_ACCOUNTS_INVALID')
        }
      }
      const bookedAccounts = [...new Set(booked.map(part => part.accountId!))]
      const collectedAccounts = [...new Set(collected.map(part => part.accountId!))]
      await createExactGLEntries(tx, {
        tenantId: input.tenantId, postingDate: input.date, voucherType: 'service_deposit', voucherId: input.eventId,
        entries: [
          ...legs.map(part => ({ accountId: part.accountId!, debit: part.amount, credit: '0' })),
          { accountId: target, debit: '0', credit: sumMoney(legs.map(part => part.amount), input.currency) },
        ],
        accounts: [
          ...bookedAccounts.map(accountId => ({ accountId, check: liability })),
          ...collectedAccounts.map(accountId => ({ accountId, check: asset })),
          { accountId: target, check: liability },
        ],
      })
    }
  }
  await tx.update(customers).set({ balance }).where(key)
  return credit.id
}
