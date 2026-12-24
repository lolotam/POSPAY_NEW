import fs from 'node:fs'
import path from 'node:path'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { assertTouchTargets } from '@/components/attendance/test-support'
import { toast } from '@/components/ui/toast'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const SECOND_STATEMENT_ID = '7a9e1b2c-3d4e-4f5a-8b6c-7d8e9f0a1b2c'
const SLIP_ID = '11111111-2222-4333-8444-555555555555'
const RUN_ID = '66666666-7777-4888-8999-000000000000'
const RUN_NO = 'PR-2026-11-01'
const SLIP_NO = 'SAL-2026-11-01'
const QUEUE_RUN_NO = 'PR-2026-12-001'
const QUEUE_SLIP_NO = 'SAL-2026-12-001'
const ALLOCATED_AT = '2026-12-02T09:30:00.000Z'
const EXTRA_SALARY_FIELDS = {
  baseSalary: '300.000',
  grossPay: '325.000',
  netPay: '292.500',
} as const

jest.mock('next/navigation', () => ({
  usePathname: () => `/c/test-shop/settings/salon-statements/${STATEMENT_ID}`,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: STATEMENT_ID }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (fetchFn: () => void | Promise<void>) => {
      useEffect(() => {
        void fetchFn()
      }, [fetchFn])
      return { refresh: fetchFn, isRealtime: false, isConnected: false }
    },
  }
})

import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'
import {
  StatementSettlement,
  type StatementSettlementStatement,
} from '@/components/commissions/StatementSettlement'
import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'

type Locale = 'en' | 'ar'

const FORBIDDEN_SALARY_TOKENS = [
  'baseSalary',
  'grossPay',
  'netPay',
  'totalDeductions',
  'advanceDeduction',
  '300.000',
  '325.000',
  '292.500',
] as const

function message(locale: Locale, key: string): string {
  const file = path.join(process.cwd(), 'messages', locale, 'commissions.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`messages/${locale}/commissions.json must define ${key}`)
  }
  return value
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  } as Response
}

function approvedDetailBody(
  payrollAllocation?: {
    slipId: string
    slipNo: string
    runId: string | null
    runNo: string | null
    currency: string
    payable: string
    difference: string
    allocatedAt: string
  } | null,
) {
  return {
    id: STATEMENT_ID,
    number: 'PAY-000123',
    employee: { id: 'employee-1', name: 'Stylist One' },
    month: '2026-11',
    edition: 1,
    currency: 'SAR',
    status: 'APPROVED',
    disposition: 'payable',
    eventCount: 1,
    totals: {
      gross: '10.005',
      deductions: '0.000',
      net: '10.005',
      carryIn: '0.000',
      due: '10.005',
      payable: '10.01',
      settled: null,
      difference: null,
    },
    carrySources: [],
    events: { items: [], page: 1, pageSize: 25, total: 0 },
    approvalEligible: false,
    earliestApprovalAt: null,
    approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
    payment: null,
    ...(payrollAllocation !== undefined ? { payrollAllocation } : {}),
    createdBy: 'manager-1',
    createdAt: '2026-11-30T08:00:00.000Z',
    reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
  }
}

const BASE_SETTLEMENT: StatementSettlementStatement = {
  id: STATEMENT_ID,
  number: 'PAY-000123',
  month: '2026-11',
  edition: 1,
  currency: 'SAR',
  status: 'APPROVED',
  disposition: 'payable',
  due: '10.005',
  payable: '10.01',
  difference: null,
  approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
  payment: null,
  settlementEligible: true,
  unavailableReason: null,
  unavailableReasonCode: null,
  payrollAllocation: null,
  canPay: true,
}

function assertNoSalaryLeakage(container: HTMLElement): void {
  const text = container.textContent ?? ''
  const html = container.innerHTML
  for (const token of FORBIDDEN_SALARY_TOKENS) {
    expect(text).not.toContain(token)
    expect(html).not.toContain(token)
  }
}

function findBdiLtrTexts(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('bdi[dir="ltr"]')).map(
    (el) => el.textContent?.trim() ?? '',
  )
}

