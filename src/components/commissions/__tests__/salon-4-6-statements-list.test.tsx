/**
 * Station 4.6: the history of the salon statements is paginated, and the
 * employee picker reaches every employee of the company.
 *
 * The list of the statements is read WITH a page and a size, and the screen
 * shows a pager: the statements beyond the first page are reachable. A change
 * of a filter returns the reader to the first page, because the page he was
 * on belonged to the previous filters.
 *
 * The picker of the employees is searched ON THE SERVER: the employees
 * beyond the first hundred are reachable, and a late answer of a search never
 * overwrites the answer of a newer one.
 *
 * The clock of the test is the clock of the screen: the debounce of the
 * search and the answers of the API are waited for explicitly, so the suite
 * says the same thing on a free machine and on a loaded one.
 */

import fs from 'node:fs'
import path from 'node:path'
import { act, fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/settings/salon-statements',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

// The screen reads its statements through the realtime hook, so the hook reads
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

import { SalonStatementsScreen } from '@/components/commissions/SalonStatementsScreen'

/** The number of statements of the company. */
const STATEMENTS = 26

/** The number of employees of the company. */
const STAFF = 120

/** The delay of the search of the employee picker, in milliseconds. */
const STAFF_SEARCH_DELAY = 300

/** The message of one key of the catalog of the station. */
function message(key: string): string {
  const file = path.join(process.cwd(), 'messages', 'en', 'commissions.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error('messages/en/commissions.json must define ' + key)
  }
  return value
}

/** One statement of the company. */
function statementItem(index: number) {
  return {
    id: 'statement-' + index,
    number: 'PAY-' + String(index).padStart(6, '0'),
    employeeId: 'employee-1',
    employeeName: 'Stylist One',
    month: '2026-11',
    edition: 1,
    currency: 'KWD',
    state: 'APPROVED',
    disposition: 'payable',
    eventCount: 1,
    net: '10.000',
    carryIn: '0.000',
    due: '10.000',
  }
}

/** One employee of the company. */
function staffItem(index: number) {
  return {
    id: 'employee-' + index,
    name: 'Stylist ' + String(index).padStart(3, '0'),
    active: true,
    currencies: ['KWD'],
  }
}

/** The answer of the API. */
function json(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response
}

/**
 * Lets every pending answer of the API arrive.
 *
 * The screen answers with a promise, and a promise is not a clock: the suite
 * waits for the answers it asked for instead of waiting for a duration that
 * happens to be long enough on a free machine.
 */
async function drainAnswers(rounds = 10): Promise<void> {
  await act(async () => {
    for (let round = 0; round < rounds; round += 1) {
      await Promise.resolve()
    }
  })
}

/**
 * Lets the debounce of the search of the picker elapse, and then lets the
 * answers of the request it triggers arrive.
 */
async function elapseSearchDebounce(): Promise<void> {
  await act(async () => {
    jest.advanceTimersByTime(STAFF_SEARCH_DELAY)
  })
  await drainAnswers()
}

/** The control of the pager that moves the screen to a numbered page. */
function pageControl(page: number): HTMLElement {
  const numbered = screen.getAllByRole('button').find((button) => {
    const text = button.textContent?.trim() ?? ''
    return text === String(page)
  })
  if (!numbered) {
    throw new Error('the pager of the screen offers no control for the page ' + page)
  }
  return numbered
}

/** The select of the filters that offers the given value. */
function selectWithValue(value: string): HTMLSelectElement {
  const selects = screen.getAllByRole('combobox') as HTMLSelectElement[]
  const found = selects.find((select) =>
    Array.from(select.options).some((option) => option.value === value),
  )
  if (!found) {
    throw new Error('the screen offers no filter with the value ' + value)
  }
  return found
}

/** The search of the employee picker, named by the catalog of the station. */
function staffSearch(): HTMLElement {
  const box = screen.queryByRole('searchbox', {
    name: message('salonStatements.filters.staffSearch'),
  })
  if (!box) {
    throw new Error('the screen offers no search for the employee picker')
  }
  return box
}

describe('station 4.6: the history of the statements is paginated', () => {
  const originalFetch = global.fetch
  const listCalls: URLSearchParams[] = []

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
    global.fetch = originalFetch
    listCalls.length = 0
  })

  /** The API of the screen: the list of the statements and the staff. */
  function mockApi(): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')

      if (parsed.pathname === '/api/salon-statements/staff') {
        const search = parsed.searchParams.get('search') ?? ''
        const all = Array.from({ length: STAFF }, (_, index) => staffItem(index + 1))
        const items = search
          ? all.filter((person) => person.name.toLowerCase().includes(search.toLowerCase()))
          : all.slice(0, 100)
        return json({ items, page: 1, pageSize: 100, total: items.length })
      }

      if (parsed.pathname === '/api/salon-statements') {
        listCalls.push(parsed.searchParams)
        const page = Number(parsed.searchParams.get('page') ?? '1')
        const pageSize = Number(parsed.searchParams.get('pageSize') ?? '25')
        const all = Array.from({ length: STATEMENTS }, (_, index) => statementItem(index + 1))
        const first = (page - 1) * pageSize
        return json({
          items: all.slice(first, first + pageSize),
          page,
          pageSize,
          total: all.length,
        })
      }

      return json({})
    }) as unknown as typeof fetch
  }

  it('asks for the second page of the statements and shows it', async () => {
    mockApi()
    renderWithIntl(<SalonStatementsScreen />)

    // The first page of the history is the page the API answered.
    await drainAnswers()
    expect(screen.getByText('PAY-000001')).toBeInTheDocument()

    // The statements beyond the first page are reachable: the pager of the
    // screen asks for them.
    fireEvent.click(pageControl(2))
    await drainAnswers()

    expect(listCalls.some((params) => params.get('page') === '2')).toBe(true)
    expect(screen.getByText('PAY-000026')).toBeInTheDocument()
    expect(screen.queryByText('PAY-000001')).toBeNull()
  })

  it('returns to the first page when a filter changes', async () => {
    mockApi()
    renderWithIntl(<SalonStatementsScreen />)

    await drainAnswers()
    expect(screen.getByText('PAY-000001')).toBeInTheDocument()

    // The reader moves to the second page of the history.
    fireEvent.click(pageControl(2))
    await drainAnswers()
    expect(listCalls.some((params) => params.get('page') === '2')).toBe(true)

    // A change of a filter returns the reader to the first page: the page he
    // was on belonged to the previous filters.
    fireEvent.change(selectWithValue('APPROVED'), { target: { value: 'APPROVED' } })
    await drainAnswers()

    expect(
      listCalls.some(
        (params) => params.get('status') === 'APPROVED' && params.get('page') === '1',
      ),
    ).toBe(true)
  })
})

