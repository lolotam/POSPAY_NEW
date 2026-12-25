/**
 * Station 6.1 (018 T141): ReturnLookupModal coverage for backwards-compatible
 * direct cart load, inline ReturnUnitSelector preview, inactive historical
 * original unit + split badge, error/retry, back/load-cart navigation, Arabic
 * RTL rendering, onConfirmUnitReturn gating, and ui-sdk agent navigation.
 */

import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import enPos from '../../../../messages/en/pos.json'
import arPos from '../../../../messages/ar/pos.json'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { ReturnLookupModal } from '@/components/pos/ReturnLookupModal'
import type { SaleForReturn } from '@/components/pos/types'
import type { SaleReturnPreviewData } from '@/lib/pos/return-cart'
import { renderWithIntl } from '@/test-utils/intl'

declare global {
  var __UI_SDK_STRICT__: boolean | undefined
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

// One bridge for the entire file: createAgent has no destroy and retains unmounted nodes as offPage.
const agent = createAgent({
  allow: (step) => !step.confirm,
})

beforeAll(() => {
  globalThis.__UI_SDK_STRICT__ = true

  HTMLElement.prototype.showPopover = function () {}
  HTMLElement.prototype.hidePopover = function () {}
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = function () {}
  Element.prototype.checkVisibility = () => true
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList
  document.elementFromPoint = () => null
  document.elementsFromPoint = () => []
  globalThis.CSS = {
    ...(globalThis.CSS || {}),
    supports: () => false,
  } as typeof CSS
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }

  const style = document.createElement('style')
  style.textContent = '[popover] { display: block !important }'
  document.head.append(style)
})

beforeEach(() => {
  document.documentElement.dir = ''
})

afterEach(() => {
  cleanup()
})

const SALE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SALE_LINE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ITEM_WATER_ID = '11111111-1111-4111-8111-111111111111'
const UNIT_PCS_ID = '33333333-3333-4333-8333-333333333333'
const UNIT_CTN_ID = '44444444-4444-4444-8444-444444444444'
const UOM_PCS_ID = '66666666-6666-4666-8666-666666666666'
const UOM_CTN_ID = '77777777-7777-4777-8777-777777777777'

const EN_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  locale: 'en',
}

const AR_COMPANY: CompanyContext = {
  ...EN_COMPANY,
  locale: 'ar',
}

const sampleSale: SaleForReturn = {
  id: SALE_ID,
  invoiceNo: 'INV-100',
  customerId: null,
  customer: null,
  total: '7.800',
  paymentMethod: 'cash',
  createdAt: '2026-12-01T10:00:00.000Z',
  restaurantPartNo: 1,
  restaurantPartCount: 2,
  items: [
    {
      id: SALE_LINE_ID,
      itemId: ITEM_WATER_ID,
      itemName: 'Water',
      quantity: '1',
      unitPrice: '7.800',
      total: '7.800',
    },
  ],
}

function makeItemUnitsViewWithoutOriginal() {
  return {
    itemId: ITEM_WATER_ID,
    itemName: 'Water',
    unit: 'PCS',
    baseUnit: {
      itemUnitId: UNIT_PCS_ID,
      unitId: UOM_PCS_ID,
      code: 'PCS',
      nameEn: 'Piece',
      nameAr: 'قطعة',
      quantityIncrement: '1.0000',
    },
    mappings: [
      {
        id: UNIT_PCS_ID,
        unitId: UOM_PCS_ID,
        unitCode: 'PCS',
        unitNameEn: 'Piece',
        unitNameAr: 'قطعة',
        unitIsActive: true,
        conversionFactor: '1.000000000',
        quantityIncrement: '1.0000',
        isBase: true,
        isActive: true,
        version: 3,
      },
    ],
  }
}

function makeSaleDocument() {
  return {
    id: SALE_ID,
    invoiceNo: 'INV-100',
    currency: 'KWD',
    restaurantPartNo: 1,
    restaurantPartCount: 2,
    items: [
      {
        id: SALE_LINE_ID,
        restaurantBillPartLineId: 'alloc-1',
        itemId: ITEM_WATER_ID,
        itemName: 'Water',
        lineKind: 'item',
        itemUnitId: UNIT_CTN_ID,
        unitId: UOM_CTN_ID,
        unitCode: 'CTN',
        baseUnitCode: 'PCS',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 2,
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '7.800',
        total: '7.800',
      },
    ],
    returns: [],
    splitRefundBasis: {
      invoice: {
        total: '7.800',
        restaurantAllocatedTotal: '7.800',
        restaurantAllocatedTip: '0.000',
        restaurantReceiptEvidence: null,
      },
      items: [
        {
          id: SALE_LINE_ID,
          restaurantBillPartLineId: 'alloc-1',
          quantity: '1.000',
          serialNumberIds: null,
          itemId: ITEM_WATER_ID,
          itemName: 'Water',
          unitPrice: '7.800',
          taxTemplateId: null,
        },
      ],
      history: [],
      allocations: [
        {
          id: 'alloc-1',
          quantityNumerator: '1',
          quantityDenominator: '2',
          total: '3.900',
          taxAmount: '0.000',
          discountAmount: '0.000',
          taxBreakdown: [],
          allocatedCost: null,
        },
      ],
    },
  }
}

