import { KNET_BANK_ACCOUNT_SETTING } from '@/lib/accounting/knet-bank-account-setting'
import { classifyResponse, CONFLICT_422_CODES } from '@/lib/pos/checkout-intent'
import {
  DEPOSIT_DRAFT_RELOAD_CODES,
  DEPOSIT_ERROR_CODES,
  depositRefusalMessageKey,
  hasSaleRefusalMessage,
  readDepositErrorCode,
  reloadsBookingDepositDraft,
  saleRefusalAnswer,
} from '@/lib/pos/sale-refusal'
import enPosCheckout from '../../../../messages/en/posCheckout.json'
import arPosCheckout from '../../../../messages/ar/posCheckout.json'

/**
 * Station 4.11: the excess of the deposit has to be chosen by the cashier.
 *
 * The server refuses the sale with DEPOSIT_EXCESS_REQUIRED, a 422 (the
 * refusal of the request, never a conflict of the world), and the screen
 * answers that refusal with the prompt of the choice and not with a failure
 * of the sale.
 */
describe('the refusal of the excess of a deposit at the point of sale', () => {
  it('answers a 422 of the excess with the prompt of the excess and not with a conflict of the sale', () => {
    const body = { code: 'DEPOSIT_EXCESS_REQUIRED' }

    // The refusal of the request is not a conflict of the key: the server
    // certainly wrote nothing, and the cashier has to fix the request.
    expect(classifyResponse(422, { body })).toBe('rejected')

    // The screen answers the refusal with the sentence of the code of the
    // deposit, and not with the generic sentence of a conflict of the sale.
    expect(saleRefusalAnswer(422, body)).toEqual({
      kind: 'key',
      key: 'errors.deposit.DEPOSIT_EXCESS_REQUIRED',
    })
  })

  it('names the excess in the sentence the cashier reads', () => {
    const sentence = enPosCheckout.errors.deposit.DEPOSIT_EXCESS_REQUIRED
    expect(sentence).toMatch(/excess/i)
    expect(sentence).not.toMatch(/conflict|fail/i)
  })

  it('keeps the conflict of the idempotency key a conflict', () => {
    expect(classifyResponse(422)).toBe('conflict')
    expect(classifyResponse(422, { body: { error: 'Idempotency-Key reused with a different request' } })).toBe('conflict')
    expect(classifyResponse(422, { body: { code: 'IDEMPOTENCY_CONFLICT' } })).toBe('conflict')
  })

  it('answers a 409 of the excess the same way as the 422', () => {
    const body = { code: 'DEPOSIT_EXCESS_REQUIRED' }
    expect(classifyResponse(409, { body })).toBe('rejected')
    expect(saleRefusalAnswer(409, body)).toEqual({
      kind: 'key',
      key: 'errors.deposit.DEPOSIT_EXCESS_REQUIRED',
    })
  })

  it('gives every code of the deposit its own sentence and never the sentence of the server', () => {
    for (const code of DEPOSIT_ERROR_CODES) {
      expect(readDepositErrorCode({ code })).toBe(code)
      expect(depositRefusalMessageKey(code)).toBe(`errors.deposit.${code}`)
      expect(saleRefusalAnswer(422, { code, error: 'Refused by the server' })).toEqual({
        kind: 'key',
        key: `errors.deposit.${code}`,
      })
    }
    expect(readDepositErrorCode({ code: 'SOMETHING_ELSE' })).toBeUndefined()
  })


  /**
   * Station 4.11 (Carbon round 4, finding 7) and the condition of the owner on
   * the 422 of the checkout: a 422 that names a change of the world is a
   * conflict of the cart (the cart has to be read again), and every other 422
   * is a refusal of the request (the cashier has to fix it).
   *
   * The table is the list of the codes of POST /api/sales. Every code of the
   * table is pinned to its own answer, so a code that moves from one column to
   * the other fails here.
   */
  it.each([
    ['DEPOSIT_CHANGED', 'rejected'],
    ['DEPOSIT_CHECKOUT_CHANGED', 'rejected'],
    ['DEPOSIT_CHECKOUT_BALANCE', 'rejected'],
    ['DEPOSIT_CHECKOUT_LINES', 'rejected'],
    ['DEPOSIT_EXCESS_CHANGED', 'rejected'],
    ['DEPOSIT_EXCESS_METHOD', 'rejected'],
    ['DEPOSIT_REFUND_CHANGED', 'rejected'],
    ['DEPOSIT_REFUND_SOURCE_UNAVAILABLE', 'rejected'],
    ['DEPOSIT_ALREADY_COLLECTED', 'rejected'],
    ['DEPOSIT_AMOUNT_CHANGED', 'rejected'],
    ['DEPOSIT_APPROVAL_CHANGED', 'rejected'],
    ['DEPOSIT_BRANCH_CHANGED', 'rejected'],
    ['DEPOSIT_LINK_CHANGED', 'rejected'],
    ['DEPOSIT_REFUND_UNCERTAIN', 'rejected'],
    ['DEPOSIT_TRANSFER_ALREADY_USED', 'rejected'],
    ['DEPOSIT_WAMD_CHANGED', 'rejected'],
    ['SPLIT_TOTAL_CHANGED', 'rejected'],
    ['DEPOSIT_EXCESS_REQUIRED', 'rejected'],
    ['DEPOSIT_PROVIDER_REVIEW', 'rejected'],
    ['DEPOSIT_SHIFT_REQUIRED', 'rejected'],
    ['DEPOSIT_DRAWER_SHORT', 'rejected'],
    ['DEPOSIT_TENDER_UNAVAILABLE', 'rejected'],
    ['DEPOSIT_GL_ACCOUNTS_MISSING', 'rejected'],
    ['DEPOSIT_GL_ACCOUNTS_INVALID', 'rejected'],
    ['DEPOSIT_POSTING_EVIDENCE_REQUIRED', 'rejected'],
    ['DEPOSIT_INVALID_AMOUNT', 'rejected'],
    ['DEPOSIT_INVALID_BALANCE', 'rejected'],
    ['DEPOSIT_REMAINING_CAP', 'rejected'],
    ['DEPOSIT_ILLEGAL_STATE', 'rejected'],
    ['DEPOSIT_CURRENCY_UNSUPPORTED', 'rejected'],
    ['DEPOSIT_INVALID_UUID', 'rejected'],
    ['DEPOSIT_CREDIT_UNAVAILABLE', 'rejected'],
    ['SPLIT_TERMS', 'conflict'],
  ] as const)('answers the 422 of %s as %s', (code, expected) => {
    expect(classifyResponse(422, { body: { code } })).toBe(expected)
  })

  it('keeps the allow-list and the table of the codes in one piece', () => {
    // Every code of the allow-list is pinned by the table above: a code that
    // is added to the list without a row in the table fails here.
    const pinned = new Set(['SPLIT_TERMS'])
    expect([...CONFLICT_422_CODES].sort()).toEqual([...pinned].sort())
  })

  it('answers the conflict of the key of the write with a conflict', () => {
    // The write of the key answers with a sentence of the server and not with
    // a code: a 422 without a code is the conflict of the key.
    expect(classifyResponse(422, { body: { error: 'Idempotency-Key reused with a different request' } })).toBe('conflict')
    expect(classifyResponse(422)).toBe('conflict')
    expect(classifyResponse(422, { body: { code: 'IDEMPOTENCY_CONFLICT' } })).toBe('conflict')
  })

  it('tells the cashier to review the cart for every code that changes the deposit', () => {
    const changed = [
      'DEPOSIT_CHECKOUT_LINES',
      'DEPOSIT_EXCESS_CHANGED',
      'DEPOSIT_REFUND_SOURCE_UNAVAILABLE',
      'DEPOSIT_AMOUNT_CHANGED',
      'DEPOSIT_WAMD_CHANGED',
      'DEPOSIT_CHANGED',
      'DEPOSIT_CHECKOUT_CHANGED',
      'DEPOSIT_CHECKOUT_BALANCE',
      'DEPOSIT_REFUND_CHANGED',
    ] as const
    for (const code of changed) {
      expect(readDepositErrorCode({ code })).toBe(code)
      expect(saleRefusalAnswer(409, { code })).toEqual({ kind: 'key', key: `errors.deposit.${code}` })
      expect(enPosCheckout.errors.deposit[code]).toBe('The deposit changed. Review the cart and try again.')
      expect(arPosCheckout.errors.deposit[code]).toBe('تغيّر العربون. راجع السلة وحاول مرة أخرى.')
      expect(reloadsBookingDepositDraft(code)).toBe(true)
    }
    expect([...DEPOSIT_DRAFT_RELOAD_CODES].sort()).toEqual([...changed].sort())
    expect(reloadsBookingDepositDraft('DEPOSIT_EXCESS_REQUIRED')).toBe(false)
    expect(reloadsBookingDepositDraft(null)).toBe(false)
  })

  it('tells the cashier to review the cart when a split bill total changed', () => {
    expect(saleRefusalAnswer(409, { code: 'SPLIT_TOTAL_CHANGED' })).toEqual({
      kind: 'key',
      key: 'errors.splitTotalChanged',
    })
    expect(enPosCheckout.errors.splitTotalChanged).toBe('The total changed. Review the cart and try again.')
    expect(arPosCheckout.errors.splitTotalChanged).toBe('تغيّر الإجمالي. راجع السلة وحاول مرة أخرى.')
  })

  it.each([
    [
      'SALE_TOTAL_MISMATCH',
      400,
      'saleTotalChanged',
      'The cart total changed. Refresh the cart and try again.',
      'تغيّر إجمالي السلة. حدّث السلة وحاول مرة أخرى.',
    ],
    [
      'TAX_TOTAL_MISMATCH',
      400,
      'taxTotalChanged',
      'The tax of the cart changed. Refresh the cart and try again.',
      'تغيّرت ضريبة السلة. حدّث السلة وحاول مرة أخرى.',
    ],
    [
      'CREDIT_MISMATCH',
      409,
      'creditApprovalChanged',
      'The credit approval for this customer changed. Ask for approval again.',
      'تغيّرت موافقة الآجل لهذا العميل. اطلب الموافقة مرة أخرى.',
    ],
    [
      'SERIAL_MISMATCH',
      400,
      'serialCountMismatch',
      'The number of serial numbers does not match the quantity. Check the serial numbers and try again.',
      'عدد الأرقام التسلسلية لا يطابق الكمية. راجع الأرقام التسلسلية وحاول مرة أخرى.',
    ],
  ] as const)('tells the cashier to fix the cart for refusal %s', (code, status, messageKey, en, ar) => {
    expect(saleRefusalAnswer(status, { error: 'Refused by the server', code })).toEqual({
      kind: 'key',
      key: `errors.${messageKey}`,
    })
    expect(enPosCheckout.errors[messageKey]).toBe(en)
    expect(arPosCheckout.errors[messageKey]).toBe(ar)
  })

  it('answers a 409 with a refusal of the request, whatever its code is', () => {
    expect(classifyResponse(409, { body: { code: 'DEPOSIT_CHANGED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { code: 'SPLIT_TOTAL_CHANGED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { code: 'DEPOSIT_EXCESS_REQUIRED' } })).toBe('rejected')
    expect(classifyResponse(409, { body: { error: 'Held sale was changed by another cashier' } })).toBe('rejected')
  })

  it('never answers a refusal with the sentence of the server', () => {
    expect(saleRefusalAnswer(422, { code: 'SOMETHING_ELSE', error: 'Refused by the server' })).toEqual({
      kind: 'key',
      key: 'errors.refusalGeneric',
    })
  })
})

describe('the refusal keys the resend path of the register shows', () => {
  it.each([
    'errors.splitTotalChanged',
    'errors.saleTotalChanged',
    'errors.taxTotalChanged',
    'errors.creditApprovalChanged',
    'errors.serialCountMismatch',
    'errors.deposit.DEPOSIT_CHECKOUT_CHANGED',
  ] as const)('shows %s', key => {
    expect(hasSaleRefusalMessage(key)).toBe(true)
  })

  it.each([
    'errors.refusalGeneric',
    'posPage.failedToCompleteSale',
    'errors.knetBankAccountMissing',
    'posPage.holdChangedBeforePaying',
  ] as const)('leaves %s to the catalogued or stock sentence', key => {
    expect(hasSaleRefusalMessage(key)).toBe(false)
  })
})

describe('commission NO_PLAN refusal at the point of sale (station 4.5, T080)', () => {
  it('maps 409 NO_PLAN (code or reason) to errors.commissionNoPlan before refusalGeneric', () => {
    expect(saleRefusalAnswer(409, { code: 'NO_PLAN', error: 'No commission plan' })).toEqual({
      kind: 'key',
      key: 'errors.commissionNoPlan',
    })
    expect(saleRefusalAnswer(409, { reason: 'NO_PLAN', error: 'No commission plan' })).toEqual({
      kind: 'key',
      key: 'errors.commissionNoPlan',
    })
    expect(hasSaleRefusalMessage('errors.commissionNoPlan' as Parameters<typeof hasSaleRefusalMessage>[0])).toBe(true)

    const enErrors = enPosCheckout.errors as Record<string, unknown>
    const arErrors = arPosCheckout.errors as Record<string, unknown>
    expect(typeof enErrors.commissionNoPlan).toBe('string')
    expect(typeof arErrors.commissionNoPlan).toBe('string')
    expect(String(enErrors.commissionNoPlan)).toMatch(/plan/i)
    expect(String(arErrors.commissionNoPlan)).toMatch(/خطة/)
  })

  it('still falls back to errors.refusalGeneric for unknown refusal codes', () => {
    expect(saleRefusalAnswer(409, { code: 'SOME_UNKNOWN_CODE', error: 'Raw server text' })).toEqual({
      kind: 'key',
      key: 'errors.refusalGeneric',
    })
  })

  it('keeps KNET bank refusal and localized stock line intact', () => {
    expect(
      saleRefusalAnswer(400, { code: 'GL_ACCOUNTS_MISSING', setting: KNET_BANK_ACCOUNT_SETTING }),
    ).toEqual({
      kind: 'key',
      key: 'errors.knetBankAccountMissing',
    })
    expect(
      saleRefusalAnswer(409, { code: 'INSUFFICIENT_STOCK', error: 'Not enough stock' }, {
        localizedCheckoutError: () => 'الرصيد غير كافٍ: شامبو',
      }),
    ).toEqual({
      kind: 'text',
      text: 'الرصيد غير كافٍ: شامبو',
    })
  })
})
