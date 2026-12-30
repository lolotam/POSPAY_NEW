import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { startTransition, useEffect, useLayoutEffect, useState } from 'react'
import { SalonStatementDetailScreen } from '@/components/commissions/SalonStatementDetailScreen'

const STATEMENT_UUID = '37a1d6b0-94c8-4efb-8abc-25bd7f09c1ad'
const OTHER_UUID = '37a1d6b0-94c8-4efb-8abc-25bd7f09c1ae'
const UPPERCASE_UUID = STATEMENT_UUID.toUpperCase()
let mockStatementId: string
let uuidDetailId: string

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'fixture-shop', id: mockStatementId }),
}))
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData(load: () => Promise<void>) {
      // Navigation reads are driven by the screen, not by a simulated realtime event.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => { void load() }, [])
    },
  }
})
jest.mock('@/hooks/useFormatting', () => ({ useFormatting: () => ({}) }))
jest.mock('@/components/commissions/StatementApproval', () => ({ StatementApproval: () => null }))
jest.mock('@/components/commissions/StatementEvidence', () => ({ StatementEvidence: () => null }))
jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))

type FixtureResponse = Pick<Response, 'ok' | 'status' | 'blob' | 'json'> & {
  headers: Pick<Headers, 'get'>
}

function response(overrides: Partial<FixtureResponse> = {}): FixtureResponse {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    blob: async () => { throw new Error('No fixture blob') },
    json: async () => { throw new Error('No fixture JSON') },
    ...overrides,
  }
}

function detail(id: string) {
  return response({
    json: async () => ({
      id,
      number: `statement-${id}`,
      employee: { id: 'fixture-employee', name: 'Fixture Employee' },
      status: 'DRAFT',
      month: '2026-11',
      edition: 1,
      currency: 'KWD',
      disposition: null,
      eventCount: 0,
      totals: {
        gross: '0.000', deductions: '0.000', net: '0.000', carryIn: '0.000', due: '0.000',
        payable: null, settled: null, difference: null,
      },
      events: { page: 1, pageSize: 25, total: 0, items: [] },
      carrySources: [],
      approvalEligible: false,
      approval: null,
      payment: null,
      reviewDigest: 'fixture-digest',
    }),
  })
}

function csv(name: string, blob: FixtureResponse['blob'] = async () => new Blob(['fixture\r\n'])) {
  return response({
    headers: { get: (key) => key.toLowerCase() === 'content-disposition' ? `attachment; filename="${name}"` : null },
    blob,
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => { resolve = settle })
  return { promise, resolve }
}

function stubProperty(target: object, key: PropertyKey, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(target, key)
  Object.defineProperty(target, key, { configurable: true, writable: true, value })
  return () => {
    if (previous) Object.defineProperty(target, key, previous)
    else Reflect.deleteProperty(target, key)
  }
}

const exportA = jest.fn<Promise<FixtureResponse>, []>()
const exportB = jest.fn<Promise<FixtureResponse>, []>()
const createUrl = jest.fn<string, Parameters<typeof URL.createObjectURL>>()
const revokeUrl = jest.fn<void, Parameters<typeof URL.revokeObjectURL>>()
let detailB: ReturnType<typeof deferred<FixtureResponse>>
let restore: Array<() => void>

beforeEach(() => {
  mockStatementId = 'A'
  uuidDetailId = STATEMENT_UUID
  detailB = deferred<FixtureResponse>()
  exportA.mockReset().mockResolvedValue(csv('A.csv'))
  exportB.mockReset().mockResolvedValue(csv('B.csv'))
  createUrl.mockReset().mockImplementation(() => `blob:fixture-${createUrl.mock.calls.length}`)
  revokeUrl.mockReset()

  const fetchFixture = async (input: Parameters<typeof fetch>[0]): Promise<FixtureResponse> => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url
    switch (path) {
      case '/api/salon-statements/A?page=1&pageSize=25': return detail('A')
      case '/api/salon-statements/B?page=1&pageSize=25': return detailB.promise
      case '/api/salon-statements/A/export': return exportA()
      case '/api/salon-statements/B/export': return exportB()
      case `/api/salon-statements/${UPPERCASE_UUID}?page=1&pageSize=25`:
      case `/api/salon-statements/${STATEMENT_UUID}?page=1&pageSize=25`: return detail(uuidDetailId)
      case `/api/salon-statements/${UPPERCASE_UUID}/export`:
      case `/api/salon-statements/${STATEMENT_UUID}/export`: return exportA()
      default: throw new Error(`Unexpected fixture request: ${path}`)
    }
  }
  restore = [
    stubProperty(globalThis, 'fetch', fetchFixture),
    stubProperty(URL, 'createObjectURL', createUrl),
    stubProperty(URL, 'revokeObjectURL', revokeUrl),
  ]
})

