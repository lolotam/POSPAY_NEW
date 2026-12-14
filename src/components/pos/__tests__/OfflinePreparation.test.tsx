import { fireEvent,screen,render,waitFor } from '@testing-library/react'
import { OfflinePreparation } from '../OfflinePreparation'
import { prepare } from '@/lib/pos/offline/prepare'
jest.mock('@/lib/pos/offline/prepare',()=>({prepare:jest.fn()}))
it('enters the locked view without starting a different browser clock',async()=>{
  const open=jest.fn()
  const row={tenantId:'t',userId:'u',deviceId:'d',lastCompleteSync:Date.now()}
  ;(prepare as jest.Mock).mockResolvedValue(row)
  render(<OfflinePreparation slug="demo" tenantId="t" userId="u" openingId="o" locale="en" onPrepared={open}/>)
  expect(screen.getByRole('link',{name:'Sign in to prepare register'}).getAttribute('href')).toBe('/c/demo/login?offline=1')
  fireEvent.click(screen.getByRole('button',{name:'Prepare register'}))
  await waitFor(()=>expect(open).toHaveBeenCalledWith(row))
  ;(prepare as jest.Mock).mockRejectedValueOnce(Error('FRESH_SIGN_IN_REQUIRED'))
  fireEvent.click(screen.getByRole('button',{name:'Replace personal credential'}))
  expect(await screen.findByText('Sign in again on this register before preparing it.')).toBeTruthy()
  expect(prepare).toHaveBeenLastCalledWith('t','u','o','en',true)
})
