/** @jest-environment node */

/**
 * Station 3.4: the money of a NEW gift card is funded by real money only, and
 * only the part of a tender that funds the gift card is bound to that rule.
 *
 * A mixed cart (an ordinary item and a new gift card) paid with several
 * tenders keeps one debit line per tender:
 *
 * - the part of a tender that funds the new gift card goes through the
 *   account rules of the gift card funding (a real money account of the
 *   company: the cash of the drawer or a bank account);
 * - the part that pays for the ordinary goods goes through the ordinary path
 *   of its own method, the way it always did.
 *
 * Before the fix, EVERY tender of a sale that sells a gift card went through
 * the rules of the gift card funding. A card tender that only paid for the
 * ordinary goods was therefore refused with GL_ACCOUNTS_MISSING (a company
 * without a bank account) or GL_ACCOUNT_INVALID (a card settlement account
 * that is not a bank account), even when the cash had already funded the gift
 * card in full.
 *
 * The tests below post the voucher of the sale against PGlite, so they read
 * the lines the ledger really wrote.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const connect = async () => pool.connect()
    return {
      ...pool,
      connect,
      query: async (q: never, v?: never[]) => (await connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => null),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => '55555555-5555-4555-8555-5555555555a1'),
}))

// The voucher of the sale is written through the GL, which broadcasts the
// change: the real module fires an HTTP request that fails in the sandbox and
// lands after the tests are done, which fails the run of the suite.
jest.mock('@/lib/websocket/broadcast', () => ({
  registerBroadcastProcessor: jest.fn(),
  registerAccountBroadcastProcessor: jest.fn(),
  registerUserScopeChangedProcessor: jest.fn(),
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { GiftCardTenderIsLiabilityError } from '@/lib/accounting/gl-refusal'

const TENANT_ID = '11111111-1111-4111-8111-1111111111a1'
const FY_ID = '22222222-2222-4222-8222-2222222222a1'
const ACC_CASH = '33333333-3333-4333-8333-3333333333a1'
/** The account of the card settlement of the company: money in transit. */
const ACC_CLEARING = '33333333-3333-4333-8333-3333333333a2'
const ACC_BANK = '33333333-3333-4333-8333-3333333333a3'
const ACC_RECEIVABLE = '33333333-3333-4333-8333-3333333333a4'
const ACC_INCOME = '33333333-3333-4333-8333-3333333333a5'
const ACC_GIFT_LIABILITY = '33333333-3333-4333-8333-3333333333a6'
const MODE_CARD = '44444444-4444-4444-8444-4444444444a1'
const MODE_CARD_ON_BANK = '44444444-4444-4444-8444-4444444444a2'
const SALE_ID = '55555555-5555-4555-8555-5555555555a1'
const CURRENCY = 'KWD'
const POSTING_DATE = '2026-12-18'

/** One line of the voucher of the sale, as the ledger wrote it. */
interface VoucherLine {
  accountId: string
  debit: number
  credit: number
}

/** The lines of the voucher of the sale. */
async function voucherLines(): Promise<VoucherLine[]> {
  const rows = await db
    .select({
      accountId: schema.glEntries.accountId,
      debit: schema.glEntries.debit,
      credit: schema.glEntries.credit,
    })
    .from(schema.glEntries)
    .where(eq(schema.glEntries.voucherId, SALE_ID))
  return rows.map((row) => ({
    accountId: row.accountId,
    debit: Number(row.debit),
    credit: Number(row.credit),
  }))
}

/** The sum of one side of the voucher. */
function total(lines: VoucherLine[], side: 'debit' | 'credit'): number {
  return lines.reduce((sum, line) => sum + line[side], 0)
}

