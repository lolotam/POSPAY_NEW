/** @jest-environment node */

/**
 * The refusal of the ledger names the setting the owner has to fix (fix round
 * 1, P2-1).
 *
 * The codes `GL_ACCOUNTS_MISSING` and `GL_ACCOUNT_INVALID` answer several
 * settings of the company at once, so a screen that only reads the code cannot
 * tell the missing bank account of KNET from a missing Sales Revenue account.
 * The answer therefore carries the name of the setting beside the code.
 */
import { GLAccountInvalidError } from '@/lib/accounting/gl'
import { GLAccountsMissingError, glRefusal } from '@/lib/accounting/gl-refusal'
import { layawayPostingRefusal } from '@/lib/accounting/layaway-posting'
import {
  KNET_BANK_ACCOUNT_SETTING,
  knetBankAccountRefusal,
  refusalSetting,
} from '@/lib/accounting/knet-bank-account-setting'

describe('the refusal of the bank account of KNET', () => {
  it('keeps its code and carries the name of its setting', () => {
    const missing = knetBankAccountRefusal(new GLAccountsMissingError())
    const invalid = knetBankAccountRefusal(new GLAccountInvalidError('not a bank account'))

    expect(missing).toBeInstanceOf(GLAccountsMissingError)
    expect(invalid).toBeInstanceOf(GLAccountInvalidError)
    expect(refusalSetting(missing)).toBe(KNET_BANK_ACCOUNT_SETTING)
    expect(refusalSetting(invalid)).toBe(KNET_BANK_ACCOUNT_SETTING)
  })

  it('travels in the answer of a route, beside the code', () => {
    expect(glRefusal(knetBankAccountRefusal(new GLAccountsMissingError()))).toEqual({
      status: 400,
      body: { error: expect.any(String), code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' },
    })
    expect(glRefusal(knetBankAccountRefusal(new GLAccountInvalidError('not a bank account')))).toEqual({
      status: 400,
      body: { error: 'not a bank account', code: 'GL_ACCOUNT_INVALID', setting: 'knet_bank_account' },
    })
    expect(layawayPostingRefusal(knetBankAccountRefusal(new GLAccountsMissingError()))).toEqual({
      status: 400,
      body: { error: expect.any(String), code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' },
    })
  })

  it('names no setting when the refusal is about another account of the company', () => {
    expect(refusalSetting(new GLAccountsMissingError())).toBeNull()
    expect(refusalSetting(new Error('boom'))).toBeNull()
    expect(refusalSetting(null)).toBeNull()

    // The answer of a refusal of another account keeps the shape it always had.
    expect(glRefusal(new GLAccountsMissingError())).toEqual({
      status: 400,
      body: { error: expect.any(String), code: 'GL_ACCOUNTS_MISSING' },
    })
    expect(glRefusal(new GLAccountInvalidError('not an income account'))).toEqual({
      status: 400,
      body: { error: 'not an income account', code: 'GL_ACCOUNT_INVALID' },
    })
  })
})
