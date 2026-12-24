/**
 * QA-026: the targets of the screens of the salon are at least 44 px.
 *
 * The void of a visit was 32 px wide, and the rule of the owner (2026-12-03)
 * asks for 44 px on the phone and on the tablet.
 *
 * jsdom has no layout, so this suite pins the CLASS contract the measurement
 * of the browser relies on.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import SalesPage from '@/app/c/[slug]/sales/page'

// DeliveryQuote imports usePermission, whose role helpers import next/server,
// which the jsdom runtime has no Request for.
jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: [
      {
        id: 'sale-1',
        invoiceNo: 'INV-000001',
        status: 'paid',
        isReturn: false,
        returnStatus: null,
        originalSale: null,
        linkedReturns: [],
        total: 10.005,
        subtotal: 10.005,
        discountAmount: 0,
        taxAmount: 0,
        paidAmountInScope: 10.005,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentMethods: [],
        createdAt: '2026-12-01T08:00:00.000Z',
        customer: { id: 'customer-1', name: 'Sara' },
        user: { fullName: 'Sara' },
        items: [{ id: 'item-1', name: 'Haircut', quantity: 1, total: 10.005 }],
      },
      {
        id: 'sale-return',
        invoiceNo: 'RET-000001',
        status: 'completed',
        isReturn: true,
        returnStatus: 'none',
        originalSale: { id: 'sale-original', invoiceNo: 'INV-000010' },
        linkedReturns: [],
        total: -10.005,
        subtotal: -10.005,
        discountAmount: 0,
        taxAmount: 0,
        paidAmountInScope: -10.005,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentMethods: [],
        createdAt: '2026-12-01T09:00:00.000Z',
        customer: null,
        user: { fullName: 'Sara' },
        items: [{ id: 'item-2', name: 'Haircut', quantity: 1, total: -10.005 }],
      },
      {
        id: 'sale-original',
        invoiceNo: 'INV-000010',
        status: 'completed',
        isReturn: false,
        returnStatus: 'partial',
        originalSale: null,
        linkedReturns: [{ id: 'sale-linked', invoiceNo: 'RET-000002', total: '-1.000' }],
        total: 20.01,
        subtotal: 20.01,
        discountAmount: 0,
        taxAmount: 0,
        paidAmountInScope: 20.01,
        balanceDue: 0,
        paymentMethod: 'cash',
        paymentMethods: [],
        createdAt: '2026-12-01T10:00:00.000Z',
        customer: null,
        user: { fullName: 'Sara' },
        items: [{ id: 'item-3', name: 'Haircut', quantity: 2, total: 20.01 }],
      },
    ],
    pagination: { page: 1, pageSize: 25, total: 3, totalPages: 1 },
    loading: false,
    error: null,
    search: '',
    setSearch: jest.fn(),
    setPage: jest.fn(),
    setPageSize: jest.fn(),
    setAdditionalParams: jest.fn(),
    refresh: jest.fn(),
    isRealtime: false,
    isConnected: false,
  }),
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
  useRealtimeDataMultiple: () => undefined,
  useRealtimeDocument: () => undefined,
  useCurrency: () => ({ currency: 'KWD' }),
}))

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The classes of an element. */
function classesOf(element: HTMLElement): string[] {
  return (element.getAttribute('class') ?? '').split(/\s+/).filter((name) => name.length > 0)
}

/** The pixel value a bracket class carries, when it is one of the prefixes. */
function pxOf(className: string, prefixes: string[]): number | null {
  for (const prefix of prefixes) {
    const match = new RegExp('^' + prefix + '\\[(\\d+(?:\\.\\d+)?)px\\]$').exec(className)
    if (match) return Number(match[1])
  }
  return null
}

/** True when the element carries a class that gives it at least 44 px of width. */
function hasMinWidth44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-w-', 'w-', 'size-'])
    return value !== null && value >= 44
  })
}

/** True when the element carries a class that gives it at least 44 px of height. */
function hasMinHeight44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-h-', 'h-', 'size-'])
    return value !== null && value >= 44
  })
}

describe('the targets of the screen of the visits', () => {
  it('gives the void of a visit a target of 44 px', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <SalesPage />
      </CompanyContextProvider>,
    )

    const voidButton = await screen.findByRole('button', { name: 'Void sale INV-000001' })
    expect(hasMinWidth44(voidButton)).toBe(true)
  })

  it('gives the invoice links of returns a target of 44 px high', async () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <SalesPage />
      </CompanyContextProvider>,
    )

    for (const name of ['INV-000010', 'RET-000002']) {
      const link = await screen.findByRole('link', { name })
      expect(link).toHaveClass('inline-flex', 'items-center', 'min-h-[44px]', 'min-w-[44px]')
      expect(hasMinHeight44(link)).toBe(true)
    }
  })
})
