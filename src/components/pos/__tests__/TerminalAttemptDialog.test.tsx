import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import type { CheckoutAttempt } from '@/lib/pos/checkout-intent'
import { TerminalAttemptDialog, legReference } from '../TerminalAttemptDialog'
import enCheckout from '../../../../messages/en/posCheckout.json'
import enPos from '../../../../messages/en/pos.json'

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

it.each(['declined', 'compensated'] as const)('offers the release of an ordinary attempt the terminal %s', async state => {
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ ...row, state }) })
  const release = jest.fn()
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} onRelease={release} />, { locale: 'en' })

  const button = await screen.findByRole('button', { name: 'Release checkout' })
  fireEvent.click(button)
  expect(release).toHaveBeenCalledTimes(1)
})

it('offers the release of an ordinary attempt that is not there at all', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 })
  const release = jest.fn()
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} onRelease={release} />, { locale: 'en' })

  const button = await screen.findByRole('button', { name: 'Release checkout' })
  fireEvent.click(button)
  expect(release).toHaveBeenCalledTimes(1)
})

it('answers a verified approval the ledger refused for the bank account of KNET with its own sentence', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({
      ...row, state: 'review', canResolve: true,
      results: { 0: { reference: 'report-42', actualAmount: '1.250', outcome: 'approved' } },
    }) })
    // The sale of the snapshot was refused: the answer carries the refusal of
    // the sale route in `sale` (fix round 1, P1-1).
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({
      error: 'POS_ATTEMPT_SALE_REFUSED', code: 'POS_ATTEMPT_SALE_REFUSED',
      sale: { error: 'Accounting not configured', code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' },
    }) })
    .mockResolvedValue({ ok: true, json: async () => row })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  fireEvent.change(await screen.findByLabelText(enPos.billSplit.report), { target: { value: 'terminal log' } })
  fireEvent.change(screen.getByLabelText(enPos.billSplit.reason), { target: { value: 'verified' } })
  fireEvent.click(screen.getByRole('button', { name: enCheckout.terminalAttempt.verifyApproval }))

  expect(await screen.findByText(enCheckout.errors.knetBankAccountMissing)).toBeVisible()
  expect(screen.queryByText(enCheckout.terminalAttempt.requestFailed)).toBeNull()
})

/** The root font size of the app (src/app/globals.css). */
const ROOT_FONT_SIZE = 14
const TAILWIND_BREAKPOINTS: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 }

/**
 * The minimum a utility class of Tailwind sets for a property at a width.
 *
 * `min-h-11` is 2.75rem, and a rem is 14px in this app, so it is 38.5px and
 * not the 44px of the default: the controls of the dialog were under a finger
 * on a phone and on a tablet (fix round 2, P3-6).
 */
function minimumAt(className: string, property: 'min-h' | 'min-w', width: number): number {
  let rank = -1
  let value = 0
  for (const token of className.split(/\s+/).filter(Boolean)) {
    const parts = token.split(':')
    const utility = parts.length > 1 ? parts.slice(1).join(':') : token
    const variant = parts.length > 1 ? parts[0] : null
    if (!utility.startsWith(property + '-')) continue
    const raw = utility.slice(property.length + 1)
    const pixels = raw.startsWith('[') && raw.endsWith('px]')
      ? Number(raw.slice(1, -3))
      : /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 0.25 * ROOT_FONT_SIZE : 0
    if (!Number.isFinite(pixels)) continue

    let applies = true
    let order = 0
    if (variant) {
      const isMax = variant.startsWith('max-')
      const name = isMax ? variant.slice(4) : variant
      const breakpoint = TAILWIND_BREAKPOINTS[name]
      if (breakpoint === undefined) continue
      applies = isMax ? width < breakpoint : width >= breakpoint
      const index = Object.keys(TAILWIND_BREAKPOINTS).indexOf(name)
      order = isMax ? 10 - index : 20 + index
    }
    if (!applies) continue
    if (order >= rank) {
      rank = order
      value = pixels
    }
  }
  return value
}

