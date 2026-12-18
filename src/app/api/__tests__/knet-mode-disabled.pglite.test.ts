/** @jest-environment node */

/**
 * R36 (fix round 5): a mode of payment of KNET that the owner switched off
 * never takes control of the posting of a KNET amount, and the SQL and the
 * helper of the method of payment read the SAME key.
 *
 * Two cases are proved here:
 *
 * - a mode of payment of KNET that is DISABLED is not a mapping: the money of
 *   a KNET amount lands on the bank account of the company, never on the
 *   account of the disabled row, and a disabled row that points at the cash
 *   account never refuses the payment;
 * - a key of a mode of payment that carries a whitespace the class of POSIX
 *   does not remove (a non-breaking space, a byte order mark) is read the
 *   same way by the SQL and by the helper of the method of payment.
 *
 * The suite runs on PGlite (an in-process Postgres): no server, no secret.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    const connect = async () => {
      const client = await pool.connect()
      return {
        ...client,
        query: async (
          q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
          v?: unknown[],
        ) => client.query(q, v),
      }
    }
    return {
      ...pool,
      connect,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => null),
  resolveUserId: jest.fn(async () => null),
  resolveUserIdRequired: jest.fn(async () => {
    throw new Error('No person in the session of the test')
  }),
}))

import { closeAllPools, db } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { createGLEntries } from '@/lib/accounting/gl'
import { resolveKnetBankAccount } from '@/lib/accounting/knet-bank-account'
import { isKnet } from '@/lib/accounting/knet-method'
import { ensureKnetModeOfPayment, readKnetModeAccountId } from '@/lib/accounting/modes-of-payment'

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const FY_ID = '99999999-9999-4999-8999-9999999999c1'

const ACC_CASH = 'bb111111-1111-4111-8111-111111111111'
const ACC_BANK = 'bb222222-2222-4222-8222-222222222222'
const ACC_INCOME = 'bb444444-4444-4444-8444-444444444444'
const ACC_BANK_SECOND = 'bbdddddd-dddd-4ddd-8ddd-dddddddddddd'

const SALE_ID = 'a1111111-1111-4111-8111-111111111111'
const CURRENCY = 'KWD'
const POSTING_DATE = '2026-12-15'

/** The mode of payment of KNET of the company, as the owner left it. */
async function seedKnetMode(values: {
  methodKey?: string
  defaultAccountId?: string | null
  isEnabled: boolean
}): Promise<void> {
  await db.insert(schema.modesOfPayment).values({
    tenantId: TENANT_ID,
    name: 'KNET',
    type: 'bank',
    methodKey: values.methodKey ?? 'knet',
    defaultAccountId: values.defaultAccountId ?? null,
    isEnabled: values.isEnabled,
    sortOrder: 5,
  })
}

async function glRows(): Promise<Array<typeof schema.glEntries.$inferSelect>> {
  return db
    .select()
    .from(schema.glEntries)
    .where(eq(schema.glEntries.tenantId, TENANT_ID))
}

async function knetModes(): Promise<Array<typeof schema.modesOfPayment.$inferSelect>> {
  return db
    .select()
    .from(schema.modesOfPayment)
    .where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
}

