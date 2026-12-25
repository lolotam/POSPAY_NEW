/** @jest-environment node */

import { computePaymentEntryDraftAmounts } from '../payment-entry-amounts'

describe('computePaymentEntryDraftAmounts', () => {
  it('computes receive draft amounts with allocations and deductions under R10', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '10.000',
      allocatedAmounts: ['6.000'],
      deductionAmounts: ['1.500'],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '10.000',
      totalAllocated: '6.000',
      totalDeductions: '1.500',
      unallocated: '4.000',
      derivedReceived: '8.500',
      receivedAmountPayload: '8.500',
    })
  })

  it('keeps receivedAmountPayload at zero on receive zero-received boundary', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '5.000',
      allocatedAmounts: [],
      deductionAmounts: ['5.000'],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '5.000',
      totalAllocated: '0.000',
      totalDeductions: '5.000',
      unallocated: '5.000',
      derivedReceived: '0.000',
      receivedAmountPayload: '0.000',
    })
  })

  it('omits receivedAmountPayload when receive deductions exceed paid amount', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '5.000',
      allocatedAmounts: [],
      deductionAmounts: ['6.000'],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '5.000',
      totalAllocated: '0.000',
      totalDeductions: '6.000',
      unallocated: '5.000',
      derivedReceived: '-1.000',
      receivedAmountPayload: undefined,
    })
    expect(result.receivedAmountPayload).toBeUndefined()
  })

  it('applies R10 to internal_transfer entries with deductions', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'internal_transfer',
      paidAmount: '10.000',
      allocatedAmounts: [],
      deductionAmounts: ['2.000'],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '10.000',
      totalAllocated: '0.000',
      totalDeductions: '2.000',
      unallocated: '10.000',
      derivedReceived: '8.000',
      receivedAmountPayload: '8.000',
    })
  })

  it('subtracts deductions from unallocated and keeps received equal to paid for pay entries', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'pay',
      paidAmount: '10.000',
      allocatedAmounts: ['6.000'],
      deductionAmounts: ['1.500'],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '10.000',
      totalAllocated: '6.000',
      totalDeductions: '1.500',
      unallocated: '2.500',
      derivedReceived: '10.000',
      receivedAmountPayload: '10.000',
    })
  })

  it('handles 2dp currency (SAR) decimals without floating-point drift', () => {
    const receiveResult = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '100.10',
      allocatedAmounts: ['0.05'],
      deductionAmounts: ['0.05'],
      currency: 'SAR',
    })

    expect(receiveResult).toEqual({
      paidAmountText: '100.10',
      totalAllocated: '0.05',
      totalDeductions: '0.05',
      unallocated: '100.05',
      derivedReceived: '100.05',
      receivedAmountPayload: '100.05',
    })

    const payResult = computePaymentEntryDraftAmounts({
      paymentType: 'pay',
      paidAmount: '100.10',
      allocatedAmounts: ['0.05'],
      deductionAmounts: ['0.05'],
      currency: 'SAR',
    })

    expect(payResult).toEqual({
      paidAmountText: '100.10',
      totalAllocated: '0.05',
      totalDeductions: '0.05',
      unallocated: '100.00',
      derivedReceived: '100.10',
      receivedAmountPayload: '100.10',
    })
  })

  it('avoids 0.30 / 0.10 / 0.20 floating-point drift in SAR (2dp)', () => {
    const payResult = computePaymentEntryDraftAmounts({
      paymentType: 'pay',
      paidAmount: '0.30',
      allocatedAmounts: ['0.10'],
      deductionAmounts: ['0.20'],
      currency: 'SAR',
    })

    expect(payResult).toEqual({
      paidAmountText: '0.30',
      totalAllocated: '0.10',
      totalDeductions: '0.20',
      unallocated: '0.00',
      derivedReceived: '0.30',
      receivedAmountPayload: '0.30',
    })

    const receiveResult = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '0.30',
      allocatedAmounts: ['0.10'],
      deductionAmounts: ['0.20'],
      currency: 'SAR',
    })

    expect(receiveResult).toEqual({
      paidAmountText: '0.30',
      totalAllocated: '0.10',
      totalDeductions: '0.20',
      unallocated: '0.20',
      derivedReceived: '0.10',
      receivedAmountPayload: '0.10',
    })
  })

  it('handles numeric allocatedAmounts and deductionAmounts arrays matching UI form shape', () => {
    const result = computePaymentEntryDraftAmounts({
      paymentType: 'receive',
      paidAmount: '10.000',
      allocatedAmounts: [6],
      deductionAmounts: [1.5],
      currency: 'KWD',
    })

    expect(result).toEqual({
      paidAmountText: '10.000',
      totalAllocated: '6.000',
      totalDeductions: '1.500',
      unallocated: '4.000',
      derivedReceived: '8.500',
      receivedAmountPayload: '8.500',
    })
  })

  it.each([
    ['receive', ''],
    ['receive', '.'],
    ['receive', 'abc'],
    ['receive', '-'],
    ['pay', ''],
    ['pay', '.'],
    ['pay', 'abc'],
    ['pay', '-'],
  ])(
    'treats empty or malformed paidAmount (%s, %j) as zero without throwing',
    (paymentType, paidAmount) => {
      let result: ReturnType<typeof computePaymentEntryDraftAmounts> | undefined
      expect(() => {
        result = computePaymentEntryDraftAmounts({
          paymentType,
          paidAmount,
          allocatedAmounts: [],
          deductionAmounts: [],
          currency: 'KWD',
        })
      }).not.toThrow()

      expect(result).toEqual({
        paidAmountText: '0.000',
        totalAllocated: '0.000',
        totalDeductions: '0.000',
        unallocated: '0.000',
        derivedReceived: '0.000',
        receivedAmountPayload: '0.000',
      })
    },
  )
})
