import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { updateVehicleImportSchema } from '@/lib/validation/schemas/vehicles'

jest.setTimeout(20000)

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

const mockPush = jest.fn()
const mockRouter = {
  push: mockPush,
  replace: jest.fn(),
  prefetch: jest.fn(),
  back: jest.fn(),
}

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/dealership/imports/new',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Motors',
    businessType: 'dealership',
    role: 'owner',
    isOwner: true,
    currency: 'LKR',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  }),
}))

const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
}

jest.mock('@/components/ui/toast', () => ({
  toast: mockToast,
}))

import NewImportPage from '@/app/c/[slug]/dealership/imports/new/page'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface RecordedRequest {
  url: string
  method: string
  body: Record<string, unknown> | null
}

const sampleBreakdown = {
  cifValueLkr: 7500000,
  customsImportDuty: 1500000,
  customsImportDutyRate: 20,
  surcharge: 750000,
  surchargeRate: 50,
  exciseDuty: 2000000,
  exciseDutyRate: 25,
  luxuryTax: 300000,
  luxuryTaxRate: 10,
  palCharge: 750000,
  palRate: 10,
  cessFee: 225000,
  cessRate: 10,
  vatAmount: 1953750,
  vatRate: 15,
  totalTaxes: 7478750,
  totalLandedCost: 14978750,
}

const CREATED_IMPORT_ID = '11111111-1111-4111-8111-111111111111'
const NEW_IMPORT_ID = '22222222-2222-4222-8222-222222222222'

let recordedRequests: RecordedRequest[]
let nextCreateHandler: (() => Promise<Response> | Response) | null
let nextCalculateTaxHandler: (() => Promise<Response> | Response) | null
let nextUpdateHandler: (() => Promise<Response> | Response) | null

function setupFetchMock() {
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    const method = (init?.method || 'GET').toUpperCase()
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null

    recordedRequests.push({ url, method, body })

    if (url === '/api/vehicle-makes' || url.startsWith('/api/vehicle-models') || url === '/api/suppliers?all=true') {
      return {
        ok: true,
        status: 200,
        json: async () => [],
      } as Response
    }

    if (url === '/api/vehicle-imports' && method === 'POST') {
      if (nextCreateHandler) {
        const handler = nextCreateHandler
        nextCreateHandler = null
        return await handler()
      }
      return {
        ok: true,
        status: 201,
        json: async () => ({ id: CREATED_IMPORT_ID, importNo: 'IMP-1' }),
      } as Response
    }

    if (url === `/api/vehicle-imports/${CREATED_IMPORT_ID}/calculate-tax` && method === 'POST') {
      if (nextCalculateTaxHandler) {
        const handler = nextCalculateTaxHandler
        nextCalculateTaxHandler = null
        return await handler()
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ breakdown: sampleBreakdown }),
      } as Response
    }

    if (url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && method === 'PUT') {
      if (nextUpdateHandler) {
        const handler = nextUpdateHandler
        nextUpdateHandler = null
        return await handler()
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: CREATED_IMPORT_ID, importNo: 'IMP-1' }),
      } as Response
    }

    return {
      ok: true,
      status: 200,
      json: async () => ({}),
    } as Response
  }) as unknown as typeof fetch
}

async function fillRequiredCifFields(user: ReturnType<typeof userEvent.setup>, fob = '25000', rate = '300') {
  const fobLabel = screen.getByText('FOB Value *')
  const fobInput = within(fobLabel.parentElement as HTMLElement).getByRole('spinbutton')
  const rateLabel = screen.getByText('Exchange Rate (to LKR) *')
  const rateInput = within(rateLabel.parentElement as HTMLElement).getByRole('spinbutton')

  await user.type(fobInput, fob)
  await user.type(rateInput, rate)
}

beforeEach(() => {
  jest.clearAllMocks()
  recordedRequests = []
  nextCreateHandler = null
  nextCalculateTaxHandler = null
  nextUpdateHandler = null
  setupFetchMock()
})

afterEach(() => {
  cleanup()
})