function makeSalePreviewResponse(): SaleReturnPreviewData {
  return {
    currency: 'KWD',
    saleId: SALE_ID,
    lines: [
      {
        originalSaleItemId: SALE_LINE_ID,
        sourceLineId: SALE_LINE_ID,
        itemId: ITEM_WATER_ID,
        itemUnitId: UNIT_PCS_ID,
        unitId: UOM_PCS_ID,
        unitCode: 'PCS',
        baseUnitCode: 'PCS',
        unitVersion: 3,
        conversionFactor: '1',
        quantityIncrement: '1',
        quantity: '3',
        requestedQuantity: '3',
        baseQuantity: '3.000',
        requestedBase: '3.000',
        requestedBaseQuantity: '3.000',
        priorReturnedBase: '0.000',
        priorReturnedBaseQuantity: '0.000',
        priorRemainingBase: '24.000',
        priorRemainingBaseQuantity: '24.000',
        remainingAfter: '21.000',
        remainingBaseAfter: '21.000',
        remainingBaseQuantityAfter: '21.000',
        remainingAllowanceAfter: '21.000',
        components: {
          gross: '0.975',
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '0.600',
          loyalty: '0.000',
        },
        gross: '0.975',
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
        netRefund: '0.975',
        refund: '0.975',
        remainingComponentsAfter: {
          gross: '6.825',
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '4.200',
          loyalty: '0.000',
        },
        taxBreakdown: [],
      },
    ],
    totals: {
      requestedBaseQuantity: '3.000',
      requestedBase: '3.000',
      components: {
        gross: '0.975',
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
      },
      gross: '0.975',
      discount: '0.000',
      tax: '0.000',
      exclusiveTax: '0.000',
      invoiceDiscount: '0.000',
      cost: '0.600',
      loyalty: '0.000',
      netRefund: '0.975',
      refund: '0.975',
      remainingBaseQuantityAfter: '21.000',
      remainingAllowanceAfter: '21.000',
    },
    taxBreakdown: [],
    tenderCaps: {
      tenders: [{ method: 'cash', amount: '7.800', refunded: '0.000', refundable: '7.800' }],
      byMethod: {
        cash: { amount: '7.800', refunded: '0.000', refundable: '7.800' },
      },
      refundableMoneyTotal: '7.800',
      moneyTotal: '7.800',
      nonMoneyTotal: '0.000',
      receivableTotal: '0.000',
      storeCreditTotal: '0.000',
    },
    proposedSplit: null,
  }
}

function renderLookupModal(
  overrides: Partial<React.ComponentProps<typeof ReturnLookupModal>> = {},
  options: { locale?: 'en' | 'ar'; dir?: 'ltr' | 'rtl' } = {},
) {
  const locale = options.locale ?? 'en'
  const company = locale === 'ar' ? AR_COMPANY : EN_COMPANY
  const props: React.ComponentProps<typeof ReturnLookupModal> = {
    isOpen: true,
    onClose: jest.fn(),
    onLoadSaleForReturn: jest.fn(),
    onManualReturnMode: jest.fn(),
    returnSearchQuery: 'INV-100',
    setReturnSearchQuery: jest.fn(),
    returnSearchResults: [sampleSale],
    searchingReturns: false,
    ...overrides,
  }

  return {
    ...renderWithIntl(
      <div dir={options.dir ?? (locale === 'ar' ? 'rtl' : 'ltr')}>
        <CompanyContextProvider value={company}>
          <ReturnLookupModal {...props} />
        </CompanyContextProvider>
      </div>,
      { locale },
    ),
    props,
  }
}

