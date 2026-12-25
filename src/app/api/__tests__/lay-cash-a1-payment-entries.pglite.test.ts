/** @jest-environment node */

/**
 * Station layaway-cash Slice A1: error catalogue parity, payment entry
 * classification matrix, and R09/R10 guards on payment-entry POST and PUT.
 *
 * Owner decisions A and E (2026-12-11):
 *   - Cash on a customer invoice is collected directly on the invoice screen;
 *     customer cash payment entries are refused at create and edit time.
 *   - Contradictory classification evidence (bank mode pointing at cash, or
 *     cash receiving account with a bank mode) is refused.
 *   - Non-cash drafts may be saved without a usable modeOfPaymentId.
 *   - R10 equation on POST: P = R + D = A + U (R = P - D, U = P - A).
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType

jest.mock('@/lib/db/pool', () => {
  const makePool = () => {
    const pool = pgliteAsPool(pglite)
    return {
      ...pool,
      query: async (
        q: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        v?: unknown[],
      ) => (await pool.connect()).query(q, v),
    }
  }
  return {
    getSharedPool: makePool,
    getTenantPool: makePool,
    closeSharedPool: jest.fn(),
  }
})

let mockCompanySession: unknown = null

jest.mock('@/lib/auth', () => {
  const actual = jest.requireActual('@/lib/auth/resolve-user')
  return {
    authWithCompany: jest.fn(async () => mockCompanySession),
    resolveUserId: actual.resolveUserId,
    resolveUserIdRequired: actual.resolveUserIdRequired,
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

import { closeAllPools, db, withTenantTransaction } from '@/lib/db'
import * as schema from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import {
  ERROR_CATALOGUE,
  isValidIssue,
  type ErrorCode,
} from '@/lib/errors/catalogue'
import { ERROR_MESSAGE_KEYS } from '@/lib/errors/message-keys'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import {
  classifyPaymentEntry,
  isCashPaymentEntry,
} from '@/lib/accounting/payment-classification'
import { POST as createPaymentEntry } from '@/app/api/accounting/payment-entries/route'
import { PUT as updatePaymentEntry } from '@/app/api/accounting/payment-entries/[id]/route'
import enErrors from '../../../../messages/en/errors.json'
import arErrors from '../../../../messages/ar/errors.json'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222223'
const CUSTOMER_ID = '66666666-6666-4666-8666-666666666666'
const SUPPLIER_ID = '66666666-6666-4666-8666-666666666667'
const SALE_ID = '99999999-9999-4999-8999-999999999901'
const PURCHASE_REF_ID = '99999999-9999-4999-8999-999999999902'
const FISCAL_YEAR_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const OTHER_SETTINGS_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2'

const CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1'
const CARD_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2'
const DISABLED_BANK_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3'
const BANK_AT_CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4'
const CASH_TYPE_ONLY_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5'
const BANK_AT_SECONDARY_CASH_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc6'
const GENERAL_AT_CASH_TYPE_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc7'
const PADDED_CASH_KEY_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc8'
const MISSING_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc9'
const OTHER_TENANT_CARD_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccca1'
const OTHER_TENANT_CASH_KEY_METHOD_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccca2'

const ACCOUNTS = {
  receivable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  income: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  cardBank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
  secondaryCash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
  payable: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9',
  cashOverShort: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12',
  writeOff: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa13',
}

const OTHER_ACCOUNTS = {
  cash: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1',
  bank: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2',
}

const NEW_LAY_CASH_CODES: readonly ErrorCode[] = [
  'SHIFT_SELECTION_REQUIRED',
  'REFUND_OPEN_SHIFT_REQUIRED',
  'REFUND_CASH_EXCEEDS_DRAWER',
  'LAYAWAY_TENDER_UNVERIFIED',
  'PAYMENT_AMOUNTS_INVALID',
  'CASH_INVOICE_DIRECT_ONLY',
  'AMOUNT_OVER_OUTSTANDING',
  'LAYAWAY_BALANCE_MISMATCH',
  'LAYAWAY_HAS_RECEIPTS',
  'LAYAWAY_DEPOSIT_TOO_LOW',
  'LAYAWAY_TOTAL_MISMATCH',
  'LAYAWAY_METHOD_UNSUPPORTED',
  'LAYAWAY_STORE_CREDIT_ONLY',
  'LAYAWAY_INVOICE_VOID_BLOCKED',
  'SHIFT_HAS_COLLECTIONS',
  'PAYMENT_CLASSIFICATION_INVALID',
  'CASH_ALLOCATION_NOT_ALLOWED',
  'ADVANCE_ALLOCATION_MISMATCH',
  'IDEMPOTENCY_KEY_INVALID',
  'IDEMPOTENCY_KEY_CONFLICT',
  'IDEMPOTENCY_IN_PROGRESS',
]

const ARABIC_PATTERN = /[\u0600-\u06FF]/

function buildSession(tenantId = TENANT_ID, userId = USER_ID) {
  return {
    user: {
      id: userId,
      accountId: null,
      email: tenantId === TENANT_ID ? 'owner@laycash.test' : 'other@laycash.test',
      name: 'Owner',
      role: 'owner' as const,
      tenantId,
      tenantSlug: tenantId === TENANT_ID ? 'laycash-a1' : 'laycash-other',
      tenantName: tenantId === TENANT_ID ? 'LayCash A1' : 'LayCash Other',
      businessType: 'retail' as const,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

function postRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/accounting/payment-entries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function putRequest(id: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/accounting/payment-entries/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function validNonCashDraft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paymentType: 'receive',
    postingDate: '2026-12-11',
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    partyName: 'LayCash Customer',
    paidFromAccountId: ACCOUNTS.receivable,
    paidToAccountId: ACCOUNTS.cardBank,
    modeOfPaymentId: CARD_METHOD_ID,
    paidAmount: '10.000',
    ...overrides,
  }
}

async function seedDatabase() {
  await db.insert(schema.tenants).values([
    {
      id: TENANT_ID,
      name: 'LayCash A1',
      slug: 'laycash-a1',
      email: 'owner@laycash.test',
      currency: 'KWD',
    },
    {
      id: OTHER_TENANT_ID,
      name: 'LayCash Other',
      slug: 'laycash-other',
      email: 'other@laycash.test',
      currency: 'KWD',
    },
  ])

  await db.insert(schema.activities).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    name: 'retail',
    businessType: 'retail',
    isDefault: true,
    isActive: true,
  })

  await db.insert(schema.branches).values({
    id: BRANCH_ID,
    tenantId: TENANT_ID,
    activityId: BRANCH_ID,
    name: 'Main',
    code: 'MAIN',
    isDefault: true,
    isActive: true,
  })

  await db.insert(schema.users).values([
    {
      id: USER_ID,
      tenantId: TENANT_ID,
      email: 'owner@laycash.test',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Owner',
      role: 'owner',
    },
    {
      id: OTHER_USER_ID,
      tenantId: OTHER_TENANT_ID,
      email: 'other@laycash.test',
      passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Other Owner',
      role: 'owner',
    },
  ])

  await db.insert(schema.customers).values({
    id: CUSTOMER_ID,
    tenantId: TENANT_ID,
    name: 'LayCash Customer',
    balance: '0.000',
  })

  await db.insert(schema.suppliers).values({
    id: SUPPLIER_ID,
    tenantId: TENANT_ID,
    name: 'LayCash Supplier',
    balance: '0.000',
  })

  await db.insert(schema.fiscalYears).values({
    id: FISCAL_YEAR_ID,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  await db.insert(schema.chartOfAccounts).values([
    { id: ACCOUNTS.receivable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: ACCOUNTS.income, tenantId: TENANT_ID, currency: 'KWD', name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: ACCOUNTS.cash, tenantId: TENANT_ID, currency: 'KWD', name: 'Default Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.cardBank, tenantId: TENANT_ID, currency: 'KWD', name: 'Card Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
    { id: ACCOUNTS.secondaryCash, tenantId: TENANT_ID, currency: 'KWD', name: 'Secondary Cash', accountNumber: '1205', rootType: 'asset', accountType: 'cash' },
    { id: ACCOUNTS.payable, tenantId: TENANT_ID, currency: 'KWD', name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: ACCOUNTS.cashOverShort, tenantId: TENANT_ID, currency: 'KWD', name: 'Bank Fees / Over Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
    { id: ACCOUNTS.writeOff, tenantId: TENANT_ID, currency: 'KWD', name: 'Write Off', accountNumber: '5210', rootType: 'expense', accountType: 'expense_account' },
    // Second tenant: defaultCashAccountId points at an account typed 'bank' so default-id matching is exercised independently of accountType.
    { id: OTHER_ACCOUNTS.cash, tenantId: OTHER_TENANT_ID, currency: 'KWD', name: 'Other Default Drawer', accountNumber: '1200', rootType: 'asset', accountType: 'bank' },
    { id: OTHER_ACCOUNTS.bank, tenantId: OTHER_TENANT_ID, currency: 'KWD', name: 'Other Bank', accountNumber: '1210', rootType: 'asset', accountType: 'bank' },
  ])

  await db.insert(schema.accountingSettings).values([
    {
      id: SETTINGS_ID,
      tenantId: TENANT_ID,
      defaultReceivableAccountId: ACCOUNTS.receivable,
      defaultIncomeAccountId: ACCOUNTS.income,
      defaultCashAccountId: ACCOUNTS.cash,
      defaultBankAccountId: ACCOUNTS.cardBank,
      defaultPayableAccountId: ACCOUNTS.payable,
      defaultCashOverShortAccountId: ACCOUNTS.cashOverShort,
      currentFiscalYearId: FISCAL_YEAR_ID,
      autoPostSales: true,
    },
    {
      id: OTHER_SETTINGS_ID,
      tenantId: OTHER_TENANT_ID,
      defaultCashAccountId: OTHER_ACCOUNTS.cash,
      defaultBankAccountId: OTHER_ACCOUNTS.bank,
    },
  ])

  await db.insert(schema.modesOfPayment).values([
    {
      id: CASH_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Cash',
      type: 'cash',
      methodKey: 'cash',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      id: CARD_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 2,
    },
    {
      id: DISABLED_BANK_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Disabled Transfer',
      type: 'bank',
      methodKey: 'bank_transfer',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: false,
      sortOrder: 3,
    },
    {
      id: BANK_AT_CASH_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Misconfigured KNET',
      type: 'bank',
      methodKey: 'knet',
      defaultAccountId: ACCOUNTS.cash,
      isEnabled: true,
      sortOrder: 4,
    },
    {
      id: CASH_TYPE_ONLY_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Petty Cash Mode',
      type: 'cash',
      methodKey: null,
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 5,
    },
    {
      id: BANK_AT_SECONDARY_CASH_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Bank at Secondary Cash',
      type: 'bank',
      methodKey: 'secondary_knet',
      defaultAccountId: ACCOUNTS.secondaryCash,
      isEnabled: true,
      sortOrder: 6,
    },
    {
      id: GENERAL_AT_CASH_TYPE_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'General at Cash Type',
      type: 'general',
      methodKey: 'general_drawer',
      defaultAccountId: ACCOUNTS.secondaryCash,
      isEnabled: true,
      sortOrder: 7,
    },
    {
      id: PADDED_CASH_KEY_METHOD_ID,
      tenantId: TENANT_ID,
      name: 'Padded Cash Key',
      type: 'general',
      methodKey: ' CASH ',
      defaultAccountId: ACCOUNTS.cardBank,
      isEnabled: true,
      sortOrder: 8,
    },
    {
      id: OTHER_TENANT_CARD_METHOD_ID,
      tenantId: OTHER_TENANT_ID,
      name: 'Other Tenant Card',
      type: 'bank',
      methodKey: 'card',
      defaultAccountId: OTHER_ACCOUNTS.bank,
      isEnabled: true,
      sortOrder: 1,
    },
    {
      id: OTHER_TENANT_CASH_KEY_METHOD_ID,
      tenantId: OTHER_TENANT_ID,
      name: 'Other Tenant Cash Key',
      type: 'general',
      methodKey: 'cash',
      defaultAccountId: OTHER_ACCOUNTS.bank,
      isEnabled: true,
      sortOrder: 2,
    },
  ])
}

async function seedLegacyCashDraft(id: string) {
  await db.insert(schema.paymentEntries).values({
    id,
    tenantId: TENANT_ID,
    entryNumber: 'PE-LEGACY-001',
    paymentType: 'receive',
    postingDate: '2026-12-10',
    partyType: 'customer',
    partyId: CUSTOMER_ID,
    partyName: 'LayCash Customer',
    paidFromAccountId: ACCOUNTS.receivable,
    paidToAccountId: ACCOUNTS.cash,
    modeOfPaymentId: CASH_METHOD_ID,
    paidAmount: '15.000',
    receivedAmount: '15.000',
    totalAllocatedAmount: '0.000',
    unallocatedAmount: '15.000',
    writeOffAmount: '0.000',
    status: 'draft',
    remarks: 'Legacy cash draft',
    createdBy: USER_ID,
  })
}

async function clearMutableRows() {
  await db.delete(schema.paymentEntryDeductions)
  await db.delete(schema.paymentEntryReferences)
  await db.delete(schema.paymentEntries)
  await db.delete(schema.documentCounters)
  await db.delete(schema.sales)
}

describe('lay-cash A1: error catalogue & EN/AR parity', () => {
  const enCodes = enErrors.codes as Record<string, string>
  const arCodes = arErrors.codes as Record<string, string>
  const enCodesWithParams = enErrors.codesWithParams as Record<string, string>
  const arCodesWithParams = arErrors.codesWithParams as Record<string, string>

  it('registers all 21 new codes in catalogue, message keys, EN and AR with Arabic text distinct from EN', () => {
    expect(NEW_LAY_CASH_CODES).toHaveLength(21)

    for (const code of NEW_LAY_CASH_CODES) {
      expect(Object.prototype.hasOwnProperty.call(ERROR_CATALOGUE, code)).toBe(true)
      expect(ERROR_MESSAGE_KEYS[code]).toBe(`codes.${code}`)

      const enText = enCodes[code]
      const arText = arCodes[code]

      expect(typeof enText).toBe('string')
      expect(enText.trim().length).toBeGreaterThan(0)
      expect(typeof arText).toBe('string')
      expect(arText.trim().length).toBeGreaterThan(0)
      expect(ARABIC_PATTERN.test(arText)).toBe(true)
      expect(arText).not.toBe(enText)
    }
  })

  it('defines codesWithParams containing {amount} in EN and AR for AMOUNT_OVER_OUTSTANDING and LAYAWAY_DEPOSIT_TOO_LOW', () => {
    for (const code of ['AMOUNT_OVER_OUTSTANDING', 'LAYAWAY_DEPOSIT_TOO_LOW'] as const) {
      const enParamText = enCodesWithParams[code]
      const arParamText = arCodesWithParams[code]

      expect(enParamText).toContain('{amount}')
      expect(arParamText).toContain('{amount}')
      expect(ARABIC_PATTERN.test(arParamText)).toBe(true)
      expect(arParamText).not.toBe(enParamText)
    }
  })

  it('accepts valid parameterized issues and rejects invalid amount params', () => {
    const validOver = {
      code: 'AMOUNT_OVER_OUTSTANDING',
      params: { amount: '12.500' },
    }
    const validDeposit = {
      code: 'LAYAWAY_DEPOSIT_TOO_LOW',
      params: { amount: '5.000' },
    }
    const validMaxLength = {
      code: 'AMOUNT_OVER_OUTSTANDING',
      params: { amount: '1'.repeat(32) },
    }

    expect(isValidIssue(validOver)).toBe(true)
    expect(resolveErrorDescriptor({ issue: validOver })).toEqual(validOver)
    expect(isValidIssue(validDeposit)).toBe(true)
    expect(resolveErrorDescriptor({ issue: validDeposit })).toEqual(validDeposit)
    expect(isValidIssue(validMaxLength)).toBe(true)
    expect(resolveErrorDescriptor({ issue: validMaxLength })).toEqual(validMaxLength)

    expect(resolveErrorDescriptor({ error: 'fallback', code: 'CASH_INVOICE_DIRECT_ONLY' })).toEqual({
      code: 'CASH_INVOICE_DIRECT_ONLY',
    })
    expect(resolveErrorDescriptor({ error: 'fallback', code: 'PAYMENT_CLASSIFICATION_INVALID' })).toEqual({
      code: 'PAYMENT_CLASSIFICATION_INVALID',
    })
    expect(resolveErrorDescriptor({ error: 'fallback', code: 'PAYMENT_AMOUNTS_INVALID' })).toEqual({
      code: 'PAYMENT_AMOUNTS_INVALID',
    })

    const invalidIssues: unknown[] = [
      { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: '1'.repeat(33) } },
      { code: 'LAYAWAY_DEPOSIT_TOO_LOW', params: { amount: '9'.repeat(33) } },
      { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: 12.5 } },
      { code: 'LAYAWAY_DEPOSIT_TOO_LOW', params: { amount: null } },
      { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: true } },
      { code: 'AMOUNT_OVER_OUTSTANDING', params: { amount: '12.500', unexpected: 'x' } },
      { code: 'CASH_INVOICE_DIRECT_ONLY', params: { amount: '5.000' } },
    ]

    for (const issue of invalidIssues) {
      expect(isValidIssue(issue)).toBe(false)
      expect(resolveErrorDescriptor({ issue })).toBeNull()
    }
  })

  it('preserves main wording for existing codes and keeps station 031 codes intact', () => {
    const expectedExisting: Record<string, { en: string; ar: string }> = {
      OPEN_SHIFT_REQUIRED: {
        en: 'This operation needs an open shift. Open a shift, then try again.',
        ar: 'هذه العملية تحتاج وردية مفتوحة. افتح وردية ثم حاول مرة أخرى.',
      },
      SHIFT_NOT_OPEN: {
        en: 'Your shift is not open. Open a shift, then try again.',
        ar: 'ورديتك غير مفتوحة. افتح وردية ثم حاول مرة أخرى.',
      },
      LAYAWAY_ADVANCE_MISMATCH: {
        en: 'The advance account of this layaway does not hold the money the customer paid, so nothing can be posted to the ledger.',
        ar: 'حساب سلفة هذا التأجيل لا يحمل المبلغ الذي دفعه العميل، لذلك لا يمكن ترحيل أي قيد إلى دفتر الأستاذ.',
      },
      GL_ACCOUNTS_MISSING: {
        en: 'The accounts of the ledger are not configured for this company. Go to Settings in Accounting to configure the default accounts.',
        ar: 'حسابات دفتر الأستاذ غير مهيأة لهذه الشركة. اذهب إلى الإعدادات في صفحة المحاسبة لتهيئة الحسابات الافتراضية.',
      },
      GL_POSTING_FAILED: {
        en: 'The payment could not be posted to the ledger, so nothing was saved. Please try again.',
        ar: 'تعذّر ترحيل الدفعة إلى دفتر الأستاذ، لذلك لم يُحفظ شيء. يرجى المحاولة مرة أخرى.',
      },
      CUSTOMER_FULLY_BLOCKED: {
        en: 'This customer is fully blocked from new trade.',
        ar: 'هذا العميل محظور كليًا من أي معاملات جديدة.',
      },
      CREDIT_LIMIT_EXCEEDED: {
        en: "This sale would exceed the customer's credit limit.",
        ar: 'تتجاوز هذه العملية الحد الائتماني للعميل.',
      },
    }

    for (const [code, messages] of Object.entries(expectedExisting)) {
      expect(Object.prototype.hasOwnProperty.call(ERROR_CATALOGUE, code)).toBe(true)
      expect(ERROR_MESSAGE_KEYS[code as ErrorCode]).toBe(`codes.${code}`)
      expect(enCodes[code]).toBe(messages.en)
      expect(arCodes[code]).toBe(messages.ar)
    }
  })
})

describe('lay-cash A1: classification and payment-entry routes (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    __resetAppRoleCheckForTests()
    pglite = await createMigratedPglite()
    await seedDatabase()
  }, 240000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    await closeAllPools()
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    process.env.DATABASE_APP_ROLE = 'app_user'
    mockCompanySession = buildSession(TENANT_ID, USER_ID)
    await clearMutableRows()
  })

  describe('classifyPaymentEntry and isCashPaymentEntry matrix', () => {
    async function classifyInTenant(
      input: {
        paymentType: string
        partyType: string | null
        modeOfPaymentId: string | null
        paidToAccountId: string | null
      },
      tenantId = TENANT_ID,
      userId = USER_ID,
    ) {
      return withTenantTransaction(buildSession(tenantId, userId), async (tx) => {
        const classification = await classifyPaymentEntry(tx, tenantId, input)
        const isCash = await isCashPaymentEntry(tx, tenantId, input)
        return { classification, isCash }
      })
    }

    it('returns not_applicable for supplier pay and internal_transfer', async () => {
      const supplierPay = await classifyInTenant({
        paymentType: 'pay',
        partyType: 'supplier',
        modeOfPaymentId: CASH_METHOD_ID,
        paidToAccountId: ACCOUNTS.cash,
      })
      expect(supplierPay.classification).toEqual({ kind: 'not_applicable' })
      expect(supplierPay.isCash).toBe(false)

      const transfer = await classifyInTenant({
        paymentType: 'internal_transfer',
        partyType: null,
        modeOfPaymentId: CASH_METHOD_ID,
        paidToAccountId: ACCOUNTS.cash,
      })
      expect(transfer.classification).toEqual({ kind: 'not_applicable' })
      expect(transfer.isCash).toBe(false)
    })

    it('classifies cash mode by type or methodKey as cash', async () => {
      const cashMode = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: CASH_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(cashMode.classification).toEqual({ kind: 'cash', cashAccountId: ACCOUNTS.cash })
      expect(cashMode.isCash).toBe(true)

      const cashTypeOnly = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: CASH_TYPE_ONLY_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(cashTypeOnly.classification).toEqual({ kind: 'cash', cashAccountId: ACCOUNTS.cash })
      expect(cashTypeOnly.isCash).toBe(true)

      const cashKeyOnly = await classifyInTenant(
        {
          paymentType: 'receive',
          partyType: 'customer',
          modeOfPaymentId: OTHER_TENANT_CASH_KEY_METHOD_ID,
          paidToAccountId: OTHER_ACCOUNTS.bank,
        },
        OTHER_TENANT_ID,
        OTHER_USER_ID,
      )
      expect(cashKeyOnly.classification).toEqual({ kind: 'cash', cashAccountId: OTHER_ACCOUNTS.cash })
      expect(cashKeyOnly.isCash).toBe(true)

      const paddedCashKey = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: PADDED_CASH_KEY_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(paddedCashKey.classification).toEqual({ kind: 'cash', cashAccountId: ACCOUNTS.cash })
      expect(paddedCashKey.isCash).toBe(true)
    })

    it('classifies default cash account and non-default cash accountType without mode as cash', async () => {
      const defaultCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: null,
        paidToAccountId: ACCOUNTS.cash,
      })
      expect(defaultCash.classification).toEqual({ kind: 'cash', cashAccountId: ACCOUNTS.cash })
      expect(defaultCash.isCash).toBe(true)

      // Second tenant's defaultCashAccountId is typed 'bank', proving id matching fires independently of accountType.
      const defaultCashById = await classifyInTenant(
        {
          paymentType: 'receive',
          partyType: 'customer',
          modeOfPaymentId: null,
          paidToAccountId: OTHER_ACCOUNTS.cash,
        },
        OTHER_TENANT_ID,
        OTHER_USER_ID,
      )
      expect(defaultCashById.classification).toEqual({ kind: 'cash', cashAccountId: OTHER_ACCOUNTS.cash })
      expect(defaultCashById.isCash).toBe(true)

      const secondaryCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: null,
        paidToAccountId: ACCOUNTS.secondaryCash,
      })
      expect(secondaryCash.classification).toEqual({ kind: 'cash', cashAccountId: ACCOUNTS.cash })
      expect(secondaryCash.isCash).toBe(true)
    })

    it('classifies general mode pointing at cash-type account as cash when defaultCashAccountId is null', async () => {
      await db
        .update(schema.accountingSettings)
        .set({ defaultCashAccountId: null })
        .where(eq(schema.accountingSettings.tenantId, TENANT_ID))

      try {
        const result = await classifyInTenant({
          paymentType: 'receive',
          partyType: 'customer',
          modeOfPaymentId: GENERAL_AT_CASH_TYPE_METHOD_ID,
          paidToAccountId: ACCOUNTS.cardBank,
        })
        expect(result.classification).toEqual({ kind: 'cash', cashAccountId: null })
        expect(result.isCash).toBe(true)
      } finally {
        await db
          .update(schema.accountingSettings)
          .set({ defaultCashAccountId: ACCOUNTS.cash })
          .where(eq(schema.accountingSettings.tenantId, TENANT_ID))
      }
    })

    it('returns invalid for bank mode pointing at default or secondary cash account or receiving into cash account', async () => {
      const bankPointsAtCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: BANK_AT_CASH_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(bankPointsAtCash.classification.kind).toBe('invalid')
      expect(bankPointsAtCash.isCash).toBe(false)

      const bankPointsAtSecondaryCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: BANK_AT_SECONDARY_CASH_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(bankPointsAtSecondaryCash.classification.kind).toBe('invalid')
      expect(bankPointsAtSecondaryCash.isCash).toBe(false)

      const bankIntoDefaultCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: CARD_METHOD_ID,
        paidToAccountId: ACCOUNTS.cash,
      })
      expect(bankIntoDefaultCash.classification.kind).toBe('invalid')
      expect(bankIntoDefaultCash.isCash).toBe(false)

      const bankIntoSecondaryCash = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: CARD_METHOD_ID,
        paidToAccountId: ACCOUNTS.secondaryCash,
      })
      expect(bankIntoSecondaryCash.classification.kind).toBe('invalid')
      expect(bankIntoSecondaryCash.isCash).toBe(false)
    })

    it('returns non_cash with modeUsable=true for enabled bank mode', async () => {
      const bankMode = await classifyInTenant({
        paymentType: 'receive',
        partyType: 'customer',
        modeOfPaymentId: CARD_METHOD_ID,
        paidToAccountId: ACCOUNTS.cardBank,
      })
      expect(bankMode.classification).toEqual({
        kind: 'non_cash',
        modeId: CARD_METHOD_ID,
        modeUsable: true,
        accountId: ACCOUNTS.cardBank,
      })
      expect(bankMode.isCash).toBe(false)
    })

    it('returns non_cash with modeUsable=false and modeId=null for missing, disabled, and cross-tenant modes', async () => {
      const cases = [
        null,
        MISSING_METHOD_ID,
        DISABLED_BANK_METHOD_ID,
        OTHER_TENANT_CARD_METHOD_ID,
      ]

      for (const modeOfPaymentId of cases) {
        const result = await classifyInTenant({
          paymentType: 'receive',
          partyType: 'customer',
          modeOfPaymentId,
          paidToAccountId: ACCOUNTS.cardBank,
        })
        expect(result.classification).toEqual({
          kind: 'non_cash',
          modeId: null,
          modeUsable: false,
          accountId: ACCOUNTS.cardBank,
        })
        expect(result.isCash).toBe(false)
      }
    })
  })

  describe('POST /api/accounting/payment-entries', () => {
    it('refuses customer cash receipt by cash mode or cash account with 400 CASH_INVOICE_DIRECT_ONLY', async () => {
      const byMode = await createPaymentEntry(
        postRequest(validNonCashDraft({ modeOfPaymentId: CASH_METHOD_ID })),
      )
      expect(byMode.status).toBe(400)
      expect(await byMode.json()).toMatchObject({ code: 'CASH_INVOICE_DIRECT_ONLY' })

      const byAccountBody = validNonCashDraft({ paidToAccountId: ACCOUNTS.cash })
      delete byAccountBody.modeOfPaymentId
      const byAccount = await createPaymentEntry(postRequest(byAccountBody))
      expect(byAccount.status).toBe(400)
      expect(await byAccount.json()).toMatchObject({ code: 'CASH_INVOICE_DIRECT_ONLY' })

      expect(await db.select().from(schema.paymentEntries)).toHaveLength(0)
    })

    it('refuses contradictory bank mode and cash account with 400 PAYMENT_CLASSIFICATION_INVALID', async () => {
      const bankIntoCash = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            modeOfPaymentId: CARD_METHOD_ID,
            paidToAccountId: ACCOUNTS.cash,
          }),
        ),
      )
      expect(bankIntoCash.status).toBe(400)
      expect(await bankIntoCash.json()).toMatchObject({ code: 'PAYMENT_CLASSIFICATION_INVALID' })

      const bankPointsAtCash = await createPaymentEntry(
        postRequest(validNonCashDraft({ modeOfPaymentId: BANK_AT_CASH_METHOD_ID })),
      )
      expect(bankPointsAtCash.status).toBe(400)
      expect(await bankPointsAtCash.json()).toMatchObject({ code: 'PAYMENT_CLASSIFICATION_INVALID' })

      expect(await db.select().from(schema.paymentEntries)).toHaveLength(0)
    })

    it('allows non-cash draft without modeOfPaymentId and stores null', async () => {
      const body = validNonCashDraft()
      delete body.modeOfPaymentId

      const res = await createPaymentEntry(postRequest(body))
      expect(res.status).toBe(201)
      const created = await res.json()

      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.modeOfPaymentId).toBeNull()
    })

    it('allows non-cash draft with disabled mode and stores modeOfPaymentId as null', async () => {
      const res = await createPaymentEntry(
        postRequest(validNonCashDraft({ modeOfPaymentId: DISABLED_BANK_METHOD_ID })),
      )
      expect(res.status).toBe(201)
      const created = await res.json()

      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.modeOfPaymentId).toBeNull()
    })

    it('derives receivedAmount, unallocatedAmount and writeOffAmount using the R10 equation', async () => {
      await db.insert(schema.sales).values({
        id: SALE_ID,
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        invoiceNo: 'INV-R10-001',
        subtotal: '10.000',
        total: '10.000',
        paidAmount: '0.000',
        paymentMethod: 'card',
        status: 'partial',
        customerId: CUSTOMER_ID,
        createdBy: USER_ID,
      })

      const res = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            paidAmount: '10.000',
            deductions: [
              {
                accountId: ACCOUNTS.cashOverShort,
                amount: '1.500',
                description: 'Card processing fee',
              },
            ],
            references: [
              {
                referenceType: 'sale',
                referenceId: SALE_ID,
                referenceNumber: 'INV-R10-001',
                totalAmount: '10.000',
                outstandingAmount: '10.000',
                allocatedAmount: '6.000',
              },
            ],
          }),
        ),
      )

      expect(res.status).toBe(201)
      const created = await res.json()

      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.paidAmount).toBe('10.000')
      expect(row.receivedAmount).toBe('8.500')
      expect(row.totalAllocatedAmount).toBe('6.000')
      expect(row.unallocatedAmount).toBe('4.000')
      expect(row.writeOffAmount).toBe('1.500')
    })

    it('accepts the R10 zero-received boundary when deductions equal paidAmount', async () => {
      const res = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            paidAmount: '5.000',
            receivedAmount: '0.000',
            deductions: [
              {
                accountId: ACCOUNTS.cashOverShort,
                amount: '5.000',
                description: 'Full fee absorption',
              },
            ],
          }),
        ),
      )

      expect(res.status).toBe(201)
      const created = await res.json()

      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.paidAmount).toBe('5.000')
      expect(row.receivedAmount).toBe('0.000')
      expect(row.unallocatedAmount).toBe('5.000')
      expect(row.writeOffAmount).toBe('5.000')
    })

    it('rejects R10 violations with 400 PAYMENT_AMOUNTS_INVALID', async () => {
      const mismatchedReceived = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            paidAmount: '10.000',
            receivedAmount: '10.000',
            deductions: [{ accountId: ACCOUNTS.cashOverShort, amount: '1.500' }],
          }),
        ),
      )
      expect(mismatchedReceived.status).toBe(400)
      expect(await mismatchedReceived.json()).toMatchObject({ code: 'PAYMENT_AMOUNTS_INVALID' })

      const deductionsOverPaid = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            paidAmount: '10.000',
            deductions: [{ accountId: ACCOUNTS.cashOverShort, amount: '10.001' }],
          }),
        ),
      )
      expect(deductionsOverPaid.status).toBe(400)
      expect(await deductionsOverPaid.json()).toMatchObject({ code: 'PAYMENT_AMOUNTS_INVALID' })

      const allocationsOverPaid = await createPaymentEntry(
        postRequest(
          validNonCashDraft({
            paidAmount: '10.000',
            references: [
              {
                referenceType: 'sale',
                referenceId: SALE_ID,
                totalAmount: '20.000',
                outstandingAmount: '20.000',
                allocatedAmount: '10.001',
              },
            ],
          }),
        ),
      )
      expect(allocationsOverPaid.status).toBe(400)
      expect(await allocationsOverPaid.json()).toMatchObject({ code: 'PAYMENT_AMOUNTS_INVALID' })

      expect(await db.select().from(schema.paymentEntries)).toHaveLength(0)
    })

    it('allows supplier pay with cash mode', async () => {
      const res = await createPaymentEntry(
        postRequest({
          paymentType: 'pay',
          postingDate: '2026-12-11',
          partyType: 'supplier',
          partyId: SUPPLIER_ID,
          partyName: 'LayCash Supplier',
          paidFromAccountId: ACCOUNTS.cash,
          paidToAccountId: ACCOUNTS.payable,
          modeOfPaymentId: CASH_METHOD_ID,
          paidAmount: '5.000',
        }),
      )

      expect(res.status).toBe(201)
      const created = await res.json()

      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.paymentType).toBe('pay')
      expect(row.modeOfPaymentId).toBe(CASH_METHOD_ID)
    })

    it('subtracts deductions when computing unallocatedAmount for supplier pay and rejects overflow', async () => {
      const validRes = await createPaymentEntry(
        postRequest({
          paymentType: 'pay',
          postingDate: '2026-12-11',
          partyType: 'supplier',
          partyId: SUPPLIER_ID,
          partyName: 'LayCash Supplier',
          paidFromAccountId: ACCOUNTS.cardBank,
          paidToAccountId: ACCOUNTS.payable,
          modeOfPaymentId: CARD_METHOD_ID,
          paidAmount: '10.000',
          deductions: [{ accountId: ACCOUNTS.writeOff, amount: '1.500' }],
          references: [
            {
              referenceType: 'purchase',
              referenceId: PURCHASE_REF_ID,
              totalAmount: '10.000',
              outstandingAmount: '10.000',
              allocatedAmount: '6.000',
            },
          ],
        }),
      )

      expect(validRes.status).toBe(201)
      const created = await validRes.json()
      const [row] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, created.id))
      expect(row.paidAmount).toBe('10.000')
      expect(row.totalAllocatedAmount).toBe('6.000')
      expect(row.unallocatedAmount).toBe('2.500')
      expect(row.writeOffAmount).toBe('1.500')

      const overflowRes = await createPaymentEntry(
        postRequest({
          paymentType: 'pay',
          postingDate: '2026-12-11',
          partyType: 'supplier',
          partyId: SUPPLIER_ID,
          partyName: 'LayCash Supplier',
          paidFromAccountId: ACCOUNTS.cardBank,
          paidToAccountId: ACCOUNTS.payable,
          modeOfPaymentId: CARD_METHOD_ID,
          paidAmount: '10.000',
          deductions: [{ accountId: ACCOUNTS.writeOff, amount: '4.500' }],
          references: [
            {
              referenceType: 'purchase',
              referenceId: PURCHASE_REF_ID,
              totalAmount: '10.000',
              outstandingAmount: '10.000',
              allocatedAmount: '6.000',
            },
          ],
        }),
      )

      expect(overflowRes.status).toBe(400)
      expect(await overflowRes.json()).toMatchObject({ code: 'PAYMENT_AMOUNTS_INVALID' })
      expect(await db.select().from(schema.paymentEntries)).toHaveLength(1)
    })
  })

  describe('PUT /api/accounting/payment-entries/[id]', () => {
    async function createNonCashDraftId(): Promise<string> {
      const res = await createPaymentEntry(postRequest(validNonCashDraft()))
      expect(res.status).toBe(201)
      const created = await res.json()
      return created.id
    }

    it('refuses editing a non-cash draft to cash mode or cash account with 400 CASH_INVOICE_DIRECT_ONLY', async () => {
      const id = await createNonCashDraftId()

      const toCashMode = await updatePaymentEntry(
        putRequest(id, { modeOfPaymentId: CASH_METHOD_ID }),
        { params: Promise.resolve({ id }) },
      )
      expect(toCashMode.status).toBe(400)
      expect(await toCashMode.json()).toMatchObject({ code: 'CASH_INVOICE_DIRECT_ONLY' })

      const noMode = validNonCashDraft()
      delete noMode.modeOfPaymentId
      const noModeRes = await createPaymentEntry(postRequest(noMode))
      expect(noModeRes.status).toBe(201)
      const noModeCreated = await noModeRes.json()
      const noModeId: string = noModeCreated.id

      const toCashAccount = await updatePaymentEntry(
        putRequest(noModeId, { paidToAccountId: ACCOUNTS.cash }),
        { params: Promise.resolve({ id: noModeId }) },
      )
      expect(toCashAccount.status).toBe(400)
      expect(await toCashAccount.json()).toMatchObject({ code: 'CASH_INVOICE_DIRECT_ONLY' })

      const [row] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, id))
      expect(row.modeOfPaymentId).toBe(CARD_METHOD_ID)
      expect(row.paidToAccountId).toBe(ACCOUNTS.cardBank)

      const [noModeRow] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, noModeId))
      expect(noModeRow.paidToAccountId).toBe(ACCOUNTS.cardBank)
      expect(noModeRow.modeOfPaymentId).toBeNull()
    })

    it('refuses editing a non-cash draft to contradictory bank mode and cash account with 400 PAYMENT_CLASSIFICATION_INVALID', async () => {
      const id = await createNonCashDraftId()

      const toCashAccountWithBankMode = await updatePaymentEntry(
        putRequest(id, { paidToAccountId: ACCOUNTS.cash }),
        { params: Promise.resolve({ id }) },
      )
      expect(toCashAccountWithBankMode.status).toBe(400)
      expect(await toCashAccountWithBankMode.json()).toMatchObject({
        code: 'PAYMENT_CLASSIFICATION_INVALID',
      })

      const toMisconfiguredBankMode = await updatePaymentEntry(
        putRequest(id, { modeOfPaymentId: BANK_AT_CASH_METHOD_ID }),
        { params: Promise.resolve({ id }) },
      )
      expect(toMisconfiguredBankMode.status).toBe(400)
      expect(await toMisconfiguredBankMode.json()).toMatchObject({
        code: 'PAYMENT_CLASSIFICATION_INVALID',
      })

      const [row] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, id))
      expect(row.modeOfPaymentId).toBe(CARD_METHOD_ID)
      expect(row.paidToAccountId).toBe(ACCOUNTS.cardBank)
    })

    it('refuses a partial edit on a seeded legacy cash draft that leaves it cash', async () => {
      const legacyId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1'
      await seedLegacyCashDraft(legacyId)

      const res = await updatePaymentEntry(
        putRequest(legacyId, { remarks: 'Updated note' }),
        { params: Promise.resolve({ id: legacyId }) },
      )
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'CASH_INVOICE_DIRECT_ONLY' })

      const [row] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, legacyId))
      expect(row.remarks).toBe('Legacy cash draft')
      expect(row.modeOfPaymentId).toBe(CASH_METHOD_ID)
      expect(row.paidToAccountId).toBe(ACCOUNTS.cash)
    })

    it('allows full conversion of a seeded legacy cash draft to a valid non-cash entry', async () => {
      const legacyId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2'
      await seedLegacyCashDraft(legacyId)

      const res = await updatePaymentEntry(
        putRequest(legacyId, {
          paidFromAccountId: ACCOUNTS.receivable,
          paidToAccountId: ACCOUNTS.cardBank,
          modeOfPaymentId: CARD_METHOD_ID,
        }),
        { params: Promise.resolve({ id: legacyId }) },
      )
      expect(res.status).toBe(200)

      const [row] = await db.select().from(schema.paymentEntries).where(eq(schema.paymentEntries.id, legacyId))
      expect(row.paidFromAccountId).toBe(ACCOUNTS.receivable)
      expect(row.paidToAccountId).toBe(ACCOUNTS.cardBank)
      expect(row.modeOfPaymentId).toBe(CARD_METHOD_ID)
    })

    it('rejects changing partyType to supplier on receive drafts so classification cannot be bypassed', async () => {
      const id = await createNonCashDraftId()
      const bypassNonCash = await updatePaymentEntry(
        putRequest(id, {
          partyType: 'supplier',
          modeOfPaymentId: CASH_METHOD_ID,
          paidToAccountId: ACCOUNTS.cash,
        }),
        { params: Promise.resolve({ id }) },
      )
      expect(bypassNonCash.status).toBe(400)

      const [nonCashRow] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, id))
      expect(nonCashRow.paymentType).toBe('receive')
      expect(nonCashRow.partyType).toBe('customer')
      expect(nonCashRow.modeOfPaymentId).toBe(CARD_METHOD_ID)
      expect(nonCashRow.paidToAccountId).toBe(ACCOUNTS.cardBank)

      const legacyId = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3'
      await seedLegacyCashDraft(legacyId)

      const bypassLegacy = await updatePaymentEntry(
        putRequest(legacyId, { partyType: 'supplier' }),
        { params: Promise.resolve({ id: legacyId }) },
      )
      expect(bypassLegacy.status).toBe(400)

      const [legacyRow] = await db
        .select()
        .from(schema.paymentEntries)
        .where(eq(schema.paymentEntries.id, legacyId))
      expect(legacyRow.paymentType).toBe('receive')
      expect(legacyRow.partyType).toBe('customer')
      expect(legacyRow.modeOfPaymentId).toBe(CASH_METHOD_ID)
      expect(legacyRow.paidToAccountId).toBe(ACCOUNTS.cash)
    })

    it('clears modeOfPaymentId to null on PUT when given disabled, cross-tenant, or nonexistent modes', async () => {
      const unusableModes = [
        DISABLED_BANK_METHOD_ID,
        OTHER_TENANT_CARD_METHOD_ID,
        MISSING_METHOD_ID,
      ]

      for (const modeOfPaymentId of unusableModes) {
        const id = await createNonCashDraftId()
        const res = await updatePaymentEntry(
          putRequest(id, { modeOfPaymentId }),
          { params: Promise.resolve({ id }) },
        )
        expect(res.status).toBe(200)

        const [row] = await db
          .select()
          .from(schema.paymentEntries)
          .where(eq(schema.paymentEntries.id, id))
        expect(row.modeOfPaymentId).toBeNull()
      }
    })
  })
})
