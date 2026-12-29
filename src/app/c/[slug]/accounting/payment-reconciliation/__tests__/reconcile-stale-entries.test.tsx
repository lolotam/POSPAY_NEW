import '@/test-utils/fetch-globals'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import PaymentReconciliationPage from '@/app/c/[slug]/accounting/payment-reconciliation/page'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { clearAsyncSelectCache } from '@/components/ui/async-creatable-select'
import { toast } from '@/components/ui/toast'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() },
}))

const company: CompanyContext = {
  tenantId: 'test-tenant',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const alpha = { id: 'supplier-a', name: 'Alpha Supplier', payment: 'PE-ALPHA', invoice: 'PI-ALPHA' }
const beta = { id: 'supplier-b', name: 'Beta Supplier', payment: 'PE-BETA', invoice: 'PI-BETA' }
const suppliers = [alpha, beta]
const endpoint = '/api/accounting/payment-reconciliation'
const postingDate = '2026-12-01'

type Supplier = typeof alpha
type User = ReturnType<typeof userEvent.setup>
type Allocation = {
  paymentEntryId: string
  referenceId: string
  referenceType: string
  allocatedAmount: number
}

beforeAll(() => {
  // The real party selector uses browser APIs absent in jsdom.
  Element.prototype.scrollIntoView ??= jest.fn()
  global.CSS = { ...global.CSS, supports: global.CSS?.supports ?? (() => false) }
  global.ResizeObserver ??= class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

beforeEach(() => {
  clearAsyncSelectCache()
  jest.clearAllMocks()
})

afterEach(() => {
  jest.restoreAllMocks()
})

type EntriesProblem = 'malformed entries JSON' | 'entries transport failure'
type ReplyProblem = 'malformed reply JSON' | 'JSON null reply'

function holdResponseBody(response: Response, hold?: () => Promise<void>) {
  if (!hold) return response
  const readText = response.text.bind(response)
  const readJson = response.json.bind(response)
  response.text = async () => {
    await hold()
    return readText()
  }
  response.json = async () => {
    await hold()
    return readJson()
  }
  return response
}

function setup(options: {
  entries?: (supplier: Supplier, readNumber: number) => Promise<void> | undefined
  entriesBody?: { readNumber: number; hold: () => Promise<void> }
  autoAllocation?: (supplier: Supplier, requestNumber: number) => Promise<void> | undefined
  firstAutoBody?: () => Promise<void>
  principal?: CompanyContext
  reconcileReply?: (postNumber: number) => Promise<void> | undefined
  firstReconcileBody?: () => Promise<void>
  openingAmounts?: { source: number; target: number }
  paymentLabel?: (supplier: Supplier) => string
  customer?: Supplier
} = {}) {
  // Model a server that records the allocation before replying and replays exact keys.
  const posts: { key: string; body: string; allocations: Allocation[] }[] = []
  const opening = options.openingAmounts ?? { source: 10, target: 12 }
  const parties = options.customer ? [...suppliers, options.customer] : suppliers
  const servedBalances: { source: string; target: string }[] = []
  const committed: Allocation[] = []
  const entriesReads: { supplier: string; status: number }[] = []
  const replies = new Map<string, string>()
  const autoRequests: string[] = []
  const faults = {
    entries: false,
    nextReply: false,
    nextProxyFailure: false,
    nextProxyLossAfterCommit: false,
    nextReconcileInterception: null as Response | null,
    nextPreReservationDenial: null as 401 | 403 | null,
    nextInvalidKeyHeader: false,
    nextInvalidProxyDenial: null as 403 | 422 | null,
    nextAuthoritativeConflict: false,
    externalAlphaAmount: 0,
    staleSnapshot: false,
    entriesProblem: null as EntriesProblem | null,
    replyProblem: null as ReplyProblem | null,
  }
  const committedFor = (supplier: Supplier) => committed
    .filter(({ paymentEntryId }) => paymentEntryId === supplier.payment)
    .reduce((total, { allocatedAmount }) => total + allocatedAmount, supplier === alpha ? faults.externalAlphaAmount : 0)

  jest.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input), 'https://reconciliation.example.test')
    if (url.pathname === endpoint + '/supplier-options') return Response.json(suppliers)
    if (url.pathname === '/api/customers' && options.customer) return Response.json([options.customer])

    if (url.pathname === endpoint) {
      const partyId = url.searchParams.get('partyId')
      const supplier = parties.find(({ id }) => id === partyId)
      if (!supplier) throw new Error('Unexpected entries request: ' + url)
      const problem = faults.entriesProblem
      const status = faults.entries ? 500 : problem === 'entries transport failure' ? 0 : 200
      entriesReads.push({ supplier: supplier.id, status })
      const readNumber = entriesReads.length
      const delay = options.entries?.(supplier, readNumber)
      if (delay) await delay
      if (problem === 'entries transport failure') throw new TypeError('Synthetic entries disconnect')
      if (problem === 'malformed entries JSON') return new Response('{"payments":')
      if (faults.entries) return Response.json({ error: 'Synthetic entries failure' }, { status: 500 })
      const allocated = faults.staleSnapshot ? 0 : committedFor(supplier)
      const source = (opening.source - allocated).toFixed(3)
      const target = opening.target - allocated
      servedBalances.push({ source, target: target.toFixed(3) })
      const holdBody = options.entriesBody?.readNumber === readNumber ? options.entriesBody.hold : undefined
      return holdResponseBody(Response.json({
        payments: [{
          id: supplier.payment, entryNumber: options.paymentLabel?.(supplier) ?? supplier.payment, sourceType: 'payment_entry',
          postingDate, paidAmount: opening.source.toFixed(3), unallocatedAmount: source, referenceNo: null,
        }],
        invoices: [{
          referenceId: supplier.invoice, referenceNumber: supplier.invoice,
          referenceType: supplier === options.customer ? 'sale' : 'purchase',
          postingDate, totalAmount: opening.target, outstandingAmount: target,
        }],
      }), holdBody)
    }

    if (url.pathname === endpoint + '/allocate' && init?.method === 'POST') {
      const { payments, invoices } = JSON.parse(String(init.body)) as {
        payments: { id: string }[]
        invoices: { referenceId: string }[]
      }
      const supplier = suppliers.find(({ payment }) => payment === payments[0]?.id)
      if (!supplier || invoices[0]?.referenceId !== supplier.invoice) {
        return Response.json({ error: 'Unexpected fixture allocation scope' }, { status: 400 })
      }
      autoRequests.push(supplier.id)
      const requestNumber = autoRequests.length
      const delay = options.autoAllocation?.(supplier, requestNumber)
      if (delay) await delay
      const response = Response.json({ allocations: [{
        paymentEntryId: supplier.payment, sourceJeItemId: null,
        referenceId: supplier.invoice, referenceNumber: supplier.invoice,
        referenceType: 'purchase', allocatedAmount: 4,
      }] })
      return holdResponseBody(response, requestNumber === 1 ? options.firstAutoBody : undefined)
    }

    if (url.pathname === endpoint + '/reconcile' && init?.method === 'POST') {
      const key = new Headers(init.headers).get('Idempotency-Key')
      if (!key) throw new Error('Expected a reconciliation key')
      const body = String(init.body)
      const { allocations } = JSON.parse(body) as { allocations: Allocation[] }
      posts.push({ key, body, allocations })
      const interception = faults.nextReconcileInterception
      if (interception) {
        faults.nextReconcileInterception = null
        return interception
      }
      const proxyDenial = faults.nextInvalidProxyDenial
      if (proxyDenial) {
        faults.nextInvalidProxyDenial = null
        if (proxyDenial === 403) {
          return new Response('<html><title>Gateway denied request</title></html>', { status: proxyDenial })
        }
        return Response.json({ error: ' ' }, { status: proxyDenial })
      }
      if (faults.nextInvalidKeyHeader) {
        faults.nextInvalidKeyHeader = false
        return Response.json({ error: 'Invalid Idempotency-Key header' }, { status: 400 })
      }
      const denial = faults.nextPreReservationDenial
      if (denial) {
        faults.nextPreReservationDenial = null
        return Response.json({ error: 'Synthetic permission denial before reservation' }, { status: denial })
      }
      if (faults.nextProxyFailure) {
        faults.nextProxyFailure = false
        return Response.json({ error: 'Synthetic proxy failure before upstream' }, { status: 502 })
      }
      if (faults.nextAuthoritativeConflict) {
        faults.nextAuthoritativeConflict = false
        return Response.json({ error: 'Idempotency-Key reused with a different request' }, { status: 422 })
      }
      const previous = replies.get(key)
      if (previous !== undefined && previous !== body) {
        return Response.json({ error: 'Key used for a different payload' }, { status: 422 })
      }
      if (previous === undefined) {
        const [allocation] = allocations
        const supplier = parties.find(({ payment }) => payment === allocation?.paymentEntryId)
        if (allocations.length !== 1 || !supplier || allocation.referenceId !== supplier.invoice ||
          allocation.allocatedAmount > opening.source - committedFor(supplier)) {
          return Response.json({ error: 'Invalid fixture allocation' }, { status: 400 })
        }
        replies.set(key, body)
        committed.push(allocation)
      }
      if (faults.nextProxyLossAfterCommit) {
        faults.nextProxyLossAfterCommit = false
        return Response.json({ error: 'Bad Gateway' }, { status: 502 })
      }
      const postNumber = posts.length
      const replyDelay = options.reconcileReply?.(postNumber)
      if (replyDelay) await replyDelay
      if (faults.nextReply) {
        faults.nextReply = false
        throw new TypeError('Synthetic disconnect after commit')
      }
      const problem = faults.replyProblem
      faults.replyProblem = null
      if (problem === 'malformed reply JSON') return new Response('{"reconciled":')
      if (problem === 'JSON null reply') return Response.json(null)
      const response = Response.json({ success: true, reconciled: 1 })
      return holdResponseBody(response, postNumber === 1 ? options.firstReconcileBody : undefined)
    }

    throw new Error('Unexpected fixture request: ' + url)
  })

  const user = userEvent.setup()
  const view = (principal: CompanyContext) => (
    <CompanyContextProvider value={principal}><PaymentReconciliationPage /></CompanyContextProvider>
  )
  const { rerender } = renderWithIntl(view(options.principal ?? company))
  return {
    user, posts, committed, entriesReads, servedBalances, autoRequests, faults,
    changePrincipal: (principal: CompanyContext) => rerender(view(principal)),
    expireReservation: (key: string) => replies.delete(key),
  }
}

