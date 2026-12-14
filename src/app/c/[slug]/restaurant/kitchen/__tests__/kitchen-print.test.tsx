import { screen,fireEvent } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { KitchenPrintActions } from '@/components/restaurant/KitchenPrintActions'

test('kitchen PC manual history read failure never changes preparation',async()=>{
  const old=global.fetch
  global.fetch=jest.fn().mockResolvedValue({ok:false})
  try {
    renderWithIntl(<KitchenPrintActions screen="kds" branchId="a" mode="kitchen_pc" batch={{id:'old'}}/>)
    fireEvent.click(screen.getByRole('button'))
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(jest.mocked(fetch).mock.calls.every(([,init])=>!init?.method || init.method==='GET')).toBe(true)
  } finally {global.fetch=old}
})