describe('slice 3 payroll allocation UI and privacy (032 T019 / 033 T051)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  describe.each<Locale>(['en', 'ar'])('locale %s', (locale) => {
    it('renders localized payrollAllocation section with bdi[dir="ltr"], zero salary data, and valid touch targets', async () => {
      const allocation = {
        slipId: SLIP_ID,
        slipNo: SLIP_NO,
        runId: RUN_ID,
        runNo: RUN_NO,
        currency: 'SAR',
        payable: '10.010',
        difference: '0.005',
        allocatedAt: ALLOCATED_AT,
        ...EXTRA_SALARY_FIELDS,
      }
      global.fetch = jest.fn(async () =>
        jsonResponse({
          ...approvedDetailBody(allocation),
          ...EXTRA_SALARY_FIELDS,
        }),
      ) as unknown as typeof fetch

      const { container } = renderWithIntl(<SalonStatementDetailScreen />, { locale })

      expect(
        await screen.findByText(message(locale, 'salonStatements.payrollAllocation.title')),
      ).toBeInTheDocument()
      expect(
        screen.getByText(message(locale, 'salonStatements.payrollAllocation.description')),
      ).toBeInTheDocument()
      expect(
        screen.getByText(message(locale, 'salonStatements.payrollAllocation.bankBlocked')),
      ).toBeInTheDocument()

      const bdiTexts = findBdiLtrTexts(container)
      expect(bdiTexts).toContain(RUN_NO)
      expect(bdiTexts).toContain(SLIP_NO)
      expect(bdiTexts.some((text) => text.includes('10.010') || text.includes('10٫010'))).toBe(true)
      expect(bdiTexts.some((text) => text.includes('0.005') || text.includes('0٫005'))).toBe(true)

      const allocatedLabel = screen.getByText(message(locale, 'salonStatements.payrollAllocation.allocatedAt'))
      expect(allocatedLabel.parentElement?.textContent ?? '').toMatch(/2026/)

      assertNoSalaryLeakage(container)
      assertTouchTargets()
    })

    it('hides payrollAllocation section when null or omitted', async () => {
      for (const value of [null, undefined] as const) {
        global.fetch = jest.fn(async () => jsonResponse(approvedDetailBody(value))) as unknown as typeof fetch
        const view = renderWithIntl(<SalonStatementDetailScreen />, { locale })

        expect(await screen.findByText('PAY-000123')).toBeInTheDocument()
        expect(
          screen.queryByText(message(locale, 'salonStatements.payrollAllocation.title')),
        ).toBeNull()
        view.unmount()
      }
    })

    it('hides Pay/Confirm controls when payrollAllocation is present or unavailableReasonCode is STATEMENT_IN_PAYROLL', async () => {
      const allocatedView = renderWithIntl(
        <StatementSettlement
          statement={
            {
              ...BASE_SETTLEMENT,
              ...EXTRA_SALARY_FIELDS,
              payrollAllocation: {
                slipId: SLIP_ID,
                slipNo: SLIP_NO,
                runId: RUN_ID,
                runNo: RUN_NO,
                allocatedAt: ALLOCATED_AT,
                ...EXTRA_SALARY_FIELDS,
              },
            } as unknown as StatementSettlementStatement
          }
        />,
        { locale },
      )

      expect(
        screen.getByText(message(locale, 'salonStatements.settlement.unavailable.reasons.inPayroll')),
      ).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: message(locale, 'salonStatements.settlement.confirm') }),
      ).toBeNull()
      const allocatedBdi = findBdiLtrTexts(allocatedView.container)
      expect(allocatedBdi).toContain(RUN_NO)
      expect(allocatedBdi).toContain(SLIP_NO)
      assertNoSalaryLeakage(allocatedView.container)
      allocatedView.unmount()

      const codeOnlyView = renderWithIntl(
        <StatementSettlement
          statement={{
            ...BASE_SETTLEMENT,
            settlementEligible: false,
            unavailableReasonCode: 'STATEMENT_IN_PAYROLL',
            unavailableReason: 'Server fallback text',
          }}
        />,
        { locale },
      )

      expect(
        screen.getByText(message(locale, 'salonStatements.settlement.unavailable.reasons.inPayroll')),
      ).toBeInTheDocument()
      expect(screen.queryByText('Server fallback text')).toBeNull()
      expect(
        screen.queryByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: message(locale, 'salonStatements.settlement.confirm') }),
      ).toBeNull()
      assertNoSalaryLeakage(codeOnlyView.container)
      codeOnlyView.unmount()
    })

    it('handles live 409 STATEMENT_IN_PAYROLL during confirm with localized error, toast.error, bdi reference, and onRefresh', async () => {
      const onRefresh = jest.fn()
      const onPaid = jest.fn()
      global.fetch = jest.fn(async () =>
        jsonResponse(
          {
            code: 'STATEMENT_IN_PAYROLL',
            error: 'This statement is allocated to payroll.',
            ...EXTRA_SALARY_FIELDS,
            payrollReference: {
              slipId: SLIP_ID,
              slipNo: SLIP_NO,
              runId: RUN_ID,
              runNo: RUN_NO,
              allocatedAt: ALLOCATED_AT,
              ...EXTRA_SALARY_FIELDS,
            },
          },
          409,
        ),
      ) as unknown as typeof fetch

      const { container } = renderWithIntl(
        <StatementSettlement
          statement={BASE_SETTLEMENT}
          onRefresh={onRefresh}
          onPaid={onPaid}
        />,
        { locale },
      )

      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'BANK-RACE-001' } })
      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.confirm') }))

      const expectedError = message(locale, 'salonStatements.settlement.error.inPayroll')
      expect(await screen.findByText(expectedError)).toBeInTheDocument()
      expect(jest.mocked(toast.error)).toHaveBeenCalledWith(expectedError)
      expect(onRefresh).toHaveBeenCalledTimes(1)
      expect(onPaid).not.toHaveBeenCalled()
      expect(screen.queryByText(message(locale, 'salonStatements.settlement.paid'))).toBeNull()

      const bdiTexts = findBdiLtrTexts(container)
      expect(bdiTexts).toContain(RUN_NO)
      expect(bdiTexts).toContain(SLIP_NO)
      assertNoSalaryLeakage(container)
    })

    it('ignores stale attempt 1 resolution after cancelling and reopening attempt 2', async () => {
      const onRefresh = jest.fn()
      const onPaid = jest.fn()
      const onInPayroll = jest.fn()
      let resolveAttempt1: ((value: Response) => void) | undefined
      const attempt1 = new Promise<Response>((resolve) => {
        resolveAttempt1 = resolve
      })
      global.fetch = jest.fn(() => attempt1) as unknown as typeof fetch

      const { container } = renderWithIntl(
        <StatementSettlement
          statement={BASE_SETTLEMENT}
          onRefresh={onRefresh}
          onPaid={onPaid}
          onInPayroll={onInPayroll}
        />,
        { locale },
      )

      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'REF-OLD' } })
      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.confirm') }))

      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.cancel') }))
      fireEvent.click(screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }))
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'REF-NEW' } })

      if (!resolveAttempt1) {
        throw new Error('Expected deferred resolver for attempt 1')
      }
      resolveAttempt1(
        jsonResponse(
          {
            code: 'STATEMENT_IN_PAYROLL',
            error: 'Stale allocation error',
            payrollReference: {
              slipId: SLIP_ID,
              slipNo: 'SAL-STALE',
              runId: RUN_ID,
              runNo: 'PR-STALE',
              allocatedAt: ALLOCATED_AT,
            },
          },
          409,
        ),
      )

      await act(async () => {
        await attempt1
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 0)
        })
      })

      expect(screen.getByRole('textbox')).toHaveValue('REF-NEW')
      expect(container.textContent ?? '').not.toContain('SAL-STALE')
      expect(container.textContent ?? '').not.toContain('PR-STALE')
      expect(screen.queryByRole('alert')).toBeNull()
      expect(jest.mocked(toast.error)).not.toHaveBeenCalled()
      expect(jest.mocked(toast.success)).not.toHaveBeenCalled()
      expect(onInPayroll).not.toHaveBeenCalled()
      expect(onRefresh).not.toHaveBeenCalled()
      expect(onPaid).not.toHaveBeenCalled()
    })

    it('drops an allocated statement from the payable queue after 409 STATEMENT_IN_PAYROLL refresh and keeps persistent notice until next selection', async () => {
      const firstItem = {
        id: STATEMENT_ID,
        number: 'PAY-000101',
        employeeId: 'employee-1',
        employeeName: 'Stylist One',
        month: '2026-11',
        edition: 1,
        currency: 'SAR',
        amountDue: '10.005',
        payableAmount: '10.01',
        approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
        settlementEligible: true,
        unavailableReason: null,
        unavailableReasonCode: null,
      }
      const secondItem = {
        id: SECOND_STATEMENT_ID,
        number: 'PAY-000102',
        employeeId: 'employee-2',
        employeeName: 'Stylist Two',
        month: '2026-11',
        edition: 1,
        currency: 'SAR',
        amountDue: '20.000',
        payableAmount: '20.00',
        approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
        settlementEligible: true,
        unavailableReason: null,
        unavailableReasonCode: null,
      }

      const state = { allocated: false }
      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        const method = (init?.method ?? 'GET').toUpperCase()
        if (method === 'POST' && url === `/api/salon-statements/${STATEMENT_ID}/pay`) {
          state.allocated = true
          return jsonResponse(
            {
              code: 'STATEMENT_IN_PAYROLL',
              error: 'Allocated to payroll',
              payrollReference: {
                slipId: SLIP_ID,
                slipNo: QUEUE_SLIP_NO,
                runId: RUN_ID,
                runNo: QUEUE_RUN_NO,
                allocatedAt: ALLOCATED_AT,
              },
            },
            409,
          )
        }
        const items = state.allocated ? [secondItem] : [firstItem, secondItem]
        return jsonResponse({ items, page: 1, pageSize: 25, total: items.length })
      }) as unknown as typeof fetch

      renderWithIntl(<CommissionSettlementsScreen />, { locale })

      expect(await screen.findByText('PAY-000101')).toBeInTheDocument()
      expect(screen.getByText('PAY-000102')).toBeInTheDocument()

      const openButtons = screen.getAllByRole('button', {
        name: message(locale, 'salonStatements.actions.open'),
      })
      fireEvent.click(openButtons[0])
      fireEvent.click(
        await screen.findByRole('button', { name: message(locale, 'salonStatements.settlement.pay') }),
      )
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'BANK-QUEUE-001' } })
      fireEvent.click(
        screen.getByRole('button', { name: message(locale, 'salonStatements.settlement.confirm') }),
      )

      await waitFor(() => {
        const alert = screen.getByRole('alert')
        const nonAlertMatches = screen
          .queryAllByText('PAY-000101')
          .filter((el) => !alert.contains(el))
        expect(nonAlertMatches).toHaveLength(0)
      })
      expect(screen.getByText('PAY-000102')).toBeInTheDocument()

      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent(message(locale, 'salonStatements.settlement.error.inPayroll'))
      expect(alert).toHaveTextContent(message(locale, 'salonStatements.detail.number'))
      expect(alert).toHaveTextContent(message(locale, 'salonStatements.payrollAllocation.runNumber'))
      expect(alert).toHaveTextContent(message(locale, 'salonStatements.payrollAllocation.slipNumber'))
      const alertBdi = findBdiLtrTexts(alert)
      expect(alertBdi).toContain('PAY-000101')
      expect(alertBdi).toContain(QUEUE_RUN_NO)
      expect(alertBdi).toContain(QUEUE_SLIP_NO)

      const remainingOpenButtons = screen.getAllByRole('button', {
        name: message(locale, 'salonStatements.actions.open'),
      })
      fireEvent.click(remainingOpenButtons[0])
      await waitFor(() => {
        expect(screen.queryByRole('alert')).toBeNull()
      })
    })
  })
})