async function chooseSupplier(user: User, supplier: Supplier) {
  await user.click(screen.getByRole('button', { name: 'Toggle options' }))
  await user.click(await screen.findByRole('option', { name: supplier.name }))
}

const getEntries = () => screen.getByRole('button', { name: 'Get Entries' })

function entryRow(column: 'Entry #' | 'Invoice #' | 'Payment Entry', entry: string) {
  const table = screen.queryAllByRole('table').find((candidate) =>
    within(candidate).queryByRole('columnheader', { name: column }),
  )
  return table ? within(table).queryByRole('row', { name: new RegExp(entry) }) : null
}

async function prepareAllocation(user: User, supplier: Supplier, amount: string) {
  const payment = entryRow('Entry #', supplier.payment)
  const invoice = entryRow('Invoice #', supplier.invoice)
  if (!payment || !invoice) return
  await user.click(payment)
  await user.click(invoice)
  const amountInput = screen.queryByRole('spinbutton')
  if (!amountInput || amountInput.matches(':disabled')) return
  await user.clear(amountInput)
  await user.type(amountInput, amount)
  const add = screen.queryByRole('button', { name: /^Add$/ })
  if (add?.matches(':enabled')) await user.click(add)
}

async function loadSupplier(user: User, supplier: Supplier) {
  await chooseSupplier(user, supplier)
  await user.click(getEntries())
  expect(await screen.findByText(supplier.payment)).toBeVisible()
  expect(screen.getByText(supplier.invoice)).toBeVisible()
}

const reconcile = () => screen.queryByRole('button', { name: /^Reconcile$/ })

async function reconcileFour(user: User, supplier: Supplier) {
  await prepareAllocation(user, supplier, '4')
  const action = reconcile()
  expect(action).toBeEnabled()
  await user.click(action!)
}

async function tryDuplicate(user: User, supplier: Supplier) {
  if (!reconcile()?.matches(':enabled')) await prepareAllocation(user, supplier, '4')
  const action = reconcile()
  // Blocking a stale action or allowing an exact-key retry are both safe.
  if (action?.matches(':enabled')) await user.click(action)
}

it('does not post the same four dinars again after a lost reply and a failed Get Entries', async () => {
  const { user, posts, committed, entriesReads, faults } = setup()
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  expect(posts).toHaveLength(1)
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

  faults.entries = true
  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 500 }])

  await tryDuplicate(user, alpha)
  expect({
    distinctKeys: new Set(posts.map(({ key }) => key)).size,
    committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
  }).toEqual({ distinctKeys: 1, committedAmounts: [4] })
})

async function startWithAlpha() {
  const session = setup()
  await session.user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(session.user, alpha)
  return session
}

it('does not allow a second four-dinar allocation when a confirmed POST is followed by a failed refresh', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.entries = true
  await reconcileFour(user, alpha)
  expect(toast.success).toHaveBeenCalledWith('1 allocation reconciled')
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 500 }])

  await tryDuplicate(user, alpha)
  expect({
    distinctKeys: new Set(posts.map(({ key }) => key)).size,
    committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
  }).toEqual({ distinctKeys: 1, committedAmounts: [4] })
})

it('reuses the exact key and payload when the same draft is retried before any refresh', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }])
  expect(posts).toHaveLength(1)

  const retry = reconcile()
  expect(retry).toBeEnabled()
  await user.click(retry!)
  expect(posts).toEqual([posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
})

it('allows a new allocation after a definitive exact-key replay and a refresh showing the committed balance', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  const retry = reconcile()
  expect(retry).toBeEnabled()
  await user.click(retry!)
  expect(posts).toEqual([posts[0], posts[0]])
  expect(toast.success).toHaveBeenCalledWith('1 allocation reconciled')
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
  expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('6.000')
  expect(entryRow('Invoice #', alpha.invoice)).toHaveTextContent('8.000')

  await prepareAllocation(user, alpha, '2')
  const action = reconcile()
  expect(action).toBeEnabled()
  await user.click(action!)
  expect(posts).toHaveLength(3)
  expect(posts[2].key).not.toBe(posts[0].key)
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4, 2])
})

