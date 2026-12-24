import { renderWithIntl } from '@/test-utils/intl'
import { screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { settle } from '@ui-sdk/core/testing'
import userEvent from '@testing-library/user-event'
import { webcrypto } from 'node:crypto'
import { TextEncoder } from 'node:util'
import { OfflineBills, type RegisterMenu } from '../OfflineBills'
import { OfflinePayment } from '../OfflinePayment'
import { OfflineQueue } from '../OfflineQueue'
import type { Unlocked } from '@/lib/pos/offline/local'
import type { LocalBill, Receipt } from '@/lib/pos/offline/queue'
import { canonical, receipts } from '@/lib/pos/offline/queue'
import { billEvidenceDigest, billEvidenceFromBill, type OfflineServicePolicy } from '@/lib/pos/offline/service-evidence'
import arPos from '../../../../messages/ar/pos.json'
import enPos from '../../../../messages/en/pos.json'
import arErrors from '../../../../messages/ar/errors.json'
import enErrors from '../../../../messages/en/errors.json'
import arCheckout from '../../../../messages/ar/posCheckout.json'
import enCheckout from '../../../../messages/en/posCheckout.json'

jest.mock('@/lib/pos/offline/queue', () => ({
  ...jest.requireActual('@/lib/pos/offline/queue'),
  receipts: jest.fn(async () => []),
}))

if (!globalThis.TextEncoder) {
  Object.defineProperty(globalThis, 'TextEncoder', { value: TextEncoder, configurable: true })
}
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
}

const policy: OfflineServicePolicy = {
  version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 1, currency: 'KWD', eligible: true,
}

function bill(overrides: Partial<LocalBill> = {}): LocalBill {
  return {
    clientOrderId: 'order-1', restaurantOrderId: 'server-order-1', localRevision: 1, orderType: 'dine_in',
    tableId: 'table-1', items: [{ id: 'line-1', itemId: 'item-1', quantity: 1, unitPrice: '10.000' }],
    serviceState: 'applied', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD',
    serviceBase: '10.000', serviceAmount: '1.000', ...overrides,
  }
}

function data(overrides: Partial<RegisterMenu> = {}): RegisterMenu {
  return {
    currency: 'KWD', menu: [{ id: 'item-1', name: 'Dinner', price: '10.000' }], links: [],
    tables: [{ id: 'table-1', name: 'Table 1', status: 'available' }], bills: [], service: policy, ...overrides,
  }
}

function registerFor(actions: string[], overrides: Partial<RegisterMenu> = {}): Unlocked {
  return {
    db: {}, q: { allowedActions: actions, cashEnabled: true }, data: data(overrides),
  } as unknown as Unlocked
}

function openBill(props: { bill?: Partial<LocalBill>; data?: Partial<RegisterMenu>; actions?: string[]; save?: jest.Mock }) {
  return renderWithIntl(<OfflineBills locale="en" data={data({ bills: [bill(props.bill)], ...props.data })}
    register={registerFor(props.actions ?? ['order.create', 'service.remove'], props.data)}
    save={props.save ?? jest.fn(async (next: LocalBill) => next)} />)
}

it('shows the quoted service before offline cash entry', () => {
  renderWithIntl(<OfflinePayment locale="en" bill={bill({ restaurantOrderId: undefined, serviceAmount: undefined })}
    register={registerFor(['sale.create', 'order.complete'])} onSaved={jest.fn()} />)
  expect(screen.getByText('1.000 KWD')).toBeVisible()
})

it('shows removal only with removal authority, an eligible dine-in bill and a positive service charge', async () => {
  const view = openBill({ actions: ['order.create'] })
  fireEvent.click(screen.getByText('Bill 1'))
  expect(screen.getByText(/1\.000 KWD · 10\.00%/)).toBeVisible()
  expect(screen.queryByText('Remove service charge')).toBeNull()
  view.unmount()

  const cases: Array<{ label: string; bill?: Partial<LocalBill>; data?: Partial<RegisterMenu>; actions?: string[]; visible: boolean }> = [
    { label: 'authorized applied bill', visible: true },
    { label: 'takeaway bill', bill: { orderType: 'takeaway' }, visible: false },
    { label: 'ineligible policy', data: { service: { ...policy, eligible: false } }, visible: false },
    { label: 'zero service', bill: { serviceRateBps: 0, serviceAmount: '0.000' }, visible: false },
    { label: 'protected payment', bill: { protectedAttempt: true }, visible: false },
    { label: 'pending removal', bill: { serviceState: 'pending_removal' }, visible: false },
    { label: 'confirmed removal', bill: { serviceState: 'removed', serviceAmount: '0.000' }, visible: false },
    { label: 'removal conflict', bill: { serviceState: 'removal_conflict' }, visible: false },
    { label: 'missing authority', actions: ['order.create'], visible: false },
  ]
  for (const row of cases) {
    const page = openBill(row)
    fireEvent.click(screen.getByText('Bill 1'))
    await waitFor(() => expect(screen.queryByText('Remove service charge') !== null).toBe(row.visible))
    page.unmount()
  }
})

