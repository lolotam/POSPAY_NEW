import { act, fireEvent, screen } from '@testing-library/react'
import type { WorkspaceConfig } from '@/lib/workspace/types'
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

const config: WorkspaceConfig = {
  key: 'dashboard',
  title: 'Dashboard',
  description: '',
  icon: 'LayoutDashboard',
  colorScheme: 'blue',
  blocks: [
    {
      id: 'dashboard-chart',
      type: 'chart',
      data: { chartKey: 'sales_last_7_days', chartType: 'bar', title: 'Sales trend' },
    },
    {
      id: 'dashboard-count',
      type: 'number_card',
      data: {
        metricKey: 'today_sales_count', label: 'Sales count', color: 'blue',
        href: '/sales', icon: 'ShoppingCart',
      },
    },
    {
      id: 'dashboard-list',
      type: 'quick_list',
      data: { listKey: 'recent_sales', title: 'Latest sales', href: '/sales' },
    },
  ],
}

const widgetKeys = ['chart-data', 'number-card', 'quick-list'] as const

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((fulfill, fail) => {
    resolve = fulfill
    reject = fail
  })
  return { promise, resolve, reject }
}

type WidgetRead = ReturnType<typeof deferred<Response>> & { signal?: AbortSignal | null }

function jsonResponse(body: unknown, status = 200) {
  return { ok: status === 200, status, json: async () => body } as Response
}

async function startDashboard(locale: 'en' | 'ar' = 'en') {
  const reads: WidgetReads = {
    'chart-data': [], 'number-card': [], 'quick-list': [],
  }

  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin)
    if (url.pathname === '/api/workspace/dashboard') {
      return Promise.resolve(jsonResponse({ config }))
    }
    const widget = widgetKeys.find((key) => url.pathname === '/api/workspace/' + key)
    if (!widget) throw new Error('Unexpected dashboard request: ' + url.pathname)
    const read = { ...deferred<Response>(), signal: init?.signal }
    reads[widget].push(read)
    return read.promise
  })

  const view = renderWithIntl(
    <div dir={locale === 'ar' ? 'rtl' : 'ltr'}><WorkspaceRenderer workspaceKey="dashboard" /></div>,
    { locale },
  )
  await act(async () => {})
  for (const widget of widgetKeys) {
    expect(reads[widget]).toHaveLength(1)
  }
  return { reads, ...view }
}

type WidgetKey = (typeof widgetKeys)[number]
type WidgetReads = Record<WidgetKey, WidgetRead[]>

const older = { chart: 'Old trend', count: 31, invoice: 'OLD-INVOICE' }
const newer = { chart: 'New trend', count: 73, invoice: 'NEW-INVOICE' }

function widgetPayload(widget: WidgetKey, snapshot: typeof older) {
  switch (widget) {
    case 'chart-data':
      return { labels: [snapshot.chart], datasets: [{ label: 'Sales', data: [5] }] }
    case 'number-card':
      return { today_sales_count: { value: snapshot.count } }
    case 'quick-list':
      return {
        rows: [{ id: 'sale-1', invoiceNo: snapshot.invoice }],
        columns: [{ key: 'invoiceNo', label: 'Invoice', type: 'text' }],
        totalCount: 1,
      }
  }
}

function visibleWidgets(snapshot: typeof older) {
  const markers: Record<WidgetKey, string> = {
    'chart-data': snapshot.chart,
    'number-card': String(snapshot.count),
    'quick-list': snapshot.invoice,
  }
  return widgetKeys.filter((widget) => screen.queryByText(markers[widget]))
}

async function bufferFirstResponses(reads: WidgetReads) {
  const bodies = widgetKeys.map((widget) => {
    const body = deferred<unknown>()
    return { widget, body, json: jest.fn(() => body.promise) }
  })
  await act(async () => {
    for (const { widget, json } of bodies) {
      reads[widget][0].resolve({ ...jsonResponse(null), json })
    }
  })
  for (const { json } of bodies) {
    expect(json).toHaveBeenCalledTimes(1)
  }

  return async () => {
    await act(async () => {
      for (const { widget, body } of bodies) body.resolve(widgetPayload(widget, older))
    })
  }
}

