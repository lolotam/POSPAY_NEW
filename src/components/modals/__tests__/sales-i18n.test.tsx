import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CancellationReasonModal } from '@/components/modals/CancellationReasonModal'
import { CustomerFormModal } from '@/components/modals/CustomerFormModal'
import { ItemModal } from '@/components/modals/ItemModal'
import { CategoryModal } from '@/components/modals/CategoryModal'
import { CreateSalesInvoiceModal } from '@/components/modals/CreateSalesInvoiceModal'
import { Field } from '@/components/ui/section-card'
import { buildItemSearchOption } from '@/lib/utils/item-display'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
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

const BASE_COMPANY: CompanyContext = {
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

function renderInCompany(
  ui: React.ReactElement,
  locale: 'en' | 'ar' = 'en',
  businessType = 'retail',
) {
  return renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, businessType }}>
      {ui}
    </CompanyContextProvider>,
    { locale },
  )
}

const mockFetch = jest.fn()

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockResolvedValue({ ok: true, json: async () => [] })
  global.fetch = mockFetch as unknown as typeof fetch
})

describe('sales namespace — cancellation reasons (A4)', () => {
  it('translates the built-in captions but submits the canonical English value', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    renderInCompany(
      <CancellationReasonModal isOpen onClose={jest.fn()} onConfirm={onConfirm} />,
      'ar',
    )

    await user.click(await screen.findByRole('button', { name: 'طلب العميل' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('Customer request')
  })

  it('submits the typed text for the free-text option', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    renderInCompany(
      <CancellationReasonModal isOpen onClose={jest.fn()} onConfirm={onConfirm} />,
      'ar',
    )

    await user.click(await screen.findByRole('button', { name: 'أخرى' }))
    await user.type(await screen.findByRole('textbox'), 'طلب العميل')
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('طلب العميل')
  })

  it('renders and submits a tenant reason named "Other" exactly, without opening free text', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [{ reason: 'Other' }, { reason: 'Customer request' }],
    })

    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="sales_invoice"
      />,
      'ar',
    )

    await user.click(await screen.findByRole('button', { name: 'Other' }))
    expect(screen.queryByRole('textbox')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))
    expect(onConfirm).toHaveBeenCalledWith('Other')
  })

  it('renders and submits a tenant reason named "Customer request" exactly', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [{ reason: 'Other' }, { reason: 'Customer request' }],
    })

    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="sales_invoice"
      />,
      'ar',
    )

    await user.click(await screen.findByRole('button', { name: 'Customer request' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('Customer request')
  })

  it.each([
    ['en', 'Customer request', 'Yes, Cancel Document'],
    ['ar', 'طلب العميل', 'نعم، ألغِ المستند'],
  ] as const)('localizes the known invoice void reason without changing its value in %s', async (locale, label, confirm) => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [{ reason: 'Customer request' }, { reason: 'Tenant custom reason' }],
    })
    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="sales_invoice"
        salesInvoiceCaptions
      />,
      locale,
    )
    expect(await screen.findByRole('button', { name: 'Tenant custom reason' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: label }))
    await user.click(screen.getByRole('button', { name: confirm }))
    expect(onConfirm).toHaveBeenCalledWith('Customer request')
  })

  it('keeps free-text Other separate when tenant reasons include "Other" in both Arabic and English', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirmAr = jest.fn()
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [{ reason: 'Other' }, { reason: 'Customer request' }],
    })

    const { unmount } = renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirmAr}
        documentType="sales_invoice"
      />,
      'ar',
    )

    // Both tenant "Other" and built-in free-text "أخرى" exist without colliding.
    expect(await screen.findByRole('button', { name: 'Other' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'أخرى' }))
    await user.type(await screen.findByRole('textbox'), 'سبب مخصص')
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))
    expect(onConfirmAr).toHaveBeenCalledWith('سبب مخصص')
    unmount()

    const onConfirmEn = jest.fn()
    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirmEn}
        documentType="sales_invoice"
      />,
      'en',
    )

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: 'Other' })).toHaveLength(2)
    })
    const otherButtons = screen.getAllByRole('button', { name: 'Other' })
    // First "Other" is the tenant reason (no free-text input), second is the built-in free-text option.
    await user.click(otherButtons[0])
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.click(otherButtons[1])
    await user.type(await screen.findByRole('textbox'), 'Custom EN reason')
    await user.click(screen.getByRole('button', { name: 'Yes, Cancel Document' }))
    expect(onConfirmEn).toHaveBeenCalledWith('Custom EN reason')
  })

  it('keeps a caller-supplied title and falls back to the translated default', async () => {
    const { unmount } = renderInCompany(
      <CancellationReasonModal isOpen onClose={jest.fn()} onConfirm={jest.fn()} title="إبطال الفاتورة" />,
      'ar',
    )
    expect(await screen.findByText('إبطال الفاتورة')).toBeInTheDocument()
    unmount()

    renderInCompany(
      <CancellationReasonModal isOpen onClose={jest.fn()} onConfirm={jest.fn()} />,
      'ar',
    )
    expect(await screen.findByText('إلغاء الصنف')).toBeInTheDocument()
  })
})