describe('NewImportPage save after calculate', () => {
  it('updates the existing import via PUT instead of creating a second record when Save Import follows Calculate Taxes (B-t1)', async () => {
    const user = userEvent.setup({ delay: null })
    render(<NewImportPage />)

    await waitFor(() => {
      expect(recordedRequests.some((r) => r.url === '/api/vehicle-makes')).toBe(true)
    })

    await fillRequiredCifFields(user, '25000', '300')

    await user.click(screen.getByRole('button', { name: /Calculate Taxes/i }))

    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /Save Import/i }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${CREATED_IMPORT_ID}`)
    })

    const createPosts = recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')
    const updatePuts = recordedRequests.filter(
      (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && r.method === 'PUT',
    )

    expect(createPosts).toHaveLength(1)
    expect(updatePuts).toHaveLength(1)

    const putBody = updatePuts[0].body as Record<string, unknown>
    expect(putBody.fobValue).toBe(25000)
    expect(putBody.exchangeRate).toBe(300)
    expect(putBody).not.toHaveProperty('status')
    expect(createPosts[0].body).toMatchObject({ status: 'pending' })
    expect(putBody.customsImportDuty).toBe(sampleBreakdown.customsImportDuty)
    expect(putBody.customsImportDutyRate).toBe(sampleBreakdown.customsImportDutyRate)
    expect(putBody.surcharge).toBe(sampleBreakdown.surcharge)
    expect(putBody.surchargeRate).toBe(sampleBreakdown.surchargeRate)
    expect(putBody.exciseDuty).toBe(sampleBreakdown.exciseDuty)
    expect(putBody.exciseDutyRate).toBe(sampleBreakdown.exciseDutyRate)
    expect(putBody.luxuryTax).toBe(sampleBreakdown.luxuryTax)
    expect(putBody.luxuryTaxRate).toBe(sampleBreakdown.luxuryTaxRate)
    expect(putBody.vatAmount).toBe(sampleBreakdown.vatAmount)
    expect(putBody.vatRate).toBe(sampleBreakdown.vatRate)
    expect(putBody.palCharge).toBe(sampleBreakdown.palCharge)
    expect(putBody.cessFee).toBe(sampleBreakdown.cessFee)
    expect(putBody.totalTaxes).toBe(sampleBreakdown.totalTaxes)
    expect(putBody.totalLandedCost).toBe(sampleBreakdown.totalLandedCost)

    expect(mockToast.success).toHaveBeenCalledWith('Import IMP-1 saved successfully')
  })

  // Pins unchanged behaviour when saving directly without calculating taxes first.
  it('creates a new import via POST and navigates when saving without calculating first (B-t2)', async () => {
    const user = userEvent.setup({ delay: null })
    nextCreateHandler = () =>
      ({
        ok: true,
        status: 201,
        json: async () => ({ id: NEW_IMPORT_ID, importNo: 'IMP-NEW' }),
      }) as Response

    render(<NewImportPage />)

    await fillRequiredCifFields(user, '18000', '310')

    await user.click(screen.getByRole('button', { name: /Save Import/i }))

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${NEW_IMPORT_ID}`)
    })

    const createPosts = recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')
    const puts = recordedRequests.filter((r) => r.method === 'PUT')

    expect(createPosts).toHaveLength(1)
    expect(puts).toHaveLength(0)
    expect(createPosts[0].body).toMatchObject({ status: 'pending' })
    expect(mockToast.success).toHaveBeenCalledWith('Import IMP-NEW created successfully')
  })

  it('guards same-tick double clicks on Calculate Taxes and Save Import with a single POST and no PUT (T1)', async () => {
    const user = userEvent.setup({ delay: null })
    const deferredCreate = createDeferred<Response>()
    nextCreateHandler = () => deferredCreate.promise

    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    const calculateBtn = screen.getByRole('button', { name: /Calculate Taxes/i })
    const saveBtn = screen.getByRole('button', { name: /Save Import/i })

    act(() => {
      fireEvent.click(calculateBtn)
      fireEvent.click(saveBtn)
    })

    await waitFor(() => {
      expect(recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')).toHaveLength(1)
    })

    expect(calculateBtn).toBeDisabled()
    expect(saveBtn).toBeDisabled()

    deferredCreate.resolve({
      ok: true,
      status: 201,
      json: async () => ({ id: CREATED_IMPORT_ID, importNo: 'IMP-1' }),
    } as Response)

    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
      expect(calculateBtn).toBeEnabled()
      expect(saveBtn).toBeEnabled()
    })

    const createPosts = recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')
    const puts = recordedRequests.filter((r) => r.method === 'PUT')
    expect(createPosts).toHaveLength(1)
    expect(puts).toHaveLength(0)
  })

  it('disables Calculate Taxes while a Save POST is pending and navigates after it resolves (T2)', async () => {
    const user = userEvent.setup({ delay: null })
    const deferredCreate = createDeferred<Response>()
    nextCreateHandler = () => deferredCreate.promise

    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    const calculateBtn = screen.getByRole('button', { name: /Calculate Taxes/i })
    const saveBtn = screen.getByRole('button', { name: /Save Import/i })

    await user.click(saveBtn)

    await waitFor(() => {
      expect(recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')).toHaveLength(1)
    })

    expect(calculateBtn).toBeDisabled()
    expect(saveBtn).toBeDisabled()

    deferredCreate.resolve({
      ok: true,
      status: 201,
      json: async () => ({ id: NEW_IMPORT_ID, importNo: 'IMP-NEW' }),
    } as Response)

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${NEW_IMPORT_ID}`)
    })
  })

  it('sends PUT to created id when calculate-tax fails after create succeeds (T3)', async () => {
    const user = userEvent.setup({ delay: null })
    nextCalculateTaxHandler = () =>
      ({
        ok: false,
        status: 500,
        json: async () => ({ error: 'x' }),
      }) as Response

    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    await user.click(screen.getByRole('button', { name: /Calculate Taxes/i }))

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('x')
    })

    const saveBtn = screen.getByRole('button', { name: /Save Import/i })
    await waitFor(() => {
      expect(saveBtn).toBeEnabled()
    })

    await user.click(saveBtn)

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${CREATED_IMPORT_ID}`)
    })

    const createPosts = recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')
    const updatePuts = recordedRequests.filter(
      (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && r.method === 'PUT',
    )
    expect(createPosts).toHaveLength(1)
    expect(updatePuts).toHaveLength(1)
  })

  it('shows error toast, re-enables buttons, and retries PUT without POST when PUT fails (T4)', async () => {
    const user = userEvent.setup({ delay: null })
    nextUpdateHandler = () =>
      ({
        ok: false,
        status: 500,
        json: async () => ({}),
      }) as Response

    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    const calculateBtn = screen.getByRole('button', { name: /Calculate Taxes/i })
    const saveBtn = screen.getByRole('button', { name: /Save Import/i })

    await user.click(calculateBtn)
    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
    })

    await user.click(saveBtn)

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('Failed to save import')
      expect(calculateBtn).toBeEnabled()
      expect(saveBtn).toBeEnabled()
    })
    expect(mockPush).not.toHaveBeenCalled()

    await user.click(saveBtn)

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${CREATED_IMPORT_ID}`)
    })

    const createPosts = recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')
    const updatePuts = recordedRequests.filter(
      (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && r.method === 'PUT',
    )
    expect(createPosts).toHaveLength(1)
    expect(updatePuts).toHaveLength(2)
  })

  // Pins unchanged recalculation behaviour while verifying inFlightRef resets in finally.
  it('calls only /api/vehicle-imports/<id>/calculate-tax on a second Calculate Taxes click after the first finishes (B-t4)', async () => {
    const user = userEvent.setup({ delay: null })
    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    const calculateBtn = screen.getByRole('button', { name: /Calculate Taxes/i })
    await user.click(calculateBtn)

    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
      expect(calculateBtn).toBeEnabled()
    })

    const requestsAfterFirst = recordedRequests.length

    await user.click(calculateBtn)

    await waitFor(() => {
      expect(
        recordedRequests.filter(
          (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}/calculate-tax` && r.method === 'POST',
        ),
      ).toHaveLength(2)
    })

    const secondClickRequests = recordedRequests.slice(requestsAfterFirst)
    expect(secondClickRequests).toHaveLength(1)
    expect(secondClickRequests[0]).toMatchObject({
      url: `/api/vehicle-imports/${CREATED_IMPORT_ID}/calculate-tax`,
      method: 'POST',
    })
    expect(recordedRequests.filter((r) => r.url === '/api/vehicle-imports' && r.method === 'POST')).toHaveLength(1)
  })

  it('sends a PUT body accepted by updateVehicleImportSchema with null optional empty fields after calculating taxes (B-t5 / T6)', async () => {
    const user = userEvent.setup({ delay: null })
    render(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '300')

    await user.click(screen.getByRole('button', { name: /Calculate Taxes/i }))
    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /Save Import/i }))
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${CREATED_IMPORT_ID}`)
    })

    const updatePuts = recordedRequests.filter(
      (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && r.method === 'PUT',
    )
    expect(updatePuts).toHaveLength(1)

    const putBody = updatePuts[0].body as Record<string, unknown>
    expect(putBody.supplierId).toBeNull()
    expect(putBody.importCountry).toBeNull()
    expect(putBody.billOfLadingNo).toBeNull()
    expect(putBody.lcNo).toBeNull()
    expect(putBody.customsDeclarationNo).toBeNull()
    expect(putBody.portOfEntry).toBeNull()

    const parsed = updateVehicleImportSchema.safeParse(putBody)
    expect(parsed.success).toBe(true)
  })
})
