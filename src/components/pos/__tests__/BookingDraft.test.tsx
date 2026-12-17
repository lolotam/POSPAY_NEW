import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import messages from '../../../../messages/en/serviceAppointments.json'
import { BookingDraft } from '../BookingDraft'
import { reply } from '@/components/attendance/test-support'
import { hasBookingSaleState, prepareBookingImport, type BookingSaleState } from '@/lib/pos/booking-import'
import { computePosTotal } from '@/lib/pos/cart-money'
import { sumMoney } from '@/lib/money'
import type { Customer, Item } from '../types'

jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))

test('protects the current basket, imports repeated performer lines once and removes the handoff from the URL', async () => {
  window.history.replaceState(null, '', '/pos?appointment=a&version=2')
  const line = { itemId: 'service', performers: [{ userId: 'performer', shareBps: 10000 }] }
  const draft = { customerId: 'customer', lines: [line, line] }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(draft))
  const accept = jest.fn(() => 'imported' as const)
  const tree = (blocked: boolean) => <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingDraft branchId="actual-branch" blocked={blocked} accept={accept} />
  </NextIntlClientProvider>
  const view = render(tree(true))
  expect(screen.getByRole('button', { name: messages.convertToPos })).toBeDisabled()
  expect(screen.getByText(messages.posBasketProtected)).toBeVisible()
  expect(fetch).not.toHaveBeenCalled()
  view.rerender(tree(false))
  fireEvent.click(screen.getByRole('button', { name: messages.convertToPos }))
  await waitFor(() => expect(accept).toHaveBeenCalledWith(draft))
  expect(fetch).toHaveBeenNthCalledWith(1, '/api/service-appointments/a/pos-draft?branchId=actual-branch&expectedVersion=2',
    expect.objectContaining({ cache: 'no-store' }))
  view.unmount()
  render(tree(false))
  expect(screen.queryByRole('button', { name: messages.convertToPos })).toBeNull()
  expect(accept).toHaveBeenCalledTimes(1)
  expect(fetch).toHaveBeenCalledTimes(1)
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

test('does not apply a draft when the register starts loading items during the request', async () => {
  window.history.replaceState(null, '', '/pos?appointment=a&version=2')
  let finish!: (response: ReturnType<typeof reply>) => void
  global.fetch = jest.fn(() => new Promise<ReturnType<typeof reply>>(resolve => { finish = resolve }))
  const accept = jest.fn(() => 'imported' as const)
  const tree = (loading: boolean) => <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingDraft branchId="actual-branch" blocked={false} loading={loading} accept={accept} />
  </NextIntlClientProvider>
  const view = render(tree(true))
  const convert = screen.getByRole('button', { name: messages.convertToPos })
  expect(convert).toBeDisabled()
  expect(fetch).not.toHaveBeenCalled()
  view.rerender(tree(false))
  fireEvent.click(convert)
  view.rerender(tree(true))
  await act(async () => { finish(reply({ customerId: 'customer', lines: [] })) })
  view.rerender(tree(false))
  await waitFor(() => expect(convert).toBeEnabled())
  expect(accept).not.toHaveBeenCalled()
})

test('restaurant registers hide the import before any request or cart change', () => {
  window.history.replaceState(null, '', '/pos?appointment=a&version=2')
  global.fetch = jest.fn()
  const accept = jest.fn()
  render(<NextIntlClientProvider locale="en" timeZone="UTC" messages={{ serviceAppointments: messages }}>
    <BookingDraft branchId="actual-branch" blocked={false} unavailable accept={accept} />
  </NextIntlClientProvider>)
  expect(screen.queryByRole('button', { name: messages.convertToPos })).toBeNull()
  expect(screen.getByText(messages.errors.POS_DRAFT_UNAVAILABLE)).toBeVisible()
  expect(fetch).not.toHaveBeenCalled()
  expect(accept).not.toHaveBeenCalled()
})

const sale: BookingSaleState = { lineCount: 0, discount: 0, discountReason: '', loyaltyRedeem: '', tip: 0, tenderCount: 0,
  amountPaid: '', credit: '', giftCardNumber: '', giftCard: null, checkoutIntent: null, vehicle: null, customer: null, otherSaleActivity: false }
const service = { id: 'service', kind: 'service', name: 'Service', sellingPrice: '4.125' } as Item
const line = { itemId: service.id, performers: [{ userId: 'performer', shareBps: 10000 }] }
const options = { draft: { customerId: 'customer', lines: [line, line] }, customers: [{ id: 'customer' } as Customer],
  catalogue: [service], enableKitchenSend: false, sale, currencyCode: 'KWD', itemLabel: (item: Item) => item.name }

test.each<[keyof BookingSaleState, unknown]>([
  ['lineCount', 1], ['discount', 1], ['discountReason', 'Manual'], ['loyaltyRedeem', '5'], ['tip', 1], ['tenderCount', 1],
  ['amountPaid', '1'], ['credit', '1'], ['giftCardNumber', 'GC-1'], ['giftCard', { id: 'gift' }],
  ['checkoutIntent', { key: 'pending' }], ['vehicle', { id: 'vehicle' }], ['customer', { id: 'previous' }], ['otherSaleActivity', true],
])('refuses a sale with %s and leaves it unchanged', (key, value) => {
  const dirty = { ...sale, [key]: value }
  const before = JSON.stringify(dirty)
  expect(hasBookingSaleState(dirty)).toBe(true)
  expect(prepareBookingImport({ ...options, sale: dirty })).toEqual({ kind: 'dirty' })
  expect(JSON.stringify(dirty)).toBe(before)
})

test('imports only when the entire draft is present in the loaded POS lists', () => {
  expect(prepareBookingImport({ ...options, enableKitchenSend: true })).toEqual({ kind: 'unavailable' })
  expect(prepareBookingImport({ ...options, customers: [] })).toEqual({ kind: 'unavailable' })
  expect(prepareBookingImport({ ...options, catalogue: [{ ...service, isActive: false }] })).toEqual({ kind: 'unavailable' })
  expect(prepareBookingImport({ ...options, draft: { ...options.draft, lines: [line, { ...line, itemId: 'missing' }] } }))
    .toEqual({ kind: 'unavailable' })
  const ready = prepareBookingImport(options)
  if (ready.kind !== 'ready') throw new Error('Expected an empty sale to accept the draft')
  expect(ready.rows.map(row => row.performers)).toEqual([line.performers, line.performers])
  expect(computePosTotal(sumMoney(ready.rows.map(row => String(row.total)), 'KWD'), [], 'KWD')).toBe('8.250')
})