describe('station 4.6: the employee picker reaches every employee of the company', () => {
  const originalFetch = global.fetch
  const staffCalls: URLSearchParams[] = []

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
    global.fetch = originalFetch
    staffCalls.length = 0
  })

  /** The API of the screen: the staff of the company and the statements. */
  function mockApi(): void {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')

      if (parsed.pathname === '/api/salon-statements/staff') {
        staffCalls.push(parsed.searchParams)
        const search = parsed.searchParams.get('search') ?? ''
        const all = Array.from({ length: STAFF }, (_, index) => staffItem(index + 1))
        const items = search
          ? all.filter((person) => person.name.toLowerCase().includes(search.toLowerCase()))
          : all.slice(0, 100)
        return json({ items, page: 1, pageSize: 100, total: items.length })
      }

      if (parsed.pathname === '/api/salon-statements') {
        return json({ items: [], page: 1, pageSize: 25, total: 0 })
      }

      return json({})
    }) as unknown as typeof fetch
  }

  it('finds the employee 101 through the search of the picker', async () => {
    mockApi()
    renderWithIntl(<SalonStatementsScreen />)

    // The picker is asked for the first hundred employees of the company.
    await drainAnswers()
    expect(staffCalls.length).toBeGreaterThan(0)

    // The reader searches for an employee that is not among the first
    // hundred: the search is asked of the server.
    fireEvent.change(staffSearch(), { target: { value: 'Stylist 101' } })
    await elapseSearchDebounce()

    expect(staffCalls.some((params) => (params.get('search') ?? '') === 'Stylist 101')).toBe(true)

    // The employee is offered, and it can be chosen.
    const option = screen.getByRole('option', { name: /Stylist 101/ })
    expect(option).toBeInTheDocument()
    expect((option as HTMLOptionElement).value).toBe('employee-101')
  })

  it('ignores a late answer of a search', async () => {
    // The answer of the first search is held back; the answer of the second
    // one arrives at once.
    let releaseFirst: () => void = () => {}
    const firstAnswer = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let deliveredFirst: () => void = () => {}
    const firstDelivered = new Promise<void>((resolve) => {
      deliveredFirst = resolve
    })

    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      const parsed = new URL(url, 'http://localhost')

      if (parsed.pathname === '/api/salon-statements/staff') {
        staffCalls.push(parsed.searchParams)
        const search = parsed.searchParams.get('search') ?? ''
        const all = Array.from({ length: STAFF }, (_, index) => staffItem(index + 1))
        const items = search
          ? all.filter((person) => person.name.toLowerCase().includes(search.toLowerCase()))
          : all.slice(0, 100)

        if (search === 'Stylist 101') {
          await firstAnswer
          deliveredFirst()
        }

        return json({ items, page: 1, pageSize: 100, total: items.length })
      }

      if (parsed.pathname === '/api/salon-statements') {
        return json({ items: [], page: 1, pageSize: 25, total: 0 })
      }

      return json({})
    }) as unknown as typeof fetch

    renderWithIntl(<SalonStatementsScreen />)
    await drainAnswers()
    expect(staffCalls.length).toBeGreaterThan(0)

    // The reader searches for the employee 101, and the answer is on its
    // way; then it searches for the employee 102, whose answer arrives at
    // once. Neither of them is among the first hundred of the picker.
    fireEvent.change(staffSearch(), { target: { value: 'Stylist 101' } })
    await elapseSearchDebounce()
    expect(staffCalls.some((params) => params.get('search') === 'Stylist 101')).toBe(true)

    fireEvent.change(staffSearch(), { target: { value: 'Stylist 102' } })
    await elapseSearchDebounce()
    expect(screen.getByRole('option', { name: /Stylist 102/ })).toBeInTheDocument()

    // The held answer of the first search arrives last: it changes nothing.
    releaseFirst()
    await firstDelivered
    await drainAnswers()

    expect(screen.getByRole('option', { name: /Stylist 102/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Stylist 101/ })).toBeNull()
  })
})