afterEach(() => {
  cleanup()
  restore.forEach((reset) => reset())
})

const exportButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'salonStatements.export.action' })
const saveControl = () => screen.queryByText('salonStatements.export.save')
const liveUrls = () => createUrl.mock.results.flatMap((result) =>
  result.type === 'return' && !revokeUrl.mock.calls.some(([url]) => url === result.value)
    ? [result.value]
    : [],
)

async function openStatement() {
  const view = render(<SalonStatementDetailScreen />, { reactStrictMode: true })
  await screen.findByText('statement-A')
  return view
}

async function navigateToB(view: Awaited<ReturnType<typeof openStatement>>) {
  mockStatementId = 'B'
  view.rerender(<SalonStatementDetailScreen />)
  expect(screen.getByText('salonStatements.loading')).toBeInTheDocument()
  const duringLoading = saveControl()?.getAttribute('href') ?? null
  await act(async () => { detailB.resolve(detail('B')) })
  expect(screen.getByText('statement-B')).toBeInTheDocument()
  return duringLoading
}

async function exportAFile() {
  fireEvent.click(exportButton())
  const save = await screen.findByText('salonStatements.export.save')
  expect(save).toHaveAttribute('download', 'A.csv')
  expect(save).toHaveAttribute('href', 'blob:fixture-1')
}

it('drops A’s ready file during navigation to B and revokes its URL exactly once', async () => {
  const view = await openStatement()
  await exportAFile()

  const duringLoading = await navigateToB(view)
  expect({
    duringLoading,
    afterLoading: saveControl()?.getAttribute('href') ?? null,
    filenameShown: screen.queryByText('A.csv') !== null,
    revoked: revokeUrl.mock.calls,
  }).toEqual({ duringLoading: null, afterLoading: null, filenameShown: false, revoked: [['blob:fixture-1']] })
})

it('discards A’s late blob without taking or releasing B’s download lock', async () => {
  const blobA = deferred<Blob>()
  const readBlob = jest.fn(() => blobA.promise)
  exportA.mockResolvedValueOnce(csv('A.csv', readBlob))
  const pendingB = deferred<FixtureResponse>()
  exportB.mockReturnValueOnce(pendingB.promise)

  const view = await openStatement()
  fireEvent.click(exportButton())
  await waitFor(() => expect(readBlob).toHaveBeenCalledTimes(1))
  await navigateToB(view)
  fireEvent.click(exportButton())

  await act(async () => { blobA.resolve(new Blob(['late fixture'])) })
  expect({
    requestsForB: exportB.mock.calls.length,
    bStillDownloading: exportButton().disabled,
    saveHref: saveControl()?.getAttribute('href') ?? null,
    filenameShown: screen.queryByText('A.csv') !== null,
    liveUrls: liveUrls(),
  }).toEqual({ requestsForB: 1, bStillDownloading: true, saveHref: null, filenameShown: false, liveUrls: [] })

  fireEvent.click(exportButton())
  expect(exportB).toHaveBeenCalledTimes(1)
  await act(async () => { pendingB.resolve(csv('B.csv')) })
  const save = screen.getByText('salonStatements.export.save')
  expect(save).toHaveAttribute('download', 'B.csv')
  expect(liveUrls()).toEqual([save.getAttribute('href')])
})

it('revokes a ready file exactly once when leaving detail', async () => {
  const view = await openStatement()
  await exportAFile()

  view.unmount()
  expect(revokeUrl.mock.calls).toEqual([['blob:fixture-1']])
})

it('does not leave an orphan URL when the export response arrives after unmount', async () => {
  const pending = deferred<FixtureResponse>()
  exportA.mockReturnValueOnce(pending.promise)
  const view = await openStatement()
  fireEvent.click(exportButton())
  expect(exportA).toHaveBeenCalledTimes(1)

  view.unmount()
  await act(async () => { pending.resolve(csv('A.csv')) })
  expect(liveUrls()).toEqual([])
})

