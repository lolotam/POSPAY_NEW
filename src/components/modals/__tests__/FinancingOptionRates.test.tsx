import { screen, waitFor, fireEvent } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { FinancingOptionFormModal } from '../FinancingOptionFormModal'
import { createFinancingOptionSchema } from '@/lib/validation/schemas/dealership'

jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD', symbol: 'KWD' }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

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

describe('FinancingOptionFormModal rate range (journey: Rate Range showed "-")', () => {
  it('sends Min/Max rate under the names the route reads, and the route keeps them', async () => {
    let body: Record<string, unknown> | null = null
    global.fetch = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      body = JSON.parse(String(init?.body))
      return { ok: true, status: 201, json: async () => ({ id: 'f1' }) } as Response
    }) as unknown as typeof fetch

    renderWithIntl(<FinancingOptionFormModal isOpen onClose={() => {}} onSuccess={() => {}} />)
    fireEvent.change(screen.getByLabelText(/Lender Name/), { target: { value: 'Gulf Bank' } })
    fireEvent.change(screen.getByLabelText(/Min Rate/), { target: { value: '4.5' } })
    fireEvent.change(screen.getByLabelText(/Max Rate/), { target: { value: '9' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add Lender' }))

    await waitFor(() => expect(body).not.toBeNull())
    const parsed = createFinancingOptionSchema.parse(
      Object.fromEntries(Object.entries(body!).filter(([, v]) => v !== null && v !== '')),
    )
    expect(parsed.interestRateMin).toBe(4.5)
    expect(parsed.interestRateMax).toBe(9)
  })
})
