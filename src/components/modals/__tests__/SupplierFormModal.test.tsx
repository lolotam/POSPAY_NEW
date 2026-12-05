import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { SupplierFormModal } from '@/components/modals/SupplierFormModal'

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

const CREATED_SUPPLIER = {
  id: 'sup-new',
  name: 'Kuwait Auto Parts',
  email: 'orders@kwparts.test',
  phone: '+965 2222 3333',
  address: 'Shuwaikh Industrial 1',
  taxId: 'KW-VAT-100',
  balance: '0',
  taxInclusive: true,
  isActive: true,
}

const EDIT_SUPPLIER = {
  id: 'sup-1',
  name: 'Gulf Supply Co',
  email: 'billing@gulfsupply.test',
  phone: '+965 9999 1111',
  address: 'Salmiya Block 4',
  taxId: 'TAX-77',
  balance: '-125.500',
  taxInclusive: true,
  isActive: true,
}

function createFetchMock() {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/accounting/payment-terms-templates?all=true') {
      return {
        ok: true,
        status: 200,
        json: async () => [{ id: 'tpl-1', name: 'Net 30' }],
      } as Response
    }
    if (url === '/api/suppliers' && init?.method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => CREATED_SUPPLIER,
      } as Response
    }
    if (url === '/api/suppliers/sup-1' && init?.method === 'PUT') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ...EDIT_SUPPLIER,
          name: 'Gulf Supply Updated',
          taxInclusive: false,
          isActive: false,
        }),
      } as Response
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: `Unexpected URL: ${url}` }),
    } as Response
  })
}

describe('SupplierFormModal', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = createFetchMock()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('requires supplier name before submitting POST /api/suppliers', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SupplierFormModal isOpen={true} onClose={onClose} onSaved={jest.fn()} />
      </CompanyContextProvider>,
    )

    await user.click(await screen.findByRole('button', { name: 'Create Supplier' }))

    expect(await screen.findByText('Supplier name is required')).toBeInTheDocument()
    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/suppliers' && init?.method === 'POST',
    )
    expect(postCall).toBeUndefined()
  })

  it('toggles taxInclusive and submits exact create body to POST /api/suppliers', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SupplierFormModal isOpen={true} onClose={onClose} onSaved={onSaved} />
      </CompanyContextProvider>,
    )

    await user.click(await screen.findByPlaceholderText('e.g., ABC Trading, XYZ Supplies'))
    await user.paste('Kuwait Auto Parts')

    await user.click(screen.getByRole('button', { name: 'Contact' }))
    await user.click(await screen.findByPlaceholderText('supplier@example.com'))
    await user.paste('orders@kwparts.test')
    await user.click(screen.getByPlaceholderText('+94 77 123 4567'))
    await user.paste('+965 2222 3333')
    await user.click(screen.getByPlaceholderText('Full supplier address'))
    await user.paste('Shuwaikh Industrial 1')

    await user.click(screen.getByRole('button', { name: 'Tax & Billing' }))
    await user.click(await screen.findByPlaceholderText('Tax registration number'))
    await user.paste('KW-VAT-100')

    const taxCheckbox = screen.getByRole('checkbox', { name: 'Tax Inclusive Pricing' })
    expect(taxCheckbox).not.toBeChecked()
    await user.click(taxCheckbox)
    expect(taxCheckbox).toBeChecked()
    expect(
      screen.getByText('Prices from this supplier include tax. The system will calculate the tax component automatically.'),
    ).toBeInTheDocument()

    const templateSelect = await screen.findByRole('combobox')
    await user.selectOptions(templateSelect, 'tpl-1')

    await user.click(screen.getByRole('button', { name: 'Create Supplier' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/suppliers',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/suppliers' && init?.method === 'POST',
    )
    expect(JSON.parse(postCall[1].body)).toEqual({
      name: 'Kuwait Auto Parts',
      email: 'orders@kwparts.test',
      phone: '+965 2222 3333',
      address: 'Shuwaikh Industrial 1',
      taxId: 'KW-VAT-100',
      taxInclusive: true,
      isActive: true,
      paymentTermsTemplateId: 'tpl-1',
    })

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(CREATED_SUPPLIER)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('pre-populates editSupplier and submits exact update body to PUT /api/suppliers/[id]', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onSaved = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SupplierFormModal
          isOpen={true}
          onClose={onClose}
          onSaved={onSaved}
          editSupplier={EDIT_SUPPLIER}
        />
      </CompanyContextProvider>,
    )

    expect(await screen.findByText('Edit Supplier')).toBeInTheDocument()
    expect(screen.getByText('KWD -125.5')).toBeInTheDocument()
    expect(screen.getByText('You owe this supplier')).toBeInTheDocument()

    const nameInput = screen.getByPlaceholderText('e.g., ABC Trading, XYZ Supplies')
    expect(nameInput).toHaveValue('Gulf Supply Co')
    await user.clear(nameInput)
    await user.click(nameInput)
    await user.paste('Gulf Supply Updated')

    const statusCheckbox = screen.getByRole('checkbox', { name: 'Active' })
    expect(statusCheckbox).toBeChecked()
    await user.click(statusCheckbox)
    expect(screen.getByRole('checkbox', { name: 'Inactive' })).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Tax & Billing' }))
    const taxCheckbox = await screen.findByRole('checkbox', { name: 'Tax Inclusive Pricing' })
    expect(taxCheckbox).toBeChecked()
    await user.click(taxCheckbox)
    expect(taxCheckbox).not.toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Update Supplier' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/suppliers/sup-1',
        expect.objectContaining({
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const putCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/suppliers/sup-1' && init?.method === 'PUT',
    )
    expect(JSON.parse(putCall[1].body)).toEqual({
      name: 'Gulf Supply Updated',
      email: 'billing@gulfsupply.test',
      phone: '+965 9999 1111',
      address: 'Salmiya Block 4',
      taxId: 'TAX-77',
      taxInclusive: false,
      isActive: false,
      paymentTermsTemplateId: null,
    })

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('calls onClose when Cancel is clicked without saving', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <SupplierFormModal isOpen={true} onClose={onClose} onSaved={jest.fn()} />
      </CompanyContextProvider>,
    )

    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    const writeCall = (global.fetch as jest.Mock).mock.calls.find(
      ([, init]) => init?.method === 'POST' || init?.method === 'PUT',
    )
    expect(writeCall).toBeUndefined()
  })
})
