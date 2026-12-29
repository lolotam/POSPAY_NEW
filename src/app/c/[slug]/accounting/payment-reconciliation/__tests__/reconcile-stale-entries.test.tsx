import '@/test-utils/fetch-globals'
import { act, screen, within } from '@testing-library/react'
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

function setup(options: {
  entries?: (supplier: Supplier) => Promise<void> | undefined
  autoAllocation?: (supplier: Supplier) => Promise<void> | undefined
  reconcileReply?: (postNumber: number) => Promise<void> | undefined
  firstReconcileBody?: () => Promise<void>
  openingAmounts?: { source: number; target: number }
  paymentLabel?: (supplier: Supplier) => string
} = {}) {
  // Model a server that records the allocation before replying and replays exact keys.
  const posts: { key: string; body: string; allocations: Allocation[] }[] = []
  const opening = options.openingAmounts ?? { source: 10, target: 12 }
  const servedBalances: { source: string; target: string }[] = []
  const committed: Allocation[] = []
  const entriesReads: { supplier: string; status: number }[] = []
  const replies = new Map<string, string>()
  const autoRequests: string[] = []
  const faults = {
    entries: false,
    nextReply: false,
    nextProxyFailure: false,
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

    if (url.pathname === endpoint) {
      const partyId = url.searchParams.get('partyId')
      const supplier = suppliers.find(({ id }) => id === partyId)
      if (!supplier) throw new Error('Unexpected entries request: ' + url)
      const problem = faults.entriesProblem
      const status = faults.entries ? 500 : problem === 'entries transport failure' ? 0 : 200
      entriesReads.push({ supplier: supplier.id, status })
      const delay = options.entries?.(supplier)
      if (delay) await delay
      if (problem === 'entries transport failure') throw new TypeError('Synthetic entries disconnect')
      if (problem === 'malformed entries JSON') return new Response('{"payments":')
      if (faults.entries) return Response.json({ error: 'Synthetic entries failure' }, { status: 500 })
      const allocated = faults.staleSnapshot ? 0 : committedFor(supplier)
      const source = (opening.source - allocated).toFixed(3)
      const target = opening.target - allocated
      servedBalances.push({ source, target: target.toFixed(3) })
      return Response.json({
        payments: [{
          id: supplier.payment, entryNumber: options.paymentLabel?.(supplier) ?? supplier.payment, sourceType: 'payment_entry',
          postingDate, paidAmount: opening.source.toFixed(3), unallocatedAmount: source, referenceNo: null,
        }],
        invoices: [{
          referenceId: supplier.invoice, referenceNumber: supplier.invoice, referenceType: 'purchase',
          postingDate, totalAmount: opening.target, outstandingAmount: target,
        }],
      })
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
      const delay = options.autoAllocation?.(supplier)
      if (delay) await delay
      return Response.json({ allocations: [{
        paymentEntryId: supplier.payment, sourceJeItemId: null,
        referenceId: supplier.invoice, referenceNumber: supplier.invoice,
        referenceType: 'purchase', allocatedAmount: 4,
      }] })
    }

    if (url.pathname === endpoint + '/reconcile' && init?.method === 'POST') {
      const key = new Headers(init.headers).get('Idempotency-Key')
      if (!key) throw new Error('Expected a reconciliation key')
      const body = String(init.body)
      const { allocations } = JSON.parse(body) as { allocations: Allocation[] }
      posts.push({ key, body, allocations })
      if (faults.nextProxyFailure) {
        faults.nextProxyFailure = false
        return Response.json({ error: 'Synthetic proxy failure before upstream' }, { status: 502 })
      }
      const previous = replies.get(key)
      if (previous !== undefined && previous !== body) {
        return Response.json({ error: 'Key used for a different payload' }, { status: 422 })
      }
      if (previous === undefined) {
        const [allocation] = allocations
        const supplier = suppliers.find(({ payment }) => payment === allocation?.paymentEntryId)
        if (allocations.length !== 1 || !supplier || allocation.referenceId !== supplier.invoice ||
          allocation.allocatedAmount > opening.source - committedFor(supplier)) {
          return Response.json({ error: 'Invalid fixture allocation' }, { status: 400 })
        }
        replies.set(key, body)
        committed.push(allocation)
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
      const holdBody = options.firstReconcileBody
      if (postNumber === 1 && holdBody) {
        const readText = response.text.bind(response)
        const readJson = response.json.bind(response)
        response.text = async () => {
          await holdBody()
          return readText()
        }
        response.json = async () => {
          await holdBody()
          return readJson()
        }
      }
      return response
    }

    throw new Error('Unexpected fixture request: ' + url)
  })

  const user = userEvent.setup()
  renderWithIntl(
    <CompanyContextProvider value={company}><PaymentReconciliationPage /></CompanyContextProvider>,
  )
  return { user, posts, committed, entriesReads, servedBalances, autoRequests, faults }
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
