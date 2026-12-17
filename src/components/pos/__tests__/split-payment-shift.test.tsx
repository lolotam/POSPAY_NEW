import {screen} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import {PaymentMethodReconciliationTable} from '../PaymentMethodReconciliationTable'
import {openBillsVersion} from '@/lib/pos/open-bills-version'
jest.mock('@/hooks/useCurrency',()=>({useCurrency:()=>({currency:'KWD'})}))
jest.mock('../LateSales',()=>({LateSales:()=>null}))

it('invalidates the close confirmation when the next part is issued',()=>{
  const bill={id:'T7',status:'closed',total:'2.000'}
  const zero={...bill,total:'0.000',splitVersion:'1'}
  expect(openBillsVersion([zero])).not.toBe(openBillsVersion([{...zero,splitVersion:'2'}]))
  expect(openBillsVersion([bill])).not.toBe(openBillsVersion([{...bill,total:'0.000'}]))
})
it.each(['ar','en'] as const)('shows only cash kept and the collector opening in %s',locale=>{
  renderWithIntl(<PaymentMethodReconciliationTable readOnly actualAmounts={{cash:21.25}}
    breakdown={{openingBalances:{cash:20},salesByMethod:{cash:{sales:1.25,returns:0,netSales:1.25,transactionCount:1}},
      expectedAmounts:{cash:21.25},varianceByMethod:{cash:0},totalVariance:0}}/>,{locale})
  expect(screen.getAllByText(/21\.250/).length).toBeGreaterThan(0)
  expect(screen.queryByText(/25\.250/)).toBeNull()
})
