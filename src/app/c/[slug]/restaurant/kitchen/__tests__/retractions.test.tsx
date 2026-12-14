import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { Retractions } from '@/components/restaurant/Retractions'

it('retains distinct withdrawals on failure and reloads after acknowledgement',async()=>{
  const one={id:'one',itemName:'Soup',quantity:1,orderNo:'R1',reason:'Wrong order'}
  const two={...one,id:'two'}
  const fetcher=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[one,two]})
    .mockResolvedValueOnce({ok:false}).mockResolvedValueOnce({ok:true,json:async()=>({id:'one',acknowledged:true,acknowledgedAt:new Date().toISOString()})})
    .mockResolvedValueOnce({ok:true,json:async()=>[two]})
  const user=userEvent.setup()
  renderWithIntl(<Retractions fetcher={fetcher}/>)
  const buttons=await screen.findAllByRole('button',{name:/acknowledge/i})
  expect(buttons).toHaveLength(2)
  await user.click(buttons[0])
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  await user.click(buttons[0])
  await waitFor(()=>expect(screen.getAllByRole('button',{name:/acknowledge/i})).toHaveLength(1))
  expect(fetcher.mock.calls[1][0]).toBe('/api/kitchen-orders/retractions/one/acknowledge')
})

const batchId='a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const noticeId='b1a7f2b4-45ad-45d9-9513-897fc83256a4'
const internal=/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|a31a6dd9|b1a7f2b4/i

it('identifies a withdrawal by order and batch on its print button',async()=>{
  const row={id:noticeId,kitchenOrderId:batchId,branchId:'b',orderNo:'ORD-42',batchNo:17,itemName:'Soup',quantity:2,reason:'Wrong order'}
  const fetcher=jest.fn().mockResolvedValue({ok:true,json:async()=>[row]})
  renderWithIntl(<Retractions fetcher={fetcher} printable={()=>true}/>)
  const button=await screen.findByRole('button',{name:/VOID/})
  expect(button.textContent).not.toMatch(internal)
  expect(button).toHaveTextContent('ORD-42')
  expect(button).toHaveTextContent('17')
})