describe('R36: the mode of payment of KNET that is disabled (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    // The role switch is skipped in this test: the assertions are about what
    // the posting code writes, not about RLS.
    delete process.env.DATABASE_APP_ROLE

    pglite = await createMigratedPglite()

    await db.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'R36 KNET Disabled',
      slug: 'r36-knet-disabled',
      email: 'owner@r36-disabled.test',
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
      { id: ACC_BANK, tenantId: TENANT_ID, currency: CURRENCY, name: 'Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
      { id: ACC_BANK_SECOND, tenantId: TENANT_ID, currency: CURRENCY, name: 'Bank (secondary)', accountNumber: '1220', rootType: 'asset', accountType: 'bank' },
      { id: ACC_INCOME, tenantId: TENANT_ID, currency: CURRENCY, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    ])
    await db.insert(schema.accountingSettings).values({
      tenantId: TENANT_ID,
      defaultCashAccountId: ACC_CASH,
      defaultBankAccountId: ACC_BANK,
      defaultIncomeAccountId: ACC_INCOME,
      currentFiscalYearId: FY_ID,
      autoPostSales: true,
      autoPostPurchases: true,
    })
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await db.delete(schema.glEntries).where(eq(schema.glEntries.tenantId, TENANT_ID))
    await db.delete(schema.modesOfPayment).where(eq(schema.modesOfPayment.tenantId, TENANT_ID))
  })

  // ─────────────────────────────────────────────────────────────────────
  // 1. The mode of payment of KNET that the owner switched off.
  // ─────────────────────────────────────────────────────────────────────
  describe('the mode of payment of KNET that the owner switched off', () => {
    it('resolves the bank account of the company, not the account of the disabled row', async () => {
      await seedKnetMode({ defaultAccountId: ACC_BANK_SECOND, isEnabled: false })

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )

      expect(accountId).toBe(ACC_BANK)
    })

    it('never posts the money of a KNET amount on the account of the disabled row', async () => {
      await seedKnetMode({ defaultAccountId: ACC_BANK_SECOND, isEnabled: false })

      await db.transaction(async (tx) => {
        const accountId = await resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK })
        await createGLEntries(tx, {
          tenantId: TENANT_ID,
          postingDate: POSTING_DATE,
          voucherType: 'sale',
          voucherId: SALE_ID,
          fiscalYearId: FY_ID,
          currency: CURRENCY,
          entries: [
            { accountId, debit: '10.000', paymentTag: 'knet' as const },
            { accountId: ACC_INCOME, credit: '10.000' },
          ],
        })
      })

      const rows = await glRows()
      expect(rows).toContainEqual(expect.objectContaining({ accountId: ACC_BANK, debit: '10.000' }))
      expect(rows.some((row) => row.accountId === ACC_BANK_SECOND)).toBe(false)
    })

    it('accepts a KNET payment when the disabled row points at the cash account', async () => {
      await seedKnetMode({ defaultAccountId: ACC_CASH, isEnabled: false })

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )

      expect(accountId).toBe(ACC_BANK)
    })

    it('never reads the account of the disabled row as the account of the mode of payment', async () => {
      await seedKnetMode({ defaultAccountId: ACC_BANK_SECOND, isEnabled: false })

      // A disabled row is not a mapping.
      expect(await readKnetModeAccountId(db, TENANT_ID)).toBeNull()

      // The helper that makes sure the row exists never takes the account of
      // the disabled row either.
      const accountId = await db.transaction(async (tx) => ensureKnetModeOfPayment(tx, TENANT_ID, ACC_BANK))
      expect(accountId).toBe(ACC_BANK)
    })

    it('leaves the disabled row of the company alone', async () => {
      await seedKnetMode({ defaultAccountId: ACC_BANK_SECOND, isEnabled: false })

      await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )

      const modes = await knetModes()
      expect(modes).toHaveLength(1)
      expect(modes[0].isEnabled).toBe(false)
      expect(modes[0].defaultAccountId).toBe(ACC_BANK_SECOND)
    })

    // Fix round 3 (P2): the row of KNET the owner switched off is found
    // whatever its key was written with. The unique index of the method is
    // built on the RAW `method_key`, so an insert that does not find the
    // disabled row writes a SECOND, enabled KNET row next to it.
    it.each([
      ['spaces around the key', ' KNET '],
      ['an upper case key', 'KNET'],
      ['a non-breaking space before the key', '\u00A0knet'],
      ['a byte order mark before the key', '\uFEFFknet'],
    ])('leaves the disabled row alone when its key carries %s', async (_label, methodKey) => {
      await seedKnetMode({ methodKey, defaultAccountId: ACC_BANK_SECOND, isEnabled: false })
      const seeded = await knetModes()
      expect(seeded).toHaveLength(1)

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )
      expect(accountId).toBe(ACC_BANK)

      // The owner switched KNET off: no second, enabled row is written next to
      // the row he switched off, and his row keeps the account he chose.
      const modes = await knetModes()
      expect(modes).toHaveLength(1)
      expect(modes[0].id).toBe(seeded[0].id)
      expect(modes[0].isEnabled).toBe(false)
      expect(modes[0].defaultAccountId).toBe(ACC_BANK_SECOND)
    })
  })

  // ─────────────────────────────────────────────────────────────────────
  // 2. The key of the mode of payment: the SQL and the helper agree.
  // ─────────────────────────────────────────────────────────────────────
  describe('the key of the mode of payment of KNET', () => {
    it('reads the row whose key carries a non-breaking space, like the helper of the method of payment', async () => {
      await seedKnetMode({ methodKey: '\u00A0knet', defaultAccountId: ACC_BANK_SECOND, isEnabled: true })

      // The helper of the method of payment calls this key KNET.
      expect(isKnet('\u00A0KNET')).toBe(true)

      // The SQL finds the same row: the two read the same key.
      expect(await readKnetModeAccountId(db, TENANT_ID)).toBe(ACC_BANK_SECOND)

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )
      expect(accountId).toBe(ACC_BANK_SECOND)
    })

    it('reads the row whose key carries a byte order mark, like the helper of the method of payment', async () => {
      await seedKnetMode({ methodKey: '\uFEFFknet', defaultAccountId: ACC_BANK_SECOND, isEnabled: true })

      expect(isKnet('\uFEFFKNET')).toBe(true)

      expect(await readKnetModeAccountId(db, TENANT_ID)).toBe(ACC_BANK_SECOND)

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )
      expect(accountId).toBe(ACC_BANK_SECOND)
    })

    it('still reads the ordinary keys of a mode of payment', async () => {
      await seedKnetMode({ methodKey: ' knet ', defaultAccountId: ACC_BANK_SECOND, isEnabled: true })

      expect(await readKnetModeAccountId(db, TENANT_ID)).toBe(ACC_BANK_SECOND)

      const accountId = await db.transaction(async (tx) =>
        resolveKnetBankAccount(tx, TENANT_ID, { defaultBankAccountId: ACC_BANK }),
      )
      expect(accountId).toBe(ACC_BANK_SECOND)
    })
  })
})
