import { fireEvent, render, screen } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import arabic from '../../../../messages/ar/serviceAppointments.json'
import { ServiceWaitlist } from '../ServiceWaitlist'
import { bookingRequest, BookingRequestError } from '../booking-ui'
jest.mock('../booking-ui', () => ({ ...jest.requireActual('../booking-ui'), bookingRequest: jest.fn() }))
it.each([390, 820, 1024, 1440].flatMap(width => [['en',width,messages],['ar',width,arabic]] as const))('keeps staff-operated suggestions inside a scroll container (%s, %s)', async (locale,width,translations) => {
  Object.defineProperty(window,'innerWidth',{value:width,configurable:true})
  jest.mocked(bookingRequest).mockClear()
  jest.mocked(bookingRequest).mockResolvedValue({ rows: [] })
  render(<NextIntlClientProvider locale={locale} messages={{serviceAppointments:translations}}>
    <ServiceWaitlist branchId="branch" day="2099-01-02" staffId="staff" refresh={0} />
  </NextIntlClientProvider>)
  expect(await screen.findByRole('heading',{name:translations.waitlist.title})).toBeVisible()
  expect(screen.getByRole('region',{name:translations.waitlist.title})).toHaveClass('overflow-x-auto','max-w-full')
  expect(jest.mocked(bookingRequest).mock.calls.every(([,init]) => !init?.method || init.method === 'GET')).toBe(true)
})

it('requires staff acceptance and surfaces a stale booking without an automatic message', async () => {
  const booking={branchId:'branch',staffUserId:'staff',scheduledDate:'2099-01-02',scheduledTime:'09:00',customerId:'customer',serviceItemIds:['service'],previewRevision:'preview'}
  const row={id:'entry',version:1,itemId:'service',contact:{customerId:'customer',name:'Mona',phone:'96550000000',email:null},slot:booking,booking}
  const fetch=jest.mocked(bookingRequest).mockClear().mockImplementation(async(path,init)=>{
    if(init?.method==='POST')throw new BookingRequestError(409,'WAITLIST_CHANGED')
    return {rows:path.includes('/options')?[]:[row]}
  })
  render(<NextIntlClientProvider locale="en" messages={{serviceAppointments:messages}}>
    <ServiceWaitlist branchId="branch" day="2099-01-02" staffId="staff" refresh={0} />
  </NextIntlClientProvider>)
  fireEvent.click(await screen.findByRole('button',{name:messages.waitlist.accepted}))
  expect(fetch.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button',{name:messages.waitlist.book}))
  expect(await screen.findByRole('alert')).toHaveTextContent(messages.errors.WAITLIST_CHANGED)
  expect(fetch.mock.calls.filter(([path,init])=>init?.method==='POST' && path.endsWith('/promote'))).toHaveLength(1)
})