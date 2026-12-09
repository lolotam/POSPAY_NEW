import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ShiftOpenModal } from '@/components/pos/ShiftOpenModal'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const PROFILES = [
  {
    id: 'prof-1',
    name: 'Main Register',
    code: 'POS-1',
    status: 'active',
    isDefault: true,
    warehouse: { id: 'wh-1', name: 'Main Warehouse' },
    paymentMethods: [
      { id: 'pm-1', paymentMethod: 'cash', isDefault: true },
      { id: 'pm-2', paymentMethod: 'card', isDefault: false },
      { id: 'pm-3', paymentMethod: 'bank_transfer', isDefault: false },
      { id: 'pm-4', paymentMethod: 'credit', isDefault: false },
      { id: 'pm-5', paymentMethod: 'custom_pos', isDefault: false },
    ],
  },
]

describe('ShiftOpenModal', () => {
  const fetchMock = jest.fn()

  beforeAll(() => {
    Element.prototype.getAnimations = () => []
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

  beforeEach(() => {
    fetchMock.mockReset()
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('translates shift open labels in Arabic, keeps raw fallback tender, and submits raw paymentMethod codes', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: PROFILES }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'shift-new', status: 'open' }) })

    const onShiftOpened = jest.fn()
    const onClose = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={onClose} onShiftOpened={onShiftOpened} />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('ملف نقطة البيع *')).toBeInTheDocument()
    expect(await screen.findByText('نقداً')).toBeInTheDocument()
    expect(screen.getByText('الأرصدة الافتتاحية')).toBeInTheDocument()
    expect(screen.getByText('بطاقة')).toBeInTheDocument()
    expect(screen.getByText('تحويل بنكي')).toBeInTheDocument()
    expect(screen.getByText('رصيد المتجر')).toBeInTheDocument()
    expect(screen.getByText('custom_pos')).toBeInTheDocument()

    const inputs = screen.getAllByRole('spinbutton')
    fireEvent.change(inputs[0], { target: { value: '50' } })
    fireEvent.change(inputs[2], { target: { value: '15' } })
    fireEvent.change(screen.getByPlaceholderText('أي ملاحظات حول هذه الوردية...'), {
      target: { value: 'وردية الصباح' },
    })

    fireEvent.click(screen.getByRole('button', { name: 'فتح وردية' }))

    await waitFor(() => expect(onShiftOpened).toHaveBeenCalledTimes(1))
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/pos-opening-entries' && init?.method === 'POST',
    )
    expect(postCall).toBeDefined()
    expect(JSON.parse(String((postCall as [string, RequestInit])[1].body))).toEqual({
      posProfileId: 'prof-1',
      openingBalances: [
        { paymentMethod: 'cash', amount: 50 },
        { paymentMethod: 'bank_transfer', amount: 15 },
      ],
      notes: 'وردية الصباح',
    })
  })

  it('keeps the English shift open payment method labels intact', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: PROFILES }) })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(await screen.findByText('POS Profile *')).toBeInTheDocument()
    expect(await screen.findByText('Bank Transfer')).toBeInTheDocument()
    expect(screen.getByText('Store Credit')).toBeInTheDocument()
    expect(screen.getByText('custom_pos')).toBeInTheDocument()
  })
})
