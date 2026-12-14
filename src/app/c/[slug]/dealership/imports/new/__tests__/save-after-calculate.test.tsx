import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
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

jest.mock('@/components/providers/CompanyContextProvider', () => {
  const useCompany = () => ({
    tenantId: 'tenant-1',
    tenantSlug: 'acme',
    tenantName: 'Acme Motors',
    businessType: 'dealership',
    role: 'owner',
    isOwner: true,
    currency: 'KWD',
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '12h',
  })
  return { useCompany, useCompanyOptional: useCompany }
})

const mockToast = {
  success: jest.fn(),
  error: jest.fn(),
  warning: jest.fn(),
  info: jest.fn(),
}

jest.mock('@/components/ui/toast', () => ({
  toast: mockToast,
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false }),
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
  currency: 'KWD',
  cifValueOriginal: '25000.000',
  cifValueLocal: '7500.000',
  customsDutyRate: '5.00',
  customsDuty: '375.000',
  totalTaxes: '375.000',
  additionalCosts: '0.000',
  totalLandedCost: '7875.000',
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

async function fillRequiredCifFields(user: ReturnType<typeof userEvent.setup>, fob = '25000', rate = '0.3') {
  const fobLabel = screen.getByText('FOB Value *')
  const fobInput = within(fobLabel.parentElement as HTMLElement).getByRole('spinbutton')
  const rateLabel = screen.getByText('Exchange rate (to KWD) *')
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
  it('prefills customs duty rate at 5.00 and sets source-currency step on CIF inputs vs company-currency step on additional costs', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    const dutyRateInput = within(screen.getByText('Customs Duty Rate (%)').parentElement as HTMLElement).getByRole('spinbutton')
    const additionalInput = within(screen.getByText('Additional Costs (KWD)').parentElement as HTMLElement).getByRole('spinbutton')
    const cifCurrencySelect = within(screen.getByText('CIF Currency').parentElement as HTMLElement).getByRole('combobox')

    expect(fobInput).toHaveAttribute('step', '0.01')
    expect(additionalInput).toHaveAttribute('step', '0.001')
    expect(dutyRateInput).toHaveValue(5)

    await user.selectOptions(cifCurrencySelect, 'KWD')
    expect(fobInput).toHaveAttribute('step', '0.001')

    const rateInput = within(screen.getByText('Exchange rate (to KWD) *').parentElement as HTMLElement).getByRole('spinbutton')
    expect(rateInput).toHaveValue(1)
    expect(rateInput).toBeDisabled()
  })

  it('updates the existing import via PUT instead of creating a second record when Save Import follows Calculate Taxes (B-t1)', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    await waitFor(() => {
      expect(recordedRequests.some((r) => r.url === '/api/vehicle-makes')).toBe(true)
    })

    await fillRequiredCifFields(user, '25000', '0.3')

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
    expect(putBody.fobValue).toBe('25000.00')
    expect(putBody.exchangeRate).toBe('0.300000')
    expect(putBody).not.toHaveProperty('status')
    expect(createPosts[0].body).toMatchObject({ status: 'pending' })
    expect(putBody.cifValueLocal).toBe(sampleBreakdown.cifValueLocal)
    expect(putBody.customsImportDuty).toBe(sampleBreakdown.customsDuty)
    expect(putBody.customsImportDutyRate).toBe(sampleBreakdown.customsDutyRate)
    expect(putBody.totalTaxes).toBe(sampleBreakdown.totalTaxes)
    expect(putBody.additionalCosts).toBe(sampleBreakdown.additionalCosts)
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

    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '18000', '0.31')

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

    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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

    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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

    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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

    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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
    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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
    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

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

  it('invalidates preview and sends updated FOB, duty rate, and additional costs without stale breakdown when edited after Calculate', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '25000', '0.3')

    await user.click(screen.getByRole('button', { name: /Calculate Taxes/i }))
    await waitFor(() => {
      expect(screen.getByText('Total Landed Cost')).toBeInTheDocument()
    })

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    const dutyRateInput = within(screen.getByText('Customs Duty Rate (%)').parentElement as HTMLElement).getByRole('spinbutton')
    const additionalInput = within(screen.getByText('Additional Costs (KWD)').parentElement as HTMLElement).getByRole('spinbutton')

    await user.clear(fobInput)
    await user.type(fobInput, '30000')
    expect(screen.queryByText('Total Landed Cost')).not.toBeInTheDocument()

    await user.clear(dutyRateInput)
    await user.type(dutyRateInput, '12.5')
    await user.type(additionalInput, '250.500')

    await user.click(screen.getByRole('button', { name: /Save Import/i }))
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/c/acme/dealership/imports/${CREATED_IMPORT_ID}`)
    })

    const updatePuts = recordedRequests.filter(
      (r) => r.url === `/api/vehicle-imports/${CREATED_IMPORT_ID}` && r.method === 'PUT',
    )
    expect(updatePuts).toHaveLength(1)

    const putBody = updatePuts[0].body as Record<string, unknown>
    expect(putBody.fobValue).toBe('30000.00')
    expect(putBody.customsImportDutyRate).toBe('12.50')
    expect(putBody.additionalCosts).toBe('250.500')
    expect(putBody).not.toHaveProperty('customsImportDuty')
    expect(putBody).not.toHaveProperty('totalTaxes')
    expect(putBody).not.toHaveProperty('totalLandedCost')
  })

  it('rejects 3-decimal USD FOB in a KWD company and previews 2-decimal USD consistently', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    await fillRequiredCifFields(user, '100.125', '0.3')

    expect(screen.getByText('Enter a valid USD amount (up to 2 decimals)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Calculate Taxes/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeDisabled()

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    await user.clear(fobInput)
    await user.type(fobInput, '100.12')

    expect(screen.queryByText('Enter a valid USD amount (up to 2 decimals)')).not.toBeInTheDocument()
    expect(screen.getByText('USD 100.12')).toBeInTheDocument()
    expect(screen.getByText('KWD 30.036')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Calculate Taxes/i })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeEnabled()
  })

  it('enforces 0 decimals for JPY and 3 decimals for JOD with matching step and formatting', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    const rateInput = within(screen.getByText('Exchange rate (to KWD) *').parentElement as HTMLElement).getByRole('spinbutton')
    const cifCurrencySelect = within(screen.getByText('CIF Currency').parentElement as HTMLElement).getByRole('combobox')

    await user.selectOptions(cifCurrencySelect, 'JPY')
    expect(fobInput).toHaveAttribute('step', '1')

    await user.type(fobInput, '1500000.55')
    await user.type(rateInput, '0.002')
    expect(screen.getByText('Enter a valid JPY amount (0 decimals)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeDisabled()

    await user.clear(fobInput)
    await user.type(fobInput, '1500000')
    expect(screen.queryByText('Enter a valid JPY amount (0 decimals)')).not.toBeInTheDocument()
    expect(screen.getByText('JPY 1,500,000')).toBeInTheDocument()
    expect(screen.getByText('KWD 3,000.000')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeEnabled()

    await user.selectOptions(cifCurrencySelect, 'JOD')
    expect(fobInput).toHaveAttribute('step', '0.001')
    await user.clear(fobInput)
    await user.type(fobInput, '100.125')
    await user.clear(rateInput)
    await user.type(rateInput, '0.433')
    expect(screen.getByText('JOD 100.125')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeEnabled()
  })

  it('does not leave exchange rate stuck at 1 after selecting company currency and switching back', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    const rateInput = within(screen.getByText('Exchange rate (to KWD) *').parentElement as HTMLElement).getByRole('spinbutton')
    const cifCurrencySelect = within(screen.getByText('CIF Currency').parentElement as HTMLElement).getByRole('combobox')

    await user.type(fobInput, '1000')
    await user.selectOptions(cifCurrencySelect, 'KWD')
    expect(rateInput).toHaveValue(1)
    expect(rateInput).toBeDisabled()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeEnabled()

    await user.selectOptions(cifCurrencySelect, 'USD')
    expect(rateInput).toBeEnabled()
    expect(rateInput).toHaveValue(null)
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Calculate Taxes/i })).toBeDisabled()
  })

  it('rejects -0 and trailing decimal dot using shared server validation rules', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<NewImportPage />)

    const fobInput = within(screen.getByText('FOB Value *').parentElement as HTMLElement).getByRole('spinbutton')
    const rateInput = within(screen.getByText('Exchange rate (to KWD) *').parentElement as HTMLElement).getByRole('spinbutton')
    await user.type(rateInput, '0.307')

    fireEvent.change(fobInput, { target: { value: '-0' } })
    expect(screen.getByText('Enter a valid USD amount (up to 2 decimals)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeDisabled()

    fireEvent.change(fobInput, { target: { value: '100.' } })
    expect(screen.getByRole('button', { name: /Save Import/i })).toBeDisabled()
  })
})
