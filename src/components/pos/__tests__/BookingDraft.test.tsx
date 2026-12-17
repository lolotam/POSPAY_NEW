import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { BookingDraft } from '../BookingDraft'
import { reply } from '@/components/attendance/test-support'

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))

test('protects the current basket, imports repeated performer lines once and removes the handoff from the URL', async () => {
  window.history.replaceState(null, '', '/pos?appointment=a&version=2')
  const line = { itemId: 'service', performers: [{ userId: 'performer', shareBps: 10000 }] }
  const draft = { customerId: 'customer', lines: [line, line] }
  const customer = { id: 'customer' }
  const item = { id: 'service' }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(draft)).mockResolvedValueOnce(reply(customer)).mockResolvedValueOnce(reply(item))
  const accept = jest.fn(() => true)
  const tree = (blocked: boolean) => <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingDraft branchId="actual-branch" blocked={blocked} accept={accept} />
  </NextIntlClientProvider>
  const view = render(tree(true))
  expect(screen.getByRole('button', { name: messages.convertToPos })).toBeDisabled()
  expect(fetch).not.toHaveBeenCalled()
  view.rerender(tree(false))
  fireEvent.click(screen.getByRole('button', { name: messages.convertToPos }))
  await waitFor(() => expect(accept).toHaveBeenCalledWith(draft, customer, [item]))
  expect(fetch).toHaveBeenNthCalledWith(1, '/api/service-appointments/a/pos-draft?branchId=actual-branch&expectedVersion=2',
    expect.objectContaining({ cache: 'no-store' }))
  view.unmount()
  render(tree(false))
  expect(screen.queryByRole('button', { name: messages.convertToPos })).toBeNull()
  expect(accept).toHaveBeenCalledTimes(1)
})

test('abandoning the handoff never fetches or imports the draft', () => {
  window.history.replaceState(null, '', '/pos?appointment=a&version=2')
  global.fetch = jest.fn()
  const accept = jest.fn()
  render(<NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingDraft branchId="actual-branch" blocked={false} accept={accept} />
  </NextIntlClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: messages.abandonPosDraft }))
  expect(fetch).not.toHaveBeenCalled()
  expect(accept).not.toHaveBeenCalled()
  expect(window.location.search).toBe('')
})