it('gives every control of the dialog a 44 by 44 px target on a phone and on a tablet', async () => {
  global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 404 })
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  await screen.findByLabelText('Terminal ID')

  // The controls of this dialog are the ones that carry its own class.
  const controls = Array.from(document.body.querySelectorAll<HTMLElement>('button, input'))
    .filter((control) => control.className.includes('rounded-lg'))
  expect(controls.length).toBeGreaterThan(0)

  for (const control of controls) {
    for (const width of [390, 820, 1024]) {
      expect({
        width,
        minHeight: minimumAt(control.className, 'min-h', width),
        minWidth: minimumAt(control.className, 'min-w', width),
      }).toEqual({ width, minHeight: 44, minWidth: 44 })
    }
  }
})

it('answers a refresh that fails with the generic sentence, never with the sentence of a refusal that is over', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => ({
      ...row, state: 'review', canResolve: true,
      results: { 0: { reference: 'report-42', actualAmount: '1.250', outcome: 'approved' } },
    }) })
    // The sale of the snapshot was refused for the bank account of KNET.
    .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({
      error: 'POS_ATTEMPT_SALE_REFUSED', code: 'POS_ATTEMPT_SALE_REFUSED',
      sale: { error: 'Accounting not configured', code: 'GL_ACCOUNTS_MISSING', setting: 'knet_bank_account' },
    }) })
    // Every read after it fails: the one the failed command asks for, and the
    // one of the refresh button.
    .mockRejectedValue(new Error('offline'))
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  fireEvent.change(await screen.findByLabelText(enPos.billSplit.report), { target: { value: 'terminal log' } })
  fireEvent.change(screen.getByLabelText(enPos.billSplit.reason), { target: { value: 'verified' } })
  fireEvent.click(screen.getByRole('button', { name: enCheckout.terminalAttempt.verifyApproval }))

  expect(await screen.findByText(enCheckout.errors.knetBankAccountMissing)).toBeVisible()

  // A refresh by hand starts again: the refusal of the command that failed
  // before it is over, so a read that fails now is answered with the generic
  // sentence (fix round 2, P3-6).
  fireEvent.click(screen.getByRole('button', { name: enCheckout.terminalAttempt.refresh }))

  expect(await screen.findByText(enCheckout.terminalAttempt.requestFailed)).toBeVisible()
  expect(screen.queryByText(enCheckout.errors.knetBankAccountMissing)).toBeNull()
})

it('sends no typed reference on a terminal leg and keeps it on the other legs', () => {
  // The reference of a terminal payment is the reference of the terminal
  // evidence: a typed one would be a second reference, and the server refuses
  // the sale when the two differ.
  expect(legReference('card', 'APPROVED-123')).toBeUndefined()
  expect(legReference('KNET', 'APPROVED-123')).toBeUndefined()
  expect(legReference('knet', 'APPROVED-123')).toBeUndefined()
  // A leg that is not paid with a terminal keeps its reference.
  expect(legReference('bank_transfer', 'TRANSFER-9')).toBe('TRANSFER-9')
  expect(legReference('cash', undefined)).toBeUndefined()
})

it('names the customer and the tip of the sale in the protection', async () => {
  const customerId = '6f1c1a52-6f5a-4a1e-9a5f-6a1b2c3d4e5f'
  const withCustomer: CheckoutAttempt = {
    ...checkout,
    body: {
      ...(checkout.body as object),
      customerId,
      tipAmount: '0.500',
      payments: [{ method: 'card', amount: '1.250', reference: 'TYPED-1' }],
    },
  }
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={withCustomer}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  const terminal = await screen.findByLabelText('Terminal ID')
  fireEvent.change(terminal, { target: { value: 'P1' } })
  fireEvent.change(screen.getByLabelText('Business date'), { target: { value: '2026-12-18' } })
  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))

  await waitFor(() => expect(fetchMock.mock.calls[1]).toBeDefined())
  const protection = JSON.parse(fetchMock.mock.calls[1][1].body)
  // The server prices the redemption against the account of the customer and
  // counts the pre-tip cap without the tip of the sale.
  expect(protection).toMatchObject({ customerId, tipAmount: '0.500' })
  // The reference the cashier typed is not sent on a terminal leg: the
  // reference of the terminal evidence is the one that is recorded.
  expect(protection.payments[0].reference).toBeUndefined()
})