describe('sales namespace — business-type customer label', () => {
  it('uses the retail customer term in English', async () => {
    renderInCompany(
      <CustomerFormModal isOpen onClose={jest.fn()} onSaved={jest.fn()} />,
      'en',
      'retail',
    )
    expect(await screen.findByText('New Customer')).toBeInTheDocument()
  })

  it('uses the restaurant guest term in Arabic', async () => {
    renderInCompany(
      <CustomerFormModal isOpen onClose={jest.fn()} onSaved={jest.fn()} />,
      'ar',
      'restaurant',
    )
    expect(await screen.findByText('ضيف جديد')).toBeInTheDocument()
  })

  it('uses the dealership buyer term in Arabic', async () => {
    renderInCompany(
      <CustomerFormModal isOpen onClose={jest.fn()} onSaved={jest.fn()} />,
      'ar',
      'dealership',
    )
    expect(await screen.findByText('مشترٍ جديد')).toBeInTheDocument()
  })
})

describe('sales namespace — shared document dialogs', () => {
  it('translates the item dialog', async () => {
    renderInCompany(
      <ItemModal isOpen onClose={jest.fn()} onCreated={jest.fn()} categories={[]} />,
      'ar',
    )
    expect(await screen.findByText('صنف جديد')).toBeInTheDocument()
    expect(screen.getByText('اسم الصنف *')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إنشاء الصنف' })).toBeInTheDocument()
  })

  it('translates the category dialog', async () => {
    renderInCompany(<CategoryModal isOpen onClose={jest.fn()} onCreated={jest.fn()} />, 'ar')
    expect(await screen.findByText('فئة جديدة')).toBeInTheDocument()
    expect(screen.getByText('اسم الفئة *')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إنشاء الفئة' })).toBeInTheDocument()
  })

  it('translates the sales-invoice dialog and keeps the order number', async () => {
    renderInCompany(
      <CreateSalesInvoiceModal
        isOpen
        onClose={jest.fn()}
        onConfirm={jest.fn()}
        orderNo="SO-1001"
        items={[{ id: 'i1', itemName: 'Engine Oil', quantity: 2, fulfilledQuantity: 0 }]}
      />,
      'ar',
    )
    expect(await screen.findByText('إنشاء فاتورة بيع - SO-1001')).toBeInTheDocument()
    expect(screen.getByText('المنفذ')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إنشاء الفاتورة' })).toBeInTheDocument()
  })
})

describe('A1 — item search stock label', () => {
  const item = {
    id: 'i1',
    name: 'Engine Oil',
    barcode: '123',
    sku: 'SKU-1',
    availableStock: '3.4',
    trackStock: true,
  }

  it('keeps the English stock label for callers without a formatter', () => {
    expect(buildItemSearchOption(item, 'retail', { showStock: true }).label).toBe(
      '123 | Engine Oil | SKU-1 (3.4 avail)',
    )
  })

  it('uses the English stock label when an English formatter is supplied', () => {
    expect(
      buildItemSearchOption(item, 'retail', {
        showStock: true,
        stockLabel: () => 'avail',
      }).label,
    ).toBe('123 | Engine Oil | SKU-1 (3.4 avail)')
  })

  it('uses the translated stock label when a formatter is supplied', () => {
    expect(
      buildItemSearchOption(item, 'retail', {
        showStock: true,
        stockLabel: () => 'متوفر',
      }).label,
    ).toBe('123 | Engine Oil | SKU-1 (3.4 متوفر)')
  })

  it('omits the stock suffix when stock is not requested', () => {
    expect(buildItemSearchOption(item, 'retail', { showStock: false }).label).toBe(
      '123 | Engine Oil | SKU-1',
    )
  })
})

describe('A2 — Field display direction', () => {
  it('isolates a + prefixed phone and copies it verbatim', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    renderWithIntl(
      <Field label="Phone" value="+965 99112233" copyable valueDir="ltr" />,
    )

    const value = screen.getByText('+965 99112233')
    expect(value.tagName).toBe('BDI')
    expect(value).toHaveAttribute('dir', 'ltr')

    await userEvent.click(screen.getByRole('button', { name: 'Copy to clipboard' }))
    expect(writeText).toHaveBeenCalledWith('+965 99112233')
  })

  it('isolates a + prefixed phone in Arabic and copies it verbatim', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    renderWithIntl(
      <Field label="الهاتف" value="+965 99112233" copyable valueDir="ltr" />,
      { locale: 'ar' },
    )

    const value = screen.getByText('+965 99112233')
    expect(value.tagName).toBe('BDI')
    expect(value).toHaveAttribute('dir', 'ltr')

    await userEvent.click(screen.getByRole('button', { name: 'نسخ إلى الحافظة' }))
    expect(writeText).toHaveBeenCalledWith('+965 99112233')
  })
})

describe('sales namespace — restaurant cancellation reasons (T011)', () => {
  // The eight reasons the restaurant tenant carries (the seed of the setup).
  const RESTAURANT_REASONS = [
    'Customer request',
    'Duplicate entry',
    'Error in creation',
    'Customer left',
    'Kitchen issue',
    'Ingredient unavailable',
    'Long wait time',
    'Wrong order',
  ]

  it('names the known restaurant reasons in the modal and keeps the custom ones raw', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [
        ...RESTAURANT_REASONS.map((reason) => ({ reason })),
        { reason: 'Other' },
        { reason: 'VIP came late' },
      ],
    })

    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={jest.fn()}
        documentType="sales_order"
        restaurantCaptions
      />,
      'ar',
      'restaurant',
    )

    // The reasons of the tenant arrive and replace the built-in ones.
    await screen.findByRole('button', { name: 'طلب خاطئ' })
    for (const caption of [
      'طلب العميل',
      'إدخال مكرر',
      'خطأ في الإنشاء',
      'غادر العميل',
      'مشكلة في المطبخ',
      'المكوّن غير متوفر',
      'انتظار طويل',
      'طلب خاطئ',
    ]) {
      expect(await screen.findByRole('button', { name: caption })).toBeInTheDocument()
    }

    // A reason the tenant typed keeps its own text.
    expect(screen.getByRole('button', { name: 'Other' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'VIP came late' })).toBeInTheDocument()
  })

  it('submits the raw reason when the Arabic caption of a known reason is chosen', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => RESTAURANT_REASONS.map((reason) => ({ reason })),
    })

    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="sales_order"
        restaurantCaptions
      />,
      'ar',
      'restaurant',
    )

    await user.click(await screen.findByRole('button', { name: 'طلب خاطئ' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('Wrong order')
  })

  it('keeps the caption of a purchase order of a restaurant tenant as the tenant wrote it', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [
        { reason: 'Customer request' },
        { reason: 'Supplier issue' },
        { reason: 'Kitchen issue' },
      ],
    })

    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="purchase_order"
      />,
      'ar',
      'restaurant',
    )

    // The reasons of a purchase order keep the text of the tenant: the
    // caption of the restaurant belongs to the order of the restaurant.
    expect(await screen.findByRole('button', { name: 'Supplier issue' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kitchen issue' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Customer request' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'مشكلة في المطبخ' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'طلب العميل' })).toBeNull()

    // The value that reaches the document is the one the tenant wrote.
    await user.click(screen.getByRole('button', { name: 'Kitchen issue' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('Kitchen issue')
  })

  it('keeps the reasons of a layaway of a restaurant tenant as the tenant wrote them', async () => {
    const user = userEvent.setup({ delay: null })
    const onConfirm = jest.fn()

    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => [
        { reason: 'Customer request' },
        { reason: 'Kitchen issue' },
      ],
    })

    // The layaway asks for the reasons of a sales order, but it is not an
    // order of the restaurant: the caption of the restaurant does not belong
    // to it.
    renderInCompany(
      <CancellationReasonModal
        isOpen
        onClose={jest.fn()}
        onConfirm={onConfirm}
        documentType="sales_order"
      />,
      'ar',
      'restaurant',
    )

    expect(await screen.findByRole('button', { name: 'Customer request' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kitchen issue' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'طلب العميل' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'مشكلة في المطبخ' })).toBeNull()

    // The value that reaches the document is the one the tenant wrote.
    await user.click(screen.getByRole('button', { name: 'Kitchen issue' }))
    await user.click(screen.getByRole('button', { name: 'نعم، ألغِ المستند' }))

    expect(onConfirm).toHaveBeenCalledWith('Kitchen issue')
  })
})

it.each(['ar','en'] as const)('uses withdrawal wording for a listed kitchen correction in %s', async locale => {
  renderInCompany(<CancellationReasonModal isOpen listedOnly restaurantCaptions documentType="sales_order"
    onClose={jest.fn()} onConfirm={jest.fn()} />, locale, 'restaurant')
  const ar = locale === 'ar'
  expect(await screen.findByRole('button', { name: ar ? 'تأكيد السحب' : 'Confirm withdrawal' })).toBeDisabled()
  expect(screen.getByText(ar ? 'إبقاء الأصناف' : 'Keep items')).toBeInTheDocument()
  expect(screen.getByText(ar ? 'سحب أصناف من المطبخ' : 'Withdraw kitchen items')).toBeInTheDocument()
})