/** A sale of a mixed cart: ordinary goods and a new gift card. */
async function postMixedCart(options: {
  tenders: { method: string; amount: string }[]
  giftCardItemAmount: string
  total?: string
  amountPaid?: string
  creditAmount?: string
}) {
  const totalAmount = options.total ?? '15.000'
  return db.transaction((tx) =>
    postSaleToGL(tx, TENANT_ID, {
      saleId: SALE_ID,
      invoiceNumber: 'INV-GC-0001',
      saleDate: POSTING_DATE,
      subtotal: totalAmount,
      tax: 0,
      discount: 0,
      total: totalAmount,
      amountPaid: options.amountPaid ?? totalAmount,
      creditAmount: options.creditAmount ?? '0',
      costOfGoodsSold: 0,
      paymentMethod: 'cash',
      tenders: options.tenders,
      giftCardItemAmount: options.giftCardItemAmount,
    }),
  )
}

/** The card mode of payment of the company, on the account it settles on. */
async function mapCardOn(accountId: string): Promise<void> {
  await db.insert(schema.modesOfPayment).values({
    id: MODE_CARD,
    tenantId: TENANT_ID,
    name: 'Card',
    type: 'general',
    methodKey: 'card',
    defaultAccountId: accountId,
    isEnabled: true,
  })
}

