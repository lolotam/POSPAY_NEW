/**
 * Station 6.1 (018 T141): DocumentReturnModal coverage for sale preview-only
 * mode, load error/retry, purchase return submission with reason and v1 payload,
 * stale 409 refusal recovery, Arabic RTL rendering, and ui-sdk agent approval.
 */

import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import enPos from '../../../../messages/en/pos.json'
import arPos from '../../../../messages/ar/pos.json'
import { DocumentReturnModal } from '@/components/uom/DocumentReturnModal'
import type { PurchaseReturnPreviewData, SaleReturnPreviewData } from '@/lib/pos/return-cart'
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function messagePattern(template: string): RegExp {
  return new RegExp(template.split(/\{[^}]+\}/g).map(escapeRegExp).join('.*'))
}

// One bridge for the entire file: createAgent has no destroy and retains unmounted nodes as offPage.
let approveAgentConfirm = false
const agent = createAgent({
  allow: (step) => !step.confirm || approveAgentConfirm,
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
  approveAgentConfirm = false
  document.documentElement.dir = ''
})

afterEach(() => {
  cleanup()
})

const SALE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SALE_LINE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const PURCHASE_ID = '99999999-9999-4999-8999-999999999999'
const PURCHASE_LINE_ID = '12121212-1212-4121-8121-121212121212'
const ITEM_WATER_ID = '11111111-1111-4111-8111-111111111111'
const UNIT_PCS_ID = '33333333-3333-4333-8333-333333333333'
const UNIT_CTN_ID = '44444444-4444-4444-8444-444444444444'
const UOM_PCS_ID = '66666666-6666-4666-8666-666666666666'
const UOM_CTN_ID = '77777777-7777-4777-8777-777777777777'