it('hides the previous save control while replacing the file and revokes only the old URL', async () => {
  await openStatement()
  await exportAFile()

  const pending = deferred<FixtureResponse>()
  exportA.mockReturnValueOnce(pending.promise)
  fireEvent.click(exportButton())
  expect(screen.getByText('salonStatements.export.downloading')).toBeInTheDocument()
  expect(saveControl()).not.toBeInTheDocument()
  expect(screen.queryByText('A.csv')).not.toBeInTheDocument()

  await act(async () => { pending.resolve(csv('replacement.csv')) })
  const save = screen.getByText('salonStatements.export.save')
  expect(save).toHaveAttribute('download', 'replacement.csv')
  expect(save).toHaveAttribute('href', 'blob:fixture-2')
  expect(revokeUrl.mock.calls).toEqual([['blob:fixture-1']])
})

it('allows only one in-flight request for the same statement and can retry a failure', async () => {
  const pending = deferred<FixtureResponse>()
  exportA.mockReturnValueOnce(pending.promise)
  await openStatement()

  const button = exportButton()
  act(() => {
    fireEvent.click(button)
    fireEvent.click(button)
  })
  expect(button).toBeDisabled()
  expect(exportA).toHaveBeenCalledTimes(1)

  await act(async () => { pending.resolve(response({ ok: false, status: 503 })) })
  expect(screen.getByText('salonStatements.export.error')).toBeInTheDocument()
  expect(saveControl()).not.toBeInTheDocument()
  expect(createUrl).not.toHaveBeenCalled()
  expect(exportButton()).toBeEnabled()

  await exportAFile()
  expect(exportA).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('salonStatements.export.error')).not.toBeInTheDocument()
})

it('exports when the uppercase route and lowercase detail identify the same UUID', async () => {
  mockStatementId = UPPERCASE_UUID
  render(<SalonStatementDetailScreen />)
  await screen.findByText(`statement-${STATEMENT_UUID}`)

  const button = screen.queryByRole('button', { name: 'salonStatements.export.action' })
  expect(button).toBeEnabled()
  await exportAFile()
  expect(exportA).toHaveBeenCalledTimes(1)
})

it('offers no export when the returned detail identifies a different UUID', async () => {
  mockStatementId = UPPERCASE_UUID
  uuidDetailId = OTHER_UUID
  await act(async () => { render(<SalonStatementDetailScreen />) })

  expect(screen.queryByText('salonStatements.loading')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'salonStatements.export.action' })).not.toBeInTheDocument()
  expect(saveControl()).not.toBeInTheDocument()
})

it('does not allocate a URL for a blob released at the commit that removes detail', async () => {
  const blob = deferred<Blob>()
  const readBlob = jest.fn(() => blob.promise)
  exportA.mockResolvedValueOnce(csv('A.csv', readBlob))
  const destinationPassive = deferred<void>()
  let passiveRan = false
  let allocationsBeforePassive = 0
  let retiredAtRelease = false

  createUrl.mockImplementation(() => {
    if (!passiveRan) allocationsBeforePassive += 1
    return 'blob:fixture-1'
  })

  function Destination() {
    useLayoutEffect(() => {
      retiredAtRelease = !oldButton.isConnected
      blob.resolve(new Blob(['late fixture']))
    }, [])
    useEffect(() => {
      passiveRan = true
      destinationPassive.resolve()
    }, [])
    return <h1>Other page</h1>
  }

  function NavigationFixture() {
    const [showDetail, setShowDetail] = useState(true)
    if (!showDetail) return <Destination />
    return (
      <>
        <button type="button" onClick={() => startTransition(() => setShowDetail(false))}>Leave detail</button>
        <SalonStatementDetailScreen />
      </>
    )
  }

  render(<NavigationFixture />)
  await screen.findByText('statement-A')
  const oldButton = exportButton()
  fireEvent.click(oldButton)
  await waitFor(() => expect(readBlob).toHaveBeenCalledTimes(1))

  const leaveDetail = screen.getByRole('button', { name: 'Leave detail' })
  await waitFor(async () => {
    // An act-wrapped click could flush passive work before the blob continuation has a chance to run.
    leaveDetail.click()
    await destinationPassive.promise
  })
  expect(retiredAtRelease).toBe(true)
  expect(screen.getByRole('heading', { name: 'Other page' })).toBeInTheDocument()
  expect({ allocations: createUrl.mock.calls.length, allocationsBeforePassive }).toEqual({
    allocations: 0,
    allocationsBeforePassive: 0,
  })
})
