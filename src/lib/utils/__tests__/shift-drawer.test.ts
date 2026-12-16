/**
 * Unit tests for computeShiftKeptByMethod (F3 shift expected-cash rule).
 */

import {
  computeShiftKeptByMethod,
  resolveReconciledMethods,
  resolveShiftOpeningBalances,
  sumCreditedOverpaymentsBySaleId,
  sumOpeningBalancesByMethod,
  type ShiftSaleInput,
} from '../pos-calculations'

interface RuleCase {
  name: string
  currency: string
  sales: ShiftSaleInput[]
  expectedKept: Partial<Record<string, string>>
  expectedTotals: {
    totalSales: string
    totalReturns: string
    netSales: string
    transactionCount: number
  }
}

describe('computeShiftKeptByMethod', () => {
  const cases: RuleCase[] = [
    {
      name: 'change: subtracts change handed back from cash',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '3.250',
          paidAmount: '3.250',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '5.000' }],
        },
      ],
      expectedKept: { cash: '3.250', card: '0.000', credit: '0.000' },
      expectedTotals: {
        totalSales: '3.250',
        totalReturns: '0.000',
        netSales: '3.250',
        transactionCount: 1,
      },
    },
    {
      name: 'change with mixed store credit + cash over-tender: counts credit row in total paid before computing cash change',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '4.000',
          paidAmount: '4.000',
          paymentMethod: 'cash',
          payments: [
            { method: 'credit', amount: '1.500' },
            { method: 'cash', amount: '3.000' },
          ],
        },
      ],
      expectedKept: { cash: '2.500', credit: '0.000' },
      expectedTotals: {
        totalSales: '4.000',
        totalReturns: '0.000',
        netSales: '4.000',
        transactionCount: 1,
      },
    },
    {
      name: 'credited overpayment: keeps credited cash in the drawer',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '2.000',
          paidAmount: '2.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '3.000' }],
          creditedOverpayment: '1.000',
        },
      ],
      expectedKept: { cash: '3.000', credit: '0.000' },
      expectedTotals: {
        totalSales: '2.000',
        totalReturns: '0.000',
        netSales: '2.000',
        transactionCount: 1,
      },
    },
    {
      name: 'partial credited overpayment + partial change: keeps credited part and subtracts remaining change',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '2.000',
          paidAmount: '2.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '5.000' }],
          creditedOverpayment: '1.000',
        },
      ],
      expectedKept: { cash: '3.000' },
      expectedTotals: {
        totalSales: '2.000',
        totalReturns: '0.000',
        netSales: '2.000',
        transactionCount: 1,
      },
    },
    {
      name: 'refund rows: adds negative refund rows as stored without subtracting change',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '5.000',
          paidAmount: '5.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '5.000' }],
        },
        {
          status: 'completed',
          isReturn: true,
          total: '5.000',
          paidAmount: '0.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '-5.000' }],
        },
      ],
      expectedKept: { cash: '0.000' },
      expectedTotals: {
        totalSales: '5.000',
        totalReturns: '5.000',
        netSales: '0.000',
        transactionCount: 2,
      },
    },
    {
      name: 'void: skips voided sales from kept amounts, totals, and transaction count',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '5.000',
          paidAmount: '5.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '5.000' }],
        },
        {
          status: 'void',
          isReturn: false,
          total: '1.111',
          paidAmount: '1.111',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '1.111' }],
        },
      ],
      expectedKept: { cash: '5.000' },
      expectedTotals: {
        totalSales: '5.000',
        totalReturns: '0.000',
        netSales: '5.000',
        transactionCount: 1,
      },
    },
    {
      name: 'header-only non-return sale: falls back to paidAmount under paymentMethod (credit ignored)',
      currency: 'KWD',
      sales: [
        {
          status: 'partial',
          isReturn: false,
          total: '12.239',
          paidAmount: '4.125',
          paymentMethod: 'cash',
          payments: [],
        },
        {
          status: 'pending',
          isReturn: false,
          total: '7.000',
          paidAmount: '7.000',
          paymentMethod: 'credit',
          payments: [],
        },
      ],
      expectedKept: { cash: '4.125', credit: '0.000' },
      expectedTotals: {
        totalSales: '19.239',
        totalReturns: '0.000',
        netSales: '19.239',
        transactionCount: 2,
      },
    },
    {
      name: 'header-only return without refunds: adds nothing (store-credit return without payment rows)',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '6.125',
          paidAmount: '6.125',
          paymentMethod: 'card',
          payments: [{ method: 'card', amount: '6.125' }],
        },
        {
          status: 'completed',
          isReturn: true,
          total: '2.125',
          paidAmount: '0.000',
          paymentMethod: 'cash',
          payments: [],
        },
      ],
      expectedKept: { cash: '0.000', card: '6.125', credit: '0.000' },
      expectedTotals: {
        totalSales: '6.125',
        totalReturns: '2.125',
        netSales: '4.000',
        transactionCount: 2,
      },
    },
    {
      name: 'return without active payment rows backed by refunds table: subtracts cash/card refunds and ignores credit refunds',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '10.000' }],
        },
        {
          status: 'completed',
          isReturn: true,
          total: '3.250',
          paidAmount: '0.000',
          paymentMethod: 'cash',
          payments: [],
          refunds: [{ method: 'cash', amount: '3.250' }],
        },
        {
          status: 'completed',
          isReturn: true,
          total: '2.000',
          paidAmount: '0.000',
          paymentMethod: 'credit',
          payments: [{ method: 'cash', amount: '-2.000', voidedAt: '2026-03-15T10:00:00Z' }],
          refunds: [
            { method: 'card', amount: '1.250' },
            { method: 'credit', amount: '0.750' },
          ],
        },
      ],
      expectedKept: { cash: '6.750', card: '-1.250', credit: '0.000' },
      expectedTotals: {
        totalSales: '10.000',
        totalReturns: '5.250',
        netSales: '4.750',
        transactionCount: 3,
      },
    },
    {
      name: 'method without opening balance: accumulates kept amount for bank_transfer and gift_card',
      currency: 'KWD',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '10.000',
          paidAmount: '10.000',
          paymentMethod: 'bank_transfer',
          payments: [{ method: 'bank_transfer', amount: '10.000' }],
        },
        {
          status: 'completed',
          isReturn: false,
          total: '3.500',
          paidAmount: '3.500',
          paymentMethod: 'gift_card',
          payments: [{ method: 'gift_card', amount: '3.500' }],
        },
      ],
      expectedKept: {
        cash: '0.000',
        bank_transfer: '10.000',
        gift_card: '3.500',
      },
      expectedTotals: {
        totalSales: '13.500',
        totalReturns: '0.000',
        netSales: '13.500',
        transactionCount: 2,
      },
    },
    {
      name: 'later payment: includes additional payment row across methods on the same sale',
      currency: 'KWD',
      sales: [
        {
          status: 'partial',
          isReturn: false,
          total: '8.000',
          paidAmount: '5.000',
          paymentMethod: 'cash',
          payments: [
            { method: 'cash', amount: '3.000' },
            { method: 'card', amount: '2.000' },
          ],
        },
      ],
      expectedKept: { cash: '3.000', card: '2.000' },
      expectedTotals: {
        totalSales: '8.000',
        totalReturns: '0.000',
        netSales: '8.000',
        transactionCount: 1,
      },
    },
    {
      name: 'exact decimal arithmetic at 2dp (SAR): avoids binary float drift on 0.10 + 0.20',
      currency: 'SAR',
      sales: [
        {
          status: 'completed',
          isReturn: false,
          total: '0.10',
          paidAmount: '0.10',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '0.10' }],
        },
        {
          status: 'completed',
          isReturn: false,
          total: '0.20',
          paidAmount: '0.20',
          paymentMethod: 'cash',
          payments: [{ method: 'cash', amount: '0.20' }],
        },
      ],
      expectedKept: { cash: '0.30', card: '0.00', credit: '0.00' },
      expectedTotals: {
        totalSales: '0.30',
        totalReturns: '0.00',
        netSales: '0.30',
        transactionCount: 2,
      },
    },
  ]

  it.each(cases)('$name', ({ currency, sales, expectedKept, expectedTotals }) => {
    const result = computeShiftKeptByMethod({ currency, sales })

    for (const [method, amount] of Object.entries(expectedKept)) {
      expect(result.keptByMethod[method]).toBe(amount)
    }
    expect(result.totalSales).toBe(expectedTotals.totalSales)
    expect(result.totalReturns).toBe(expectedTotals.totalReturns)
    expect(result.netSales).toBe(expectedTotals.netSales)
    expect(result.transactionCount).toBe(expectedTotals.transactionCount)
  })
})