describe('ReturnLookupModal', () => {
  it('preserves direct load when clicking return-result without fetching units', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse({}, 200),
    )
    const { props } = renderLookupModal({ fetchImpl })

    await user.click(screen.getByTestId('return-result'))

    expect(props.onLoadSaleForReturn).toHaveBeenCalledTimes(1)
    expect(props.onLoadSaleForReturn).toHaveBeenCalledWith(sampleSale)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('loads inline preview with loading state, split badge, and historical inactive original unit', async () => {
    const user = userEvent.setup()
    const saleDeferred = createDeferred<Response>()
    const fetchImpl = jest.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) return saleDeferred.promise
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return Promise.resolve(mockJsonResponse(makeItemUnitsViewWithoutOriginal()))
      }
      if (url === `/api/sales/${SALE_ID}/return-preview`) {
        return Promise.resolve(mockJsonResponse(makeSalePreviewResponse()))
      }
      return Promise.resolve(mockJsonResponse({}, 404))
    })

    renderLookupModal({ fetchImpl })

    const previewUnitsBtn = screen.getByTestId(`return-preview-units-${SALE_ID}`)
    expect(previewUnitsBtn).toHaveAttribute('data-variant', 'secondary')
    await user.click(previewUnitsBtn)
    expect(await screen.findByTestId('return-lookup-units-loading')).toBeInTheDocument()

    saleDeferred.resolve(mockJsonResponse(makeSaleDocument()))

    expect(await screen.findByTestId('return-unit-selector')).toBeInTheDocument()
    expect(screen.getByTestId(`return-split-badge-${SALE_LINE_ID}`)).toBeInTheDocument()

    await user.click(screen.getByTestId(`return-unit-trigger-${SALE_LINE_ID}`))
    expect(await screen.findByRole('option', { name: /CTN \(original\)/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^PCS$/ })).toBeInTheDocument()
  })

  it('shows return-lookup-units-error on preview failure and recovers via return-lookup-units-retry', async () => {
    const user = userEvent.setup()
    let calls = 0
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) {
        calls += 1
        if (calls === 1) return mockJsonResponse({ code: 'UNKNOWN' }, 500)
        return mockJsonResponse(makeSaleDocument())
      }
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsViewWithoutOriginal())
      }
      return mockJsonResponse({}, 404)
    })

    renderLookupModal({ fetchImpl })

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    expect(await screen.findByTestId('return-lookup-units-error')).toBeInTheDocument()

    const retryBtn = screen.getByTestId('return-lookup-units-retry')
    expect(retryBtn).toHaveAttribute('data-variant', 'secondary')
    await user.click(retryBtn)
    expect(await screen.findByTestId('return-unit-selector')).toBeInTheDocument()
    expect(calls).toBe(2)
  })

  it('supports navigating back to search and loading the sale into the cart from preview', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) return mockJsonResponse(makeSaleDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsViewWithoutOriginal())
      }
      return mockJsonResponse({}, 404)
    })

    const { props } = renderLookupModal({ fetchImpl })

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    await screen.findByTestId('return-unit-selector')

    const backBtn = screen.getByTestId('return-preview-back')
    expect(backBtn).toHaveAttribute('data-variant', 'secondary')
    await user.click(backBtn)
    expect(await screen.findByTestId('return-result')).toBeInTheDocument()
    expect(screen.queryByTestId('return-unit-selector')).toBeNull()

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    await screen.findByTestId('return-unit-selector')

    const loadCartBtn = screen.getByTestId('return-preview-load-cart')
    expect(loadCartBtn).toHaveAttribute('data-variant', 'secondary')
    await user.click(loadCartBtn)
    expect(props.onLoadSaleForReturn).toHaveBeenCalledTimes(1)
    expect(props.onLoadSaleForReturn).toHaveBeenCalledWith(sampleSale)
  })

  it('renders in Arabic RTL with Arabic message strings', async () => {
    document.documentElement.dir = 'rtl'
    renderLookupModal({}, { locale: 'ar', dir: 'rtl' })

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(arPos.returnLookup.title)).toBeInTheDocument()
    expect(screen.getByTestId(`return-preview-units-${SALE_ID}`)).toHaveTextContent(
      arPos.returnLookup.previewUnits,
    )
  })

  it('enables unit return confirmation only after preview loads when onConfirmUnitReturn is passed', async () => {
    const user = userEvent.setup()
    const onConfirmUnitReturn = jest.fn(async (_args: unknown) => null)
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) return mockJsonResponse(makeSaleDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsViewWithoutOriginal())
      }
      if (url === `/api/sales/${SALE_ID}/return-preview`) {
        return mockJsonResponse(makeSalePreviewResponse())
      }
      return mockJsonResponse({}, 404)
    })

    renderLookupModal({ fetchImpl, onConfirmUnitReturn })

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    await screen.findByTestId('return-unit-selector')

    expect(screen.getByTestId('return-confirm-action')).toBeDisabled()

    await user.type(screen.getByTestId(`return-qty-input-${SALE_LINE_ID}`), '1')
    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
      expect(screen.getByTestId('return-confirm-action')).toBeEnabled()
    })

    await user.click(screen.getByTestId('return-confirm-action'))
    await waitFor(() => {
      expect(onConfirmUnitReturn).toHaveBeenCalledTimes(1)
    })
  })

  it('lets a ui-sdk agent open inline unit preview and navigate back to search', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) return mockJsonResponse(makeSaleDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsViewWithoutOriginal())
      }
      return mockJsonResponse({}, 404)
    })

    renderLookupModal({ fetchImpl })

    const pressButtonByElement = async (el: HTMLElement) => {
      const accessibleLabel =
        el.getAttribute('aria-label') ?? el.textContent?.trim() ?? ''
      const components = agent
        .snapshot()
        .filter((entry) => !entry.offPage && entry.component !== 'more')
      const standalone = components.find(
        (entry) => entry.component === 'button' && entry.label === accessibleLabel,
      )
      if (standalone) {
        const result = await agent.act({
          steps: [{ ref: standalone.ref, action: 'press' }],
        })
        if (!result.ok) {
          throw new Error(`agent.act press failed: ${result.error?.message ?? 'unknown error'}`)
        }
        return
      }
      const dialog = components.find((entry) => entry.component === 'dialog')
      if (!dialog) {
        throw new Error(`Neither button "${accessibleLabel}" nor dialog found in agent snapshot`)
      }
      const result = await agent.act({
        steps: [{ ref: dialog.ref, action: 'press', args: [accessibleLabel] }],
      })
      if (!result.ok) {
        throw new Error(`agent.act dialog press failed: ${result.error?.message ?? 'unknown error'}`)
      }
    }

    const previewBtn = await screen.findByTestId(`return-preview-units-${SALE_ID}`)
    await pressButtonByElement(previewBtn)
    await screen.findByTestId('return-unit-selector')

    const backBtn = screen.getByTestId('return-preview-back')
    expect(backBtn).toHaveTextContent(enPos.returnLookup.backToSearch)
    await pressButtonByElement(backBtn)
    expect(await screen.findByTestId('return-result')).toBeInTheDocument()
  })

  it('surfaces translated UOM_CONFIG_STALE refusal via externalRefusal on refresh failure and clears it on back', async () => {
    const user = userEvent.setup()
    let saleLoads = 0
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) {
        saleLoads += 1
        if (saleLoads === 2) {
          return mockJsonResponse({ code: 'UOM_CONFIG_STALE', error: 'RAW_STALE' }, 409)
        }
        return mockJsonResponse(makeSaleDocument())
      }
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsViewWithoutOriginal())
      }
      if (url === `/api/sales/${SALE_ID}/return-preview`) {
        return mockJsonResponse({ code: 'RETURN_ITEM_OVER_QUANTITY', error: 'RAW_PREVIEW' }, 409)
      }
      return mockJsonResponse({}, 404)
    })

    renderLookupModal({ fetchImpl })

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    await screen.findByTestId('return-unit-selector')

    await user.type(screen.getByTestId(`return-qty-input-${SALE_LINE_ID}`), '1')
    const previewAlert = await screen.findByTestId('return-refusal-alert')
    expect(previewAlert).toHaveTextContent(
      enPos.returnUnitSelector.refusals.RETURN_ITEM_OVER_QUANTITY,
    )

    await user.click(screen.getByTestId('return-refresh-entitlement'))
    await waitFor(() => {
      const refreshAlert = screen.getByTestId('return-refusal-alert')
      expect(refreshAlert).toHaveAttribute('role', 'alert')
      expect(refreshAlert).toHaveTextContent(enPos.returnUnitSelector.refusals.UOM_CONFIG_STALE)
      expect(refreshAlert).not.toHaveTextContent(enPos.returnUnitSelector.refusals.NETWORK_ERROR)
      expect(refreshAlert).not.toHaveTextContent('RAW_STALE')
    })

    await user.click(screen.getByTestId('return-preview-back'))
    expect(await screen.findByTestId('return-result')).toBeInTheDocument()
    expect(screen.queryByTestId('return-refusal-alert')).toBeNull()

    await user.click(screen.getByTestId(`return-preview-units-${SALE_ID}`))
    await screen.findByTestId('return-unit-selector')
    expect(screen.queryByTestId('return-refusal-alert')).toBeNull()
    expect(saleLoads).toBe(3)
  })
})