async function answerReplacementReads(reads: WidgetReads) {
  expect(widgetKeys.filter((widget) => reads[widget].length > 1)).toEqual(widgetKeys)
  await act(async () => {
    for (const widget of widgetKeys) {
      for (const replacement of reads[widget].slice(1)) {
        replacement.resolve(jsonResponse(widgetPayload(widget, newer)))
      }
    }
  })
}

async function dispatchPageTransition(type: 'pagehide' | 'pageshow', persisted: boolean) {
  await act(async () => {
    window.dispatchEvent(new PageTransitionEvent(type, { persisted }))
  })
}

describe('dashboard widget read lifecycle', () => {
  const originalFetch = global.fetch
  let consoleError: jest.SpyInstance

  beforeEach(() => {
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    global.fetch = originalFetch
    consoleError.mockRestore()
  })

  it.each(['en', 'ar'] as const)('stays silent after pagehide before unmount (%s)', async (locale) => {
    const { reads } = await startDashboard(locale)
    await act(async () => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
      // Chromium can reject the still-pending GET with TypeError during reload.
      for (const widget of widgetKeys) {
        reads[widget][0].reject(new TypeError('Failed to fetch'))
      }
    })

    expect(screen.getByRole('heading', { name: 'Latest sales' })).toBeInTheDocument()
    expect(consoleError.mock.calls).toEqual([])
  })

  it('keeps the manual refresh results when all three superseded bodies answer late', async () => {
    const { reads } = await startDashboard()
    const releaseOldBodies = await bufferFirstResponses(reads)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await act(async () => {})
    await answerReplacementReads(reads)
    expect(visibleWidgets(newer)).toEqual(widgetKeys)

    await releaseOldBodies()
    expect({ stale: visibleWidgets(older), current: visibleWidgets(newer) }).toEqual({
      stale: [],
      current: widgetKeys,
    })
    expect(consoleError.mock.calls).toEqual([])
  })

  it('discards reads from before pagehide and resumes the still-mounted dashboard on persisted pageshow', async () => {
    const { reads } = await startDashboard()
    const releaseOldBodies = await bufferFirstResponses(reads)

    await dispatchPageTransition('pagehide', true)
    await releaseOldBodies()
    const visibleWhileAway = visibleWidgets(older)

    await dispatchPageTransition('pageshow', true)
    const resumed = widgetKeys.filter((widget) => reads[widget].length > 1)
    expect({ visibleWhileAway, resumed }).toEqual({ visibleWhileAway: [], resumed: widgetKeys })

    await answerReplacementReads(reads)
    expect(visibleWidgets(newer)).toEqual(widgetKeys)
    expect(visibleWidgets(older)).toEqual([])
    expect(consoleError.mock.calls).toEqual([])
  })

  it('cancels outstanding widget reads on unmount and stays silent on their late rejections', async () => {
    const { reads, unmount } = await startDashboard()
    unmount()
    await act(async () => {
      for (const widget of widgetKeys) {
        reads[widget][0].reject(new TypeError('Failed to fetch'))
      }
    })

    expect(consoleError.mock.calls).toEqual([])
    expect(widgetKeys.filter((widget) => reads[widget][0].signal?.aborted)).toEqual(widgetKeys)
  })

  it.each(['transport', 'HTTP 503'] as const)('reports genuine %s failures while the dashboard is active', async (failure) => {
    const { reads } = await startDashboard()
    await act(async () => {
      for (const widget of widgetKeys) {
        if (failure === 'transport') {
          reads[widget][0].reject(new TypeError('Failed to fetch'))
        } else {
          reads[widget][0].resolve(jsonResponse(null, 503))
        }
      }
    })

    const diagnostics = consoleError.mock.calls.map((args: unknown[]) => args.map(String).join(' '))
    expect(diagnostics).toHaveLength(3)
    const detail = failure === 'transport' ? /TypeError: Failed to fetch/ : /503/
    expect(diagnostics).toEqual([expect.stringMatching(detail), expect.stringMatching(detail), expect.stringMatching(detail)])
  })
})