it('names no customer and no tip when the sale has neither', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  const terminal = await screen.findByLabelText('Terminal ID')
  fireEvent.change(terminal, { target: { value: 'P1' } })
  fireEvent.change(screen.getByLabelText('Business date'), { target: { value: '2026-12-18' } })
  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))

  await waitFor(() => expect(fetchMock.mock.calls[1]).toBeDefined())
  const protection = JSON.parse(fetchMock.mock.calls[1][1].body)
  // The schema is strict: a customer that is not there is not sent at all.
  expect(protection.customerId).toBeUndefined()
  expect(protection.tipAmount).toBe('0.000')
})

it('sends the request of the sale with the protection', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={checkout}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  const terminal = await screen.findByLabelText('Terminal ID')
  fireEvent.change(terminal, { target: { value: 'P1' } })
  fireEvent.change(screen.getByLabelText('Business date'), { target: { value: '2026-12-18' } })
  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))

  await waitFor(() => expect(fetchMock.mock.calls[1]).toBeDefined())
  const protection = JSON.parse(fetchMock.mock.calls[1][1].body)
  // The server stores this request with the terms and creates the sale from it
  // when a manager verifies the approval: without it the approval is refused.
  expect(protection.sale).toEqual({ ...(checkout.body as object), attemptKey })
})

it('protects the amount due after the deposit while keeping the sale total full', async () => {
  const depositSale: CheckoutAttempt = {
    ...checkout,
    body: {
      ...(checkout.body as object),
      total: '10.000',
      depositApplied: '5.000',
      payments: [{ method: 'cash', amount: '2.000' }, { method: 'card', amount: '3.000' }],
    },
  }
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={depositSale}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  const terminal = await screen.findByLabelText('Terminal ID')
  fireEvent.change(terminal, { target: { value: 'P1' } })
  fireEvent.change(screen.getByLabelText('Business date'), { target: { value: '2026-12-18' } })
  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))

  await waitFor(() => expect(fetchMock.mock.calls[1]).toBeDefined())
  const protection = JSON.parse(fetchMock.mock.calls[1][1].body)
  // The tenders collect 5.000, the due after the 5.000 deposit.
  expect(protection).toMatchObject({ total: '5.000', depositApplied: '5.000' })
  // The snapshot of the sale keeps the full invoice total.
  expect(protection.sale).toMatchObject({ total: '10.000', depositApplied: '5.000' })
})

it('sends the terminal of every leg that is paid with one', async () => {
  const twoLegs: CheckoutAttempt = {
    ...checkout,
    body: {
      payments: [{ method: 'card', amount: '1.000' }, { method: 'card', amount: '2.000' }],
      total: '3.000',
      posOpeningEntryId: 'shift',
    },
  }
  const fetchMock = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 404 })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...row, created: true }) })
  global.fetch = fetchMock
  renderWithIntl(<TerminalAttemptDialog attemptKey={attemptKey} checkout={twoLegs}
    currency="KWD" onClose={jest.fn()} />, { locale: 'en' })

  const terminals = await screen.findAllByLabelText('Terminal ID')
  const dates = screen.getAllByLabelText('Business date')
  expect(terminals).toHaveLength(2)
  fireEvent.change(terminals[0], { target: { value: 'P1' } })
  fireEvent.change(dates[0], { target: { value: '2026-12-18' } })
  fireEvent.change(terminals[1], { target: { value: 'P2' } })
  fireEvent.change(dates[1], { target: { value: '2026-12-19' } })

  fireEvent.click(screen.getByRole('button', { name: /prepare/i }))
  await waitFor(() => expect(fetchMock.mock.calls[1]).toBeDefined())
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
    action: 'protect_payment', operation: 'pos_sale',
    payments: [
      { method: 'card', amount: '1.000', terminalId: 'P1', businessDate: '2026-12-18' },
      { method: 'card', amount: '2.000', terminalId: 'P2', businessDate: '2026-12-19' },
    ],
  })
})
