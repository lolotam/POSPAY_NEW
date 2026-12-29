import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { getDefaultWorkspace } from '@/lib/workspace/defaults'
import { renderWithIntl } from '@/test-utils/intl'
import { WorkspaceRenderer } from '../WorkspaceRenderer'

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'demo-salon' }) }))
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { businessType: 'salon' } } }),
}))
jest.mock('@/hooks', () => ({
  useRealtimeData: jest.fn(),
  useModuleAccess: () => ({ isModuleEnabled: () => true }),
}))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' } }) }))

const paths = {
  config: '/api/workspace/dashboard',
  metrics: '/api/workspace/number-card',
  chart: '/api/workspace/chart-data',
  list: '/api/workspace/quick-list',
}

async function startDashboard() {
  const defaults = getDefaultWorkspace('dashboard', 'salon')
  if (!defaults) throw new Error('Missing salon dashboard defaults')
  const config = { ...defaults, blocks: defaults.blocks.filter(({ id }) => ['nc1', 'ch1', 'ql1'].includes(id)) }
  const responses = {
    [paths.config]: { config },
    [paths.metrics]: { today_sales_count: { value: 7 } },
    [paths.chart]: { labels: ['Today'], datasets: [{ label: 'Sales', data: [3] }] },
    [paths.list]: { rows: [], columns: [], totalCount: 0 },
  }
  let pending: Promise<void> | null = null
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), window.location.origin)
    if (!Object.hasOwn(responses, pathname)) throw new Error('Unexpected dashboard GET: ' + pathname)
    await pending
    return { ok: true, status: 200, json: async () => responses[pathname] } as Response
  })
  global.fetch = fetchMock

  renderWithIntl(<WorkspaceRenderer workspaceKey="dashboard" />)
  await act(async () => {})
  const user = userEvent.setup()
  const refresh = screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh' })
  expect(fetchMock).toHaveBeenCalledTimes(4)

  function holdReads() {
    let release!: () => void
    pending = new Promise<void>((resolve) => { release = resolve })
    return async () => {
      pending = null
      await act(async () => { release() })
    }
  }

  return { user, refresh, fetchMock, holdReads }
}

function expectRequestBatches(fetchMock: jest.Mock<Promise<Response>, [RequestInfo | URL]>, count: number) {
  const actual = fetchMock.mock.calls.map(([input]) => new URL(String(input), window.location.origin).pathname)
  const expected = Array.from({ length: count }, () => Object.values(paths)).flat()
  expect(actual.sort()).toEqual(expected.sort())
}

describe('dashboard Refresh keyboard focus', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('keeps the keyboard-focused Refresh control focusable while its reads are pending', async () => {
    const { user, refresh, fetchMock, holdReads } = await startDashboard()
    await user.tab()
    expect(refresh).toHaveFocus()
    const release = holdReads()
    try {
      await user.keyboard('{Enter}')
      expect(fetchMock).toHaveBeenCalledTimes(8)

      // jsdom leaves activeElement on a newly disabled button. Check native
      // focus eligibility as well, since Chromium can drop that focus.
      expect(refresh).toBeEnabled()
      expect(refresh).toHaveFocus()
    } finally {
      await release()
    }
    expect(refresh).toHaveFocus()
  })

  it('exposes pending unavailability and ignores a second Enter on the same control', async () => {
    const { user, refresh, fetchMock, holdReads } = await startDashboard()
    await user.tab()
    expect(refresh).toHaveFocus()

    const isUnavailable = () => refresh.disabled || refresh.getAttribute('aria-disabled') === 'true'
    expect(isUnavailable()).toBe(false)
    const release = holdReads()
    try {
      await user.keyboard('{Enter}')
      expect(isUnavailable()).toBe(true)
      expectRequestBatches(fetchMock, 2)

      // Native disabled suppresses delivery in user-event. For a focusable
      // pending control, verify that the extra Enter reaches Refresh itself.
      const nativeDisabled = refresh.disabled
      const repeatedKey = jest.fn()
      refresh.addEventListener('keydown', repeatedKey)
      expect(refresh).toHaveFocus()
      await user.keyboard('{Enter}')
      refresh.removeEventListener('keydown', repeatedKey)
      if (!nativeDisabled) {
        expect(repeatedKey).toHaveBeenCalledWith(expect.objectContaining({ key: 'Enter', target: refresh }))
      }
      expectRequestBatches(fetchMock, 2)
      expect(isUnavailable()).toBe(true)
    } finally {
      await release()
    }

    expectRequestBatches(fetchMock, 2)
    expect(isUnavailable()).toBe(false)
    expect(refresh).toHaveFocus()
    const releaseNext = holdReads()
    try {
      await user.keyboard('{Enter}')
      expectRequestBatches(fetchMock, 3)
    } finally {
      await releaseNext()
    }
    expectRequestBatches(fetchMock, 3)
    expect(isUnavailable()).toBe(false)
  })

  it('leaves focus on Customize when the user tabs away during Refresh', async () => {
    const { user, refresh, fetchMock, holdReads } = await startDashboard()
    const customize = screen.getByRole('button', { name: 'Customize' })
    await user.tab()
    expect(refresh).toHaveFocus()

    const release = holdReads()
    try {
      await user.keyboard('{Enter}')
      expectRequestBatches(fetchMock, 2)
      await user.tab()
      expect(customize).toHaveFocus()
    } finally {
      await release()
    }

    expect(customize).toHaveFocus()
    expectRequestBatches(fetchMock, 2)
    await user.tab({ shift: true })
    expect(refresh).toHaveFocus()
  })
})
