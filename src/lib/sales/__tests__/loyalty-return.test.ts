import {
  exclusiveTaxOf,
  lineTotalOf,
  loyaltyReturnBasis,
  loyaltyReturnMoney,
} from '@/lib/sales/loyalty-return'

const KWD = 'KWD'

describe('the tax of a row that is not in the price', () => {
  it('is the components of the template that are added to the price', () => {
    expect(exclusiveTaxOf({
      taxBreakdown: [
        { amount: '3.000', includedInPrice: false },
        { amount: '1.500', includedInPrice: true },
      ],
    }, KWD)).toBe('3.000')
  })

  it('is nothing for a row that carries no breakdown', () => {
    expect(exclusiveTaxOf({}, KWD)).toBe('0.000')
    expect(exclusiveTaxOf({ taxBreakdown: null }, KWD)).toBe('0.000')
    expect(exclusiveTaxOf({ taxBreakdown: [{ amount: '2.000', includedInPrice: true }] }, KWD)).toBe('0.000')
  })

  it('reads the absolute value of a return', () => {
    expect(exclusiveTaxOf({ taxBreakdown: [{ amount: '-2.500', includedInPrice: false }] }, KWD)).toBe('2.500')
  })
})

describe('the total of the lines of a row', () => {
  it('is the lines of the row without the discount of the invoice', () => {
    expect(lineTotalOf({ subtotal: '30.000', discountAmount: '5.000' }, KWD)).toBe('25.000')
  })

  it('adds the tax that is not in the price, and only that tax', () => {
    // The tax that is in the price is already inside the subtotal.
    expect(lineTotalOf({
      subtotal: '30.000',
      discountAmount: '0.000',
      taxBreakdown: [
        { amount: '3.000', includedInPrice: false },
        { amount: '1.500', includedInPrice: true },
      ],
    }, KWD)).toBe('33.000')
  })

  it('reads the absolute value of a return', () => {
    expect(lineTotalOf({ subtotal: '-10.000', discountAmount: '-1.000' }, KWD)).toBe('9.000')
  })

  it('is nothing when the row carries no amounts', () => {
    expect(lineTotalOf({}, KWD)).toBe('0.000')
  })
})

describe('the basis of the proportion of a return', () => {
  it('applies only when the sale redeemed points and its lines are worth something', () => {
    expect(loyaltyReturnBasis({
      redeemedPoints: 2000, originalSubtotal: '30.000', originalDiscount: '0',
      originalTotal: '10.000', currency: KWD,
    })).toEqual({ applies: true, originalLineTotal: '30.000', paidForLines: '10.000' })

    expect(loyaltyReturnBasis({
      redeemedPoints: 0, originalSubtotal: '30.000', originalDiscount: '0',
      originalTotal: '30.000', currency: KWD,
    }).applies).toBe(false)

    expect(loyaltyReturnBasis({
      redeemedPoints: 100, originalSubtotal: '0', originalDiscount: '0',
      originalTotal: '0', currency: KWD,
    }).applies).toBe(false)
  })

  it('reads the lines of the sale with the tax that is not in the price', () => {
    // 3 x 10.000 of goods and 3.000 of tax that is added to the price: the
    // proportion runs on 33.000 and not on 30.000.
    expect(loyaltyReturnBasis({
      redeemedPoints: 900, originalSubtotal: '30.000', originalDiscount: '0',
      originalTaxBreakdown: [{ amount: '3.000', includedInPrice: false }],
      originalTotal: '24.000', currency: KWD,
    })).toEqual({ applies: true, originalLineTotal: '33.000', paidForLines: '24.000' })
  })

  it('counts what the customer paid for the lines and their tax, without the tip', () => {
    // The tip is not goods: a return of goods never gives a tip back, and the
    // store credit the customer spent and what was put on his account are part
    // of what he paid (the plan of the return decides which of the three it is).
    expect(loyaltyReturnBasis({
      redeemedPoints: 200, originalSubtotal: '10.000', originalDiscount: '0',
      originalTotal: '10.500', originalTip: '2.500', currency: KWD,
    }).paidForLines).toBe('8.000')
  })

  it('never reads a negative amount', () => {
    expect(loyaltyReturnBasis({
      redeemedPoints: 10, originalSubtotal: '10.000', originalDiscount: '0',
      originalTotal: '1.000', originalTip: '2.000', currency: KWD,
    }).paidForLines).toBe('0.000')
  })
})

describe('the money a return gives back', () => {
  const basis = { applies: true, originalLineTotal: '30.000', paidForLines: '10.000' }

  it('is cumulative and settles the balance on the last return', () => {
    const first = loyaltyReturnMoney({
      basis, priorReturnedLineTotals: [], priorReturnedMoney: [],
      returnedLineTotal: '10.000', allOriginalLinesReturned: false, currency: KWD,
    })
    const second = loyaltyReturnMoney({
      basis, priorReturnedLineTotals: ['10.000'], priorReturnedMoney: ['3.333'],
      returnedLineTotal: '10.000', allOriginalLinesReturned: false, currency: KWD,
    })
    const third = loyaltyReturnMoney({
      basis, priorReturnedLineTotals: ['10.000', '10.000'], priorReturnedMoney: ['3.333', '3.334'],
      returnedLineTotal: '10.000', allOriginalLinesReturned: true, currency: KWD,
    })

    expect([first.money, second.money, third.money]).toEqual(['3.333', '3.334', '3.333'])
    // The lines that came back so far, this return included.
    expect([first.cumulativeLineTotal, second.cumulativeLineTotal, third.cumulativeLineTotal])
      .toEqual(['10.000', '20.000', '30.000'])
    // The three returns give back exactly what the customer paid.
    expect(3.333 + 3.334 + 3.333).toBe(10)
  })

  it('is the same number for a single return of the whole of the lines', () => {
    expect(loyaltyReturnMoney({
      basis, priorReturnedLineTotals: [], priorReturnedMoney: [],
      returnedLineTotal: '30.000', allOriginalLinesReturned: true, currency: KWD,
    }).money).toBe('10.000')
  })

  it('never pays more than what the earlier returns left', () => {
    expect(loyaltyReturnMoney({
      basis, priorReturnedLineTotals: ['10.000'], priorReturnedMoney: ['10.000'],
      returnedLineTotal: '10.000', allOriginalLinesReturned: false, currency: KWD,
    }).money).toBe('0.000')
  })

  it('gives the whole of what was paid when the last return settles', () => {
    expect(loyaltyReturnMoney({
      basis, priorReturnedLineTotals: ['10.000', '10.000'], priorReturnedMoney: ['3.333', '3.333'],
      returnedLineTotal: '10.000', allOriginalLinesReturned: true, currency: KWD,
    }).money).toBe('3.334')
  })

  it('gives nothing back for a sale that was paid with points only', () => {
    expect(loyaltyReturnMoney({
      basis: { applies: true, originalLineTotal: '30.000', paidForLines: '0.000' },
      priorReturnedLineTotals: [], priorReturnedMoney: [],
      returnedLineTotal: '10.000', allOriginalLinesReturned: false, currency: KWD,
    }).money).toBe('0.000')
  })

  it('reads the lines of the returns and of this return as absolute amounts', () => {
    expect(loyaltyReturnMoney({
      basis, priorReturnedLineTotals: ['-10.000'], priorReturnedMoney: ['-3.333'],
      returnedLineTotal: '-10.000', allOriginalLinesReturned: false, currency: KWD,
    })).toEqual({ cumulativeLineTotal: '20.000', money: '3.334' })
  })
})