describe('sumCreditedOverpaymentsBySaleId', () => {
  it('only counts overpayment rows whose customerId matches the sale customerId', () => {
    const saleCustomerById = new Map<string, string | null>([
      ['sale-1', 'cust-1'],
      ['sale-walkin', null],
    ])
    const result = sumCreditedOverpaymentsBySaleId(
      [
        { referenceId: 'sale-1', customerId: 'cust-1', amount: '1.000' },
        { referenceId: 'sale-1', customerId: 'cust-other', amount: '5.000' },
        { referenceId: 'sale-walkin', customerId: 'cust-1', amount: '2.000' },
        { referenceId: null, customerId: 'cust-1', amount: '3.000' },
      ],
      'KWD',
      saleCustomerById,
    )
    expect(result.get('sale-1')).toBe('1.000')
    expect(result.has('sale-walkin')).toBe(false)
  })
})

describe('sumOpeningBalancesByMethod', () => {
  it('sums duplicate opening balances of the same method and lists each method once', () => {
    const result = sumOpeningBalancesByMethod(
      [
        { paymentMethod: 'cash', openingAmount: '5.125' },
        { paymentMethod: 'card', openingAmount: '0.000' },
        { paymentMethod: 'cash', openingAmount: '4.875' },
      ],
      'KWD',
    )
    expect(result.methods).toEqual(['cash', 'card'])
    expect(result.textMap).toEqual({ cash: '10.000', card: '0.000' })
    expect(result.numberMap).toEqual({ cash: 10, card: 0 })
  })
})

