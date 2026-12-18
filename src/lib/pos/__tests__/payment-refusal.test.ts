/** @jest-environment node */

/**
 * The refusals of a payment a screen answers with a sentence of its own: a
 * KNET payment the ledger refused because the KNET mode of payment carries no
 * bank account, and the 403 of a user who has no staff profile in the company.
 */
import {
  BANK_ACCOUNT_REFUSAL_CODES,
  isBankAccountRefusalCode,
  isKnetBankAccountRefusal,
  isStaffProfileMissingRefusal,
  requestCarriesKnet,
} from '../payment-refusal'

describe('the refusal of a KNET payment without a bank account', () => {
  it('names the two refusals of the bank account of a mode of payment', () => {
    expect([...BANK_ACCOUNT_REFUSAL_CODES]).toEqual(['GL_ACCOUNT_INVALID', 'GL_ACCOUNTS_MISSING'])
    expect(isBankAccountRefusalCode('GL_ACCOUNT_INVALID')).toBe(true)
    expect(isBankAccountRefusalCode('GL_ACCOUNTS_MISSING')).toBe(true)
    expect(isBankAccountRefusalCode('INSUFFICIENT_STOCK')).toBe(false)
    expect(isBankAccountRefusalCode(null)).toBe(false)
  })

  it('answers a KNET tender of a sale', () => {
    const request = {
      payments: [
        { method: 'cash', amount: '1.000' },
        { method: 'KNET', amount: '2.000' },
      ],
    }

    expect(isKnetBankAccountRefusal(request, { error: 'refused', code: 'GL_ACCOUNT_INVALID' })).toBe(true)
    expect(isKnetBankAccountRefusal(request, { error: 'refused', code: 'GL_ACCOUNTS_MISSING' })).toBe(true)
  })

  it('leaves a refusal of another mode of payment to its own sentence', () => {
    const card = { payments: [{ method: 'card', amount: '2.000' }] }

    expect(isKnetBankAccountRefusal(card, { code: 'GL_ACCOUNT_INVALID' })).toBe(false)
  })

  it('needs a refusal of the bank account', () => {
    const knet = { payments: [{ method: 'knet', amount: '2.000' }] }

    expect(isKnetBankAccountRefusal(knet, { code: 'INSUFFICIENT_STOCK' })).toBe(false)
    expect(isKnetBankAccountRefusal(knet, null)).toBe(false)
    expect(isKnetBankAccountRefusal(knet, { error: 'refused' })).toBe(false)
  })

  it('reads the shares of a refund and the single method of the older shapes', () => {
    expect(requestCarriesKnet({ refundTenders: [{ method: 'knet', amount: '2.000' }] })).toBe(true)
    expect(requestCarriesKnet({ method: 'knet' })).toBe(true)
    expect(requestCarriesKnet({ paymentMethod: 'Knet ' })).toBe(true)
    expect(requestCarriesKnet({ refundMethod: 'knet' })).toBe(true)
    expect(requestCarriesKnet({ payments: [{ method: 'card' }] })).toBe(false)
    expect(requestCarriesKnet({ payments: [] })).toBe(false)
    expect(requestCarriesKnet({ method: 7 })).toBe(false)
    expect(requestCarriesKnet('knet')).toBe(false)
    expect(requestCarriesKnet(undefined)).toBe(false)
  })
})

describe('the 403 of a user without a staff profile', () => {
  it('is the 403 that carries the reason, whatever field carries it', () => {
    expect(isStaffProfileMissingRefusal(403, { error: 'refused', reason: 'PROFILE_USER_MISSING' })).toBe(true)
    expect(isStaffProfileMissingRefusal(403, { error: 'refused', code: 'PROFILE_USER_MISSING' })).toBe(true)
  })

  it('is not a session that expired and not another refusal', () => {
    expect(isStaffProfileMissingRefusal(401, { reason: 'PROFILE_USER_MISSING' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, { reason: 'CASHIER_NOT_OWNER' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, { error: 'Forbidden' })).toBe(false)
    expect(isStaffProfileMissingRefusal(403, null)).toBe(false)
  })
})