describe('Station 3.4: the money of a new gift card is funded by real money only (PGlite)', () => {
  beforeAll(async () => {
    // The role switch is skipped in this test: the assertions are about what
    // the posting code writes, not about RLS.
    delete process.env.DATABASE_APP_ROLE

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Gift Card Funding',
      slug: 'gift-card-funding',
      email: 'owner@gift-card-funding.test',
      businessType: 'retail',
      currency: CURRENCY,
      timezone: 'UTC',
    })
    await db.insert(schema.fiscalYears).values({
      id: FY_ID,
      tenantId: TENANT_ID,
      name: '2020-2035',
      startDate: '2020-01-01',
      endDate: '2035-12-31',
      isClosed: false,
    })
    await db.insert(schema.chartOfAccounts).values([
      { id: ACC_CASH, tenantId: TENANT_ID, currency: CURRENCY, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
      { id: ACC_CLEARING, tenantId: TENANT_ID, currency: CURRENCY, name: 'Card Settlement', accountNumber: '1230', rootType: 'asset', accountType: 'current_asset' },
      { id: ACC_BANK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
      { id: ACC_RECEIVABLE, tenantId: TENANT_ID, currency: CURRENCY, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
      { id: ACC_INCOME, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
      { id: ACC_GIFT_LIABILITY, tenantId: TENANT_ID, currency: CURRENCY, name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
    ])
    // The company keeps NO default bank account: a card tender that only pays
    // for the ordinary goods of the sale falls back on the cash account, the
    // way it always did.
    await db.insert(schema.accountingSettings).values({
      tenantId: TENANT_ID,
      defaultCashAccountId: ACC_CASH,
      defaultReceivableAccountId: ACC_RECEIVABLE,
      defaultIncomeAccountId: ACC_INCOME,
      defaultGiftCardLiabilityAccountId: ACC_GIFT_LIABILITY,
      currentFiscalYearId: FY_ID,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  }, 240_000)

  afterAll(async () => {
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
    await db.delete(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
  })

  it('posts a card tender that only pays for the ordinary goods on the account of its own method', async () => {
    // 10.000 of ordinary goods and a new gift card of 5.000, paid with 5.000
    // of cash (the cash funds the gift card in full) and 10.000 with the card.
    await postMixedCart({
      tenders: [{ method: 'cash', amount: '5.000' }, { method: 'card', amount: '10.000' }],
      giftCardItemAmount: '5.000',
    })

    const lines = await voucherLines()
    // The voucher balances: the money of the sale is neither lost nor doubled.
    expect(total(lines, 'debit')).toBe(total(lines, 'credit'))
    // The cash funded the new gift card.
    expect(lines).toContainEqual({ accountId: ACC_CASH, debit: 5, credit: 0 })
    // The card paid for the ordinary goods: the company has no bank account,
    // so the money of the card falls back on the cash account.
    expect(lines).toContainEqual({ accountId: ACC_CASH, debit: 10, credit: 0 })
    // The money of the gift card is the liability of the gift cards, and the
    // ordinary goods are the revenue.
    expect(lines).toContainEqual({ accountId: ACC_GIFT_LIABILITY, debit: 0, credit: 5 })
    expect(lines).toContainEqual({ accountId: ACC_INCOME, debit: 0, credit: 10 })
  })

  it('posts a card tender that only pays for the ordinary goods on the card settlement account of the company', async () => {
    await mapCardOn(ACC_CLEARING)

    await postMixedCart({
      tenders: [{ method: 'cash', amount: '5.000' }, { method: 'card', amount: '10.000' }],
      giftCardItemAmount: '5.000',
    })

    const lines = await voucherLines()
    expect(total(lines, 'debit')).toBe(total(lines, 'credit'))
    // The money of the card settles on the account of the card settlement of
    // the company: that account is not a bank account, and it never has to be
    // for a tender that does not fund the gift card.
    expect(lines).toContainEqual({ accountId: ACC_CLEARING, debit: 10, credit: 0 })
    expect(lines).toContainEqual({ accountId: ACC_CASH, debit: 5, credit: 0 })
    expect(lines.some((line) => line.accountId === ACC_BANK)).toBe(false)
  })

  it('still refuses a card tender that funds the new gift card when the card settles on an account that is not a bank account', async () => {
    await mapCardOn(ACC_CLEARING)

    // The card is the first tender: it funds the gift card, and the money of
    // a gift card has to land on a bank account of the company.
    await expect(
      postMixedCart({
        tenders: [{ method: 'card', amount: '10.000' }, { method: 'cash', amount: '5.000' }],
        giftCardItemAmount: '5.000',
      }),
    ).rejects.toBeInstanceOf(GLAccountInvalidError)

    expect(await voucherLines()).toHaveLength(0)
  })

  it('keeps the money of a card tender that funds the gift card and the ordinary goods at the same time', async () => {
    await db.insert(schema.modesOfPayment).values({
      id: MODE_CARD_ON_BANK,
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACC_BANK,
      isEnabled: true,
    })

    // The card pays 5.000 for the gift card and 5.000 for the ordinary goods.
    await postMixedCart({
      tenders: [{ method: 'card', amount: '10.000' }, { method: 'cash', amount: '5.000' }],
      giftCardItemAmount: '5.000',
    })

    const lines = await voucherLines()
    expect(total(lines, 'debit')).toBe(total(lines, 'credit'))
    // Both parts of the card tender are money of the bank: the tender keeps
    // its gross amount, and no decimal of it is lost or written twice.
    expect(lines).toContainEqual({ accountId: ACC_BANK, debit: 10, credit: 0 })
    expect(lines).toContainEqual({ accountId: ACC_CASH, debit: 5, credit: 0 })
    expect(lines).toContainEqual({ accountId: ACC_GIFT_LIABILITY, debit: 0, credit: 5 })
    expect(lines).toContainEqual({ accountId: ACC_INCOME, debit: 0, credit: 10 })
  })

  it('refuses a new gift card that the money in does not pay for', async () => {
    // 5.000 of ordinary goods and a new gift card of 10.000, paid with 5.000
    // of cash and 5.000 of the store credit of the customer: the store credit
    // would fund the gift card, and a new gift card is funded by real money
    // only. The route of the sale refuses the sale before it opens its
    // transaction; the ledger refuses the voucher on its own.
    await expect(
      postMixedCart({
        tenders: [{ method: 'cash', amount: '5.000' }, { method: 'gift_card', amount: '5.000' }],
        giftCardItemAmount: '10.000',
        total: '15.000',
        amountPaid: '10.000',
        creditAmount: '5.000',
      }),
    ).rejects.toBeInstanceOf(GiftCardTenderIsLiabilityError)

    expect(await voucherLines()).toHaveLength(0)
  })
})