function makeItemUnitsView() {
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
      {
        id: UNIT_CTN_ID,
        unitId: UOM_CTN_ID,
        unitCode: 'CTN',
        unitNameEn: 'Carton',
        unitNameAr: 'كرتون',
        unitIsActive: true,
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        isBase: false,
        isActive: true,
        version: 2,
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

function makePurchaseDocument() {
  return {
    id: PURCHASE_ID,
    purchaseNo: 'PO-200',
    currencyCode: 'KWD',
    items: [
      {
        id: PURCHASE_LINE_ID,
        itemId: ITEM_WATER_ID,
        itemName: 'Water',
        itemUnitId: UNIT_CTN_ID,
        unitId: UOM_CTN_ID,
        unitCode: 'CTN',
        baseUnitCode: 'PCS',
        conversionFactor: '24.000000000',
        quantityIncrement: '1.0000',
        unitVersion: 2,
        quantity: '1.000',
        baseQuantity: '24.000',
        unitPrice: '6.000',
        total: '6.000',
      },
    ],
    returns: [],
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

function makePurchasePreviewResponse(): PurchaseReturnPreviewData {
  return {
    currency: 'KWD',
    purchaseId: PURCHASE_ID,
    lines: [
      {
        originalPurchaseItemId: PURCHASE_LINE_ID,
        purchaseReceiptItemId: null,
        invoiceRemainingBaseQuantityAfter: '18.000',
        receiptRemainingBaseQuantityAfter: '18.000',
        sourceLineId: PURCHASE_LINE_ID,
        itemId: ITEM_WATER_ID,
        itemUnitId: UNIT_PCS_ID,
        unitId: UOM_PCS_ID,
        unitCode: 'PCS',
        baseUnitCode: 'PCS',
        unitVersion: 3,
        conversionFactor: '1',
        quantityIncrement: '1',
        quantity: '6',
        requestedQuantity: '6',
        baseQuantity: '6.000',
        requestedBase: '6.000',
        requestedBaseQuantity: '6.000',
        priorReturnedBase: '0.000',
        priorReturnedBaseQuantity: '0.000',
        priorRemainingBase: '24.000',
        priorRemainingBaseQuantity: '24.000',
        remainingAfter: '18.000',
        remainingBaseAfter: '18.000',
        remainingBaseQuantityAfter: '18.000',
        remainingAllowanceAfter: '18.000',
        components: {
          gross: '1.500',
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '1.500',
          loyalty: '0.000',
        },
        gross: '1.500',
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '1.500',
        loyalty: '0.000',
        supplierCredit: '1.500',
        remainingComponentsAfter: {
          gross: '4.500',
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '4.500',
          loyalty: '0.000',
        },
        taxBreakdown: [],
      },
    ],
    totals: {
      requestedBaseQuantity: '6.000',
      requestedBase: '6.000',
      components: {
        gross: '1.500',
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '1.500',
        loyalty: '0.000',
      },
      gross: '1.500',
      discount: '0.000',
      tax: '0.000',
      exclusiveTax: '0.000',
      invoiceDiscount: '0.000',
      cost: '1.500',
      loyalty: '0.000',
      supplierCredit: '1.500',
      remainingBaseQuantityAfter: '18.000',
      remainingAllowanceAfter: '18.000',
    },
    taxBreakdown: [],
  }
}

describe('DocumentReturnModal', () => {
  it('loads a sale return in preview-only mode (no confirm action) and shows the split-bill badge', async () => {
    const saleDeferred = createDeferred<Response>()
    const fetchImpl = jest.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/sales/${SALE_ID}`) return saleDeferred.promise
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return Promise.resolve(mockJsonResponse(makeItemUnitsView()))
      }
      if (url === `/api/sales/${SALE_ID}/return-preview`) {
        return Promise.resolve(mockJsonResponse(makeSalePreviewResponse()))
      }
      return Promise.resolve(mockJsonResponse({}, 404))
    })

    renderWithIntl(
      <DocumentReturnModal
        kind="sale"
        documentId={SALE_ID}
        documentNo="INV-100"
        currency="KWD"
        isOpen
        onClose={jest.fn()}
        fetchImpl={fetchImpl}
      />,
    )

    expect(screen.getByTestId('document-return-loading')).toBeInTheDocument()
    saleDeferred.resolve(mockJsonResponse(makeSaleDocument()))

    const selector = await screen.findByTestId('return-unit-selector')
    expect(selector).toBeInTheDocument()
    expect(screen.getByTestId(`return-split-badge-${SALE_LINE_ID}`)).toBeInTheDocument()
    expect(screen.queryByTestId('return-confirm-action')).toBeNull()
    expect(screen.queryByTestId('purchase-return-reason-input')).toBeNull()
  })

  it('shows document-return-error on load failure and recovers when clicking document-return-retry', async () => {
    const user = userEvent.setup()
    let purchaseCalls = 0
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/purchases/${PURCHASE_ID}`) {
        purchaseCalls += 1
        if (purchaseCalls === 1) {
          return mockJsonResponse({ code: 'UNKNOWN' }, 500)
        }
        return mockJsonResponse(makePurchaseDocument())
      }
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsView())
      }
      return mockJsonResponse({}, 404)
    })

    renderWithIntl(
      <DocumentReturnModal
        kind="purchase"
        documentId={PURCHASE_ID}
        documentNo="PO-200"
        currency="KWD"
        isOpen
        onClose={jest.fn()}
        fetchImpl={fetchImpl}
      />,
    )

    expect(await screen.findByTestId('document-return-error')).toBeInTheDocument()
    const retryBtn = screen.getByTestId('document-return-retry')
    expect(retryBtn).toHaveAttribute('data-variant', 'secondary')
    await user.click(retryBtn)

    expect(await screen.findByTestId('return-unit-selector')).toBeInTheDocument()
    expect(purchaseCalls).toBe(2)
  })

  it('submits a purchase return with reason and v1 payload and triggers callbacks on 201', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onReturnCreated = jest.fn((_created: unknown) => undefined)
    const onDocumentRefreshed = jest.fn(async () => undefined)
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/purchases/${PURCHASE_ID}`) return mockJsonResponse(makePurchaseDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsView())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return-preview`) {
        return mockJsonResponse(makePurchasePreviewResponse())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return`) {
        return mockJsonResponse({ id: 'ret-po-1', purchaseNo: 'PO-RET-1', total: '-1.500' }, 201)
      }
      return mockJsonResponse({}, 404)
    })

    renderWithIntl(
      <DocumentReturnModal
        kind="purchase"
        documentId={PURCHASE_ID}
        documentNo="PO-200"
        currency="KWD"
        isOpen
        onClose={onClose}
        onReturnCreated={onReturnCreated}
        onDocumentRefreshed={onDocumentRefreshed}
        fetchImpl={fetchImpl}
      />,
    )

    await screen.findByTestId('return-unit-selector')
    await user.click(screen.getByTestId(`return-unit-trigger-${PURCHASE_LINE_ID}`))
    await user.click(await screen.findByRole('option', { name: /^PCS$/ }))
    await user.type(screen.getByTestId(`return-qty-input-${PURCHASE_LINE_ID}`), '6')
    const reasonInput = screen.getByTestId('purchase-return-reason-input')
    expect(reasonInput).toHaveAttribute('maxLength', '1000')
    await user.type(reasonInput, 'Damaged box')

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('1.500')
    })

    await user.click(screen.getByTestId('return-confirm-action'))

    await waitFor(() => {
      expect(onReturnCreated).toHaveBeenCalledTimes(1)
      expect(onDocumentRefreshed).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    const postCall = fetchImpl.mock.calls.find(
      (call) => String(call[0]) === `/api/purchases/${PURCHASE_ID}/return`,
    )
    expect(postCall).toBeDefined()
    const body = JSON.parse(String((postCall![1] as RequestInit).body)) as Record<string, unknown>
    expect(body).toEqual({
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: PURCHASE_LINE_ID,
          itemUnitId: UNIT_PCS_ID,
          unitVersion: 3,
          quantity: '6',
        },
      ],
      total: '1.500',
      returnReason: 'other',
      reason: 'Damaged box',
    })
  })

  it('shows translated stale refusal, clears stale preview, and refreshes document on 409 UOM_SUPPLIER_RETURN_OVER_QUANTITY', async () => {
    const user = userEvent.setup()
    const onClose = jest.fn()
    const onDocumentRefreshed = jest.fn(async () => undefined)
    let purchaseLoads = 0
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/purchases/${PURCHASE_ID}`) {
        purchaseLoads += 1
        return mockJsonResponse(makePurchaseDocument())
      }
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsView())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return-preview`) {
        return mockJsonResponse(makePurchasePreviewResponse())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return`) {
        return mockJsonResponse({ code: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY', error: 'RAW' }, 409)
      }
      return mockJsonResponse({}, 404)
    })

    renderWithIntl(
      <DocumentReturnModal
        kind="purchase"
        documentId={PURCHASE_ID}
        documentNo="PO-200"
        currency="KWD"
        isOpen
        onClose={onClose}
        onDocumentRefreshed={onDocumentRefreshed}
        fetchImpl={fetchImpl}
      />,
    )

    await screen.findByTestId('return-unit-selector')
    await user.type(screen.getByTestId(`return-qty-input-${PURCHASE_LINE_ID}`), '1')
    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('1.500')
    })

    await user.click(screen.getByTestId('return-confirm-action'))

    const alert = await screen.findByTestId('return-refusal-alert')
    expect(alert).toHaveAttribute('role', 'alert')
    expect(alert).toHaveTextContent(
      enPos.returnUnitSelector.refusals.UOM_SUPPLIER_RETURN_OVER_QUANTITY,
    )
    expect(alert).not.toHaveTextContent('RAW')
    expect(screen.queryByTestId('return-preview-total')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(onDocumentRefreshed).toHaveBeenCalled()
      expect(purchaseLoads).toBeGreaterThanOrEqual(2)
    })
  })

  it('renders purchase return modal in Arabic RTL with Arabic message bundle labels', async () => {
    document.documentElement.dir = 'rtl'
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/purchases/${PURCHASE_ID}`) return mockJsonResponse(makePurchaseDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsView())
      }
      return mockJsonResponse({}, 404)
    })

    renderWithIntl(
      <div dir="rtl">
        <DocumentReturnModal
          kind="purchase"
          documentId={PURCHASE_ID}
          documentNo="PO-200"
          currency="KWD"
          isOpen
          onClose={jest.fn()}
          fetchImpl={fetchImpl}
        />
      </div>,
      { locale: 'ar' },
    )

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getAllByText(messagePattern(arPos.returnUnitSelector.purchaseReturnModalTitle)).length,
    ).toBeGreaterThanOrEqual(1)
    await screen.findByTestId('return-unit-selector')
    expect(
      within(screen.getByTestId('return-unit-selector')).getByText(arPos.returnUnitSelector.purchaseTitle),
    ).toBeInTheDocument()
    expect(within(dialog).getByText(arPos.returnUnitSelector.returnReasonLabel)).toBeInTheDocument()
    expect(screen.getByTestId('return-confirm-action')).toHaveTextContent(
      arPos.returnUnitSelector.confirmPurchaseReturn,
    )
  })

  it('lets a ui-sdk agent fill qty and reason and confirm purchase return only after approving data-agent-confirm', async () => {
    const onClose = jest.fn()
    const onReturnCreated = jest.fn((_created: unknown) => undefined)
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input)
      if (url === `/api/purchases/${PURCHASE_ID}`) return mockJsonResponse(makePurchaseDocument())
      if (url.includes(`/api/items/${ITEM_WATER_ID}/units`)) {
        return mockJsonResponse(makeItemUnitsView())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return-preview`) {
        return mockJsonResponse(makePurchasePreviewResponse())
      }
      if (url === `/api/purchases/${PURCHASE_ID}/return`) {
        return mockJsonResponse({ id: 'ret-po-agent', purchaseNo: 'PO-RET-A', total: '-1.500' }, 201)
      }
      return mockJsonResponse({}, 404)
    })

    renderWithIntl(
      <DocumentReturnModal
        kind="purchase"
        documentId={PURCHASE_ID}
        documentNo="PO-200"
        currency="KWD"
        isOpen
        onClose={onClose}
        onReturnCreated={onReturnCreated}
        fetchImpl={fetchImpl}
      />,
    )

    await screen.findByTestId('return-unit-selector')

    const qtyLabel = 'Return quantity — Water (CTN)'
    const reasonLabel = enPos.returnUnitSelector.returnReasonLabel
    const confirmLabel = enPos.returnUnitSelector.confirmPurchaseReturn

    const components = agent
      .snapshot()
      .filter((entry) => !entry.offPage && entry.component !== 'more')
    const confirmEntry = components.find((entry) => entry.label === confirmLabel)
    expect(confirmEntry?.confirm).toBe(enPos.returnUnitSelector.confirmPurchaseReturnAgentPrompt)

    const fillResult = await agent.act({
      steps: [
        { ref: qtyLabel, action: 'setValue', args: ['1'] },
        { ref: reasonLabel, action: 'setValue', args: ['Agent damaged carton'] },
      ],
    })
    if (!fillResult.ok) {
      throw new Error(`agent.act fill failed: ${fillResult.error?.message ?? 'unknown error'}`)
    }

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('1.500')
    })

    const denied = await agent.act({
      steps: [{ ref: confirmLabel, action: 'press' }],
    })
    expect(denied.ok).toBe(false)
    expect(onReturnCreated).not.toHaveBeenCalled()

    approveAgentConfirm = true
    const confirmed = await agent.act({
      steps: [{ ref: confirmLabel, action: 'press' }],
    })
    if (!confirmed.ok) {
      throw new Error(`agent.act confirm failed: ${confirmed.error?.message ?? 'unknown error'}`)
    }

    await waitFor(() => {
      expect(onReturnCreated).toHaveBeenCalledTimes(1)
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    const postCall = fetchImpl.mock.calls.find(
      (call) => String(call[0]) === `/api/purchases/${PURCHASE_ID}/return`,
    )
    expect(postCall).toBeDefined()
    const body = JSON.parse(String((postCall![1] as RequestInit).body)) as Record<string, unknown>
    expect(body).toMatchObject({
      uomContractVersion: 1,
      returnReason: 'other',
      reason: 'Agent damaged carton',
      total: '1.500',
    })
  })
})
