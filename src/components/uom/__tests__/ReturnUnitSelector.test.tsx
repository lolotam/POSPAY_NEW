/**
 * Station 6.1 (018 T103 UI + ui-sdk agent test): ReturnUnitSelector coverage
 * for original unit display, compatible selection, sale and purchase preview
 * requests, superseding response suppression, EN/AR RTL translated refusals,
 * stale entitlement refresh, invalid decimal input, and agent-bridge readiness.
 */

import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import { ReturnUnitSelector } from '@/components/uom/ReturnUnitSelector'
import type {
  PurchaseReturnPreviewData,
  ReturnPreviewData,
  ReturnPreviewRefusal,
  ReturnPreviewRequestPayload,
  ReturnSourceLine,
  SaleReturnPreviewData,
} from '@/lib/pos/return-cart'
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
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const style = document.createElement('style')
  style.textContent = '[popover] { display: block !important }'
  document.head.append(style)
})

beforeEach(() => {
  approveAgentConfirm = false
})

afterEach(() => {
  cleanup()
})

const waterLineCtn: ReturnSourceLine = {
  originalLineId: 'sale-line-1',
  itemId: 'item-water',
  itemName: 'Water',
  originalItemUnitId: 'unit-ctn',
  originalUnitId: 'uom-ctn',
  originalUnitCode: 'CTN',
  originalUnitVersion: 2,
  originalConversionFactor: '24',
  originalQuantityIncrement: '1',
  baseUnitCode: 'PCS',
  historicalUnitPrice: '7.800',
  remainingBaseQuantity: '24.000',
  splitOwnership: {
    partNo: 1,
    partCount: 2,
    remainingPieces: '12.000',
  },
  compatibleUnits: [
    {
      itemUnitId: 'unit-box',
      unitId: 'uom-box',
      unitCode: 'BOX',
      unitVersion: 4,
      conversionFactor: '6',
      baseUnitCode: 'PCS',
      quantityIncrement: '1',
      isBase: false,
      isActive: false,
      isOriginalUnit: false,
    },
    {
      itemUnitId: 'unit-ctn',
      unitId: 'uom-ctn',
      unitCode: 'CTN',
      unitVersion: 2,
      conversionFactor: '24',
      baseUnitCode: 'PCS',
      quantityIncrement: '1',
      isBase: false,
      isActive: false,
      isOriginalUnit: true,
    },
    {
      itemUnitId: 'unit-pcs',
      unitId: 'uom-pcs',
      unitCode: 'PCS',
      unitVersion: 3,
      conversionFactor: '1',
      baseUnitCode: 'PCS',
      quantityIncrement: '1',
      isBase: true,
      isActive: true,
      isOriginalUnit: false,
    },
  ],
}

const waterLinePcs: ReturnSourceLine = {
  originalLineId: 'sale-line-2',
  itemId: 'item-water',
  itemName: 'Water',
  originalItemUnitId: 'unit-pcs',
  originalUnitId: 'uom-pcs',
  originalUnitCode: 'PCS',
  originalUnitVersion: 3,
  originalConversionFactor: '1',
  originalQuantityIncrement: '1',
  baseUnitCode: 'PCS',
  historicalUnitPrice: '0.350',
  remainingBaseQuantity: '5.000',
  compatibleUnits: [
    {
      itemUnitId: 'unit-pcs',
      unitId: 'uom-pcs',
      unitCode: 'PCS',
      unitVersion: 3,
      conversionFactor: '1',
      baseUnitCode: 'PCS',
      quantityIncrement: '1',
      isBase: true,
      isActive: true,
      isOriginalUnit: true,
    },
  ],
}

const waterLineExhausted: ReturnSourceLine = {
  originalLineId: 'sale-line-3',
  itemId: 'item-water',
  itemName: 'Water',
  originalItemUnitId: 'unit-ctn',
  originalUnitId: 'uom-ctn',
  originalUnitCode: 'CTN',
  originalUnitVersion: 2,
  originalConversionFactor: '24',
  originalQuantityIncrement: '1',
  baseUnitCode: 'PCS',
  historicalUnitPrice: '7.800',
  remainingBaseQuantity: '0.000',
  compatibleUnits: [
    {
      itemUnitId: 'unit-ctn',
      unitId: 'uom-ctn',
      unitCode: 'CTN',
      unitVersion: 2,
      conversionFactor: '24',
      baseUnitCode: 'PCS',
      quantityIncrement: '1',
      isBase: false,
      isActive: true,
      isOriginalUnit: true,
    },
  ],
}