it('does not submit a previous supplier draft after choosing another supplier', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  await chooseSupplier(user, beta)

  const oldAction = reconcile()
  if (oldAction?.matches(':enabled')) await user.click(oldAction)
  await user.click(getEntries())
  expect(await screen.findByText(beta.payment)).toBeVisible()
  expect(screen.getByText(beta.invoice)).toBeVisible()
  expect(screen.queryByText(alpha.payment)).not.toBeInTheDocument()
  expect(screen.queryByText(alpha.invoice)).not.toBeInTheDocument()
  expect(entriesReads).toContainEqual({ supplier: beta.id, status: 200 })

  await reconcileFour(user, beta)
  expect(committed.map((allocation) => allocation.paymentEntryId)).toEqual([alpha.payment, beta.payment])
  expect(posts.map(({ allocations }) => allocations.map(({ paymentEntryId }) => paymentEntryId)))
    .toEqual([[alpha.payment], [beta.payment]])
})

it('does not authorize another four-dinar allocation after a stale HTTP 200 snapshot following a lost reply', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  faults.staleSnapshot = true
  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])

  await tryDuplicate(user, alpha)
  expect({
    distinctKeys: new Set(posts.map(({ key }) => key)).size,
    committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
  }).toEqual({ distinctKeys: 1, committedAmounts: [4] })
})

function deferred() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  return { pending, release }
}

it('does not publish the prior supplier entries after selecting another supplier', async () => {
  const delayedAlpha = deferred()
  const { user, entriesReads } = setup({
    entries: (supplier) => supplier === alpha ? delayedAlpha.pending : undefined,
  })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await chooseSupplier(user, alpha)
  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }])
  await chooseSupplier(user, beta)

  const betaAlreadyRequested = getEntries().matches(':enabled')
  if (betaAlreadyRequested) {
    await user.click(getEntries())
    expect(await screen.findByText(beta.payment)).toBeVisible()
  }
  await act(async () => { delayedAlpha.release() })
  const previousEntries = [alpha.payment, alpha.invoice].filter((entry) => screen.queryByText(entry) !== null)

  if (!betaAlreadyRequested) await user.click(getEntries())
  expect(await screen.findByText(beta.payment)).toBeVisible()
  expect(screen.getByText(beta.invoice)).toBeVisible()
  expect(previousEntries).toEqual([])
})

it('ignores late auto-allocation suggestions from the previous supplier', async () => {
  const delayedAlpha = deferred()
  const { user, autoRequests, posts } = setup({
    autoAllocation: (supplier) => supplier === alpha ? delayedAlpha.pending : undefined,
  })
  const autoAllocate = () => screen.getByRole('button', { name: 'Auto Allocate (FIFO)' })

  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)
  await user.click(autoAllocate())
  expect(autoRequests).toEqual([alpha.id])

  await chooseSupplier(user, beta)
  await user.click(getEntries())
  expect(await screen.findByText(beta.payment)).toBeVisible()
  await act(async () => { delayedAlpha.release() })
  const oldSuggestions = screen.queryAllByRole('row', { name: new RegExp(alpha.invoice) }).map((row) => row.textContent)

  await user.click(autoAllocate())
  expect(autoRequests).toEqual([alpha.id, beta.id])
  const action = reconcile()
  expect(action).toBeEnabled()
  await user.click(action!)
  expect(posts).toHaveLength(1)
  expect(posts[0].allocations).toEqual([expect.objectContaining({
    paymentEntryId: beta.payment,
    referenceId: beta.invoice,
  })])
  expect(oldSuggestions).toHaveLength(0)
})

it.each([
  { problem: 'malformed entries JSON', status: 200 },
  { problem: 'entries transport failure', status: 0 },
] as const)('does not authorize a fresh key after $problem during reload', async ({ problem, status }) => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  faults.entriesProblem = problem
  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status }])

  await tryDuplicate(user, alpha)
  expect({
    distinctKeys: new Set(posts.map(({ key }) => key)).size,
    committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
  }).toEqual({ distinctKeys: 1, committedAmounts: [4] })
})

it.each(['malformed reply JSON', 'JSON null reply'] as const)(
  'retries the same key and payload after a committed POST returns %s',
  async (problem) => {
    const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

    faults.replyProblem = problem
    await reconcileFour(user, alpha)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }])
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    const retry = reconcile()
    expect(retry).toBeEnabled()
    await user.click(retry!)
    expect({
      sent: posts,
      committed: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({ sent: [posts[0], posts[0]], committed: [4] })
  },
)

