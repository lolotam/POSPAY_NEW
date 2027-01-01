import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { reply } from '@/components/attendance/test-support'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { DepositRefund } from '../DepositRefund'

const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

const till = { id: 'later-shift', profileId: 'desk', name: 'East till' }
const queue = '/api/service-appointments/deposit-refunds?branchId=east&appointmentId=visit'
const base = '/api/service-appointments/visit/deposit/refunds/'
const card = <DepositRefund branchId="east" appointmentId="visit" />
const claim = { appointmentId: 'visit', amount: '2.000', openTotal: '2.000', currency: 'KWD', version: 2, state: 'selected' }

describe.each([['ar', ar], ['en', en]] as const)('S013 CASE-14–18 %s', (locale, t) => {
  it.each(['DEPOSIT_DRAWER_SHORT', 'DEPOSIT_SHIFT_REQUIRED'] as const)('keeps the unpaid balance and manual proof after %s, then retires the confirmed claim', async code => {
    const id = `${locale}-${code}`
    const refund = { ...claim, id, method: 'cash', methods: ['cash'] }
    const replacement = { id: 'next-shift', profileId: 'desk', name: 'Evening till' }
    let paid = false
    const writes: RequestInit[] = []
    const request = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (url === queue) return reply({ openings: writes.length ? [replacement] : [till], rows: paid ? [] : [refund] })
      if (url !== `${base}${id}/confirm` || init?.method !== 'POST') throw new Error('Unexpected request')
      writes.push(init)
      if (writes.length === 1) return reply({ code }, code === 'DEPOSIT_DRAWER_SHORT' ? 422 : 409)
      paid = true
      return reply({ id, state: 'confirmed', version: 3 })
    })
    globalThis.fetch = request
    const user = userEvent.setup()
    const panel = renderWithIntl(card, { locale })
    const shift = await screen.findByRole('combobox', { name: t.deposit.shift })
    const proof = screen.getByRole('textbox', { name: t.refund.proof })
    const confirm = screen.getByRole('button', { name: t.refund.confirm })
    const verified = screen.getByRole('checkbox', { name: t.refund.verified })
    fireEvent.click(shift)
    fireEvent.click(await screen.findByRole('option', { name: till.name }))
    await user.type(proof, 'manual-01')
    expect(confirm).toBeDisabled()
    act(() => verified.focus())
    await user.keyboard(' ')
    expect(verified).toBeChecked()
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    expect(await screen.findByRole('alert')).toHaveTextContent(t.errors[code])
    expect(screen.getByText(t.refund.openTotal.replace('{amount}', '2.000').replace('{currency}', 'KWD'))).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(t.refund.selected)
    expect(proof).toHaveValue('manual-01')
    expect(writes).toHaveLength(1)
    expect(JSON.parse(String(writes[0].body))).toEqual({ version: 2, confirmed: true, reference: 'manual-01', openingId: till.id, profileId: till.profileId })
    expect(screen.queryByRole('button', { name: t.retryWrite })).not.toBeInTheDocument()
    await act(async () => { panel.rerender(<DepositRefund branchId="east" appointmentId="visit" refresh={1} />) })
    expect(confirm).toBeDisabled()
    fireEvent.click(shift)
    fireEvent.click(await screen.findByRole('option', { name: replacement.name }))
    await user.click(confirm)
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
    expect(writes).toHaveLength(2)
    expect(JSON.parse(String(writes[1].body))).toMatchObject({ openingId: replacement.id, profileId: replacement.profileId })
    expect(writes[1].headers).not.toEqual(writes[0].headers)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    panel.unmount()
    await act(async () => { renderWithIntl(card, { locale }) })
    expect(screen.queryByRole('button', { name: t.refund.confirm })).not.toBeInTheDocument()
    expect(request.mock.calls.map(([url]) => url)).toEqual([queue, `${base}${id}/confirm`, queue, `${base}${id}/confirm`, queue, queue])
  })

  it('keeps the original manual bank confirmation on a lost response and offers no competing payout', async () => {
    const id = `transfer-${locale}`
    const row = { ...claim, id, method: 'bank_transfer', methods: ['bank_transfer'], maskedDestination: '••••0066' }
    const writes: RequestInit[] = []
    globalThis.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (url === queue) return reply({ rows: writes.length < 2 ? [row] : [], openings: [] })
      if (url !== `${base}${id}/confirm` || init?.method !== 'POST') throw new Error('Unexpected request')
      writes.push(init)
      if (writes.length === 1) throw new TypeError('Response lost')
      return reply({ id, state: 'confirmed', version: 3 })
    })
    const user = userEvent.setup()
    const view = renderWithIntl(card, { locale })
    await screen.findByText('••••0066')
    const button = screen.getByRole('button', { name: t.refund.confirm })
    expect(button).toBeDisabled()
    await user.type(screen.getByLabelText(t.refund.proof), 'bank-receipt')
    expect(button).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: t.refund.verified }))
    await user.click(button)
    expect(await screen.findByRole('alert')).toHaveTextContent(t.errors.uncertain)
    expect(button).toBeDisabled()
    expect(screen.getByRole('button', { name: t.refund.markUncertain })).toBeDisabled()
    view.unmount()
    renderWithIntl(card, { locale })
    const retry = await screen.findByRole('button', { name: t.retryWrite })
    expect(screen.getByRole('button', { name: t.refund.confirm })).toBeDisabled()
    expect(writes).toHaveLength(1)
    await user.click(retry)
    await waitFor(() => expect(screen.queryByRole('article')).not.toBeInTheDocument())
    expect(writes).toEqual([writes[0], writes[0]])
    expect(writes[0].headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    expect(JSON.parse(String(writes[0].body))).toEqual({ version: 2, reference: 'bank-receipt', confirmed: true })
  })
})