describe('resolveReconciledMethods and resolveShiftOpeningBalances', () => {
  it('defaults to cash alone with opening 0 when there are no opening balances', () => {
    expect(resolveReconciledMethods([])).toEqual(['cash'])
    expect(resolveReconciledMethods(['cash', 'card'])).toEqual(['cash', 'card'])

    const resolved = resolveShiftOpeningBalances([], 'KWD')
    expect(resolved.methods).toEqual(['cash'])
    expect(resolved.textMap).toEqual({ cash: '0.000' })
    expect(resolved.numberMap).toEqual({ cash: 0 })
  })
})


it.each(Array.from({length:20},(_,i)=>i+1))('attributes later receipt %i to the collecting drawer only',n=>{
  const amount='0.'+String(n).padStart(3,'0')
  const method=n%2?'cash':'bank_transfer'
  const result=computeShiftKeptByMethod({currency:'KWD',sales:[],extraPayments:[{method,amount,appliedAmount:amount}]})
  expect(result.keptByMethod[method]).toBe(amount)
  expect(result.transactionCount).toBe(0)
  expect(result.totalSales).toBe('0.000')
})

describe('split invoice drawer reconciliation',()=>{
  it.each(Array.from({length:20},(_,i)=>i))('counts only retained cash on part %i',i=>{
    const cash=i%2?'1.250':'2.000'
    const sale:ShiftSaleInput={status:'completed',isReturn:false,total:'3.250',paidAmount:'3.250',
      paymentMethod:'cash',payments:[{method:'cash',amount:cash},{method:'card',amount:i%2?'2.000':'1.250'}]}
    const summary=computeShiftKeptByMethod({sales:[sale],currency:'KWD'})
    expect(summary.keptByMethod.cash).toBe(cash)
    expect(summary.totalSales).toBe('3.250')
    expect(summary.transactionCount).toBe(1)
  })
})
