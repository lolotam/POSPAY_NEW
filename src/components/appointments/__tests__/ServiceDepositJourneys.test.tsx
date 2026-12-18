import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import checkoutEn from '../../../../messages/en/posCheckout.json'
import checkoutAr from '../../../../messages/ar/posCheckout.json'
import settingsEn from '../../../../messages/en/settings.json'
import settingsAr from '../../../../messages/ar/settings.json'
import { ServiceWaitlist } from '../ServiceWaitlist'
import { DepositExcess } from '@/components/pos/DepositExcess'
import { bookingRequest } from '../booking-ui'

jest.mock('../booking-ui', () => ({ ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn() }))
function keys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) => {
    if (child && typeof child === 'object') return keys(child, prefix + key + '.')
    expect(typeof child).toBe('string')
    expect(String(child).trim()).not.toBe('')
    return [prefix + key]
  }).sort()
}
it('keeps matching nonempty Arabic and English translation keys', () => {
  for (const [a,b] of [[ar,en],[checkoutAr,checkoutEn],[settingsAr,settingsEn]]) {
    expect(keys(a)).toEqual(keys(b))
  }
})
it.each([390,820,1024,1440].flatMap(width => [['en',width,en],['ar',width,ar]] as const))(
  'keeps local scrolling and explicit keyboard-accessible excess choice (%s, %i)', async (locale,width,messages) => {
    Object.defineProperty(window,'innerWidth',{value:width,configurable:true})
    jest.mocked(bookingRequest).mockResolvedValue({rows:[]})
    const choose=jest.fn()
    const user=userEvent.setup()
    render(<NextIntlClientProvider locale={locale} messages={{serviceAppointments:messages}}>
      <div dir={locale==='ar'?'rtl':'ltr'} style={{width}}>
        <ServiceWaitlist branchId="east" day="2099-01-02" staffId="" refresh={0} />
        <DepositExcess amount="0.500" currency="KWD" methods={['cash','credit']} choose={choose} />
      </div>
    </NextIntlClientProvider>)
    const box=screen.getByRole('region',{name:messages.waitlist.title})
    expect(box).toHaveClass('overflow-x-auto','max-w-full','min-w-0')
    box.focus()
    expect(box).toHaveFocus()
    const credit=screen.getByRole('button',{name:messages.depositExcess.credit})
    expect(credit).toHaveClass('min-h-[44px]')
    expect(credit).toHaveAttribute('aria-pressed','false')
    credit.focus()
    expect(credit).toHaveFocus()
    expect(choose).not.toHaveBeenCalled()
    await user.keyboard('{Enter}')
    expect(choose).toHaveBeenCalledWith({amount:'0.500',method:'credit'})
  })
it('does not submit while offline and removes stale scope immediately',async()=>{
  const row={id:'old',version:1,itemId:'service',contact:{customerId:'customer',name:'Old branch contact',phone:'96550000000',email:null}}
  const fetch=jest.mocked(bookingRequest).mockClear().mockImplementation(async path=>
    path.includes('branchId=east')&&!path.includes('/options')?{rows:[row]}:{rows:[]})
  const tree=(branchId:string)=><NextIntlClientProvider locale="en" messages={{serviceAppointments:en}}>
    <ServiceWaitlist branchId={branchId} day="2099-01-02" staffId="" refresh={0}/>
  </NextIntlClientProvider>
  const view=render(tree('east'))
  await screen.findByText('Old branch contact')
  const online=jest.spyOn(window.navigator,'onLine','get').mockReturnValue(false)
  try{
    fireEvent.click(screen.getByRole('button',{name:en.waitlist.leave}))
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.offline)
    expect(fetch.mock.calls.filter(([,init])=>init?.method==='PUT')).toHaveLength(0)
  }finally{online.mockRestore()}
  view.rerender(tree('west'))
  expect(screen.queryByText('Old branch contact')).not.toBeInTheDocument()
  await waitFor(()=>expect(fetch.mock.calls.some(([path])=>path.includes('branchId=west'))).toBe(true))
})
