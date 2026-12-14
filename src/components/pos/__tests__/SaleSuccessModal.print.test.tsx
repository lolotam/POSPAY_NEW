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
