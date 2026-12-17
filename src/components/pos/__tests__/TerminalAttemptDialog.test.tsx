import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import type { CheckoutAttempt } from '@/lib/pos/checkout-intent'
import { TerminalAttemptDialog } from '../TerminalAttemptDialog'

const attemptKey = '3b0d855e-6173-430e-9ba0-8e2beb98a46c'
const checkout: CheckoutAttempt = {
  tenantId: 'tenant', userId: 'cashier', key: attemptKey, kind: 'sale', endpoint: '/api/sales',
  body: { paymentMethod: 'card', amountPaid: '1.250', total: '1.250', posOpeningEntryId: 'shift' },
  startedAt: 1, state: 'unknown',
}
const terms = { currency: 'KWD', payments: [
  { method: 'card', amount: '1.250', terminalId: 'P1', businessDate: '2026-12-18' },
] }
const row = { attemptKey, terms, attemptRevision: 1, state: 'pending', results: {}, canResolve: false }

let previousFetch: typeof fetch
let css: typeof CSS
beforeEach(() => {
  previousFetch = global.fetch
  css = global.CSS
  global.CSS = { ...css, supports: () => false } as typeof CSS
})
afterEach(() => {
  global.fetch = previousFetch
  global.CSS = css
})

it('protects before prompting for a charge and finishes only after server approval', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, state: 'approved', attemptRevision: 2 }) })
  global.fetch = fetchMock
  const finish = jest.fn().mockResolvedValue(undefined)
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} onFinish={finish} />, { locale: 'en' })

  const terminal = await screen.findByLabelText('Terminal ID')
  expect(screen.queryByTestId('pending-resend')).not.toBeInTheDocument()
  fireEvent.change(terminal, { target: { value: 'P1' } })
  fireEvent.change(screen.getByLabelText('Business date'), { target: { value: '2026-12-18' } })
  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))
  expect(await screen.findByText(/charge this amount once/i)).toBeVisible()
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
    action: 'protect_payment', attemptKey, operation: 'pos_sale', payments: terms.payments,
  })
  fireEvent.change(screen.getByLabelText(/reference/i), { target: { value: 'report-42' } })
  fireEvent.click(screen.getByRole('button', { name: 'Approved' }))
  await waitFor(() => expect(screen.getByTestId('pending-resend')).toBeEnabled())
  expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({
    action: 'record_terminal_evidence', expectedAttemptRevision: 1, reference: 'report-42', outcome: 'approved',
  })
  fireEvent.click(screen.getByTestId('pending-resend'))
  expect(finish).toHaveBeenCalledTimes(1)
})

it('loads an existing attempt for evidence recovery without offering another charge', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => row })
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })
  expect(await screen.findByText(/do not charge again/i)).toBeVisible()
  expect(screen.queryByText(/charge this amount once/i)).not.toBeInTheDocument()
})
