/**
 * Station 4.6, T055: the touch targets of the screens of the station.
 *
 * Below 1024 px every control a finger has to find is at least 44 px high and
 * 44 px wide. The browser test of the station measures that for real:
 * e2e/tests/salon-commission-statements.spec.ts reads the box of every
 * button, link, input, select and textarea of the screen at 390 px and at
 * 820 px. jsdom has no layout, so this suite pins the CLASS contract the
 * measurement relies on: every actionable control of the three screens of the
 * station carries a minimum height and a minimum width of 44 px.
 *
 * The root font size of the application is 14 px (src/app/globals.css), so
 * the Tailwind spacing scale is too small: `min-h-11` is 38.5 px and
 * `min-h-12` is 42 px. Only a pixel value counts, and `min-h-[44px]` and
 * `min-w-[44px]` are the convention of the station
 * (src/components/commissions/SalonStatementDeniedPanel.tsx).
 */

import fs from 'node:fs'
import path from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements/3f73cf5f-e7d0-4413-b503-f209753cb14e',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The screens read their data through the realtime hook, so the hook reads
// them once at the mount, like the real one does.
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

import { CommissionSettlementsScreen } from '@/components/commissions/CommissionSettlementsScreen'
import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'
import { SalonStatementsScreen } from '@/components/commissions/SalonStatementsScreen'

type Locale = 'ar' | 'en'

/** The message of one key of the commissions catalog of a language. */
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
    throw new Error('messages/' + locale + '/commissions.json must define ' + key)
  }
  return value
}

/** The classes of an element. */
function classesOf(element: HTMLElement): string[] {
  return (element.getAttribute('class') ?? '')
    .split(/\s+/)
    .filter((name) => name.length > 0)
}

/** The pixel value a bracket class carries, when it is one of the prefixes. */
function pxOf(className: string, prefixes: string[]): number | null {
  for (const prefix of prefixes) {
    const match = new RegExp('^' + prefix + '\\[(\\d+(?:\\.\\d+)?)px\\]$').exec(className)
    if (match) return Number(match[1])
  }
  return null
}

/**
 * True when the element carries a class that gives it at least 44 px of
 * height. Only a pixel value counts: the root font size of the application is
 * 14 px, so `min-h-11` is 38.5 px and `min-h-12` is 42 px.
 */
function hasMinHeight44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-h-', 'h-', 'size-'])
    return value !== null && value >= 44
  })
}

/** True when the element carries a class that gives it at least 44 px of width. */
function hasMinWidth44(element: HTMLElement): boolean {
  return classesOf(element).some((name) => {
    const value = pxOf(name, ['min-w-', 'w-', 'size-'])
    return value !== null && value >= 44
  })
}

/** The controls of a screen that a finger has to find. */
function actionableControls(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea'),
  )
}

/** A short name of a control, for the message of the failure. */
function describeControl(control: HTMLElement): string {
  const name = (
    control.getAttribute('aria-label') ??
    control.textContent ??
    control.getAttribute('name') ??
    ''
  )
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 40)
  return control.tagName.toLowerCase() + (name === '' ? '' : ' "' + name + '"')
}

/**
 * Every actionable control of the screen is at least 44 px high and 44 px
 * wide below 1024 px.
 */
function expectTouchTargets(root: HTMLElement): void {
  const tooSmall = actionableControls(root).filter(
    (control) => !hasMinHeight44(control) || !hasMinWidth44(control),
  )
  expect(tooSmall.map(describeControl)).toEqual([])
}

/** The answer of the API, whatever the screen asks for. */
function json(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response
}