function makeSalePreviewResponse(
  refundAmount: string,
  remainingAfter: string,
): SaleReturnPreviewData {
  return {
    currency: 'KWD',
    saleId: 'sale-100',
    lines: [
      {
        originalSaleItemId: 'sale-line-1',
        sourceLineId: 'sale-line-1',
        itemId: 'item-water',
        itemUnitId: 'unit-pcs',
        unitId: 'uom-pcs',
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
        remainingAfter,
        remainingBaseAfter: remainingAfter,
        remainingBaseQuantityAfter: remainingAfter,
        remainingAllowanceAfter: remainingAfter,
        components: {
          gross: refundAmount,
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '0.600',
          loyalty: '0.000',
        },
        gross: refundAmount,
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
        netRefund: refundAmount,
        refund: refundAmount,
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
        gross: refundAmount,
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
      },
      gross: refundAmount,
      discount: '0.000',
      tax: '0.000',
      exclusiveTax: '0.000',
      invoiceDiscount: '0.000',
      cost: '0.600',
      loyalty: '0.000',
      netRefund: refundAmount,
      refund: refundAmount,
      remainingBaseQuantityAfter: remainingAfter,
      remainingAllowanceAfter: remainingAfter,
    },
    taxBreakdown: [],
    tenderCaps: {
      tenders: [
        { method: 'cash', amount: '2.000', refunded: '0.000', refundable: '2.000' },
        { method: 'card', amount: '5.800', refunded: '0.000', refundable: '5.800' },
      ],
      byMethod: {
        cash: { amount: '2.000', refunded: '0.000', refundable: '2.000' },
        card: { amount: '5.800', refunded: '0.000', refundable: '5.800' },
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
    purchaseId: 'po-200',
    lines: [
      {
        originalPurchaseItemId: 'po-line-1',
        purchaseReceiptItemId: 'rcpt-line-1',
        invoiceRemainingBaseQuantityAfter: '18.000',
        receiptRemainingBaseQuantityAfter: '18.000',
        sourceLineId: 'po-line-1',
        itemId: 'item-water',
        itemUnitId: 'unit-pcs',
        unitId: 'uom-pcs',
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

describe('US4 FR-050/FR-051/FR-052 ReturnUnitSelector', () => {
  it('shows original unit, historical price, remaining allowance, split ownership, exhausted badge, and hides inactive alternative units', async () => {
    const user = userEvent.setup()
    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn, waterLinePcs, waterLineExhausted]}
        fetchImpl={jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
          mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
        )}
      />,
    )

    const line1 = screen.getByTestId('return-line-sale-line-1')
    const line2 = screen.getByTestId('return-line-sale-line-2')
    const line3 = screen.getByTestId('return-line-sale-line-3')

    expect(within(line1).getByText(/7\.800/)).toBeInTheDocument()
    expect(within(line1).getByText(/24\.000 PCS/)).toBeInTheDocument()

    expect(within(line2).getByText(/0\.350/)).toBeInTheDocument()
    expect(within(line2).getByText(/5\.000 PCS/)).toBeInTheDocument()

    const splitBadge = screen.getByTestId('return-split-badge-sale-line-1')
    expect(splitBadge).toHaveTextContent('Part 1 of 2')
    expect(splitBadge).toHaveTextContent('12.000 PCS')

    const exhaustedBadge = screen.getByTestId('return-exhausted-sale-line-3')
    expect(exhaustedBadge).toHaveTextContent('Fully returned')
    expect(within(line3).getByTestId('return-exhausted-sale-line-3')).toBeInTheDocument()

    const trigger1 = screen.getByTestId('return-unit-trigger-sale-line-1')
    const trigger2 = screen.getByTestId('return-unit-trigger-sale-line-2')
    const trigger3 = screen.getByTestId('return-unit-trigger-sale-line-3')
    expect(trigger1).toHaveAccessibleName('Return unit — Water (CTN) #1')
    expect(trigger2).toHaveAccessibleName('Return unit — Water (PCS)')
    expect(trigger3).toHaveAccessibleName('Return unit — Water (CTN) #3')
    expect(trigger3).toHaveTextContent('CTN (×24 PCS)')
    expect(trigger3).toBeDisabled()
    expect(screen.getByTestId('return-qty-input-sale-line-3')).toBeDisabled()

    await user.click(trigger1)
    expect(await screen.findByRole('option', { name: /CTN \(original\)/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /^PCS$/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /BOX/ })).toBeNull()
  })

  it('previews a customer sale return in a different compatible unit with exact payload and tender caps', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )
    const refundPayments = [{ method: 'cash', amount: '0.975' }]

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        refundPayments={refundPayments}
        fetchImpl={fetchImpl}
      />,
    )

    await user.click(screen.getByTestId('return-unit-trigger-sale-line-1'))
    await user.click(await screen.findByRole('option', { name: /^PCS$/ }))

    const qtyInput = screen.getByTestId('return-qty-input-sale-line-1')
    await user.type(qtyInput, '3')

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    const lastCall = fetchImpl.mock.calls.at(-1)
    expect(lastCall).toBeDefined()
    expect(lastCall![0]).toBe('/api/sales/sale-100/return-preview')
    const init = lastCall![1] as RequestInit
    expect(init.method).toBe('POST')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body).toEqual({
      uomContractVersion: 1,
      items: [
        {
          originalSaleItemId: 'sale-line-1',
          itemUnitId: 'unit-pcs',
          unitVersion: 3,
          quantity: '3',
        },
      ],
      refundPayments,
    })
    expect('total' in body).toBe(false)

    expect(screen.getByTestId('return-line-preview-sale-line-1')).toHaveTextContent('21.000 PCS')
    expect(screen.getByTestId('return-tender-caps')).toBeInTheDocument()
    expect(screen.getByTestId('return-tender-cap-cash')).toHaveTextContent('2.000')
    expect(screen.getByTestId('return-tender-cap-card')).toHaveTextContent('5.800')
    expect(screen.getByTestId('return-refundable-money-total')).toHaveTextContent('7.800')
  })

  it('previews a supplier purchase return without refundPayments or tender caps', async () => {
    const user = userEvent.setup()
    const purchaseLine: ReturnSourceLine = {
      ...waterLineCtn,
      originalLineId: 'po-line-1',
      splitOwnership: undefined,
    }
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makePurchasePreviewResponse()),
    )

    renderWithIntl(
      <ReturnUnitSelector
        kind="purchase"
        documentId="po-200"
        currency="KWD"
        lines={[purchaseLine]}
        fetchImpl={fetchImpl}
      />,
    )

    await user.click(screen.getByTestId('return-unit-trigger-po-line-1'))
    await user.click(await screen.findByRole('option', { name: /^PCS$/ }))
    await user.type(screen.getByTestId('return-qty-input-po-line-1'), '6')

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('1.500')
    })

    const lastCall = fetchImpl.mock.calls.at(-1)
    expect(lastCall).toBeDefined()
    expect(lastCall![0]).toBe('/api/purchases/po-200/return-preview')
    const body = JSON.parse(String((lastCall![1] as RequestInit).body)) as Record<string, unknown>
    expect(body).toEqual({
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: 'po-line-1',
          itemUnitId: 'unit-pcs',
          unitVersion: 3,
          quantity: '6',
        },
      ],
    })
    expect('refundPayments' in body).toBe(false)
    expect('total' in body).toBe(false)

    const linePreview = screen.getByTestId('return-line-preview-po-line-1')
    expect(linePreview).toHaveTextContent('18.000 PCS')
    expect(linePreview).toHaveTextContent(/Receipt remaining:\s*18\.000 PCS/)
    expect(screen.queryByTestId('return-tender-caps')).toBeNull()
  })

  it('ignores a superseded out-of-order preview response and aborts its signal', async () => {
    const user = userEvent.setup()
    const firstDeferred = createDeferred<Response>()
    let firstSignal: AbortSignal | undefined
    let callCount = 0

    const fetchImpl = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1
      if (callCount === 1) {
        firstSignal = init?.signal ?? undefined
        return firstDeferred.promise
      }
      return Promise.resolve(mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')))
    })

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
      />,
    )

    const qtyInput = screen.getByTestId('return-qty-input-sale-line-1')
    await user.type(qtyInput, '1')
    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(1)
    })

    // Type directly without clearing so request 2 (quantity '13') supersedes request 1.
    await user.type(qtyInput, '3')
    expect(qtyInput).toHaveValue('13')

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
      expect(screen.getByTestId('return-line-preview-sale-line-1')).toHaveTextContent('21.000 PCS')
    })

    // Late resolution of the superseded response must not overwrite the latest preview.
    await act(async () => {
      firstDeferred.resolve(mockJsonResponse(makeSalePreviewResponse('0.325', '23.000')))
    })

    expect(firstSignal?.aborted).toBe(true)
    expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    expect(screen.getByTestId('return-preview-total')).not.toHaveTextContent('0.325')
    expect(screen.getByTestId('return-line-preview-sale-line-1')).toHaveTextContent('21.000 PCS')
  })

  it.each([
    {
      code: 'RETURN_ITEM_OVER_QUANTITY',
      status: 400,
      enMessage: 'The return quantity exceeds the remaining returnable quantity.',
      arMessage: 'كمية الإرجاع تتجاوز الكمية المتبقية القابلة للإرجاع.',
    },
    {
      code: 'REFUND_SPLIT_OVER_CAP',
      status: 400,
      enMessage: 'The refund split exceeds the remaining limit on one or more payment methods.',
      arMessage: 'توزيع الاسترداد يتجاوز الحد المتبقي في وسيلة دفع واحدة أو أكثر.',
    },
    {
      code: 'UOM_INCOMPATIBLE_UNIT',
      status: 400,
      enMessage: 'The selected unit is not compatible with this item.',
      arMessage: 'الوحدة المختارة غير متوافقة مع هذا الصنف.',
    },
    {
      code: 'UOM_PERMISSION_DENIED',
      status: 403,
      enMessage: 'You do not have permission to process this return.',
      arMessage: 'ليست لديك صلاحية لمعالجة هذا المرتجع.',
    },
    {
      code: 'GIFT_CARD_NOT_RETURNABLE',
      status: 400,
      enMessage: 'Gift card items cannot be returned.',
      arMessage: 'أصناف بطاقات الهدايا غير قابلة للإرجاع.',
    },
  ])(
    'renders translated refusal for $code in EN and AR RTL without exposing raw server error text',
    async ({ code, status, enMessage, arMessage }) => {
      const user = userEvent.setup()
      const refusalFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ code, error: 'RAW_SERVER_SENTENCE_DO_NOT_RENDER' }, status),
      )

      renderWithIntl(
        <ReturnUnitSelector
          kind="sale"
          documentId="sale-100"
          currency="KWD"
          lines={[waterLineCtn]}
          fetchImpl={refusalFetch}
          onConfirm={jest.fn()}
        />,
        { locale: 'en' },
      )

      await user.type(screen.getByTestId('return-qty-input-sale-line-1'), '1')
      const enAlert = await screen.findByTestId('return-refusal-alert')
      expect(enAlert).toHaveAttribute('role', 'alert')
      expect(enAlert).toHaveTextContent(enMessage)
      expect(enAlert).not.toHaveTextContent('RAW_SERVER_SENTENCE_DO_NOT_RENDER')
      expect(screen.getByTestId('return-confirm-action')).toBeDisabled()

      cleanup()

      renderWithIntl(
        <div dir="rtl">
          <ReturnUnitSelector
            kind="sale"
            documentId="sale-100"
            currency="KWD"
            lines={[waterLineCtn]}
            fetchImpl={refusalFetch}
          />
        </div>,
        { locale: 'ar' },
      )

      await user.type(screen.getByTestId('return-qty-input-sale-line-1'), '1')
      const arAlert = await screen.findByTestId('return-refusal-alert')
      expect(arAlert).toHaveAttribute('role', 'alert')
      expect(arAlert).toHaveTextContent(arMessage)
      expect(arAlert).not.toHaveTextContent('RAW_SERVER_SENTENCE_DO_NOT_RENDER')
    },
  )

  it('automatically refreshes entitlement on stale confirm refusal and supports manual refresh', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )
    const onRefreshEntitlement = jest.fn(async () => undefined)
    const onPreviewChange = jest.fn((_preview: ReturnPreviewData | null) => undefined)
    const staleRefusal: ReturnPreviewRefusal = {
      status: 400,
      code: 'RETURN_ITEM_OVER_QUANTITY',
      stale: true,
    }
    const onConfirm = jest.fn(
      async (_args: { request: ReturnPreviewRequestPayload; preview: ReturnPreviewData | null }) =>
        staleRefusal,
    )

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onPreviewChange={onPreviewChange}
        onRefreshEntitlement={onRefreshEntitlement}
        onConfirm={onConfirm}
      />,
    )

    await user.type(screen.getByTestId('return-qty-input-sale-line-1'), '3')
    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    const callsBeforeConfirm = fetchImpl.mock.calls.length
    await user.click(screen.getByTestId('return-confirm-action'))

    await waitFor(() => {
      expect(onRefreshEntitlement).toHaveBeenCalledTimes(1)
    })
    const alert = await screen.findByTestId('return-refusal-alert')
    expect(alert).toHaveTextContent('The return quantity exceeds the remaining returnable quantity.')
    expect(screen.queryByTestId('return-preview-total')).toBeNull()
    expect(onPreviewChange).toHaveBeenLastCalledWith(null)
    expect(screen.getByTestId('return-confirm-action')).toBeDisabled()

    await user.click(screen.getByTestId('return-refresh-entitlement'))

    await waitFor(() => {
      expect(onRefreshEntitlement).toHaveBeenCalledTimes(2)
      expect(screen.queryByTestId('return-refusal-alert')).toBeNull()
      expect(fetchImpl.mock.calls.length).toBeGreaterThan(callsBeforeConfirm)
    })
    expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    expect(screen.getByTestId('return-confirm-action')).toBeEnabled()
  })

  it('refreshes preview when remainingBaseQuantity changes and clears preview on stale externalRefusal', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )
    const onPreviewChange = jest.fn((_preview: ReturnPreviewData | null) => undefined)
    const onConfirm = jest.fn(
      async (_args: { request: ReturnPreviewRequestPayload; preview: ReturnPreviewData | null }) =>
        null,
    )

    const { rerender } = renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onPreviewChange={onPreviewChange}
        onConfirm={onConfirm}
      />,
    )

    await user.type(screen.getByTestId('return-qty-input-sale-line-1'), '3')
    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    const updatedLine: ReturnSourceLine = { ...waterLineCtn, remainingBaseQuantity: '4.000' }
    rerender(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[updatedLine]}
        fetchImpl={fetchImpl}
        onPreviewChange={onPreviewChange}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    rerender(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[updatedLine]}
        externalRefusal={{ status: 409, code: 'CONFLICT', stale: true }}
        fetchImpl={fetchImpl}
        onPreviewChange={onPreviewChange}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() => {
      expect(screen.queryByTestId('return-preview-total')).toBeNull()
      expect(onPreviewChange).toHaveBeenLastCalledWith(null)
      expect(screen.getByTestId('return-confirm-action')).toBeDisabled()
      expect(screen.getByTestId('return-refusal-alert')).toHaveTextContent(
        'This document changed. Refresh and review the remaining quantities.',
      )
    })

    rerender(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[updatedLine]}
        externalRefusal={null}
        fetchImpl={fetchImpl}
        onPreviewChange={onPreviewChange}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
      expect(screen.getByTestId('return-confirm-action')).toBeEnabled()
    })
  })

  it('clears stuck invalid quantity when a line becomes exhausted so remaining valid lines preview and confirm', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.700', '3.000')),
    )
    const onConfirm = jest.fn(
      async (_args: { request: ReturnPreviewRequestPayload; preview: ReturnPreviewData | null }) =>
        null,
    )
    const invalidMessage = 'Enter a positive quantity with up to 6 decimal places.'

    const { rerender } = renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn, waterLinePcs]}
        fetchImpl={fetchImpl}
        onConfirm={onConfirm}
      />,
    )

    await user.type(screen.getByTestId('return-qty-input-sale-line-1'), 'abc')
    await user.type(screen.getByTestId('return-qty-input-sale-line-2'), '2')
    await waitFor(() => {
      expect(within(screen.getByTestId('return-line-sale-line-1')).getByText(invalidMessage)).toBeVisible()
      expect(screen.getByTestId('return-confirm-action')).toBeDisabled()
    })

    rerender(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[{ ...waterLineCtn, remainingBaseQuantity: '0.000' }, waterLinePcs]}
        fetchImpl={fetchImpl}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() => {
      const line1Input = screen.getByTestId<HTMLInputElement>('return-qty-input-sale-line-1')
      expect(line1Input.value).toBe('')
      expect(line1Input).toBeDisabled()
      expect(line1Input).not.toHaveAttribute('aria-invalid', 'true')
      expect(within(screen.getByTestId('return-unit-selector')).queryByText(invalidMessage)).toBeNull()
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.700')
      expect(screen.getByTestId('return-confirm-action')).toBeEnabled()
    })

    const lastCall = fetchImpl.mock.calls.at(-1)
    expect(lastCall).toBeDefined()
    const body = JSON.parse(String((lastCall![1] as RequestInit).body)) as {
      items: Array<{ originalSaleItemId: string; quantity: string }>
    }
    expect(body.items).toHaveLength(1)
    expect(body.items[0]).toMatchObject({ originalSaleItemId: 'sale-line-2', quantity: '2' })
  })

  it('clears parent refusal via onRefusalChange(null) when a later request succeeds after a superseded intermediate request', async () => {
    const user = userEvent.setup()
    const secondDeferred = createDeferred<Response>()
    let callCount = 0
    const fetchImpl = jest.fn((_input: RequestInfo | URL, _init?: RequestInit) => {
      callCount += 1
      if (callCount === 1) {
        return Promise.resolve(
          mockJsonResponse({ code: 'RETURN_ITEM_OVER_QUANTITY', error: 'RAW' }, 400),
        )
      }
      if (callCount === 2) {
        return secondDeferred.promise
      }
      return Promise.resolve(mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')))
    })
    const onRefusalChange = jest.fn((_refusal: ReturnPreviewRefusal | null) => undefined)

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onRefusalChange={onRefusalChange}
      />,
    )

    const qtyInput = screen.getByTestId('return-qty-input-sale-line-1')
    await user.type(qtyInput, '1')
    await waitFor(() => {
      expect(screen.getByTestId('return-refusal-alert')).toBeInTheDocument()
      expect(onRefusalChange).toHaveBeenLastCalledWith({
        status: 400,
        code: 'RETURN_ITEM_OVER_QUANTITY',
        stale: true,
      })
    })

    await user.type(qtyInput, '2')
    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(2)
    })

    await user.type(qtyInput, '3')
    await waitFor(() => {
      expect(fetchImpl).toHaveBeenCalledTimes(3)
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    expect(screen.queryByTestId('return-refusal-alert')).toBeNull()
    expect(onRefusalChange).toHaveBeenLastCalledWith(null)

    await act(async () => {
      secondDeferred.resolve(mockJsonResponse(makeSalePreviewResponse('0.325', '23.000')))
    })
  })

  it('clears active postRefusal and notifies onRefusalChange(null) when documentId changes without remounting', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )
    const onRefusalChange = jest.fn((_refusal: ReturnPreviewRefusal | null) => undefined)
    const refusal: ReturnPreviewRefusal = {
      status: 400,
      code: 'RETURN_ITEM_OVER_QUANTITY',
      stale: true,
    }
    const onConfirm = jest.fn(
      async (_args: { request: ReturnPreviewRequestPayload; preview: ReturnPreviewData | null }) =>
        refusal,
    )

    const { rerender } = renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onRefusalChange={onRefusalChange}
        onConfirm={onConfirm}
      />,
    )

    await user.type(screen.getByTestId('return-qty-input-sale-line-1'), '3')
    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    await user.click(screen.getByTestId('return-confirm-action'))
    await waitFor(() => {
      expect(screen.getByTestId('return-refusal-alert')).toBeInTheDocument()
      expect(onRefusalChange).toHaveBeenLastCalledWith(refusal)
    })

    rerender(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-200"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onRefusalChange={onRefusalChange}
        onConfirm={onConfirm}
      />,
    )

    await waitFor(() => {
      expect(screen.queryByTestId('return-refusal-alert')).toBeNull()
      expect(onRefusalChange).toHaveBeenLastCalledWith(null)
    })
  })

  it('marks invalid client quantities as aria-invalid with a translated error and skips preview fetch', async () => {
    const user = userEvent.setup()
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
      />,
    )

    const qtyInput = screen.getByTestId('return-qty-input-sale-line-1')
    const invalidMessage = 'Enter a positive quantity with up to 6 decimal places.'
    const assertInvalidField = () => {
      const error = within(screen.getByTestId('return-line-sale-line-1')).getByText(invalidMessage)
      expect(error).toBeVisible()
      const describedBy = qtyInput.getAttribute('aria-describedby') ?? ''
      expect(describedBy.trim().length).toBeGreaterThan(0)
      const describedText = describedBy
        .trim()
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
      expect(describedText).toContain(invalidMessage)
    }

    await user.type(qtyInput, '-2')
    await waitFor(() => {
      expect(qtyInput).toHaveAttribute('aria-invalid', 'true')
    })
    assertInvalidField()
    expect(fetchImpl).not.toHaveBeenCalled()

    await user.clear(qtyInput)
    await user.type(qtyInput, 'abc')
    await waitFor(() => {
      expect(qtyInput).toHaveAttribute('aria-invalid', 'true')
    })
    assertInvalidField()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('lets a ui-sdk agent discover every control by name, select PCS from snapshot items, and preview the return', async () => {
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      mockJsonResponse(makeSalePreviewResponse('0.975', '21.000')),
    )
    const onConfirm = jest.fn(
      async (_args: { request: ReturnPreviewRequestPayload; preview: ReturnPreviewData | null }) =>
        null,
    )

    renderWithIntl(
      <ReturnUnitSelector
        kind="sale"
        documentId="sale-100"
        currency="KWD"
        lines={[waterLineCtn]}
        fetchImpl={fetchImpl}
        onConfirm={onConfirm}
      />,
    )

    const unitLabel = 'Return unit — Water (CTN)'
    const qtyLabel = 'Return quantity — Water (CTN)'
    const confirmLabel = 'Confirm customer return'

    const components = agent
      .snapshot()
      .filter((entry) => !entry.offPage && entry.component !== 'more')

    for (const entry of components) {
      if (!entry.label) {
        throw new Error(`${entry.component} ${entry.ref} has no accessible name`)
      }
      expect(entry.label).toBeTruthy()
    }

    const labels = components.map((entry) => entry.label)
    for (const expectedLabel of [unitLabel, qtyLabel, confirmLabel]) {
      if (!labels.includes(expectedLabel)) {
        throw new Error(`${expectedLabel} is missing from the snapshot`)
      }
      expect(labels).toContain(expectedLabel)
    }

    const confirmEntry = components.find((entry) => entry.label === confirmLabel)
    expect(confirmEntry?.confirm).toBe('Submit this customer return and refund calculation')

    const unitEntry = components.find((entry) => entry.label === unitLabel)
    if (!unitEntry?.items?.length) {
      throw new Error(`Unit select "${unitLabel}" exposed no items in snapshot`)
    }
    const pcsItem = unitEntry.items.find((item) => item.label === 'PCS')
    if (!pcsItem) {
      throw new Error(
        `Compatible PCS option not found in snapshot items: ${unitEntry.items.map((item) => item.label).join(', ')}`,
      )
    }
    const pcsLabel = pcsItem.label

    const result = await agent.act({
      steps: [
        { ref: unitLabel, action: 'setValue', args: [pcsLabel] },
        { ref: qtyLabel, action: 'setValue', args: ['3'] },
      ],
    })
    if (!result.ok) {
      throw new Error(`agent.act failed: ${result.error?.message ?? 'unknown error'}`)
    }
    expect(result.ok).toBe(true)

    expect(screen.getByTestId('return-unit-trigger-sale-line-1')).toHaveTextContent('PCS')
    expect(screen.getByTestId<HTMLInputElement>('return-qty-input-sale-line-1').value).toBe('3')

    await waitFor(() => {
      expect(screen.getByTestId('return-preview-total')).toHaveTextContent('0.975')
    })

    const lastFetchCall = fetchImpl.mock.calls.at(-1)
    expect(lastFetchCall).toBeDefined()
    const fetchBody = JSON.parse(String((lastFetchCall![1] as RequestInit).body)) as {
      items: Array<{ itemUnitId: string; quantity: string }>
    }
    expect(fetchBody.items[0]).toMatchObject({ itemUnitId: 'unit-pcs', quantity: '3' })

    const deniedConfirm = await agent.act({
      steps: [{ ref: confirmLabel, action: 'press' }],
    })
    expect(deniedConfirm.ok).toBe(false)
    expect(onConfirm).not.toHaveBeenCalled()

    approveAgentConfirm = true
    const confirmResult = await agent.act({
      steps: [{ ref: confirmLabel, action: 'press' }],
    })
    if (!confirmResult.ok) {
      throw new Error(`agent.act confirm failed: ${confirmResult.error?.message ?? 'unknown error'}`)
    }
    expect(confirmResult.ok).toBe(true)

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1)
    })
    const confirmArg = onConfirm.mock.calls[0]?.[0]
    expect(confirmArg?.request.items[0]).toMatchObject({
      itemUnitId: 'unit-pcs',
      quantity: '3',
    })
    expect(confirmArg?.preview?.totals.refund).toBe('0.975')
  })
})
