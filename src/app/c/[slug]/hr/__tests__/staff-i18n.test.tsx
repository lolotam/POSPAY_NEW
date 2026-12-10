import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(() => ({ isRealtime: false })),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  },
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import EmployeesPage from '@/app/c/[slug]/hr/employees/page'
import SalarySlipsPage from '@/app/c/[slug]/hr/salary-slips/page'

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

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const EMPLOYEES = [
  {
    id: 'emp-1',
    tenantId: 'tenant-1',
    userId: 'user-1',
    employeeCode: 'EMP-001',
    employmentType: 'full_time',
    employmentStatus: 'active',
    department: 'Sales',
    designation: 'Senior Developer',
    hireDate: '2024-01-15',
    baseSalary: '1500.000',
    salaryFrequency: 'monthly',
    fullName: 'Amina Saleh',
    email: 'amina@shop.test',
    role: 'manager',
    createdAt: '2024-01-15T00:00:00Z',
    updatedAt: null,
  },
]

const SALARY_SLIPS = [
  {
    id: 'slip-1',
    slipNo: 'SLIP-2026-001',
    employeeName: 'Amina Saleh',
    payrollMonth: 1,
    payrollYear: 2026,
    baseSalary: '1500.000',
    grossPay: '1600.000',
    totalDeductions: '100.000',
    netPay: '1500.000',
    status: 'draft',
    createdAt: '2026-01-31T00:00:00Z',
  },
]

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.startsWith('/api/employee-profiles')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: EMPLOYEES,
          pagination: { page: 1, pageSize: 25, total: EMPLOYEES.length, totalPages: 1 },
        }),
      } as Response
    }
    if (url.startsWith('/api/salary-slips')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: SALARY_SLIPS,
          pagination: { page: 1, pageSize: 25, total: SALARY_SLIPS.length, totalPages: 1 },
        }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

function renderWithCompany(ui: React.ReactElement, locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={KWD_COMPANY}>{ui}</CompanyContextProvider>,
    { locale },
  )
}

describe('staff namespace screens', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('renders the employee list in English', async () => {
    renderWithCompany(<EmployeesPage />, 'en')

    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add Employee' })).toBeInTheDocument()

    const table = within(await screen.findByRole('table'))
    expect(screen.getByRole('columnheader', { name: 'Employee Code' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Base Salary' })).toBeInTheDocument()
    expect(table.getByText('Active')).toBeInTheDocument()
    expect(table.getByText('Amina Saleh')).toBeInTheDocument()

    // The employee code is a left-to-right identifier, isolated from the Arabic line.
    const employeeCode = table.getByText('EMP-001')
    expect(employeeCode.tagName).toBe('BDI')
    expect(employeeCode).toHaveAttribute('dir', 'ltr')
  })

  it('renders the employee list in Arabic', async () => {
    renderWithCompany(<EmployeesPage />, 'ar')

    expect(await screen.findByRole('heading', { level: 1, name: 'الموظفون' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إضافة موظف' })).toBeInTheDocument()

    const table = within(await screen.findByRole('table'))
    expect(screen.getByRole('columnheader', { name: 'رقم الموظف' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'الراتب الأساسي' })).toBeInTheDocument()
    expect(table.getByText('نشط')).toBeInTheDocument()

    const employeeCode = table.getByText('EMP-001')
    expect(employeeCode.tagName).toBe('BDI')
    expect(employeeCode).toHaveAttribute('dir', 'ltr')
  })

  it('renders the salary slip list in English', async () => {
    renderWithCompany(<SalarySlipsPage />, 'en')

    expect(await screen.findByText('Salary Slips')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Gross Pay' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Net Pay' })).toBeInTheDocument()

    const table = within(screen.getByRole('table'))
    expect(table.getByText('Draft')).toBeInTheDocument()
    expect(table.getByText('Jan 2026')).toBeInTheDocument()

    const slipNo = table.getByText('SLIP-2026-001')
    expect(slipNo.tagName).toBe('BDI')
    expect(slipNo).toHaveAttribute('dir', 'ltr')
  })

  it('renders the salary slip list in Arabic', async () => {
    renderWithCompany(<SalarySlipsPage />, 'ar')

    expect(await screen.findByText('قسائم الرواتب')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'إجمالي الراتب' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'صافي الراتب' })).toBeInTheDocument()

    const table = within(screen.getByRole('table'))
    expect(table.getByText('مسودة')).toBeInTheDocument()
    expect(table.getByText('يناير 2026')).toBeInTheDocument()

    const slipNo = table.getByText('SLIP-2026-001')
    expect(slipNo.tagName).toBe('BDI')
    expect(slipNo).toHaveAttribute('dir', 'ltr')
  })

  it('keeps the English and Arabic staff key sets identical', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const en = require('../../../../../../messages/en/staff.json')
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ar = require('../../../../../../messages/ar/staff.json')

    const flatten = (value: unknown, prefix = ''): string[] => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix]
      return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
        flatten(child, prefix ? `${prefix}.${key}` : key)
      )
    }

    const enKeys = flatten(en).sort()
    const arKeys = flatten(ar).sort()

    expect(arKeys).toEqual(enKeys)
    expect(enKeys.length).toBeGreaterThan(0)
  })
})
