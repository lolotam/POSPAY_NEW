import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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
  locale: 'en',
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

    // The opening amounts are typed as exact decimal text: a third decimal of a
    // Kuwaiti dinar is never rounded on the way to the drawer. Every field is
    // named by the method it belongs to.
    const cashInput = await screen.findByLabelText('نقداً')
    const transferInput = await screen.findByLabelText('تحويل بنكي')
    fireEvent.change(cashInput, { target: { value: '50' } })
    fireEvent.change(transferInput, { target: { value: '15' } })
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
        { paymentMethod: 'cash', amount: '50.000' },
        { paymentMethod: 'bank_transfer', amount: '15.000' },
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

    // The amount is an editable decimal text, not a number field: a fil typed
    // as 0.001 has to reach the drawer as it was typed.
    const input = (await screen.findByLabelText('Cash')) as HTMLInputElement
    expect(input.type).toBe('text')
    expect(input).toHaveAttribute('inputmode', 'decimal')

    // The English UI uses the company's ISO currency code as the prefix.
    const field = input.parentElement as HTMLElement
    const prefix = field.querySelector('span') as HTMLElement
    expect(prefix).toHaveTextContent('KWD')
    // The prefix stands in the flow of the field, beside the digits, so it
    // never covers what the cashier types.
    expect(prefix).not.toHaveClass('absolute')
    expect(field).toHaveClass('flex', 'items-center')
    // The digits take the rest of the field, so they start after the prefix.
    expect(input).toHaveClass('flex-1', 'min-w-0')
    expect(input.className).not.toMatch(/ps-/)

    // A single fil survives the field.
    fireEvent.change(input, { target: { value: '0.001' } })
    expect(input.value).toBe('0.001')
  })

  it('keeps the currency of a second company beside the opening balance too', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: PROFILES }) })

    // The symbol and the decimals come from the company, never from a fixed
    // dinar or a dollar sign.
    render(
      <CompanyContextProvider value={{ ...KWD_COMPANY, currency: 'SAR' }}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const input = (await screen.findByLabelText('Cash')) as HTMLInputElement
    expect(input.type).toBe('text')

    const prefix = (input.parentElement as HTMLElement).querySelector('span') as HTMLElement
    expect(prefix).toHaveTextContent('SAR')
    // Two decimals, the minor unit of the riyal.
    expect(input).toHaveAttribute('placeholder', '0.00')

    fireEvent.change(input, { target: { value: '12.50' } })
    expect(input.value).toBe('12.50')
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

  it('blocks the submit while an opening amount is not money (fix round 2, P1-5)', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: PROFILES }) })

    const onShiftOpened = jest.fn()
    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={onShiftOpened} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    // Four decimals: the money module refuses it for a three-decimal currency.
    const cashInput = await screen.findByLabelText('Cash')
    fireEvent.change(cashInput, { target: { value: '12.3456' } })
    fireEvent.click(screen.getByRole('button', { name: 'Open Shift' }))

    // The cashier is told, on the field and on the form, and nothing is sent:
    // the amount is never dropped in silence.
    await waitFor(() => {
      expect(screen.getAllByText('Enter a valid amount.')).toHaveLength(2)
    })
    expect(onShiftOpened).not.toHaveBeenCalled()
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === '/api/pos-opening-entries' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(postCall).toBeUndefined()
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

