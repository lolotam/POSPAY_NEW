import { screen, waitFor, fireEvent } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { VehicleInventoryFormModal } from '../VehicleInventoryFormModal'
import { createVehicleInventorySchema } from '@/lib/validation/schemas/vehicles'

jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD', symbol: 'KWD' }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))


// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries and geometry.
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
    Object.defineProperty(performance, 'getEntriesByType', { configurable: true, value: () => [] })
  }
})

const MAKE_ID = '11111111-1111-4111-8111-111111111111'
const MODEL_ID = '22222222-2222-4222-8222-222222222222'

function reply(body: unknown, status: number) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

describe('VehicleInventoryFormModal add path', () => {
  let posted: { url: string; body: Record<string, unknown> } | null
  let postStatus: number
  let postBody: unknown

  beforeEach(() => {
    posted = null
    postStatus = 201
    postBody = { id: 'v1' }
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/vehicle-makes')) return reply([{ id: MAKE_ID, name: 'Toyota' }], 200)
      if (url.startsWith('/api/vehicle-models')) return reply([{ id: MODEL_ID, name: 'Camry', makeId: MAKE_ID }], 200)
      posted = { url, body: JSON.parse(String(init?.body)) }
      return reply(postBody, postStatus)
    }) as unknown as typeof fetch
  })

  async function fillAndSubmit(year: string) {
    renderWithIntl(<VehicleInventoryFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)
    await screen.findByRole('option', { name: 'Toyota' })
    fireEvent.change(screen.getByLabelText(/Make/), { target: { value: MAKE_ID } })
    await screen.findByRole('option', { name: 'Camry' })
    fireEvent.change(screen.getByLabelText(/Model/), { target: { value: MODEL_ID } })
    if (year) fireEvent.change(screen.getByLabelText(/Year/), { target: { value: year } })
    fireEvent.click(screen.getByRole('button', { name: 'Add Vehicle' }))
  }

  it('posts identifiers and a numeric year that the create schema accepts', async () => {
    await fillAndSubmit('2024')
    await waitFor(() => expect(posted).not.toBeNull())
    expect(posted!.url).toBe('/api/vehicle-inventory')
    const stripped = Object.fromEntries(Object.entries(posted!.body).filter(([, v]) => v !== null && v !== ''))
    const result = createVehicleInventorySchema.safeParse(stripped)
    expect(result.success).toBe(true)
    expect(posted!.body.makeId).toBe(MAKE_ID)
    expect(posted!.body.modelId).toBe(MODEL_ID)
  })

  it('without a year it shows the field error and sends nothing', async () => {
    await fillAndSubmit('')
    expect(await screen.findByText('Enter a year between 1900 and 2100.')).toBeInTheDocument()
    expect(posted).toBeNull()
  })

  it('a refusal of the route is shown next to the field, not as a bare "Validation failed"', async () => {
    postStatus = 400
    postBody = { error: 'Validation failed', details: [{ field: 'modelId', message: 'expected string, received undefined' }] }
    await fillAndSubmit('2024')
    expect(await screen.findByText('Select a model.')).toBeInTheDocument()
    expect(screen.queryByText('Validation failed')).not.toBeInTheDocument()
  })
})
