import { useEffect } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { toast } from '@/components/ui/toast'
import SalesByStaffPage from '@/app/c/[slug]/accounting/reports/sales-by-staff/page'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

function makeCompany(tenantId: string): CompanyContext {
  return {
    tenantId,
    tenantSlug: 'test-shop',
    tenantName: 'Test Shop',
    businessType: 'retail',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }
}

function makeStaffRow(userId: string, staffName: string, netAfterReturns = '100.000') {
  return {
    userId,
    staffName,
    lines: 2,
    quantity: 3,
    soldLines: 2,
    returnedLines: 0,
    soldQuantity: 3,
    returnedQuantity: 0,
    netSales: netAfterReturns,
    returns: '0.000',
    netAfterReturns,
  }
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function BranchDriver({
  tenantId,
  onReady,
}: {
  tenantId: string
  onReady: (setBranchId: (branchId: string | null) => void) => void
}) {
  const { setBranchId } = useSelectedBranch(tenantId)
  useEffect(() => {
    onReady(setBranchId)
  }, [onReady, setBranchId])
  return null
}

function renderSalesByStaff(tenantId: string) {
  let setBranch!: (branchId: string | null) => void
  const result = render(
    <CompanyContextProvider value={makeCompany(tenantId)}>
      <BranchDriver
        tenantId={tenantId}
        onReady={(fn) => {
          setBranch = fn
        }}
      />
      <SalesByStaffPage />
    </CompanyContextProvider>,
  )
  return {
    ...result,
    setBranch: (branchId: string | null) => act(() => setBranch(branchId)),
  }
}

function fillDates(container: HTMLElement, from = '2026-12-01', to = '2026-12-04') {
  const dateInputs = container.querySelectorAll('input[type="date"]')
  expect(dateInputs).toHaveLength(2)
  fireEvent.change(dateInputs[0], { target: { value: from } })
  fireEvent.change(dateInputs[1], { target: { value: to } })
}

const EMPTY_STATE_TEXT = 'Select a date range and click Generate to view the sales by staff.'

describe('SalesByStaffPage', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    window.localStorage.clear()
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('clears previous branch data immediately when switching branch', async () => {
    const user = userEvent.setup({ delay: null })
    const tenantId = 'tenant-switch-clears'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-a')

    const branchBDeferred = createDeferred<Response>()

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('branchId=branch-a')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [makeStaffRow('u-a', 'Alice Branch A', '125.000')] }),
        } as Response
      }
      if (url.includes('branchId=branch-b')) {
        return branchBDeferred.promise
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    }) as unknown as typeof fetch

    const { container, setBranch } = renderSalesByStaff(tenantId)
    fillDates(container)
    await user.click(screen.getByRole('button', { name: 'Generate' }))

    expect(await screen.findByRole('cell', { name: 'Alice Branch A' })).toBeInTheDocument()

    setBranch('branch-b')

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/reports/sales-by-staff?fromDate=2026-12-01&toDate=2026-12-04&branchId=branch-b',
      )
    })
    expect(screen.queryByRole('cell', { name: 'Alice Branch A' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('Generating report...')).toBeInTheDocument()

    await act(async () => {
      branchBDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({ data: [makeStaffRow('u-b', 'Bob Branch B', '250.000')] }),
      } as Response)
    })

    expect(await screen.findByRole('cell', { name: 'Bob Branch B' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Alice Branch A' })).not.toBeInTheDocument()
  })

  it('shows no branch A figures when the request for branch B fails', async () => {
    const user = userEvent.setup({ delay: null })
    const tenantId = 'tenant-branch-b-fails'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-a')

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('branchId=branch-a')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [makeStaffRow('u-a', 'Alice Branch A', '125.000')] }),
        } as Response
      }
      if (url.includes('branchId=branch-b')) {
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: 'Internal Server Error' }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    }) as unknown as typeof fetch

    const { container, setBranch } = renderSalesByStaff(tenantId)
    fillDates(container)
    await user.click(screen.getByRole('button', { name: 'Generate' }))

    expect(await screen.findByRole('cell', { name: 'Alice Branch A' })).toBeInTheDocument()

    setBranch('branch-b')

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Failed to generate report')
    })

    expect(screen.queryByRole('cell', { name: 'Alice Branch A' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeInTheDocument()
  })

  it('ignores a late response for a stale branch after switching branches', async () => {
    const user = userEvent.setup({ delay: null })
    const tenantId = 'tenant-stale-branch'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-a')

    const branchADeferred = createDeferred<Response>()

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('branchId=branch-a')) {
        return branchADeferred.promise
      }
      if (url.includes('branchId=branch-b')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [makeStaffRow('u-b', 'Bob Branch B', '300.000')] }),
        } as Response
      }
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: `Unexpected URL: ${url}` }),
      } as Response
    }) as unknown as typeof fetch

    const { container, setBranch } = renderSalesByStaff(tenantId)
    fillDates(container)
    await user.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/reports/sales-by-staff?fromDate=2026-12-01&toDate=2026-12-04&branchId=branch-a',
      )
    })

    setBranch('branch-b')

    expect(await screen.findByRole('cell', { name: 'Bob Branch B' })).toBeInTheDocument()

    await act(async () => {
      branchADeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({ data: [makeStaffRow('u-a', 'Stale Branch A Staff', '999.000')] }),
      } as Response)
    })

    expect(screen.getByRole('cell', { name: 'Bob Branch B' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'Stale Branch A Staff' })).not.toBeInTheDocument()
  })

  it('ignores a late response when date filters change while a request is in flight', async () => {
    const user = userEvent.setup({ delay: null })
    const tenantId = 'tenant-stale-dates'
    window.localStorage.setItem(`pospay.branch.${tenantId}`, 'branch-a')

    const firstRequestDeferred = createDeferred<Response>()

    global.fetch = jest.fn(async () => firstRequestDeferred.promise) as unknown as typeof fetch

    const { container } = renderSalesByStaff(tenantId)
    fillDates(container, '2026-12-01', '2026-12-04')
    await user.click(screen.getByRole('button', { name: 'Generate' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    const dateInputs = container.querySelectorAll('input[type="date"]')
    fireEvent.change(dateInputs[0], { target: { value: '2026-12-02' } })

    await act(async () => {
      firstRequestDeferred.resolve({
        ok: true,
        status: 200,
        json: async () => ({ data: [makeStaffRow('u-stale', 'Stale Date Staff', '500.000')] }),
      } as Response)
    })

    expect(screen.queryByRole('cell', { name: 'Stale Date Staff' })).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText(EMPTY_STATE_TEXT)).toBeInTheDocument()
  })
})
