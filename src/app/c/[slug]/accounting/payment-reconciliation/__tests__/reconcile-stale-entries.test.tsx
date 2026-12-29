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

function setup(delays: {
  entries?: (supplier: Supplier) => Promise<void> | undefined
  autoAllocation?: (supplier: Supplier) => Promise<void> | undefined
  reconcileReply?: (postNumber: number) => Promise<void> | undefined
} = {}) {
  // Model a server that records the allocation before replying and replays exact keys.
  const posts: { key: string; allocations: Allocation[] }[] = []
  const committed: Allocation[] = []
  const entriesReads: { supplier: string; status: number }[] = []
  const replies = new Map<string, string>()
  const autoRequests: string[] = []
  const faults = {
    entries: false,
    nextReply: false,
    staleSnapshot: false,
    entriesProblem: null as EntriesProblem | null,
    replyProblem: null as ReplyProblem | null,
  }
  const committedFor = (supplier: Supplier) => committed
    .filter(({ paymentEntryId }) => paymentEntryId === supplier.payment)
    .reduce((total, { allocatedAmount }) => total + allocatedAmount, 0)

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
      const delay = delays.entries?.(supplier)
      if (delay) await delay
      if (problem === 'entries transport failure') throw new TypeError('Synthetic entries disconnect')
      if (problem === 'malformed entries JSON') return new Response('{"payments":')
      if (faults.entries) return Response.json({ error: 'Synthetic entries failure' }, { status: 500 })
      const allocated = faults.staleSnapshot ? 0 : committedFor(supplier)
      return Response.json({
        payments: [{
          id: supplier.payment, entryNumber: supplier.payment, sourceType: 'payment_entry',
          postingDate, paidAmount: '10.000', unallocatedAmount: (10 - allocated).toFixed(3), referenceNo: null,
        }],
        invoices: [{
          referenceId: supplier.invoice, referenceNumber: supplier.invoice, referenceType: 'purchase',
          postingDate, totalAmount: 12, outstandingAmount: 12 - allocated,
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
      const delay = delays.autoAllocation?.(supplier)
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
      posts.push({ key, allocations })
      const previous = replies.get(key)
      if (previous !== undefined && previous !== body) {
        return Response.json({ error: 'Key used for a different payload' }, { status: 422 })
      }
      if (previous === undefined) {
        const [allocation] = allocations
        const supplier = suppliers.find(({ payment }) => payment === allocation?.paymentEntryId)
        if (allocations.length !== 1 || !supplier || allocation.referenceId !== supplier.invoice ||
          allocation.allocatedAmount > 10 - committedFor(supplier)) {
          return Response.json({ error: 'Invalid fixture allocation' }, { status: 400 })
        }
        replies.set(key, body)
        committed.push(allocation)
      }
      const replyDelay = delays.reconcileReply?.(posts.length)
      if (replyDelay) await replyDelay
      if (faults.nextReply) {
        faults.nextReply = false
        throw new TypeError('Synthetic disconnect after commit')
      }
      const problem = faults.replyProblem
      faults.replyProblem = null
      if (problem === 'malformed reply JSON') return new Response('{"reconciled":')
      if (problem === 'JSON null reply') return Response.json(null)
      return Response.json({ success: true, reconciled: 1 })
    }

    throw new Error('Unexpected fixture request: ' + url)
  })

  const user = userEvent.setup()
  renderWithIntl(
    <CompanyContextProvider value={company}><PaymentReconciliationPage /></CompanyContextProvider>,
  )
  return { user, posts, committed, entriesReads, autoRequests, faults }
}

async function chooseSupplier(user: User, supplier: Supplier) {
  await user.click(screen.getByRole('button', { name: 'Toggle options' }))
  await user.click(await screen.findByRole('option', { name: supplier.name }))
}

const getEntries = () => screen.getByRole('button', { name: 'Get Entries' })

function entryRow(column: 'Entry #' | 'Invoice #', entry: string) {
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

it('allows a new allocation with a new key after a successful Get Entries refresh shows the committed balance', async () => {
  const { user, posts, committed, entriesReads, faults } = await startWithAlpha()

  faults.nextReply = true
  await reconcileFour(user, alpha)
  expect(toast.error).toHaveBeenCalledWith('Error during reconciliation')
  await user.click(getEntries())
  expect(entriesReads).toEqual([{ supplier: alpha.id, status: 200 }, { supplier: alpha.id, status: 200 }])
  expect(entryRow('Entry #', alpha.payment)).toHaveTextContent('6.000')
  expect(entryRow('Invoice #', alpha.invoice)).toHaveTextContent('8.000')

  await prepareAllocation(user, alpha, '2')
  const action = reconcile()
  expect(action).toBeEnabled()
  await user.click(action!)
  expect(posts).toHaveLength(2)
  expect(posts[1].key).not.toBe(posts[0].key)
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
