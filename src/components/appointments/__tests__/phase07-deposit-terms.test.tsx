import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import en from '../../../../messages/en/serviceAppointments.json'
import ar from '../../../../messages/ar/serviceAppointments.json'
import { DepositCollection } from '../DepositCollection'

jest.mock('../DepositLink', () => ({ DepositLink: () => null }))
const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'fetch', original)
  else Reflect.deleteProperty(globalThis, 'fetch')
})

const reply = (status: number, body: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response

describe.each([['en', en], ['ar', ar]] as const)('S013 CASE-04/18 %s', (locale, messages) => {
  it.each(['0.000', '2.000', '12.000', '12.001'])('keeps the quoted 12.000 separate from the server decision for %s', async amount => {
    const id = `terms-${locale}-${amount}`
    const path = `/api/service-appointments/${id}/deposit`
    const labels = messages.deposit
    const format = (text: string, value: string) => text.replace('{amount}', value).replace('{currency}', 'KWD')
    const writes: RequestInit[] = []
    let saved = false
    const zero = amount === '0.000'
    const request = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) !== path) throw new Error('Unexpected appointment request')
      if (init?.method === 'PUT') {
        writes.push(init)
        if (amount === '12.001') return reply(422, { code: 'DEPOSIT_QUOTE_CAP' })
        saved = true
        return reply(201, { id: 'terms', version: 1, agreedAmount: amount, quotedTotal: '12.000' })
      }
      return reply(200, { appointmentVersion: 4, branchId: 'east', currency: 'KWD', quotedTotal: '12.000', canAgree: !saved,
        methods: saved && !zero ? ['cash'] : [], openings: [{ id: 'shift', name: 'East till', profileId: 'profile' }],
        deposit: saved ? { id: 'terms', state: zero ? 'zero' : 'awaiting', agreedAmount: amount, remaining: '0.000', version: 1 } : null })
    })
    globalThis.fetch = request
    const user = userEvent.setup()
    renderWithIntl(<div dir={locale === 'ar' ? 'rtl' : 'ltr'}><DepositCollection appointmentId={id} /></div>, { locale })
    expect(await screen.findByText(format(labels.quote, '12.000'))).toBeVisible()
    const input = screen.getByRole('textbox', { name: labels.amount })
    const save = screen.getByRole('button', { name: labels.agree })
    expect(save).toBeDisabled()
    await user.tab()
    expect(input).toHaveFocus()
    await user.keyboard(amount)
    await user.tab()
    expect(save).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(JSON.parse(String(writes[0].body))).toEqual({ amount, expectedAppointmentVersion: 4 })
    expect(writes[0].headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    if (amount === '12.001') {
      expect(await screen.findByRole('status')).toHaveTextContent(messages.errors.DEPOSIT_QUOTE_CAP)
      expect(input).toHaveValue(amount)
      expect(save).toBeEnabled()
      expect(screen.queryByText(format(labels.agreed, amount))).not.toBeInTheDocument()
    } else {
      expect(await screen.findByText(format(labels.agreed, amount))).toBeVisible()
      expect(screen.queryByRole('button', { name: labels.agree })).not.toBeInTheDocument()
      if (zero) expect(screen.getByText(labels.zero)).toBeVisible()
      else expect(screen.getByRole('button', { name: labels.collect })).toBeDisabled()
    }
    expect(screen.queryByText(labels.collected)).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: labels.shift })).not.toBeInTheDocument()
    expect(request.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
      [path, 'GET'], [path, 'PUT'], ...(saved ? [[path, 'GET']] : []),
    ])
  })
})