it('requires a mandatory reason before saving the immutable removal command with its bill evidence digest', async () => {
  const save = jest.fn(async (next: LocalBill, _operation: string, _body: object) => next)
  openBill({ save })
  const user = userEvent.setup()
  fireEvent.click(screen.getByText('Bill 1'))
  await user.click(screen.getByText('Remove service charge'))
  expect(screen.getByText('Remove 1.000 KWD service charge? The payable becomes 10.000 KWD.')).toBeVisible()
  const input = screen.getByRole('textbox', { name: 'Reason for removal (required)' })
  expect(input).toHaveAttribute('maxLength', '500')
  expect(screen.getByPlaceholderText('e.g. Guest complaint')).toBeVisible()

  await user.click(screen.getByText('Confirm removal'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Enter a reason for removing the service charge.')
  expect(save).not.toHaveBeenCalled()

  await user.type(input, '   ')
  await user.click(screen.getByText('Confirm removal'))
  expect(screen.getByRole('alert')).toHaveTextContent('Enter a reason for removing the service charge.')
  expect(save).not.toHaveBeenCalled()

  await user.clear(input)
  await user.type(input, '  Guest complaint  ')
  await user.click(screen.getByText('Confirm removal'))
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  const [next, operation, body] = save.mock.calls[0]
  expect(operation).toBe('service.remove')
  expect(next).toMatchObject({
    serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: '1', serviceCurrency: 'KWD', serviceAmount: '1.000',
  })
  const digest = await billEvidenceDigest(billEvidenceFromBill(bill(), {
    base: '10.000', rateBps: 1000, policyRevision: '1', currency: 'KWD',
  }))
  expect(body).toEqual({
    reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD', serviceBase: '10.000', serviceRateBps: 1000,
    policyRevision: '1', beforeTotal: '11.000', afterTotal: '10.000', localRevision: 1, billEvidenceDigest: digest,
  })
  await waitFor(() => expect(screen.queryByText('Confirm removal')).toBeNull())
})

it('preserves the unmodified 3-decimal SAR snapshot bill while submitting 2-decimal removal amounts', async () => {
  const sarPolicy: OfflineServicePolicy = {
    version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 1, currency: 'SAR', eligible: true,
  }
  const snapshotBill = bill({
    localRevision: 0,
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    items: [{ id: 'line-1', itemId: 'item-1', quantity: 1, unitPrice: '10.000' }],
  })
  const sarData: Partial<RegisterMenu> = {
    currency: 'SAR',
    service: sarPolicy,
    menu: [{ id: 'item-1', name: 'Dinner', price: '10.000' }],
  }
  const save = jest.fn(async (next: LocalBill, _operation: string, _body: object) => next)
  renderWithIntl(
    <OfflineBills
      locale="en"
      data={data({ ...sarData, bills: [snapshotBill] })}
      register={registerFor(['order.create', 'service.remove'], sarData)}
      save={save}
    />,
  )
  const user = userEvent.setup()
  fireEvent.click(screen.getByText('Bill 1'))
  await user.click(screen.getByText('Remove service charge'))
  expect(screen.getByText('Remove 1.00 SAR service charge? The payable becomes 10.00 SAR.')).toBeVisible()
  await user.type(screen.getByRole('textbox', { name: 'Reason for removal (required)' }), 'Guest complaint')
  await user.click(screen.getByText('Confirm removal'))

  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  const [passedBill, operation, body] = save.mock.calls[0]
  expect(operation).toBe('service.remove')
  expect(passedBill).toMatchObject({ serviceAmount: '1.000', serviceBase: '10.000' })
  expect(canonical(passedBill)).toBe(canonical(snapshotBill))
  const expectedDigest = await billEvidenceDigest(billEvidenceFromBill(snapshotBill, {
    base: '10.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
  }))
  expect(body).toEqual({
    reason: 'Guest complaint',
    removedAmount: '1.00',
    currency: 'SAR',
    serviceBase: '10.00',
    serviceRateBps: 1000,
    policyRevision: '1',
    beforeTotal: '11.00',
    afterTotal: '10.00',
    localRevision: 0,
    billEvidenceDigest: expectedDigest,
  })
})

it('clears stale snapshot service totals on offline line.add so subsequent removal quotes and submits the updated amount', async () => {
  const sarPolicy: OfflineServicePolicy = {
    version: 1, enabled: true, percentage: '10.00', rateBps: 1000, revision: 1, currency: 'SAR', eligible: true,
  }
  const snapshotBill = bill({
    localRevision: 0,
    confirmedVersion: '2026-12-15T10:00:00.000Z',
    serviceCurrency: 'SAR',
    serviceBase: '10.000',
    serviceAmount: '1.000',
    serviceRemovalId: null,
    items: [{ id: 'line-1', itemId: 'item-1', quantity: 1, unitPrice: '10.000' }],
  })
  const sarData = data({
    currency: 'SAR',
    service: sarPolicy,
    menu: [{ id: 'item-1', name: 'Dinner', price: '10.000' }],
    bills: [snapshotBill],
  })
  const save = jest.fn(async (next: LocalBill, _operation: string, _body: object): Promise<LocalBill> => ({
    ...next,
    localRevision: next.localRevision + 1,
    tail: `action-${next.localRevision + 1}`,
  }))
  renderWithIntl(
    <OfflineBills
      locale="en"
      data={sarData}
      register={registerFor(['order.create', 'line.add', 'service.remove'], sarData)}
      save={save}
    />,
  )
  const user = userEvent.setup()
  await user.click(screen.getByText('Bill 1'))
  await user.click(screen.getByRole('button', { name: 'Dinner' }))

  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(save.mock.calls[0][1]).toBe('line.add')
  expect(save.mock.calls[0][0].serviceAmount).toBeUndefined()
  expect(save.mock.calls[0][0].serviceBase).toBeUndefined()
  expect(save.mock.calls[0][0].items).toHaveLength(2)

  await user.click(await screen.findByText('Remove service charge'))
  expect(screen.getByText('Remove 2.00 SAR service charge? The payable becomes 20.00 SAR.')).toBeVisible()
  await user.type(screen.getByRole('textbox', { name: 'Reason for removal (required)' }), 'Guest complaint')
  await user.click(screen.getByText('Confirm removal'))

  await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  const [passedBill, operation, body] = save.mock.calls[1]
  expect(operation).toBe('service.remove')
  expect(passedBill.localRevision).toBe(1)
  expect(passedBill.serviceAmount).toBeUndefined()
  expect(passedBill.serviceBase).toBeUndefined()
  expect(passedBill.items).toHaveLength(2)
  const expectedDigest = await billEvidenceDigest(billEvidenceFromBill(passedBill, {
    base: '20.00', rateBps: 1000, policyRevision: '1', currency: 'SAR',
  }))
  expect(body).toEqual({
    reason: 'Guest complaint',
    removedAmount: '2.00',
    currency: 'SAR',
    serviceBase: '20.00',
    serviceRateBps: 1000,
    policyRevision: '1',
    beforeTotal: '22.00',
    afterTotal: '20.00',
    localRevision: 1,
    billEvidenceDigest: expectedDigest,
  })
})

it.each(['ar', 'en'] as const)('keeps the dialog open with the previous bill when local removal storage fails (%s)', async (locale) => {
  const pos = locale === 'ar' ? arPos : enPos
  const errors = locale === 'ar' ? arErrors : enErrors
  const save = jest.fn(async () => { throw Error('SERVICE_CHARGE_REMOVAL_NOT_SAVED') })
  renderWithIntl(<OfflineBills locale={locale} data={data({ bills: [bill()] })}
    register={registerFor(['order.create', 'service.remove'])} save={save} />)
  const user = userEvent.setup()
  fireEvent.click(screen.getByText(`${pos.offlineBills.bill} 1`))
  await user.click(screen.getByText(pos.offlineBills.removeService))
  await user.type(screen.getByRole('textbox', { name: pos.offlineBills.removeServiceReason }), 'Guest complaint')
  const confirm = screen.getByRole('button', { name: pos.offlineBills.removeServiceConfirm })
  await user.click(confirm)
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(confirm).toBeEnabled())
  const alert = await screen.findByRole('alert')
  const alerts = screen.getAllByRole('alert')
  expect(alerts).toHaveLength(1)
  const dialog = confirm.closest('div')?.parentElement
  expect(dialog).not.toBeNull()
  expect(within(dialog!).getByRole('textbox', { name: pos.offlineBills.removeServiceReason })).toBeVisible()
  expect(within(dialog!).getByRole('alert')).toBe(alerts[0])
  expect(alert).toHaveTextContent(errors.codes.SERVICE_CHARGE_REMOVAL_NOT_SAVED)
  expect(screen.queryByText(pos.offlineBills.failed)).toBeNull()
  expect(confirm).toBeVisible()
  expect(screen.getByText(/1\.000 KWD · 10\.00%/)).toBeVisible()
})

it('shows localized persistence notes for pending and confirmed removal statuses', async () => {
  const pending = openBill({
    bill: {
      serviceState: 'pending_removal', serviceAmount: '0.000',
      serviceRemoval: { actionId: 'action-1', reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        beforeTotal: '11.000', afterTotal: '10.000', pending: true },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  expect(screen.getByText(/Removal saved · waiting to sync/)).toBeVisible()
  expect(screen.getByText('Removal pending sync')).toBeVisible()
  expect(screen.queryByText('Remove service charge')).toBeNull()
  pending.unmount()

  const removed = openBill({
    bill: {
      serviceState: 'removed', serviceAmount: '0.000', serviceRemovalId: 'removal-1',
      serviceRemoval: { actionId: 'action-1', reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        beforeTotal: '11.000', afterTotal: '10.000', removalId: 'removal-1', confirmed: true },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  expect(screen.getAllByText('Service charge removed')).toHaveLength(2)
  expect(screen.queryByText('Remove service charge')).toBeNull()
  removed.unmount()
})

it('requires the removal reason in Arabic', async () => {
  renderWithIntl(<OfflineBills locale="ar" data={data({ bills: [bill()] })}
    register={registerFor(['order.create', 'service.remove'])} save={jest.fn()} />)
  const user = userEvent.setup()
  fireEvent.click(screen.getByText('فاتورة 1'))
  await user.click(screen.getByText(arPos.offlineBills.removeService))
  await user.click(screen.getByText(arPos.offlineBills.removeServiceConfirm))
  expect(await screen.findByRole('alert')).toHaveTextContent(arPos.offlineBills.removeServiceReasonRequired)
})

it('shows positive and removed service evidence on the protected offline receipt', async () => {
  const request = {
    cartItems: [{ name: 'Dinner', quantity: 1, unitPrice: '10.000' }], payments: [{ method: 'cash', amount: '11.000' }],
    total: '11.000', subtotal: '10.000', discount: '0.000', tax: '0.000', tipAmount: '0.000',
    serviceAmount: '1.000', serviceBase: '10.000', serviceRateBps: 1000, servicePolicyRevision: '1',
  }
  const positive: Receipt = {
    clientOrderId: 'order-1', receiptReference: 'OFF-ABCDE123-00000001', capturedAt: '2026-12-15T10:00:00.000Z',
    actionId: 'sale-1', printOwnership: 'original', amount: '11.000', currency: 'KWD', cashTendered: '11.000',
    cashRetained: '11.000', change: '0.000', request,
  }
  jest.mocked(receipts).mockResolvedValueOnce([positive])
  const view = openBill({ bill: { protectedAttempt: true, paymentId: 'sale-1', tail: 'sale-1' } })
  fireEvent.click(screen.getByText('Bill 1'))
  expect(await screen.findByText('Service charge (10%) 1.000 KWD')).toBeVisible()
  expect(screen.getByText('Offline receipt')).toBeVisible()
  view.unmount()

  const removed: Receipt = {
    ...positive, actionId: 'sale-2', receiptReference: 'OFF-ABCDE123-00000002', amount: '10.000', cashTendered: '10.000', cashRetained: '10.000',
    request: { ...request, total: '10.000', payments: [{ method: 'cash', amount: '10.000' }], serviceAmount: '0.000', serviceRemovalId: 'removal-1' },
  }
  jest.mocked(receipts).mockResolvedValueOnce([removed])
  const deleted = openBill({ bill: {
    protectedAttempt: true, paymentId: 'sale-2', tail: 'sale-2',
    serviceState: 'removed', serviceAmount: '0.000', serviceRemovalId: 'removal-1',
  } })
  fireEvent.click(screen.getByText('Bill 1'))
  const payment = within(screen.getByRole('region', { name: 'Cash only' }))
  expect(await payment.findByText('Total 10.000 KWD')).toBeVisible()
  expect(payment.getByText('Service charge removed')).toBeVisible()
  expect(screen.getAllByText('Service charge removed')).toHaveLength(2)
  expect(screen.queryByText(/^Service charge.*KWD/)).toBeNull()
  deleted.unmount()
})

it.each([
  ['SERVICE_CHARGE_BILL_CHANGED', 'The bill changed on another device. Review the current totals before retrying.'],
  ['SERVICE_CHARGE_ALREADY_REMOVED', 'Service charge was already removed from this bill elsewhere.'],
  ['SERVICE_CHARGE_SPLIT_ACTIVE', 'Undo the unpaid split before requesting a new removal.'],
  ['SERVICE_CHARGE_PAYMENT_STARTED', 'Removal is unavailable because invoicing or collection has started.'],
  ['SERVICE_CHARGE_BILL_CLOSED', 'This bill is no longer open.'],
  ['SERVICE_CHARGE_INELIGIBLE', 'Service charge is not available for this order.'],
  ['SERVICE_CHARGE_NOT_APPLIED', 'No service charge is applied to this bill.'],
  ['SERVICE_CHARGE_MISMATCH', 'Service charge could not be verified. A manager review is required.'],
])('explains the specific removal conflict %s', async (reasonCode, message) => {
  openBill({
    bill: {
      serviceState: 'removal_conflict',
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        rejection: { reasonCode, attemptedAmount: '1.000', currentCurrency: 'KWD' } },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  await act(settle)
  expect(screen.getByText('Service removal needs attention')).toBeVisible()
  expect(screen.getAllByRole('alert').some((element) => element.textContent === message)).toBe(true)
})

it('shows attempted, current service and current payable totals with the review instruction', async () => {
  openBill({
    bill: {
      serviceState: 'removal_conflict', serviceRateBps: 1200, serviceAmount: '1.200',
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        beforeTotal: '11.000', afterTotal: '10.000',
        rejection: { reasonCode: 'SERVICE_CHARGE_BILL_CHANGED', attemptedAmount: '1.000', currentService: '1.200',
          currentTotal: '13.200', currentCurrency: 'KWD', reviewRequired: true } },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  await act(settle)
  expect(screen.getByText(/Attempted removal/)).toHaveTextContent('Attempted removal 1.000 KWD')
  expect(screen.getByText(/Current service/)).toHaveTextContent('Current service 1.200 KWD')
  expect(screen.getByText(/Current payable/)).toHaveTextContent('Current payable 13.200 KWD')
  expect(screen.getByText('Payment review required. Do not collect the difference or refund automatically.')).toBeVisible()
  expect(screen.queryByText('Remove service charge')).toBeNull()
})

it('hides financial details of a restricted conflicted bill', async () => {
  openBill({
    bill: {
      serviceState: 'removal_conflict',
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        rejection: { reasonCode: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN', attemptedAmount: '1.000', currentService: '1.200',
          currentTotal: '13.200', currentCurrency: 'KWD', reviewRequired: true, restricted: true } },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  await act(settle)
  expect(screen.getByText('This bill is unavailable.')).toBeVisible()
  expect(screen.queryByText(/1\.000 KWD|1\.200 KWD|13\.200 KWD/)).toBeNull()
  expect(screen.queryByText('Remove service charge')).toBeNull()
})

it('protects a captured payment during recovery without offering automatic difference collection', async () => {
  jest.mocked(receipts).mockResolvedValue([])
  openBill({
    bill: {
      protectedAttempt: true, paymentId: 'payment-1', tail: 'payment-1', serviceState: 'removal_conflict',
      serviceRateBps: 1200, serviceAmount: '1.200',
      serviceRemoval: { reason: 'Guest complaint', removedAmount: '1.000', currency: 'KWD',
        beforeTotal: '11.000', afterTotal: '10.000',
        rejection: { reasonCode: 'SERVICE_CHARGE_MISMATCH', attemptedAmount: '1.000', capturedAmount: '10.000',
          currentService: '1.200', currentTotal: '13.200', currentCurrency: 'KWD', reviewRequired: true } },
    },
  })
  fireEvent.click(screen.getByText('Bill 1'))
  expect(await screen.findByText(/Captured payment/)).toHaveTextContent('Captured payment 10.000 KWD')
  expect(screen.getByText(/Current payable/)).toHaveTextContent('Current payable 13.200 KWD')
  expect(screen.getByText('Payment review required. Do not collect the difference or refund automatically.')).toBeVisible()
  expect(screen.queryByRole('button', { name: /prepare cash payment|collect cash now|cash received/i })).toBeNull()
  expect(screen.queryByText('Remove service charge')).toBeNull()
})

it.each([
  ['ar', 'راجع حالة الدفع قبل محاولة التحصيل مرة أخرى.'],
  ['en', 'Check the payment status before trying to collect again.'],
] as const)('guides the cashier to check payment status on PAYMENT_VERIFICATION_PENDING without capturedAmount in %s', async (locale, guidance) => {
  const pos = locale === 'ar' ? arPos : enPos
  const errors = locale === 'ar' ? arErrors : enErrors
  const checkout = locale === 'ar' ? arCheckout : enCheckout
  const save = jest.fn(async (next: LocalBill) => next)
  const { container } = renderWithIntl(
    <OfflineBills
      locale={locale}
      data={data({
        bills: [bill({
          serviceState: 'removal_conflict',
          serviceRemoval: {
            reason: 'Guest complaint',
            removedAmount: '1.000',
            currency: 'KWD',
            beforeTotal: '11.000',
            afterTotal: '10.000',
            rejection: {
              reasonCode: 'PAYMENT_VERIFICATION_PENDING',
              attemptedAmount: '1.000',
              currentService: '1.000',
              currentTotal: '11.000',
              currentCurrency: 'KWD',
              reviewRequired: false,
            },
          },
        })],
      })}
      register={registerFor(['order.create', 'sale.create', 'order.complete', 'service.remove'])}
      save={save}
    />,
    { locale },
  )
  fireEvent.click(screen.getByText(`${pos.offlineBills.bill} 1`))
  await act(settle)

  expect(screen.getByText(pos.offlineBills.serviceConflict)).toBeVisible()
  expect(screen.getAllByRole('alert').some((element) => element.textContent?.includes(pos.offlineLabels.payment))).toBe(true)
  expect(screen.getAllByText(guidance, { exact: false })[0]).toBeVisible()

  const payment = screen.getByRole('region', { name: checkout.offlineCash.title })
  expect(screen.queryByText(errors.codes.SERVICE_CHARGE_MISMATCH, { exact: false })).toBeNull()
  expect(screen.queryByText(pos.offlineBills.removeServiceReview, { exact: false })).toBeNull()
  expect(screen.queryByText(pos.offlineBills.removeServiceCaptured, { exact: false })).toBeNull()
  expect(within(payment).queryByText(checkout.offlineCash.serviceCaptured, { exact: false })).toBeNull()
  expect(within(payment).queryByRole('button')).toBeNull()
  expect(screen.queryByRole('button', { name: pos.offlineBills.removeService })).toBeNull()
  expect(screen.queryByRole('button', { name: pos.offlineBills.removeServiceRetry })).toBeNull()
  expect(screen.queryByRole('button', {
    name: new RegExp(`${checkout.offlineCash.prepare}|${checkout.offlineCash.collect}|${checkout.offlineCash.received}|${checkout.offlineCash.charge}|${checkout.offlineCash.card}|${checkout.offlineCash.knet}`),
  })).toBeNull()
  expect(container.textContent).not.toMatch(/PAYMENT_VERIFICATION_PENDING|SERVICE_CHARGE_MISMATCH/)
  expect(save).not.toHaveBeenCalled()
})

it('labels queued, confirmed and rejected removal outcomes with scoped amounts in the queue', () => {
  const actions = [
    { actionId: 'a', clientOrderId: 'order-1', operation: 'service.remove', state: 'queued',
      capturedAt: '2026-12-15T10:00:00Z', serviceRemoval: { removedAmount: '1.000', currency: 'KWD' } },
    { actionId: 'b', clientOrderId: 'order-2', operation: 'service.remove', state: 'confirmed',
      capturedAt: '2026-12-15T10:01:00Z', serviceRemoval: { confirmed: true, removalId: 'r1', removedAmount: '1.000', currency: 'KWD' } },
    { actionId: 'c', clientOrderId: 'order-3', operation: 'service.remove', state: 'rejected',
      capturedAt: '2026-12-15T10:02:00Z', reason: 'SERVICE_CHARGE_BILL_CHANGED',
      serviceRemoval: { reasonCode: 'SERVICE_CHARGE_BILL_CHANGED', attempted: { removedAmount: '1.000', currency: 'KWD' },
        current: { serviceAmount: '1.200', total: '13.200', currency: 'KWD' } } },
    { actionId: 'd', clientOrderId: 'order-4', operation: 'service.remove', state: 'conflict',
      capturedAt: '2026-12-15T10:03:00Z', reason: 'SERVICE_CHARGE_MISMATCH',
      serviceRemoval: { reasonCode: 'SERVICE_CHARGE_MISMATCH', attempted: { removedAmount: '1.000', currency: 'KWD' },
        current: { serviceAmount: '1.500', total: '11.500', currency: 'KWD' } } },
  ]
  renderWithIntl(<OfflineQueue locale="en" actions={actions} retry={jest.fn()} />)
  expect(screen.getByText('Removal saved, waiting to sync')).toBeVisible()
  expect(screen.getByText('Service removal synchronized')).toBeVisible()
  expect(screen.getByText('Service removal rejected')).toBeVisible()
  expect(screen.getAllByText('Remove service charge')).toHaveLength(4)
  expect(screen.getAllByText(/Attempted removal/)).not.toHaveLength(0)
  expect(screen.getByText(/Current service \/ payable 1\.200 KWD \/ 13\.200 KWD/)).toBeVisible()
  expect(screen.getByText(/Current service \/ payable 1\.500 KWD \/ 11\.500 KWD/)).toBeVisible()
  expect(screen.getByText('Manager review required')).toBeVisible()
  expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(2)
})

it('does not disclose attempted or current amounts for a restricted removal row in the queue', () => {
  const actions = [
    { actionId: 'e', clientOrderId: 'order-5', operation: 'service.remove', state: 'rejected',
      capturedAt: '2026-12-15T10:04:00Z', reason: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN',
      serviceRemoval: { reasonCode: 'SERVICE_CHARGE_REMOVAL_FORBIDDEN', restricted: true,
        attempted: { removedAmount: '1.000', currency: 'KWD' }, current: { serviceAmount: '1.200', total: '13.200', currency: 'KWD' } } },
  ]
  renderWithIntl(<OfflineQueue locale="en" actions={actions} retry={jest.fn()} />)
  expect(screen.getByText('Service removal rejected')).toBeVisible()
  expect(screen.queryByText(/Attempted removal|Current service/)).toBeNull()
  expect(screen.queryByText(/1\.000 KWD|1\.200 KWD|13\.200 KWD/)).toBeNull()
})

function reasonTextOf(row: HTMLElement): string {
  const reasonCell = within(row).getAllByRole('cell')[3]
  return Array.from(reasonCell.childNodes)
    .filter((node) => node.nodeName !== 'BUTTON')
    .map((node) => node.textContent ?? '')
    .join('')
    .trim()
}

it.each(['ar', 'en'] as const)('shows a clear open-shift instruction for SHIFT_NOT_OPEN removal conflicts in %s', (locale) => {
  const pos = locale === 'ar' ? arPos : enPos
  const actions = [{
    actionId: 'shift-closed-1',
    clientOrderId: '11223344-shift-order',
    operation: 'service.remove',
    state: 'conflict',
    capturedAt: '2026-12-15T10:05:00Z',
    reason: 'SHIFT_NOT_OPEN',
    serviceRemoval: {
      reasonCode: 'SHIFT_NOT_OPEN',
      attempted: { removedAmount: '1.000', currency: 'KWD', reason: 'PRIVATE_GUEST_NOTE' },
      current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD' },
    },
  }]
  const { container } = renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn()} />, { locale })
  const row = screen.getByTitle('11223344-shift-order').closest('tr')
  if (!row) throw Error('Missing queue row')
  const reasonText = reasonTextOf(row)
  expect(within(row).getByText(pos.offlineQueue.states.conflict)).toBeVisible()
  expect(reasonText.length).toBeGreaterThan(0)
  expect(reasonText).not.toBe(pos.offlineLabels.review)
  if (locale === 'en') {
    expect(reasonText).toMatch(/shift/i)
    expect(reasonText).toMatch(/open/i)
  } else {
    expect(reasonText).toMatch(/وردي/)
    expect(reasonText).toMatch(/افتح|فتح|مفتوح/)
  }
  expect(container.textContent).not.toMatch(/SHIFT_NOT_OPEN|PRIVATE_GUEST_NOTE|service\.remove|shift-order/)
})

it.each(['ar', 'en'] as const)('guides the cashier on text type and 500-character limit for SERVICE_CHARGE_REASON_INVALID in %s', (locale) => {
  const pos = locale === 'ar' ? arPos : enPos
  const actions = [{
    actionId: 'invalid-reason-1',
    clientOrderId: '55667788-reason-order',
    operation: 'service.remove',
    state: 'rejected',
    capturedAt: '2026-12-15T10:06:00Z',
    reason: 'SERVICE_CHARGE_REASON_INVALID',
    serviceRemoval: {
      reasonCode: 'SERVICE_CHARGE_REASON_INVALID',
      attempted: { removedAmount: '1.000', currency: 'KWD', reason: 'PRIVATE_REASON_VALUE' },
      current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD' },
    },
  }]
  const { container } = renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn()} />, { locale })
  const row = screen.getByTitle('55667788-reason-order').closest('tr')
  if (!row) throw Error('Missing queue row')
  const reasonText = reasonTextOf(row)
  expect(within(row).getByText(pos.offlineQueue.removalRejected)).toBeVisible()
  expect(reasonText.length).toBeGreaterThan(0)
  expect(reasonText).not.toBe(pos.offlineLabels.review)
  if (locale === 'en') {
    expect(reasonText).toMatch(/reason/i)
    expect(reasonText).toMatch(/\b(text|string)\b/i)
    expect(reasonText).toMatch(/\b500\b/)
    expect(reasonText).toMatch(/char/i)
  } else {
    expect(reasonText).toMatch(/سبب/)
    expect(reasonText).toMatch(/نص/)
    expect(reasonText).toMatch(/500|٥٠٠/)
    expect(reasonText).toMatch(/حرف|أحرف/)
  }
  expect(container.textContent).not.toMatch(/SERVICE_CHARGE_REASON_INVALID|PRIVATE_REASON_VALUE|service\.remove|reason-order/)
  const dismiss = within(row).getByRole('button', { name: pos.offlineQueue.dismiss })
  expect(dismiss).not.toHaveAttribute('aria-disabled')
  fireEvent.click(dismiss)
  expect(screen.queryByTitle('55667788-reason-order')).toBeNull()
})

it.each(['ar', 'en'] as const)('falls back safely without leaking internal details for an unknown service removal code in %s', (locale) => {
  const pos = locale === 'ar' ? arPos : enPos
  const actions = [{
    actionId: 'unknown-removal-1',
    clientOrderId: '99887766-internal-order',
    operation: 'service.remove',
    state: 'conflict',
    capturedAt: '2026-12-15T10:07:00Z',
    reason: 'FUTURE_INTERNAL_REMOVAL_CODE',
    serviceRemoval: {
      reasonCode: 'FUTURE_INTERNAL_REMOVAL_CODE',
      attempted: { removedAmount: '1.000', currency: 'KWD', reason: 'PRIVATE_ATTEMPT_NOTE' },
      current: { serviceAmount: '1.200', total: '13.200', currency: 'KWD' },
    },
  }]
  const { container } = renderWithIntl(<OfflineQueue locale={locale} actions={actions} retry={jest.fn()} />, { locale })
  const shortRef = screen.getByTitle('99887766-internal-order')
  const row = shortRef.closest('tr')
  if (!row) throw Error('Missing queue row')
  expect(shortRef.tagName).toBe('BDI')
  expect(shortRef).toHaveTextContent('99887766')
  expect(reasonTextOf(row)).toBe(pos.offlineLabels.review)
  expect(container.textContent).not.toMatch(/FUTURE_INTERNAL_REMOVAL_CODE|PRIVATE_ATTEMPT_NOTE|service\.remove|internal-order|[{}]/)
})

it('shows PAYMENT_VERIFICATION_PENDING payment guidance only on the rejected removal row in the queue', () => {
  const actions = [
    {
      actionId: 'remove-pending-1',
      clientOrderId: 'remove-pending-order',
      operation: 'service.remove',
      state: 'rejected',
      capturedAt: '2026-12-15T10:08:00Z',
      reason: 'PAYMENT_VERIFICATION_PENDING',
      serviceRemoval: {
        reasonCode: 'PAYMENT_VERIFICATION_PENDING',
        attempted: { removedAmount: '1.000', currency: 'KWD' },
        current: { serviceAmount: '1.000', total: '11.000', currency: 'KWD' },
      },
    },
    {
      actionId: 'sale-pending-1',
      clientOrderId: 'sale-pending-order',
      operation: 'sale.create',
      state: 'conflict',
      capturedAt: '2026-12-15T10:09:00Z',
      reason: 'PAYMENT_VERIFICATION_PENDING',
      body: { amount: '11.000', currency: 'KWD' },
    },
  ]
  const { container } = renderWithIntl(<OfflineQueue locale="en" actions={actions} retry={jest.fn()} />)
  const removalRow = screen.getByTitle('remove-pending-order').closest('tr')
  const collectionRow = screen.getByTitle('sale-pending-order').closest('tr')
  if (!removalRow || !collectionRow) throw Error('Missing queue rows')

  const guidance = enPos.offlineLabels.removeServicePaymentGuidance
  expect(within(removalRow).getByText(enPos.offlineQueue.removalRejected)).toBeVisible()
  expect(within(removalRow).getByText(enPos.offlineLabels.payment, { exact: false })).toBeVisible()
  expect(within(removalRow).getByText(guidance)).toBeVisible()
  expect(within(removalRow).getByRole('button', { name: enPos.offlineQueue.dismiss })).not.toHaveAttribute('aria-disabled')

  expect(within(collectionRow).getByText(enPos.offlineQueue.states.conflict)).toBeVisible()
  expect(within(collectionRow).getByText(enPos.offlineLabels.payment, { exact: false })).toBeVisible()
  expect(within(collectionRow).queryByText(guidance)).toBeNull()

  expect(screen.getAllByText(guidance)).toHaveLength(1)
  expect(screen.getAllByText(enPos.offlineLabels.payment, { exact: false })).toHaveLength(2)
  expect(container.textContent).not.toMatch(/PAYMENT_VERIFICATION_PENDING/)
})

it('shows Remove service charge after switching an offline takeaway bill to dine_in via order.update', async () => {
  const takeawayBill = bill({
    orderType: 'takeaway',
    tableId: undefined,
    serviceState: undefined,
    serviceRateBps: 1000,
    servicePolicyRevision: '1',
    serviceCurrency: 'KWD',
    serviceBase: undefined,
    serviceAmount: undefined,
    localRevision: 1,
    tail: 'action-1',
  })
  const save = jest.fn(async (next: LocalBill, _operation: string, _body: object): Promise<LocalBill> => ({
    ...next,
    localRevision: next.localRevision + 1,
    tail: 'action-2',
  }))
  renderWithIntl(
    <OfflineBills
      locale="en"
      data={data({ bills: [takeawayBill] })}
      register={registerFor(['order.create', 'order.update', 'service.remove'])}
      save={save}
    />,
  )
  const user = userEvent.setup()
  await user.click(screen.getByText('Bill 1'))
  expect(screen.queryByText('Remove service charge')).toBeNull()

  await user.click(screen.getByRole('button', { name: enPos.offlineBills.dine_in }))

  await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(save.mock.calls[0][1]).toBe('order.update')
  expect(save.mock.calls[0][0].orderType).toBe('dine_in')
  expect(save.mock.calls[0][0].serviceState).toBe('applied')
  expect(await screen.findByText('Remove service charge')).toBeVisible()
})
