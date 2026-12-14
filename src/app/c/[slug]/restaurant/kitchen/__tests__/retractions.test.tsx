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
