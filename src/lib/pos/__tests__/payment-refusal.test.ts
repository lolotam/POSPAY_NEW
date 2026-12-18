/** @jest-environment node */

/**
 * The refusals of a payment a screen answers with a sentence of its own: a
 * KNET payment the ledger refused because the KNET mode of payment carries no
 * bank account, and the 403 of a cashier who is not assigned to the register of
 * the shift.
 */
import {
  KNET_BANK_ACCOUNT_SETTING,
  STAFF_PROFILE_MISSING_CODE,
  isKnetBankAccountRefusal,
  isStaffProfileMissingRefusal,
  namedPaymentRefusal,
} from '../payment-refusal'
import { KNET_BANK_ACCOUNT_SETTING as SERVER_KNET_BANK_ACCOUNT_SETTING } from '@/lib/accounting/knet-bank-account-setting'

describe('the refusal of a KNET payment without a bank account', () => {
  it('is the name the server marks its own refusal with', () => {
    // The screen and the ledger read one name: a screen that carried a copy
    // of it would answer nothing as soon as the ledger renamed it.
    expect(KNET_BANK_ACCOUNT_SETTING).toBe(SERVER_KNET_BANK_ACCOUNT_SETTING)
  })

  it('is the answer that names the setting of the bank account of KNET', () => {
    expect(KNET_BANK_ACCOUNT_SETTING).toBe('knet_bank_account')
    expect(isKnetBankAccountRefusal({ error: 'refused', code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' })).toBe(true)
    expect(isKnetBankAccountRefusal({ error: 'refused', code: 'GL_ACCOUNT_INVALID', setting: 'knet_bank_account' })).toBe(true)
  })

  it('leaves a refusal of ANOTHER account of the company to its own sentence', () => {
    // A sale that carried KNET and was refused because the Sales Revenue
    // account, the Accounts Receivable account, the Tax account, the Gift Card
    // Liability account or the Customer Advances account is missing carries
    // the same code and names no setting: the owner must not be sent to the
    // bank account of KNET, which is already right (fix round 1, P2-1).
    expect(isKnetBankAccountRefusal({ error: 'refused', code: 'GL_ACCOUNTS_MISSING' })).toBe(false)
    expect(isKnetBankAccountRefusal({ error: 'refused', code: 'GL_ACCOUNT_INVALID' })).toBe(false)
    // A card settlement account that cannot carry the voucher of a split
    // payment (card + KNET) is not the bank account of KNET either.
    expect(isKnetBankAccountRefusal({ error: 'refused', code: 'GL_ACCOUNT_INVALID', setting: 'card_account' })).toBe(false)
  })

  it('needs an answer that carries a refusal', () => {
    expect(isKnetBankAccountRefusal({ code: 'INSUFFICIENT_STOCK' })).toBe(false)
    expect(isKnetBankAccountRefusal(null)).toBe(false)
    expect(isKnetBankAccountRefusal({ error: 'refused' })).toBe(false)
    expect(isKnetBankAccountRefusal({ setting: 7 })).toBe(false)
    expect(isKnetBankAccountRefusal(undefined)).toBe(false)
  })
})

describe('the 403 of a cashier who is not assigned to the register of the shift', () => {
  it('is the 403 that carries the reason, whatever field carries it', () => {
    expect(STAFF_PROFILE_MISSING_CODE).toBe('PROFILE_USER_MISSING')
    expect(isStaffProfileMissingRefusal(403, { error: 'refused', reason: 'PROFILE_USER_MISSING' })).toBe(true)
    expect(isStaffProfileMissingRefusal(403, { error: 'refused', code: 'PROFILE_USER_MISSING' })).toBe(true)
  })

  it('is not a session that expired and not another refusal', () => {
    expect(isStaffProfileMissingRefusal(401, { reason: 'PROFILE_USER_MISSING' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, { reason: 'CASHIER_NOT_OWNER' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, { error: 'Forbidden' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, null)).toBe(false)
    expect(isStaffProfileMissingRefusal(undefined, { reason: 'PROFILE_USER_MISSING' })).toBe(false)
  })
})

describe('the refusal a screen answers with a sentence of its own', () => {
  it('names the setting of the bank account of KNET', () => {
    expect(namedPaymentRefusal(400, { code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' })).toBe('knetBankAccount')
  })

  it('names the register of the shift on a 403', () => {
    expect(namedPaymentRefusal(403, { reason: 'PROFILE_USER_MISSING' })).toBe('staffProfileMissing')
  })

  it('is null for every other answer, whatever the status', () => {
    expect(namedPaymentRefusal(400, { code: 'GL_ACCOUNTS_MISSING' })).toBeNull()
    expect(namedPaymentRefusal(409, { code: 'POS_ATTEMPT_SALE_REFUSED' })).toBeNull()
    expect(namedPaymentRefusal(403, { reason: 'CASHIER_NOT_OWNER' })).toBeNull()
    expect(namedPaymentRefusal(undefined, null)).toBeNull()
  })
})
