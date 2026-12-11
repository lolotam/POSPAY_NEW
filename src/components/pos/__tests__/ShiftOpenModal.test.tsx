import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ShiftOpenModal } from '@/components/pos/ShiftOpenModal'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
}))

// The role of the session is a variable of the suite: the screen of the
// register tells the cashier and the manager different things (QA-029).
let mockSessionRole = 'owner'

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: mockSessionRole } }, status: 'authenticated' }),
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
    mockSessionRole = 'owner'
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

  it('keeps the currency of the company clear of the opening balance digits', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: PROFILES }) })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const input = (await screen.findAllByRole('spinbutton'))[0]
    const field = input.parentElement as HTMLElement
    const prefix = field.querySelector('span') as HTMLElement
    expect(prefix).toHaveTextContent('KWD')
    // The prefix stands in the flow of the field, beside the digits, so a code
    // of three letters never covers what the cashier types.
    expect(prefix).not.toHaveClass('absolute')
    expect(field).toHaveClass('flex', 'items-center')
    // The digits take the rest of the field, so they start after the prefix.
    expect(input).toHaveClass('flex-1', 'min-w-0')
    expect(input.className).not.toMatch(/ps-/)
  })

  it('asks the cashier for a register and gives the manager the place where it is assigned (QA-029)', async () => {
    // The API answers that the cashier has no register.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ profile: null, profiles: [], needsSetup: true }),
    })

    mockSessionRole = 'cashier'
    const cashier = render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    expect(
      await screen.findByText('Ask your manager to assign you a POS profile'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    cashier.unmount()

    mockSessionRole = 'owner'
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ profile: null, profiles: [], needsSetup: true }),
    })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const link = await screen.findByRole('link', { name: /Assign a POS profile/i })
    expect(link).toHaveAttribute('href', '/c/test-shop/settings/pos-profiles')
  })

  it('asks the cashier for a register in Arabic too (QA-029)', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ profile: null, profiles: [], needsSetup: true }),
    })

    mockSessionRole = 'cashier'
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(
      await screen.findByText('اطلب من مديرك إسنادك إلى ملف نقطة بيع'),
    ).toBeInTheDocument()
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