describe('ShiftOpenModal controls (T006)', () => {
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

  const TWO_PROFILES = [
    {
      id: 'prof-1',
      name: 'Main Register',
      code: 'POS-1',
      status: 'active',
      isDefault: true,
      warehouse: { id: 'wh-1', name: 'Main Warehouse' },
      paymentMethods: [{ id: 'pm-1', paymentMethod: 'cash', isDefault: true }],
    },
    {
      id: 'prof-2',
      name: 'Garden Register',
      code: 'POS-2',
      status: 'active',
      isDefault: false,
      warehouse: { id: 'wh-2', name: 'Garden Warehouse' },
      paymentMethods: [{ id: 'pm-2', paymentMethod: 'card', isDefault: true }],
    },
  ]

  // Two registers of the same name, one in each warehouse: the name alone
  // never tells them apart.
  const SAME_NAME_PROFILES = [
    {
      id: 'prof-1',
      name: 'Register',
      code: 'POS-1',
      status: 'active',
      isDefault: true,
      warehouse: { id: 'wh-1', name: 'Main Warehouse' },
      paymentMethods: [{ id: 'pm-1', paymentMethod: 'cash', isDefault: true }],
    },
    {
      id: 'prof-2',
      name: 'Register',
      code: 'POS-2',
      status: 'active',
      isDefault: false,
      warehouse: { id: 'wh-2', name: 'Garden Warehouse' },
      paymentMethods: [{ id: 'pm-2', paymentMethod: 'card', isDefault: true }],
    },
  ]

  it('offers the profiles through a named SDK trigger with a 44px target', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: TWO_PROFILES }) })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const trigger = await screen.findByRole('combobox', { name: 'POS Profile *' })
    expect(trigger).toHaveAttribute('data-slot', 'select-trigger')
    expect(trigger).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(trigger.className).not.toMatch(/lg:min-h-0/)
  })

  it('gives the Cancel and Open Shift buttons a 44px target through the tablet widths', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: TWO_PROFILES }) })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const cancel = await screen.findByRole('button', { name: 'Cancel' })
    const submit = screen.getByRole('button', { name: 'Open Shift' })

    for (const button of [cancel, submit]) {
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
      expect(button.className).not.toMatch(/lg:min-h-0/)
      expect(button.className).not.toMatch(/min-h-11/)
    }
  })

  it('selects the second profile by keyboard and submits its balances', async () => {
    const user = userEvent.setup({ delay: null })
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ profiles: TWO_PROFILES }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'shift-new', status: 'open' }) })

    const onShiftOpened = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={onShiftOpened} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const trigger = await screen.findByRole('combobox', { name: 'POS Profile *' })

    // The keyboard picks the profile: the list opens on the chosen one and
    // the arrow moves to the next one.
    trigger.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    // The tender of the second profile replaces the tender of the first one:
    // the balances on the screen are never the balances of the register the
    // list opened on.
    const cardInput = await screen.findByLabelText('Card')
    expect(screen.queryByLabelText('Cash')).toBeNull()

    fireEvent.change(cardInput, { target: { value: '25' } })

    await user.click(screen.getByRole('button', { name: 'Open Shift' }))

    await waitFor(() => expect(onShiftOpened).toHaveBeenCalledTimes(1))

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/pos-opening-entries' && init?.method === 'POST',
    )
    expect(JSON.parse(String((postCall as [string, RequestInit])[1].body))).toEqual({
      posProfileId: 'prof-2',
      openingBalances: [{ paymentMethod: 'card', amount: '25.000' }],
      notes: null,
    })
  })

  it('names the warehouse of the register in the closed trigger', async () => {
    const user = userEvent.setup({ delay: null })
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ profiles: SAME_NAME_PROFILES }),
    })

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ShiftOpenModal isOpen onClose={jest.fn()} onShiftOpened={jest.fn()} />
      </CompanyContextProvider>,
      { locale: 'en' },
    )

    const trigger = await screen.findByRole('combobox', { name: 'POS Profile *' })

    // The two registers carry the same name: the warehouse of the register
    // tells them apart.
    await waitFor(() => expect(trigger).toHaveTextContent('Main Warehouse'))

    await user.click(trigger)
    const option = await screen.findByRole('option', { name: /Garden Warehouse/ })
    await user.click(option)

    await waitFor(() => expect(trigger).toHaveTextContent('Garden Warehouse'))
    expect(trigger).not.toHaveTextContent('Main Warehouse')
  })
})
