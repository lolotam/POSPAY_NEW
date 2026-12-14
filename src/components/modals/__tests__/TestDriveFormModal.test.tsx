import userEvent from '@testing-library/user-event'
import { screen, waitFor, fireEvent } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { toast } from '@/components/ui/toast'
import { TestDriveFormModal } from '../TestDriveFormModal'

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
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      value: () => [],
    })
  }
})

const VEHICLES = [
  {
    id: 'v1',
    stockNo: 'STK-000001',
    make: 'Toyota',
    model: 'Corolla',
    makeName: 'Toyota',
    modelName: 'Corolla',
    year: 2024,
  },
  {
    id: 'v2',
    stockNo: 'STK-000002',
    make: null,
    model: null,
    year: 2023,
  },
]

const STAFF = [{ id: 'u1', name: 'Sales Rep One' }]

function reply(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

describe('the vehicle of a test drive', () => {
  let saveResponse: Response
  let posted: { url: string; body: Record<string, unknown> } | null

  beforeEach(() => {
    saveResponse = reply({ id: 'td-1' })
    posted = null
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('/api/vehicle-inventory')) return reply(VEHICLES)
      if (url.startsWith('/api/users/directory')) return reply(STAFF)
      if (init?.body) {
        posted = { url, body: JSON.parse(String(init.body)) }
        return saveResponse
      }
      return reply({})
    }) as unknown as typeof fetch
  })

  it('names the vehicle in the list of the picker', async () => {
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)

    const option = await screen.findByRole('option', {
      name: 'STK-000001 - 2024 Toyota Corolla',
    })
    expect(option).toBeInTheDocument()
  })

  it('never names a vehicle with undefined', async () => {
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    const names = screen
      .getAllByRole('option')
      .map((option) => option.textContent ?? '')
    expect(names.some((name) => name.includes('undefined'))).toBe(false)
  })

  it('offers the staff of the company for the salesperson', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    await user.click(screen.getAllByRole('combobox').find((el) => el.tagName === 'INPUT')!)
    expect(await screen.findByRole('option', { name: /Sales Rep One/ })).toBeInTheDocument()
  })

  it('shows the server?s salesperson validation message in a toast', async () => {
    const error = 'Salesperson must match one staff member'
    saveResponse = reply({ error }, 400)
    const onSuccess = jest.fn()
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={onSuccess} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    fireEvent.change(screen.getByLabelText(/Customer Name/), { target: { value: 'Customer One' } })
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: '2026-12-20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schedule Test Drive' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(error))
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('sends the id of the staff member that was picked', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    fireEvent.change(screen.getByLabelText(/Customer Name/), { target: { value: 'Customer One' } })
    fireEvent.change(screen.getByLabelText(/Date/), { target: { value: '2026-12-20' } })
    await user.click(screen.getAllByRole('combobox').find((el) => el.tagName === 'INPUT')!)
    await user.click(await screen.findByRole('option', { name: /Sales Rep One/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Schedule Test Drive' }))

    await waitFor(() => expect(posted).not.toBeNull())
    expect(posted!.url).toBe('/api/test-drives')
    expect(posted!.body.salespersonId).toBe('u1')
    expect(posted!.body.salesperson).toBeUndefined()
  })

  it('sends the id of the member a saved record names when nobody changes it', async () => {
    const editItem = {
      id: 'td-1', vehicleInventoryId: 'v1', customerName: 'Customer One', customerPhone: null,
      customerEmail: null, scheduledDate: '2026-12-20', scheduledTime: null, durationMinutes: 30,
      salesperson: 'Sales Rep One', status: 'scheduled', notes: null,
    }
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} editItem={editItem} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    fireEvent.click(screen.getByRole('button', { name: /Update/ }))

    await waitFor(() => expect(posted).not.toBeNull())
    expect(posted!.body.salesperson).toBeUndefined()
    expect(posted!.body.salespersonId).toBe('u1')
  })

  it('clears the salesperson of a saved record when the field is emptied', async () => {
    const user = userEvent.setup({ delay: null })
    const editItem = {
      id: 'td-1', vehicleInventoryId: 'v1', customerName: 'Customer One', customerPhone: null,
      customerEmail: null, scheduledDate: '2026-12-20', scheduledTime: null, durationMinutes: 30,
      salesperson: 'Sales Rep One', status: 'scheduled', notes: null,
    }
    renderWithIntl(<TestDriveFormModal isOpen onClose={() => {}} onSuccess={() => {}} editItem={editItem} />)

    await screen.findByRole('option', { name: 'STK-000001 - 2024 Toyota Corolla' })
    const input = screen.getAllByRole('combobox').find((el) => el.tagName === 'INPUT')!
    await waitFor(() => expect(input).toHaveValue('Sales Rep One'))
    await user.clear(input)
    fireEvent.click(screen.getByRole('button', { name: /Update/ }))

    await waitFor(() => expect(posted).not.toBeNull())
    expect(posted!.body.salespersonId).toBeNull()
  })
})
