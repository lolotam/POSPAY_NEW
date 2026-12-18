import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { OpenOrdersDialog } from '@/components/pos/OpenOrdersDialog'
import type { OpenRegisterOrder } from '@/lib/pos/restaurant-open-orders'

// The dialog reads the order types of the person; this suite is about the open orders, so the person may take every type.
jest.mock('@/hooks/usePermission', () => ({
  usePermission: () => true,
  useAllowedOrderTypes: () => ['dine_in', 'takeaway', 'delivery', 'drive_through'],
}))

const branchId = 'b0000000-0000-4000-8000-000000000001'
const overdue: OpenRegisterOrder = {
  id: 'overdue', orderNo: 'ORD-1', orderType: 'takeaway', stale: true, blocked: false,
  updatedAt: '2026-12-17T10:00:00.000Z',
}
const fresh: OpenRegisterOrder = {
  ...overdue, id: 'fresh', orderNo: 'ORD-2', orderType: 'delivery', stale: false,
}

const originalFetch = global.fetch

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function () { return !this.closest('[hidden]') }
  global.CSS = { ...global.CSS, supports: () => false } as typeof CSS
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

afterEach(() => { global.fetch = originalFetch })

it.each([
  { locale: 'en', title: 'Open orders', stale: 'Overdue', filter: 'Overdue only', resume: 'Resume order ORD-1',
    delivery: 'Delivery', close: 'Close', dir: 'ltr' },
  { locale: 'ar', title: 'الطلبات المفتوحة', stale: 'متأخر', filter: 'المتأخرة فقط', resume: 'استئناف الطلب ORD-1',
    delivery: 'توصيل', close: 'إغلاق', dir: 'rtl' },
] as const)('filters overdue orders and resumes with the listed version in $locale', async labels => {
  const fetchOrders = jest.fn(async (input: string) => {
    const query = new URL(input, 'http://localhost').searchParams
    expect(query.get('openRegisterBranchId')).toBe(branchId)
    return { ok: true, json: async () => ({
      data: query.has('staleOnly') ? [overdue] : [overdue, fresh], hasNext: false,
    }) }
  })
  global.fetch = fetchOrders as unknown as typeof fetch
  const onResume = jest.fn()
  const user = userEvent.setup()
  renderWithIntl(<OpenOrdersDialog branchId={branchId} resumeDisabled={false} onResume={onResume} />, {
    locale: labels.locale,
  })
  const trigger = screen.getByRole('button', { name: labels.title })
  await user.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: labels.title })
  expect(dialog).toHaveAttribute('dir', labels.dir)
  const list = within(dialog)
  expect(await list.findByText(labels.stale)).toBeVisible()
  expect(list.getByText(labels.delivery)).toBeVisible()
  const filter = list.getByRole('button', { name: labels.filter })
  filter.focus()
  await user.keyboard(' ')
  expect(filter).toHaveAttribute('aria-pressed', 'true')
  expect(await list.findByText('ORD-1')).toBeVisible()
  expect(list.queryByText('ORD-2')).not.toBeInTheDocument()
  const resume = list.getByRole('button', { name: labels.resume })
  for (const control of [trigger, filter, resume, list.getByRole('button', { name: labels.close })]) {
    expect(control).toHaveClass('min-h-[44px]', 'min-w-[44px]')
  }
  await user.click(resume)
  expect(onResume).toHaveBeenCalledWith(overdue)
  expect(onResume).toHaveBeenCalledTimes(1)
})
