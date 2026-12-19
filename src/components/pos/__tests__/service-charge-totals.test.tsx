jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { ServiceChargeRow, serviceChargeView } from '@/components/restaurant/ServiceChargeRow'
import { RunningBillsModal } from '../RunningBillsModal'

const snap = {
  orderType: 'dine_in', servicePolicyRevision: 3, serviceRateBps: 1250,
  serviceBase: '10.000', serviceAmount: '1.250', serviceCurrency: 'KWD',
  serviceRemovedAt: null, serviceRemovedAmount: null, serviceRemovalId: null,
}

describe('shared service charge view', () => {
  it('shows a positive dine-in charge with its rate', () => {
    expect(serviceChargeView(snap, 'KWD')).toMatchObject({
      visible: true, available: true, eligible: true, removed: false,
      amount: '1.250', rateBps: 1250, percentage: '12.50', currency: 'KWD',
    })
  })

  it('hides legacy orders, ineligible order types and zero-rate snapshots without removal', () => {
    expect(serviceChargeView({ orderType: 'dine_in' }, 'KWD').visible).toBe(false)
    expect(serviceChargeView({ ...snap, orderType: 'takeaway' }, 'KWD').visible).toBe(false)
    expect(serviceChargeView({ ...snap, orderType: 'delivery' }, 'KWD').visible).toBe(false)
    expect(serviceChargeView({ ...snap, serviceRateBps: 0, serviceAmount: '0.000' }, 'KWD').visible).toBe(false)
  })

  it('shows the accepted removal amount instead of the live charge', () => {
    const removed = serviceChargeView({
      ...snap, serviceRateBps: 0, serviceAmount: '0.000',
      serviceRemovedAt: '2026-12-12T11:00:00.000Z', serviceRemovedAmount: '1.250',
      serviceRemovalId: '11111111-1111-4111-8111-111111111111',
    }, 'KWD')
    expect(removed).toMatchObject({ visible: true, removed: true, amount: '0.000', removedAmount: '1.250' })
  })
})

describe('shared service charge row', () => {
  it.each(['en', 'ar'] as const)('renders the live or removed charge in %s', async (locale) => {
    const view = serviceChargeView(snap, 'KWD')
    const first = renderWithIntl(<ServiceChargeRow view={view} />, { locale })
    expect(first.getByTestId('service-charge-row')).toBeVisible()
    expect(first.getByTestId('service-charge-amount')).toHaveTextContent(/1\.250/)
    expect(first.getByTestId('service-charge-row')).toHaveTextContent(locale === 'ar' ? 'رسوم الخدمة' : 'Service charge')
    first.unmount()

    const removedView = serviceChargeView({
      ...snap, serviceRateBps: 0, serviceAmount: '0.000',
      serviceRemovedAt: '2026-12-12T11:00:00.000Z', serviceRemovedAmount: '1.250',
      serviceRemovalId: '11111111-1111-4111-8111-111111111111',
    }, 'KWD')
    const second = renderWithIntl(<ServiceChargeRow view={removedView} />, { locale })
    expect(second.getByTestId('service-charge-row')).toBeVisible()
    expect(second.getByText(locale === 'ar' ? 'تم إلغاء رسوم الخدمة' : 'Service charge removed')).toBeVisible()
    second.unmount()
  })

  it('renders nothing for an ineligible or legacy view', () => {
    const { container } = renderWithIntl(
      <ServiceChargeRow view={serviceChargeView({ ...snap, orderType: 'takeaway' }, 'KWD')} />,
      { locale: 'en' },
    )
    expect(container.querySelector('[data-testid="service-charge-row"]')).toBeNull()
  })
})

describe('running bills and POS presentation', () => {
  it.each(['ar', 'en'] as const)('shows the accepted service row on running dine-in bills in %s', async (locale) => {
    const original = global.fetch
    const css = global.CSS
    global.CSS = { ...css, supports: () => false } as typeof CSS
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [
          { id: '1', orderNo: 'R1', table: { name: 'T7' }, items: [], unsentQuantity: 0, total: '11.250', ...snap },
          { id: '2', orderNo: 'R2', orderType: 'takeaway', items: [], unsentQuantity: 0, total: '1.250' },
        ],
        pagination: { total: 2 },
      }),
    })) as unknown as typeof fetch
    try {
      renderWithIntl(<RunningBillsModal currency="KWD" onSelect={jest.fn()} onClose={jest.fn()} />, { locale })
      const rows = await screen.findAllByTestId('service-charge-row')
      expect(rows).toHaveLength(1)
      expect(rows[0]).toHaveTextContent(locale === 'ar' ? 'رسوم الخدمة' : 'Service charge')
      expect(screen.getByTestId('service-charge-amount')).toHaveTextContent(/1\.250/)
    } finally {
      global.CSS = css
      global.fetch = original
    }
  })
})
