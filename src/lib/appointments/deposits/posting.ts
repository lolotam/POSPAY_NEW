import { and, eq } from 'drizzle-orm'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'
import { createExactGLEntries, type ExactGLEntryInput } from '@/lib/accounting/gl'
import { resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { postIfEnabled } from '@/lib/accounting/post-if-enabled'
import { chartOfAccounts, serviceDepositEvents } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { logActivityTx } from '@/lib/utils/activity-log'
import { publishBooking } from '../booking/create'
import { depositMinor } from './balance'
import { sumMoney } from '@/lib/money'

type DepositEvent = typeof serviceDepositEvents.$inferInsert

/**
 * The account the money of a collection landed on.
 *
 * The receipt of a collection carries the account it came in through, and that
 * account is the one the money is booked on when the collection was never
 * booked: the money that came in through the drawer is money of the drawer,
 * and the money that came in through the bank is money of the bank. A receipt
 * without an account (a company that had no bank account when it collected
 * through a payment link) falls back on the account of its own method: the
 * cash account for the drawer, the bank account of the company for the rest.
 *
 * @param tx - The transaction of the company
 * @param tenantId - The company of the deposit
 * @param currency - The currency of the deposit
 * @param method - The way the money came in
 * @param tenderAccountId - The account the receipt carries
 */
export async function depositCollectionAccount(tx: TenantDb, tenantId: string, currency: string,
  method: string | null, tenderAccountId: string | null): Promise<string | null> {
  if (tenderAccountId) return tenderAccountId
  if (method === 'cash') {
    const settings = await readCustomerAdvancesAccount(tx, tenantId)
    return settings.cashAccountId
  }
  return resolveBankAccountId(tx, tenantId, currency)
}
type AuditEvidence = {
  appointmentId: string
  customerId: string
  collectingBranchId: string | null
  currentBookingBranchId: string
  initiatorId: string | null
  purpose: string
  status: string
  beforeLiability: string
  afterLiability: string
  cashRegisterId?: string
  destinationLastFour?: string
  payoutReference?: string
  gatewayReference?: string
}

type DepositPosting = {
  date: string
  fiscalYearId?: string | null
  /** The account the money landed on. A company that books nothing needs none. */
  tenderAccountId?: string
  originalAdvanceAccountId?: string
  /**
   * The receipts that fund the money of the event, with the share of each of
   * them.
   *
   * The money of a receipt that WAS booked is the money of the liability of
   * the customer, and only that share is booked when the money leaves the
   * deposit: the money of a receipt that was never booked carries no voucher,
   * so there is nothing to reverse for it and no liability is invented for it.
   */
  allocations?: { accountId: string | null; amount: string; posted: boolean }[]
}

function designation(currency: string, root: string, type?: string) {
  return (account: { currency: string; root_type: string; account_type: string } | null) => {
    if (!account || account.currency !== currency || account.root_type !== root ||
        (type && account.account_type !== type)) throw new Error('DEPOSIT_GL_ACCOUNTS_INVALID')
  }
}

/** Called in the locked business transaction. Invoke the returned publisher only after commit. */
export async function appendDepositEvent(
  tx: TenantDb,
  input: DepositEvent & { id: string },
  audit: AuditEvidence,
  posting?: DepositPosting,
) {
  depositMinor(input.amount, input.currency)
  const direction = input.kind === 'refund' ? 'out' : 'in'
  const receiptMovement = ['collect', 'adjust_in', 'refund'].includes(input.kind)
  if (receiptMovement !== Boolean(posting)) throw new Error('DEPOSIT_POSTING_EVIDENCE_REQUIRED')
  const source = input.sourceEventId && (await tx.select({
    method: serviceDepositEvents.method,
    advanceAccountId: serviceDepositEvents.advanceAccountId,
    postingState: serviceDepositEvents.postingState,
  }).from(serviceDepositEvents).where(and(eq(serviceDepositEvents.tenantId, input.tenantId),
    eq(serviceDepositEvents.depositId, input.depositId), eq(serviceDepositEvents.id, input.sourceEventId))))[0]
  const config = posting && await readCustomerAdvancesAccount(tx, input.tenantId)
  const advance = direction === 'out' ? source && source.advanceAccountId
    : posting?.originalAdvanceAccountId ?? config?.advanceAccountId
  const tender = posting?.tenderAccountId ?? input.tenderAccountId
  const tenderType = input.method === 'cash' ? 'cash'
    : input.method && input.method !== 'online' ? 'bank' : undefined
  // The ledger follows the events of the deposit, not the switch of the
  // company: a source that was never booked carries no voucher, so a payout of
  // it is not booked either (there is no posting to reverse) and no liability
  // is invented for it.
  // The legs of the payout: the money of every receipt that WAS booked. A
  // payout that is bigger than the money of the booked receipts books only
  // the booked share: the money of a receipt that was never booked carries no
  // voucher, so a payout of it is not booked either (there is no posting to
  // reverse) and no liability is invented for it.
  const allocations = posting?.allocations
  const bookedLegs = direction === 'out'
    ? (allocations?.length
        ? allocations.filter(part => part.posted && part.accountId)
          .map(part => ({ accountId: part.accountId as string, amount: part.amount }))
        : (source && source.postingState === 'posted' && source.advanceAccountId
            ? [{ accountId: source.advanceAccountId, amount: input.amount }]
            : []))
    : []
  const booked = direction !== 'out' || bookedLegs.length > 0
  if (posting && !config?.autoPostSales && posting.tenderAccountId) {
    // KEY SHARE and not SHARE: the account of the ledger is taken FOR NO KEY
    // UPDATE by the writers of the vouchers, and SHARE would wait for them
    // (the order of docs/pospay/LOCK_ORDER.md).
    const [account] = await tx.select().from(chartOfAccounts).where(and(eq(chartOfAccounts.tenantId, input.tenantId),
      eq(chartOfAccounts.id, posting.tenderAccountId))).for('key share')
    if (!account || !account.isActive || account.isGroup || account.currency !== input.currency
      || account.rootType !== 'asset' || (tenderType && account.accountType !== tenderType)) {
      throw new Error('DEPOSIT_GL_ACCOUNTS_INVALID')
    }
  }
  const autoPostSales = config?.autoPostSales === true
  const { destinationLastFour, ...evidence } = audit
  // The audit row is written BEFORE the voucher: the insert takes the lock of
  // the counter of the company (the tracked tables update it), and the counter
  // comes before the accounts of the ledger in the order of the locks.
  await logActivityTx(tx, {
    tenantId: input.tenantId, userId: input.actorId ?? undefined, entityId: input.depositId,
    entityType: 'service-deposit', action: 'update', createdAt: input.occurredAt,
    metadata: {
      ...evidence, tenantId: input.tenantId, depositId: input.depositId, eventId: input.id,
      sourceEventId: input.sourceEventId, originalMethod: source ? source.method : input.method,
      actualMethod: input.method, amount: input.amount, currency: input.currency, kind: input.kind,
      operationId: input.operationId, occurredAt: input.occurredAt, confirmerId: input.actorId,
      bankAccountId: input.method === 'cash' ? null : tender, openingEntryId: input.posOpeningEntryId,
      maskedDestination: destinationLastFour && /^[A-Za-z0-9]{1,4}$/.test(destinationLastFour)
        ? `••••${destinationLastFour}` : null,
      payoutReference: audit.payoutReference ?? input.transferReference,
      reason: input.reason, approverId: input.approverId,
      postingState: receiptMovement ? (autoPostSales && booked ? 'posted' : 'disabled') : input.postingState,
      advanceAccountId: receiptMovement ? advance : input.advanceAccountId,
    },
  })
  await postIfEnabled(config ?? null, async () => {
    // A source that was never booked carries no voucher: there is nothing to
    // reverse for it, and no liability is invented for it.
    if (!booked) return 'skipped'
    if (!posting || !tender) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
    if (direction === 'out') {
      // The money that leaves the deposit is taken off the liability of every
      // receipt that was booked, and the tender is credited with the sum of
      // those shares: the liability of the customer goes down by exactly the
      // money that was booked for it.
      if (bookedLegs.some(leg => leg.accountId === tender)) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
      const legs: ExactGLEntryInput[] = bookedLegs.map(leg => ({
        accountId: leg.accountId, debit: leg.amount, credit: '0',
      }))
      const total = sumMoney(legs.map(leg => leg.debit), input.currency)
      const tenderLeg: ExactGLEntryInput = { accountId: tender, debit: '0', credit: total }
      return createExactGLEntries(tx, {
        tenantId: input.tenantId, postingDate: posting.date, fiscalYearId: posting.fiscalYearId,
        voucherType: 'service_deposit', voucherId: input.id, entries: [...legs, tenderLeg],
        accounts: [
          ...legs.map(leg => ({ accountId: leg.accountId, check: designation(input.currency, 'liability') })),
          { accountId: tender, check: designation(input.currency, 'asset', tenderType) },
        ],
      })
    }
    if (!advance || advance === tender) throw new Error('DEPOSIT_GL_ACCOUNTS_MISSING')
    const depositLeg: ExactGLEntryInput = {
      accountId: advance, debit: '0', credit: input.amount,
    }
    const tenderLeg: ExactGLEntryInput = { accountId: tender, debit: depositLeg.credit, credit: depositLeg.debit }
    return createExactGLEntries(tx, {
      tenantId: input.tenantId, postingDate: posting.date, fiscalYearId: posting.fiscalYearId,
      voucherType: 'service_deposit', voucherId: input.id, entries: [depositLeg, tenderLeg],
      accounts: [
        { accountId: advance, check: designation(input.currency, 'liability') },
        { accountId: tender, check: designation(input.currency, 'asset', tenderType) },
      ],
    })
  })
  const postingState = receiptMovement ? (autoPostSales && booked ? 'posted' : 'disabled') : input.postingState
  await tx.insert(serviceDepositEvents).values({
    ...input, advanceAccountId: receiptMovement ? advance || null : input.advanceAccountId,
    tenderAccountId: tender, postingState,
  })
  return () => publishBooking(input.tenantId, audit.appointmentId, 'updated',
    [audit.currentBookingBranchId, audit.collectingBranchId ?? audit.currentBookingBranchId])
}