describe('station 4.6 T055: the touch targets of the screens of the station', () => {
  const originalFetch = global.fetch

  /** The API of the station, answering the screens of the station. */
  function mockApi(): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const asked = new URL(url, 'http://localhost').pathname

      if (asked === '/api/salon-statements/staff') {
        return json({
          items: [{ id: 'employee-1', name: 'Stylist One', active: true, currencies: ['KWD'] }],
          page: 1,
          pageSize: 100,
          total: 1,
        })
      }

      if (asked === '/api/salon-statements/payable') {
        return json({
          items: [
            {
              id: STATEMENT_ID,
              number: 'PAY-000123',
              employeeId: 'employee-1',
              employeeName: 'Stylist One',
              month: '2026-11',
              edition: 1,
              currency: 'KWD',
              amountDue: '10.005',
              payableAmount: '10.010',
              approval: { actorId: 'approver-1', at: '2026-12-01T07:00:00.000Z' },
              settlementEligible: true,
              unavailableReason: null,
            },
          ],
          page: 1,
          pageSize: 25,
          total: 1,
        })
      }

      if (asked === '/api/salon-statements') {
        return json({
          items: [
            {
              id: STATEMENT_ID,
              number: 'PAY-000123',
              employeeId: 'employee-1',
              employeeName: 'Stylist One',
              month: '2026-11',
              edition: 1,
              currency: 'KWD',
              state: 'DRAFT',
              disposition: null,
              eventCount: 3,
              net: '10.005',
              carryIn: '0.000',
              due: '10.005',
            },
          ],
          page: 1,
          pageSize: 25,
          total: 1,
        })
      }

      if (asked.startsWith('/api/salon-statements/')) {
        return json({
          id: STATEMENT_ID,
          number: 'PAY-000123',
          employee: { id: 'employee-1', name: 'Stylist One' },
          month: '2026-11',
          edition: 1,
          currency: 'KWD',
          status: 'DRAFT',
          disposition: null,
          eventCount: 3,
          totals: {
            gross: '10.005',
            deductions: '0.000',
            net: '10.005',
            carryIn: '0.000',
            due: '10.005',
            payable: null,
            settled: null,
            difference: null,
          },
          carrySources: [],
          events: {
            items: [
              {
                id: 'event-1',
                kind: 'earn',
                postedAt: '2026-11-01T08:00:00.000Z',
                businessDate: '2026-11-01',
                postingZone: 'Asia/Kuwait',
                earningBranchId: 'branch-1',
                eventBranchId: 'branch-1',
                sourceSaleId: 'sale-1',
                sourceLineId: 'line-1',
                itemId: 'item-1',
                shareBps: 1000,
                commissionAmount: '10.005',
                parentId: null,
                originalEarningDate: null,
              },
            ],
            page: 1,
            pageSize: 25,
            total: 3,
          },
          approvalEligible: true,
          earliestApprovalAt: null,
          approval: null,
          reviewDigest: '3132333435363738393031323334353637383930313233343536373839303132',
        })
      }

      return json({})
    }) as unknown as typeof fetch
  }

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('gives every control of the list of the statements a target of 44 px', async () => {
    mockApi()
    renderWithIntl(<SalonStatementsScreen />)

    // The list is read, so the filters and the rows are on the screen.
    expect(await screen.findByText('PAY-000123')).toBeInTheDocument()

    expectTouchTargets(screen.getByRole('main'))
  })

  it('gives every control of the detail of a statement a target of 44 px', async () => {
    mockApi()
    renderWithIntl(<SalonStatementDetailScreen />)

    expect(await screen.findByText('PAY-000123')).toBeInTheDocument()

    // The approval of the statement is opened, so its controls are measured too.
    fireEvent.click(
      screen.getByRole('button', { name: message('en', 'salonStatements.approval.approve') }),
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: message('en', 'salonStatements.approval.confirm') }),
      ).toBeInTheDocument(),
    )

    expectTouchTargets(screen.getByRole('main'))
  })

  it('gives every control of the settlement queue a target of 44 px', async () => {
    mockApi()
    renderWithIntl(<CommissionSettlementsScreen />)

    const open = await screen.findAllByRole('button', {
      name: message('en', 'salonStatements.actions.open'),
    })
    expect(open.length).toBeGreaterThan(0)

    // The settlement of the statement is opened, so its controls are measured
    // too: the field of the reference and the two controls of the confirmation.
    fireEvent.click(open[0])
    fireEvent.click(
      await screen.findByRole('button', {
        name: message('en', 'salonStatements.settlement.pay'),
      }),
    )
    await screen.findByRole('textbox')

    expectTouchTargets(screen.getByRole('main'))
  })
})
