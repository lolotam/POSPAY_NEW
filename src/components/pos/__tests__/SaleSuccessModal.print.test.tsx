import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { SaleSuccessModal } from '../SaleSuccessModal'
jest.mock('@/hooks/useCurrency',()=>({useCurrency:()=>({currency:'KWD'})}))
jest.mock('@/components/ui/modal',()=>({Modal:({children}:{children:React.ReactNode})=>children}))
test('failed attempts allow retry and only successful invocation leads to COPY',async()=>{
  const print=jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
  renderWithIntl(<SaleSuccessModal lastSale={{invoiceNo:'1',total:1,isReturn:false}} lastSaleId="sale" onDismiss={jest.fn()} onPrintReceipt={print}/>)
  const button=screen.getByRole('button',{name:/print receipt/i})
  fireEvent.click(button)
  expect(button).toBeDisabled()
  expect(await screen.findByRole('alert')).toBeVisible()
  fireEvent.click(button)
  expect(await screen.findByRole('button',{name:/print receipt/i,description:/copy/i})).toHaveTextContent(/copy/i)
  fireEvent.click(button)
  expect(print).toHaveBeenLastCalledWith('sale',true)
})
test('a return of a deposit-funded sale shows the money paid back now and the share that went back to the deposit',()=>{
  // The cashier paid 8.400 back, but the deposit funded the sale: only the
  // part that no deposit funded is money of the drawer, and the share that
  // went back to the deposit waits there for the choice of the staff.
  renderWithIntl(<SaleSuccessModal lastSale={{invoiceNo:'1',total:8.4,isReturn:true,refundAmount:0,depositReturned:8.4}} lastSaleId="sale" onDismiss={jest.fn()} onPrintReceipt={jest.fn()}/>)
  // The box holds the label, the amount that was paid back now and the line
  // of the share that went back to the deposit: the amount is read on its own
  // paragraph, so the deposit line does not answer for it.
  const box=screen.getByText(/refund amount/i).parentElement as HTMLElement
  const amount=box.querySelectorAll('p')[1]
  expect(amount).toHaveTextContent('0.000')
  expect(amount).not.toHaveTextContent('8.400')
  expect(screen.getByText(/returned to the deposit/i)).toHaveTextContent('8.400')
})