it.each([
  ...[422, 409, 400].map((status) => ({
    scenario: `generic JSON ${status}`,
    status,
    responseBody: { error: 'Request could not be processed' },
  })),
  {
    scenario: 'idempotency scope-unknown 409',
    status: 409,
    responseBody: {
      error: 'This idempotency key carries no branch, so it cannot be replayed by a scoped user.',
      reason: 'IDEMPOTENCY_SCOPE_UNKNOWN',
    },
  },
])(
  'keeps exact replay after a hidden committed write and a $scenario retry response',
  async ({ status, responseBody }) => {
    const { user, posts, committed, servedBalances, faults } = await startWithAlpha()
    expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('10.000')
    expect(entryRow('Invoice #', alpha.invoice)).toHaveTextContent('12.000')
    await prepareAllocation(user, alpha, '4')
    expect(reconcile()).toBeEnabled()

    faults.nextProxyLossAfterCommit = true
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith('Bad Gateway')
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    faults.nextReconcileInterception = Response.json(responseBody, { status })
    expect(reconcile()).toBeEnabled()
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith(responseBody.error)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    expect(getEntries()).toBeEnabled()
    await clickAndSettle(getEntries())
    expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
    const editableRowsAfterReload = Boolean(entryRow('Entry #', alpha.payment) || entryRow('Invoice #', alpha.invoice))
    await tryDuplicate(user, alpha)
    expect({
      editableRowsAfterReload,
      transmissions: posts.map(({ key, body }) => ({
        sameKey: key === posts[0].key,
        sameBody: body === posts[0].body,
      })),
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({
      editableRowsAfterReload: false,
      transmissions: [
        { sameKey: true, sameBody: true },
        { sameKey: true, sameBody: true },
        { sameKey: true, sameBody: true },
      ],
      committedAmounts: [4],
    })
  },
)

it.each(['lost reply', 'confirmed reply'] as const)(
  'does not create a new key when switching away and back during a pending reconciliation (%s)',
  async (outcome) => {
    const originalReply = deferred()
    const { user, posts, committed, entriesReads, faults } = setup({
      reconcileReply: (postNumber) => {
        if (postNumber !== 1) return
        return originalReply.pending.then(() => {
          if (outcome === 'lost reply') throw new TypeError('Synthetic delayed disconnect after commit')
        })
      },
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    await reconcileFour(user, alpha)
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(toast.success).not.toHaveBeenCalledWith('1 allocation reconciled')

    await chooseSupplier(user, beta)
    await chooseSupplier(user, alpha)
    faults.staleSnapshot = true
    if (getEntries().matches(':enabled')) {
      await user.click(getEntries())
      expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
    }
    await tryDuplicate(user, alpha)
    const beforeOldReply = {
      distinctKeys: new Set(posts.map(({ key }) => key)).size,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }

    await act(async () => { originalReply.release() })
    await tryDuplicate(user, alpha)
    const afterOldReply = {
      distinctKeys: new Set(posts.map(({ key }) => key)).size,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }

    const singleAllocation = { distinctKeys: 1, committedAmounts: [4] }
    expect({ beforeOldReply, afterOldReply }).toEqual({
      beforeOldReply: singleAllocation,
      afterOldReply: singleAllocation,
    })
  },
)

it('keeps the same-party retry on its original key after a pending POST disconnects', async () => {
  const delayedReply = deferred()
  const { user, posts, committed, entriesReads } = setup({
    reconcileReply: (postNumber) => postNumber === 1 ? delayedReply.pending.then(() => {
      throw new TypeError('Synthetic delayed disconnect while staying with Alpha')
    }) : undefined,
  })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)
  await reconcileFour(user, alpha)
  expect(posts).toHaveLength(1)
  expect(reconcile()).toBeDisabled()
  expect(getEntries()).toBeDisabled()
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }])

  await act(async () => { delayedReply.release() })
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  const retry = reconcile()
  expect(retry).toBeEnabled()
  await user.click(retry!)
  expect(posts).toEqual([posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
})

it('requires a human replay of the exact request when another actor consumes the same balances', async () => {
  const { user, posts, committed, servedBalances, faults } = setup({ openingAmounts: { source: 12, target: 14 } })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)
  expect(servedBalances).toEqual([{ source: '12.000', target: '14.000' }])

  faults.nextProxyFailure = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Synthetic proxy failure before upstream')
  expect(posts).toHaveLength(1)
  expect(committed).toEqual([])

  // Another cashier consumes four dinars independently. The matching balances
  // cannot tell us which request was applied.
  faults.externalAlphaAmount = 4
  await user.click(getEntries())
  expect(servedBalances).toEqual([
    { source: '12.000', target: '14.000' },
    { source: '8.000', target: '10.000' },
  ])
  expect(posts).toHaveLength(1)

  await tryDuplicate(user, alpha)
  expect(posts).toEqual([posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
})

it.each(['fetch', 'response body'] as const)(
  'recovers from an indefinitely suspended reconciliation %s without changing the request',
  async (stage) => {
    const suspended = new Promise<void>(() => {})
    const bodyRead = jest.fn(() => suspended)
    const { user, posts, committed } = setup({
      reconcileReply: (postNumber) => postNumber === 1 && stage === 'fetch' ? suspended : undefined,
      firstReconcileBody: stage === 'response body' ? bodyRead : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    await prepareAllocation(user, alpha, '4')

    jest.useFakeTimers({ doNotFake: ['performance'] })
    try {
      const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const submit = reconcile()
      expect(submit).toBeEnabled()
      await clockUser.click(submit!)
      expect(posts).toHaveLength(1)
      expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
      if (stage === 'response body') expect(bodyRead).toHaveBeenCalledTimes(1)

      // Give the screen two virtual minutes to recover without settling the original promise.
      await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
      expect(posts).toHaveLength(1)
      const retry = reconcile()
      expect(retry).toBeEnabled()
      await clockUser.click(retry!)
      expect(posts).toEqual([posts[0], posts[0]])
      expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    } finally {
      jest.useRealTimers()
    }
  },
)

it.each(['before submission', 'while the POST is pending'] as const)(
  'ignores a same-party Auto Allocate response after a manual edit %s',
  async (stage) => {
    const autoResponse = deferred()
    const postResponse = deferred()
    const { user, autoRequests, posts, committed } = setup({
      autoAllocation: () => autoResponse.pending,
      reconcileReply: stage === 'while the POST is pending' ? () => postResponse.pending : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    await user.click(screen.getByRole('button', { name: 'Auto Allocate (FIFO)' }))
    expect(autoRequests).toEqual([alpha.id])

    await prepareAllocation(user, alpha, '2')
    expect(entryRow('Payment Entry', alpha.payment)).toHaveTextContent('2.000')
    const submit = reconcile()
    expect(submit).toBeEnabled()
    if (stage === 'while the POST is pending') await user.click(submit!)

    await act(async () => { autoResponse.release() })
    const allocationRow = entryRow('Payment Entry', alpha.payment)
    expect(allocationRow).toHaveTextContent('2.000')
    expect(allocationRow).not.toHaveTextContent('4.000')
    expect(toast.success).not.toHaveBeenCalledWith('1 allocation proposed')

    if (stage === 'while the POST is pending') {
      expect(reconcile()).toBeDisabled()
      await act(async () => { postResponse.release() })
    } else {
      await user.click(reconcile()!)
    }
    expect(posts).toHaveLength(1)
    expect(posts[0].allocations).toEqual([expect.objectContaining({ allocatedAmount: 2 })])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([2])
  },
)

it('keeps the original payment entry label in the pending and frozen summary after clearing the entry rows', async () => {
  const reply = deferred()
  const refresh = deferred()
  let holdRefresh = false
  const paymentLabel = 'Supplier receipt 0042'
  const visibleAlpha = { ...alpha, payment: paymentLabel }
  const { user, posts, entriesReads } = setup({
    paymentLabel: (supplier) => supplier === alpha ? paymentLabel : supplier.payment,
    entries: () => holdRefresh ? refresh.pending : undefined,
    reconcileReply: (postNumber) => postNumber === 1 ? reply.pending.then(() => {
      throw new TypeError('Synthetic lost reply for frozen payment label')
    }) : undefined,
  })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, visibleAlpha)
  await reconcileFour(user, visibleAlpha)
  expect(posts[0].allocations).toEqual([expect.objectContaining({ paymentEntryId: alpha.payment })])
  expect(entryRow('Entry #', paymentLabel)).not.toBeInTheDocument()
  expect(entryRow('Payment Entry', paymentLabel)).toBeVisible()
  expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()

  await act(async () => { reply.release() })
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  expect(entryRow('Payment Entry', paymentLabel)).toBeVisible()
  holdRefresh = true
  await user.click(getEntries())
  expect(getEntries()).toBeDisabled()
  await act(async () => { refresh.release() })
  expect(getEntries()).toBeEnabled()
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
  expect(entryRow('Entry #', paymentLabel)).not.toBeInTheDocument()
  expect(entryRow('Payment Entry', paymentLabel)).toBeVisible()
  expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()
  expect(posts).toHaveLength(1)
})

it('ignores a timed-out success reply while its same-key retry is pending', async () => {
  const oldReply = deferred()
  const retryReply = deferred()
  const { user, posts, committed, entriesReads } = setup({
    reconcileReply: (postNumber) => postNumber === 1 ? oldReply.pending : retryReply.pending,
  })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)
  await prepareAllocation(user, alpha, '4')

  jest.useFakeTimers({ doNotFake: ['performance'] })
  try {
    const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await clockUser.click(reconcile()!)
    expect(posts).toHaveLength(1)
    await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
    expect(reconcile()).toBeEnabled()

    await clockUser.click(reconcile()!)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(reconcile()).toBeDisabled()
    await act(async () => { oldReply.release() })
    expect(reconcile()).toBeDisabled()
    expect(toast.success).not.toHaveBeenCalledWith('1 allocation reconciled')
    expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }])

    await act(async () => { retryReply.release() })
    expect(toast.success).toHaveBeenCalledWith('1 allocation reconciled')
    expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('6.000')
  } finally {
    jest.useRealTimers()
  }
})

it.each([403, 401] as const)(
  'replays the original request after a transient pre-reservation %i on retry',
  async (status) => {
    const { user, posts, committed, faults } = await startWithAlpha()
    faults.nextReply = true
    await reconcileFour(user, alpha)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    faults.nextPreReservationDenial = status
    const deniedRetry = reconcile()
    expect(deniedRetry).toBeEnabled()
    await user.click(deniedRetry!)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(toast.success).not.toHaveBeenCalledWith('1 allocation reconciled')
    expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
    expect(entryRow('Invoice #', alpha.invoice)).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()

    // The next request can reach the original reservation once access is restored.
    await user.click(getEntries())
    expect(posts).toHaveLength(2)
    await tryDuplicate(user, alpha)
    expect({
      transmissions: posts,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({ transmissions: [posts[0], posts[0], posts[0]], committedAmounts: [4] })
  },
)

it('abandons a definitively conflicting key and requires a successful entries reload before a fresh draft', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()
  faults.nextAuthoritativeConflict = true
  await reconcileFour(user, alpha)

  expect(await screen.findByRole('alert')).toHaveTextContent('Reload the entries and try again')
  expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
  expect(entryRow('Invoice #', alpha.invoice)).not.toBeInTheDocument()
  expect(reconcile()?.matches(':enabled') ?? false).toBe(false)
  expect(posts).toHaveLength(1)
  expect(committed).toEqual([])

  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
  expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('10.000')
  expect(entryRow('Invoice #', alpha.invoice)).toHaveTextContent('12.000')

  await prepareAllocation(user, alpha, '2')
  const submit = reconcile()
  expect(submit).toBeEnabled()
  await user.click(submit!)
  expect(posts).toHaveLength(2)
  expect(posts[1].key).not.toBe(posts[0].key)
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([2])
})

it.each(['fetch', 'response body'] as const)(
  'allows exact reconciliation replay after an entries reload hangs in its %s',
  async (stage) => {
    const suspended = new Promise<void>(() => {})
    const bodyRead = jest.fn(() => suspended)
    const { user, posts, committed, entriesReads, faults } = setup({
      entries: (_supplier, readNumber) => stage === 'fetch' && readNumber === 2 ? suspended : undefined,
      entriesBody: stage === 'response body' ? { readNumber: 2, hold: bodyRead } : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    faults.nextReply = true
    await reconcileFour(user, alpha)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    jest.useFakeTimers({ doNotFake: ['performance'] })
    try {
      const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      await clockUser.click(getEntries())
      expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
      if (stage === 'response body') expect(bodyRead).toHaveBeenCalledTimes(1)

      await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
      expect(posts).toHaveLength(1)
      expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
      expect(entryRow('Invoice #', alpha.invoice)).not.toBeInTheDocument()
      const retry = reconcile()
      expect(retry).toBeEnabled()
      await clockUser.click(retry!)
      expect(posts).toEqual([posts[0], posts[0]])
      expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    } finally {
      jest.useRealTimers()
    }
  },
)

const sevenDaysMs = 7 * 24 * 60 * 60 * 1000

it.each([
  { name: 'seven-day cutoff', offset: sevenDaysMs + 1_000 },
  { name: 'clock rollback before the first attempt', offset: -60_000 },
])('does not send an unconfirmed replay at the $name', async ({ offset }) => {
  const { user, posts, committed, faults } = await startWithAlpha()
  await prepareAllocation(user, alpha, '4')
  faults.nextReply = true

  const firstTime = Date.now()
  jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
  try {
    const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await clockUser.click(reconcile()!)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    await waitFor(() => expect(reconcile()).toBeEnabled())

    jest.setSystemTime(firstTime + offset)
    await clockUser.click(reconcile()!)
    expect(await screen.findByRole('alert')).toHaveTextContent(/verify the payment entries manually/i)
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
  } finally {
    jest.useRealTimers()
  }
})

it('does not reopen an observed expired replay when the client clock rolls back into the window', async () => {
  const { user, posts, committed, faults, expireReservation } = await startWithAlpha()
  await prepareAllocation(user, alpha, '4')
  faults.nextReply = true

  const firstTime = Date.now()
  jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
  try {
    const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await clockUser.click(reconcile()!)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    await waitFor(() => expect(reconcile()).toBeEnabled())

    jest.setSystemTime(firstTime + sevenDaysMs + 60_000)
    expect(expireReservation(posts[0].key)).toBe(true)
    await clockUser.click(reconcile()!)
    expect(await screen.findByRole('alert')).toHaveTextContent(/verify the payment entries manually/i)
    expect(posts).toHaveLength(1)

    // The browser clock changes, but the server cannot recover the deleted reservation.
    jest.setSystemTime(firstTime + sevenDaysMs - 60_000)
    const action = reconcile()
    if (action?.matches(':enabled')) await clockUser.click(action)
    expect({
      transmissions: posts.length,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({ transmissions: 1, committedAmounts: [4] })
  } finally {
    jest.useRealTimers()
  }
})

it.each(['pending', 'unconfirmed'] as const)(
  'does not carry a %s reconciliation over a mounted principal change',
  async (stage) => {
    const firstReply = deferred()
    const originalPrincipal = { ...company, userId: 'cashier-before' }
    const nextPrincipal = { ...company, userId: 'cashier-after' }
    const { user, posts, committed, entriesReads, faults, changePrincipal } = setup({
      principal: originalPrincipal,
      reconcileReply: (postNumber) => postNumber === 1 && stage === 'pending' ? firstReply.pending : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    faults.nextReply = stage === 'unconfirmed'
    await reconcileFour(user, alpha)
    expect(posts).toHaveLength(1)
    expect(entryRow('Payment Entry', alpha.payment)).toBeVisible()

    changePrincipal(nextPrincipal)
    expect(getEntries()).toBeDisabled()
    expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()
    expect(screen.queryByText(/previous reconciliation result is unconfirmed/i)).not.toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)
    if (stage === 'pending') await act(async () => { firstReply.release() })
    expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
    expect(toast.success).not.toHaveBeenCalledWith('1 allocation reconciled')
    expect(reconcile()?.matches(':enabled') ?? false).toBe(false)
    expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('6.000')

    await prepareAllocation(user, alpha, '2')
    const action = reconcile()
    expect(action).toBeEnabled()
    await user.click(action!)
    expect(posts).toHaveLength(2)
    expect(posts[1].key).not.toBe(posts[0].key)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4, 2])
  },
)

it.each([403, 422] as const)(
  'preserves exact replay when a proxy %i has no valid reconciliation error body',
  async (status) => {
    const { user, posts, committed, faults } = await startWithAlpha()
    faults.nextReply = true
    await reconcileFour(user, alpha)
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    await waitFor(() => expect(reconcile()).toBeEnabled())

    faults.nextInvalidProxyDenial = status
    await user.click(reconcile()!)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
    expect(entryRow('Invoice #', alpha.invoice)).not.toBeInTheDocument()

    const retry = reconcile()
    expect(retry).toBeEnabled()
    await user.click(retry!)
    expect(posts).toEqual([posts[0], posts[0], posts[0]])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
  },
)

it.each(['fetch', 'response body'] as const)(
  'allows Auto Allocate again after the previous %s times out',
  async (stage) => {
    const suspended = new Promise<void>(() => {})
    const bodyRead = jest.fn(() => suspended)
    const { user, autoRequests, posts } = setup({
      autoAllocation: (_supplier, requestNumber) => stage === 'fetch' && requestNumber === 1 ? suspended : undefined,
      firstAutoBody: stage === 'response body' ? bodyRead : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
    await loadSupplier(user, alpha)

    jest.useFakeTimers({ doNotFake: ['performance'] })
    try {
      const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
      const auto = () => screen.getByRole('button', { name: 'Auto Allocate (FIFO)' })
      await clockUser.click(auto())
      expect(auto()).toBeDisabled()
      expect(autoRequests).toEqual([alpha.id])
      if (stage === 'response body') expect(bodyRead).toHaveBeenCalledTimes(1)

      await act(async () => { await jest.advanceTimersByTimeAsync(120_000) })
      expect(toast.error).toHaveBeenCalledWith('Failed to auto-allocate')
      expect(auto()).toBeEnabled()
      expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()

      await clockUser.click(auto())
      expect(autoRequests).toEqual([alpha.id, alpha.id])
      await waitFor(() => expect(entryRow('Payment Entry', alpha.payment)).toHaveTextContent('4.000'))
      expect(posts).toEqual([])
    } finally {
      jest.useRealTimers()
    }
  },
)

it('does not replay after reservation expiry when the first POST had no usable monotonic timestamp', async () => {
  const { user, posts, committed, faults, expireReservation } = await startWithAlpha()
  await prepareAllocation(user, alpha, '4')
  faults.nextReply = true

  const firstTime = Date.UTC(2026, 11, 29, 12)
  jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
  const monotonic = jest.spyOn(performance, 'now').mockReturnValue(Number.NaN)
  try {
    const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    await act(async () => { await clockUser.click(reconcile()!) })
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(reconcile()).toBeEnabled()

    // The server expired the first key while the client wall clock still reads inside the window.
    expect(expireReservation(posts[0].key)).toBe(true)
    jest.setSystemTime(firstTime + sevenDaysMs - 60_000)
    monotonic.mockReturnValue(sevenDaysMs + 60_000)
    await act(async () => { await clockUser.click(reconcile()!) })

    expect({
      transmissions: posts.length,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({ transmissions: 1, committedAmounts: [4] })
    expect(screen.getByRole('alert')).toHaveTextContent(/verify the payment entries manually/i)
  } finally {
    monotonic.mockRestore()
    jest.useRealTimers()
  }
})

it('preserves the exact replay after a pre-reservation invalid idempotency header response', async () => {
  const { user, posts, committed, servedBalances, faults } = await startWithAlpha()
  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  expect(posts).toHaveLength(1)
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

  faults.nextInvalidKeyHeader = true
  await user.click(reconcile()!)
  expect(toast.error).toHaveBeenCalledWith('Invalid Idempotency-Key header')
  expect(posts).toEqual([posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

  await user.click(getEntries())
  expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
  expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
  expect(posts).toHaveLength(2)
  expect(reconcile()).toBeEnabled()
  await user.click(reconcile()!)
  expect(posts).toEqual([posts[0], posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
})

const manualVerification = /verify the payment entries manually/i
const retryInstruction = /retry sends the same request to confirm it/i

async function clickAndSettle(button: HTMLElement) {
  // Flush the request's resolved promises and React state before observing the next control.
  await act(async () => { fireEvent.click(button) })
}

it.each([
  'invalid initial wall timestamp',
  'invalid retry wall timestamp',
  'unavailable retry monotonic reading',
  'observed forward expiry',
  'observed backward movement',
] as const)('preserves the blocked attempt across a refresh and A/B/A after %s', async (reason) => {
  const { user, posts, committed, entriesReads, servedBalances, faults, expireReservation } = await startWithAlpha()
  await prepareAllocation(user, alpha, '4')
  faults.nextReply = true

  const firstTime = Date.UTC(2026, 11, 29, 12)
  jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
  const monotonic = jest.spyOn(performance, 'now').mockReturnValue(100)
  let wall: jest.SpiedFunction<typeof Date.now> | undefined
  try {
    const clockUser = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    if (reason === 'invalid initial wall timestamp') {
      wall = jest.spyOn(Date, 'now').mockReturnValue(Number.NaN)
    }
    await clickAndSettle(reconcile()!)
    wall?.mockRestore()
    wall = undefined
    expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    if (reason !== 'invalid initial wall timestamp') expect(reconcile()).toBeEnabled()
    expect(getEntries()).toBeEnabled()

    if (reason === 'invalid retry wall timestamp') {
      wall = jest.spyOn(Date, 'now').mockReturnValue(Number.NaN)
    }
    if (reason === 'unavailable retry monotonic reading') monotonic.mockReturnValue(Number.NaN)
    if (reason === 'observed forward expiry') jest.setSystemTime(firstTime + sevenDaysMs)
    if (reason === 'observed backward movement') jest.setSystemTime(firstTime - 60_000)

    const retry = reconcile()
    if (retry?.matches(':enabled')) await clickAndSettle(retry)
    wall?.mockRestore()
    wall = undefined
    expect(screen.getByRole('alert')).toHaveTextContent(manualVerification)
    const warning = screen.getByRole('alert').textContent
    expect(posts).toHaveLength(1)

    jest.setSystemTime(firstTime + 120_000)
    monotonic.mockReturnValue(120_100)
    await clickAndSettle(getEntries())
    expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
    expect(screen.getByRole('alert')).toHaveTextContent(manualVerification)
    expect(screen.getByRole('alert').textContent).toBe(warning)
    await chooseSupplier(clockUser, beta)
    expect(screen.queryByText(manualVerification)).not.toBeInTheDocument()
    expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()
    await chooseSupplier(clockUser, alpha)
    expect(screen.getByRole('alert')).toHaveTextContent(manualVerification)
    expect(screen.getByRole('alert').textContent).toBe(warning)
    expect(getEntries()).toBeEnabled()
    await clickAndSettle(getEntries())
    expect(entriesReads.map(({ supplier }) => supplier)).toEqual([alpha.id, alpha.id, alpha.id])
    expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
    expect(entryRow('Payment Entry', alpha.payment)).toHaveTextContent('4.000')

    expect(expireReservation(posts[0].key)).toBe(true)
    await tryDuplicate(clockUser, alpha)
    expect({
      transmissions: posts.length,
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({ transmissions: 1, committedAmounts: [4] })
    expect(screen.queryByText(retryInstruction)).not.toBeInTheDocument()
  } finally {
    wall?.mockRestore()
    monotonic.mockRestore()
    jest.useRealTimers()
  }
})

it.each([
  { endpointType: 'POST', stage: 'transport' },
  { endpointType: 'POST', stage: 'body' },
  { endpointType: 'GET', stage: 'transport' },
  { endpointType: 'GET', stage: 'body' },
] as const)('bounds a stalled $endpointType $stage to 30 seconds and freezes the request', async ({ endpointType, stage }) => {
  const suspended = deferred()
  const hold = jest.fn(() => suspended.pending)
  const { user, posts, committed, servedBalances, faults } = setup({
    reconcileReply: (postNumber) => endpointType === 'POST' && stage === 'transport' && postNumber === 1
      ? hold() : undefined,
    firstReconcileBody: endpointType === 'POST' && stage === 'body' ? hold : undefined,
    entries: (_supplier, readNumber) => endpointType === 'GET' && stage === 'transport' && readNumber === 2
      ? hold() : undefined,
    entriesBody: endpointType === 'GET' && stage === 'body' ? { readNumber: 2, hold } : undefined,
  })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'supplier')
  await loadSupplier(user, alpha)
  await prepareAllocation(user, alpha, '4')
  const firstTime = Date.UTC(2026, 11, 29, 12)
  jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
  try {
    faults.nextReply = endpointType === 'GET'
    await clickAndSettle(reconcile()!)
    if (endpointType === 'GET') {
      expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
      expect(getEntries()).toBeEnabled()
      await clickAndSettle(getEntries())
    }
    expect(hold).toHaveBeenCalledTimes(1)
    // The deadline starts with the click, with no fake time advanced yet.
    expect(Date.now()).toBe(firstTime)
    expect(getEntries()).toBeDisabled()
    expect(reconcile()).toBeDisabled()
    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])

    await act(async () => { await jest.advanceTimersByTimeAsync(29_999) })
    expect(getEntries()).toBeDisabled()
    expect(reconcile()).toBeDisabled()
    await act(async () => { await jest.advanceTimersByTimeAsync(1) })
    expect(getEntries()).toBeEnabled()
    expect(reconcile()).toBeEnabled()
    expect(posts).toHaveLength(1)

    await clickAndSettle(reconcile()!)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
  } finally {
    await act(async () => { suspended.release() })
    jest.useRealTimers()
  }
})

it.each(['wall', 'monotonic'] as const)(
  'accepts a confirmed first reply when the initial %s clock is unavailable',
  async (clock) => {
    const { user, posts, committed, entriesReads } = await startWithAlpha()
    await prepareAllocation(user, alpha, '4')
    const unavailable = clock === 'wall'
      ? jest.spyOn(Date, 'now').mockReturnValue(Number.NaN)
      : jest.spyOn(performance, 'now').mockReturnValue(Number.NaN)
    try {
      expect(reconcile()).toBeEnabled()
      await clickAndSettle(reconcile()!)
    } finally {
      unavailable.mockRestore()
    }

    expect(posts).toHaveLength(1)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(toast.success).toHaveBeenCalledWith('1 allocation reconciled')
    expect(toast.error).not.toHaveBeenCalled()
    expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
    expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('6.000')
    expect(entryRow('Invoice #', alpha.invoice)).toHaveTextContent('8.000')
    expect(entryRow('Payment Entry', alpha.payment)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText(retryInstruction)).not.toBeInTheDocument()
  },
)

it.each(['wall', 'monotonic'] as const)(
  'blocks replay when only the %s clock regresses between retries',
  async (clock) => {
    const { user, posts, committed, faults } = await startWithAlpha()
    await prepareAllocation(user, alpha, '4')
    const firstTime = Date.UTC(2026, 11, 29, 12)
    jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
    const monotonic = jest.spyOn(performance, 'now').mockReturnValue(100)
    try {
      faults.nextReply = true
      await clickAndSettle(reconcile()!)
      expect(posts).toHaveLength(1)
      expect(reconcile()).toBeEnabled()

      jest.setSystemTime(firstTime + 90_000)
      monotonic.mockReturnValue(90_100)
      faults.nextReply = true
      await clickAndSettle(reconcile()!)
      expect(posts).toEqual([posts[0], posts[0]])
      expect(reconcile()).toBeEnabled()

      // Both readings are still newer than the first POST. Only one went backwards.
      jest.setSystemTime(firstTime + (clock === 'wall' ? 60_000 : 120_000))
      monotonic.mockReturnValue(clock === 'monotonic' ? 60_100 : 120_100)
      await clickAndSettle(reconcile()!)
      expect(posts).toEqual([posts[0], posts[0]])
      expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
      expect(screen.getByRole('alert')).toHaveTextContent(manualVerification)
      expect(screen.queryByText(retryInstruction)).not.toBeInTheDocument()
    } finally {
      monotonic.mockRestore()
      jest.useRealTimers()
    }
  },
)

it.each(['wall', 'monotonic', 'both'] as const)(
  'requires a full 30-second replay budget before reservation expiry on %s time',
  async (clock) => {
    const { user, posts, committed, servedBalances, faults } = await startWithAlpha()
    await prepareAllocation(user, alpha, '4')
    const firstTime = Date.UTC(2026, 11, 29, 12)
    jest.useFakeTimers({ now: firstTime, doNotFake: ['performance'] })
    const firstMonotonic = 100
    const monotonic = jest.spyOn(performance, 'now').mockReturnValue(firstMonotonic)
    try {
      faults.nextReply = true
      await clickAndSettle(reconcile()!)
      expect(posts).toHaveLength(1)
      expect(reconcile()).toBeEnabled()

      const sufficientBudget = sevenDaysMs - 30_001
      const insufficientBudget = sevenDaysMs - 29_999
      jest.setSystemTime(firstTime + (clock === 'wall' ? insufficientBudget : sufficientBudget))
      monotonic.mockReturnValue(firstMonotonic + (clock === 'monotonic' ? insufficientBudget : sufficientBudget))
      await clickAndSettle(reconcile()!)

      if (clock === 'both') {
        expect(posts).toEqual([posts[0], posts[0]])
        expect(toast.success).toHaveBeenCalledWith('1 allocation reconciled')
        expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      } else {
        expect(posts).toHaveLength(1)
        expect(screen.getByRole('alert')).toHaveTextContent(manualVerification)
        expect(screen.queryByText(retryInstruction)).not.toBeInTheDocument()
      }
      expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    } finally {
      monotonic.mockRestore()
      jest.useRealTimers()
    }
  },
)

const customer = { id: 'customer-a', name: 'Alpha Customer', payment: 'PE-CUSTOMER', invoice: 'SI-CUSTOMER' }

const ordinaryValidationDetails = [
  { field: 'allocations.0.allocatedAmount', message: 'Amount must be greater than zero' },
]

async function startWithCustomer() {
  const session = setup({ customer })
  await session.user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), 'customer')
  await loadSupplier(session.user, customer)
  return session
}

it.each([
  { scenario: 'generic 400', responseBody: { error: 'Request could not be processed' } },
  { scenario: 'bare validation 400', responseBody: { error: 'Validation failed' } },
  {
    scenario: 'validation 400 with ordinary details',
    responseBody: { error: 'Validation failed', details: ordinaryValidationDetails },
  },
])(
  'preserves a committed customer settlement after a pre-reservation $scenario',
  async ({ responseBody }) => {
    const { user, posts, committed, faults, servedBalances } = await startWithCustomer()
    expect(servedBalances.at(-1)).toEqual({ source: '10.000', target: '12.000' })
    await prepareAllocation(user, customer, '4')

    faults.nextProxyLossAfterCommit = true
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith('Bad Gateway')
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    expect(posts).toHaveLength(1)
    expect(posts[0].allocations).toEqual([expect.objectContaining({
      paymentEntryId: customer.payment,
      referenceId: customer.invoice,
      referenceType: 'sale',
      allocatedAmount: 4,
    })])

    faults.nextReconcileInterception = Response.json(responseBody, { status: 400 })
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith(responseBody.error)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
    const frozenAfterRefusal = Boolean(
      screen.queryByText(retryInstruction) &&
      entryRow('Payment Entry', customer.payment)?.textContent?.includes('4.000'),
    )

    await clickAndSettle(getEntries())
    const refreshedBalances = servedBalances.at(-1)
    const frozenAfterRefresh = Boolean(
      screen.queryByText(retryInstruction) &&
      entryRow('Payment Entry', customer.payment)?.textContent?.includes('4.000'),
    )
    const editableRowsAfterRefresh = Boolean(
      entryRow('Entry #', customer.payment) || entryRow('Invoice #', customer.invoice),
    )
    await tryDuplicate(user, customer)

    expect({
      frozenAfterRefusal,
      frozenAfterRefresh,
      editableRowsAfterRefresh,
      refreshedBalances,
      transmissions: posts.map(({ key, body }) => ({
        sameKey: key === posts[0].key,
        sameBody: body === posts[0].body,
      })),
      committedAmounts: committed.map(({ allocatedAmount }) => allocatedAmount),
    }).toEqual({
      frozenAfterRefusal: true,
      frozenAfterRefresh: true,
      editableRowsAfterRefresh: false,
      refreshedBalances: { source: '6.000', target: '8.000' },
      transmissions: [
        { sameKey: true, sameBody: true },
        { sameKey: true, sameBody: true },
        { sameKey: true, sameBody: true },
      ],
      committedAmounts: [4],
    })
  },
)

it('keeps initial customer form validation correctable before any settlement commits', async () => {
  const { user, posts, committed, faults, servedBalances } = await startWithCustomer()
  await prepareAllocation(user, customer, '4')

  faults.nextReconcileInterception = Response.json({
    error: 'Validation failed',
    details: ordinaryValidationDetails,
  }, { status: 400 })
  await clickAndSettle(reconcile()!)
  expect(toast.error).toHaveBeenLastCalledWith('Validation failed')
  expect(screen.queryByText(retryInstruction)).not.toBeInTheDocument()
  expect(entryRow('Entry #', customer.payment)).toHaveTextContent('10.000')
  expect(entryRow('Invoice #', customer.invoice)).toHaveTextContent('12.000')
  expect(entryRow('Payment Entry', customer.payment)).toHaveTextContent('4.000')
  expect(posts).toHaveLength(1)
  expect(committed).toEqual([])

  await user.click(screen.getByRole('button', { name: 'Clear All' }))
  await prepareAllocation(user, customer, '2')
  expect(entryRow('Payment Entry', customer.payment)).toHaveTextContent('2.000')
  expect(reconcile()).toBeEnabled()
  expect(servedBalances).toEqual([{ source: '10.000', target: '12.000' }])
  expect(posts).toHaveLength(1)
  expect(committed).toEqual([])
})


it.each([
  {
    scenario: 'canonical idempotency 422',
    status: 422,
    responseBody: { error: 'Idempotency-Key reused with a different request' },
    partyType: 'supplier',
  },
  {
    scenario: 'sale business conflict 409',
    status: 409,
    responseBody: {
      error: 'Payment verification is pending for a split part of this invoice',
      code: 'PAYMENT_VERIFICATION_PENDING',
      saleId: customer.invoice,
    },
    partyType: 'customer',
  },
  {
    scenario: 'purchase business refusal 400',
    status: 400,
    responseBody: { error: 'Purchase is not payable', code: 'PURCHASE_NOT_PAYABLE' },
    partyType: 'supplier',
  },
] as const)(
  'requires fresh entries after a $scenario following a 502',
  async ({ status, responseBody, partyType }) => {
    const party = partyType === 'customer' ? customer : alpha
    const { user, posts, committed, faults, servedBalances } = setup({
      customer: partyType === 'customer' ? customer : undefined,
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Party Type' }), partyType)
    await user.click(screen.getByRole('button', { name: 'Toggle options' }))
    await user.click(await screen.findByRole('option', { name: party.name }))
    await clickAndSettle(getEntries())
    expect(entryRow('Entry #', party.payment)).toHaveTextContent('10.000')
    expect(entryRow('Invoice #', party.invoice)).toHaveTextContent('12.000')
    await prepareAllocation(user, party, '4')
    expect(reconcile()).toBeEnabled()

    faults.nextProxyFailure = true
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith('Synthetic proxy failure before upstream')
    expect(posts).toHaveLength(1)
    expect(posts[0].allocations).toEqual([expect.objectContaining({
      referenceId: party.invoice,
      referenceType: partyType === 'customer' ? 'sale' : 'purchase',
      allocatedAmount: 4,
    })])
    expect(committed).toEqual([])

    faults.nextReconcileInterception = Response.json(responseBody, { status })
    expect(reconcile()).toBeEnabled()
    await clickAndSettle(reconcile()!)
    expect(toast.error).toHaveBeenLastCalledWith(responseBody.error)
    expect(posts).toEqual([posts[0], posts[0]])
    expect(committed).toEqual([])
    if (status !== 400) expect(screen.getByRole('alert')).toHaveTextContent('Reload the entries and try again')
    expect(entryRow('Entry #', party.payment)).not.toBeInTheDocument()
    expect(entryRow('Invoice #', party.invoice)).not.toBeInTheDocument()
    expect(entryRow('Payment Entry', party.payment)).not.toBeInTheDocument()
    expect(reconcile()).not.toBeInTheDocument()

    await clickAndSettle(getEntries())
    expect(servedBalances.at(-1)).toEqual({ source: '10.000', target: '12.000' })
    await prepareAllocation(user, party, '2')
    expect(reconcile()).toBeEnabled()
    await clickAndSettle(reconcile()!)
    expect(posts).toHaveLength(3)
    expect(posts[2].key).not.toBe(posts[0].key)
    expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([2])
  },
)

it('keeps exact replay on the canonical idempotency in-progress 503 following a 502', async () => {
  const { user, posts, committed, servedBalances, faults } = await startWithAlpha()
  await prepareAllocation(user, alpha, '4')
  expect(reconcile()).toBeEnabled()
  faults.nextReconcileInterception = Response.json({ error: 'Bad Gateway' }, { status: 502 })
  await clickAndSettle(reconcile()!)
  expect(toast.error).toHaveBeenLastCalledWith('Bad Gateway')
  expect(posts).toHaveLength(1)

  faults.nextReconcileInterception = Response.json({ error: 'Request in progress, retry' }, { status: 503 })
  expect(reconcile()).toBeEnabled()
  await clickAndSettle(reconcile()!)
  expect(toast.error).toHaveBeenLastCalledWith('Request in progress, retry')
  expect(posts).toEqual([posts[0], posts[0]])
  expect(committed).toEqual([])
  expect(screen.getByRole('status')).toHaveTextContent(retryInstruction)

  await clickAndSettle(getEntries())
  expect(servedBalances.at(-1)).toEqual({ source: '10.000', target: '12.000' })
  expect(entryRow('Entry #', alpha.payment)).not.toBeInTheDocument()
  expect(entryRow('Invoice #', alpha.invoice)).not.toBeInTheDocument()
  expect(entryRow('Payment Entry', alpha.payment)).toHaveTextContent('4.000')
  expect(reconcile()).toBeEnabled()
  await clickAndSettle(reconcile()!)
  expect(posts).toEqual([posts[0], posts[0], posts[0]])
  expect(committed.map(({ allocatedAmount }) => allocatedAmount)).toEqual([4])
  expect(servedBalances.at(-1)).toEqual({ source: '6.000', target: '8.000' })
})
