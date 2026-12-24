/**
 * Station 6.1 (018 T111): return cart preview payload, eligible unit rules,
 * decimal input validation, out-of-order cancellation, refusal parsing, and
 * entitlement reconciliation.
 */

import {
  STALE_RETURN_REFUSAL_CODES,
  buildReturnPreviewEndpoint,
  buildReturnPreviewPayload,
  capReturnQuantity,
  createInitialReturnSelections,
  createReturnPreviewController,
  fetchReturnPreview,
  getEligibleReturnUnits,
  indexPreviewLines,
  isInvalidQuantityInput,
  isSaleReturnPreview,
  isStaleReturnRefusal,
  isValidPositiveDecimalInput,
  isZeroQuantityText,
  parseReturnRefusalResponse,
  reconcileReturnSelections,
  type CompatibleReturnUnitOption,
  type PurchaseReturnPreviewData,
  type ReturnLineSelection,
  type ReturnPreviewOutcome,
  type ReturnPreviewRefusal,
  type ReturnSourceLine,
  type SaleReturnPreviewData,
} from '@/lib/pos/return-cart'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

function makeUnitOption(
  overrides: Partial<CompatibleReturnUnitOption> & { itemUnitId: string; unitCode: string },
): CompatibleReturnUnitOption {
  const { itemUnitId, unitCode, ...rest } = overrides
  return {
    itemUnitId,
    unitId: `uom-${unitCode.toLowerCase()}`,
    unitCode,
    unitVersion: 1,
    conversionFactor: '1',
    baseUnitCode: 'PCS',
    quantityIncrement: '1',
    isActive: true,
    isOriginalUnit: false,
    isBase: unitCode === 'PCS',
    ...rest,
  }
}

function makeSaleSourceLine(overrides: Partial<ReturnSourceLine> = {}): ReturnSourceLine {
  return {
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
    compatibleUnits: [
      makeUnitOption({
        itemUnitId: 'unit-ctn',
        unitCode: 'CTN',
        unitVersion: 2,
        conversionFactor: '24',
        isActive: true,
        isOriginalUnit: true,
      }),
      makeUnitOption({
        itemUnitId: 'unit-pcs',
        unitCode: 'PCS',
        unitVersion: 3,
        conversionFactor: '1',
        isActive: true,
        isOriginalUnit: false,
      }),
    ],
    ...overrides,
  }
}

function makeSalePreview(refundTotal = '0.975'): SaleReturnPreviewData {
  return {
    currency: 'KWD',
    saleId: 'sale-1',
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
        remainingAfter: '21.000',
        remainingBaseAfter: '21.000',
        remainingBaseQuantityAfter: '21.000',
        remainingAllowanceAfter: '21.000',
        components: {
          gross: refundTotal,
          discount: '0.000',
          tax: '0.000',
          exclusiveTax: '0.000',
          invoiceDiscount: '0.000',
          cost: '0.600',
          loyalty: '0.000',
        },
        gross: refundTotal,
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
        netRefund: refundTotal,
        refund: refundTotal,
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
        gross: refundTotal,
        discount: '0.000',
        tax: '0.000',
        exclusiveTax: '0.000',
        invoiceDiscount: '0.000',
        cost: '0.600',
        loyalty: '0.000',
      },
      gross: refundTotal,
      discount: '0.000',
      tax: '0.000',
      exclusiveTax: '0.000',
      invoiceDiscount: '0.000',
      cost: '0.600',
      loyalty: '0.000',
      netRefund: refundTotal,
      refund: refundTotal,
      remainingBaseQuantityAfter: '21.000',
      remainingAllowanceAfter: '21.000',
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

function makePurchasePreview(): PurchaseReturnPreviewData {
  return {
    currency: 'KWD',
    purchaseId: 'purchase-1',
    lines: [
      {
        originalPurchaseItemId: 'purchase-line-1',
        purchaseReceiptItemId: 'receipt-line-1',
        invoiceRemainingBaseQuantityAfter: '18.000',
        receiptRemainingBaseQuantityAfter: '18.000',
        sourceLineId: 'purchase-line-1',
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

describe('US4 FR-050/FR-051/FR-052 return-cart preview helpers', () => {
  describe('buildReturnPreviewEndpoint', () => {
    it('builds scoped sale and purchase preview routes and encodes document identifiers', () => {
      expect(buildReturnPreviewEndpoint('sale', 'sale-123')).toBe(
        '/api/sales/sale-123/return-preview',
      )
      expect(buildReturnPreviewEndpoint('purchase', 'po-456')).toBe(
        '/api/purchases/po-456/return-preview',
      )
      expect(buildReturnPreviewEndpoint('sale', 'sale/1?a=2#b')).toBe(
        '/api/sales/sale%2F1%3Fa%3D2%23b/return-preview',
      )
      expect(buildReturnPreviewEndpoint('purchase', 'po 7/8&c=9')).toBe(
        '/api/purchases/po%207%2F8%26c%3D9/return-preview',
      )
    })
  })

  describe('getEligibleReturnUnits (FR-052 AC-4)', () => {
    it('keeps active options, drops inactive alternatives, and retains the inactive original unit', () => {
      const line = makeSaleSourceLine({
        compatibleUnits: [
          makeUnitOption({
            itemUnitId: 'unit-ctn',
            unitCode: 'CTN',
            unitVersion: 2,
            conversionFactor: '24',
            isActive: false,
            isOriginalUnit: true,
          }),
          makeUnitOption({
            itemUnitId: 'unit-box',
            unitCode: 'BOX',
            unitVersion: 4,
            conversionFactor: '6',
            isActive: false,
            isOriginalUnit: false,
          }),
          makeUnitOption({
            itemUnitId: 'unit-pcs',
            unitCode: 'PCS',
            unitVersion: 3,
            conversionFactor: '1',
            isActive: true,
            isOriginalUnit: false,
          }),
        ],
      })

      const eligible = getEligibleReturnUnits(line)
      expect(eligible.map((unit) => unit.unitCode)).toEqual(['CTN', 'PCS'])
      expect(eligible.find((unit) => unit.unitCode === 'CTN')?.isOriginalUnit).toBe(true)
      expect(eligible.find((unit) => unit.unitCode === 'BOX')).toBeUndefined()
    })

    it('synthesizes the original historical unit when absent from compatibleUnits', () => {
      const line = makeSaleSourceLine({
        originalItemUnitId: 'unit-ctn-old',
        originalUnitId: 'uom-ctn',
        originalUnitCode: 'CTN',
        originalUnitVersion: 5,
        originalConversionFactor: '24',
        compatibleUnits: [
          makeUnitOption({
            itemUnitId: 'unit-pcs',
            unitCode: 'PCS',
            unitVersion: 3,
            conversionFactor: '1',
            isActive: true,
            isOriginalUnit: false,
          }),
        ],
      })

      const eligible = getEligibleReturnUnits(line)
      expect(eligible.some((unit) => unit.itemUnitId === 'unit-ctn-old')).toBe(true)
      const original = eligible.find((unit) => unit.itemUnitId === 'unit-ctn-old')
      expect(original).toMatchObject({
        itemUnitId: 'unit-ctn-old',
        unitCode: 'CTN',
        unitVersion: 5,
        conversionFactor: '24',
        isOriginalUnit: true,
      })
    })

    it('deduplicates options case-insensitively by itemUnitId', () => {
      const line = makeSaleSourceLine({
        compatibleUnits: [
          makeUnitOption({
            itemUnitId: 'Unit-CTN',
            unitCode: 'CTN',
            unitVersion: 2,
            conversionFactor: '24',
            isActive: true,
            isOriginalUnit: true,
          }),
          makeUnitOption({
            itemUnitId: 'unit-ctn',
            unitCode: 'CTN',
            unitVersion: 2,
            conversionFactor: '24',
            isActive: true,
            isOriginalUnit: true,
          }),
          makeUnitOption({
            itemUnitId: 'UNIT-PCS',
            unitCode: 'PCS',
            unitVersion: 3,
            conversionFactor: '1',
            isActive: true,
          }),
          makeUnitOption({
            itemUnitId: 'unit-pcs',
            unitCode: 'PCS',
            unitVersion: 3,
            conversionFactor: '1',
            isActive: true,
          }),
        ],
      })

      const eligible = getEligibleReturnUnits(line)
      expect(eligible).toHaveLength(2)
      expect(eligible.map((unit) => unit.itemUnitId.toLowerCase())).toEqual([
        'unit-ctn',
        'unit-pcs',
      ])
    })
  })

  describe('decimal quantity input validation', () => {
    it.each(['1', '0.350', '3.123456'])('accepts valid positive decimal "%s"', (value) => {
      expect(isValidPositiveDecimalInput(value)).toBe(true)
      expect(isZeroQuantityText(value)).toBe(false)
      expect(isInvalidQuantityInput(value)).toBe(false)
    })

    it.each(['-1', '1e2', 'abc', '1.1234567', '1234567890123'])(
      'rejects malformed or out-of-range decimal "%s"',
      (value) => {
        expect(isValidPositiveDecimalInput(value)).toBe(false)
        expect(isZeroQuantityText(value)).toBe(false)
        expect(isInvalidQuantityInput(value)).toBe(true)
      },
    )

    it.each(['0', '0.000', ' 0.0 '])('distinguishes "%s" as zero rather than invalid', (value) => {
      expect(isZeroQuantityText(value)).toBe(true)
      expect(isValidPositiveDecimalInput(value)).toBe(false)
      expect(isInvalidQuantityInput(value)).toBe(false)
    })
  })

  describe('buildReturnPreviewPayload', () => {
    it('emits v1 sale payload with trimmed decimal quantities, refundPayments, and no client total', () => {
      const line1 = makeSaleSourceLine({ originalLineId: 'sale-line-1' })
      const line2 = makeSaleSourceLine({ originalLineId: 'sale-line-2' })
      const line3 = makeSaleSourceLine({ originalLineId: 'sale-line-3' })
      const selections: Record<string, ReturnLineSelection> = {
        'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '  3.500  ' },
        'sale-line-2': { itemUnitId: 'unit-ctn', unitVersion: 2, quantity: '0.000' },
        'sale-line-3': { itemUnitId: 'unit-ctn', unitVersion: 2, quantity: '   ' },
      }

      const payload = buildReturnPreviewPayload({
        kind: 'sale',
        lines: [line1, line2, line3],
        selections,
        refundPayments: [{ method: 'cash', amount: '0.975' }],
      })

      expect(payload).toEqual({
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: 'sale-line-1',
            itemUnitId: 'unit-pcs',
            unitVersion: 3,
            quantity: '3.500',
          },
        ],
        refundPayments: [{ method: 'cash', amount: '0.975' }],
      })
      expect(payload).not.toBeNull()
      expect('total' in (payload as unknown as Record<string, unknown>)).toBe(false)
      expect('total' in (payload!.items[0] as unknown as Record<string, unknown>)).toBe(false)
    })

    it('emits v1 purchase payload with originalPurchaseItemId and never includes refundPayments', () => {
      const line = makeSaleSourceLine({ originalLineId: 'po-line-1' })
      const payload = buildReturnPreviewPayload({
        kind: 'purchase',
        lines: [line],
        selections: {
          'po-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '6' },
        },
        refundPayments: [{ method: 'cash', amount: '1.500' }],
      })

      expect(payload).toEqual({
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
      expect('refundPayments' in (payload as unknown as Record<string, unknown>)).toBe(false)
      expect('total' in (payload as unknown as Record<string, unknown>)).toBe(false)
    })

    it('omits empty refundPayments on sale payloads and returns null when no valid positive lines remain', () => {
      const line = makeSaleSourceLine({ originalLineId: 'sale-line-1' })
      const withoutPayments = buildReturnPreviewPayload({
        kind: 'sale',
        lines: [line],
        selections: {
          'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '1' },
        },
        refundPayments: [],
      })
      expect(withoutPayments).not.toBeNull()
      expect('refundPayments' in (withoutPayments as unknown as Record<string, unknown>)).toBe(false)

      expect(
        buildReturnPreviewPayload({
          kind: 'sale',
          lines: [line],
          selections: {
            'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '0.000' },
          },
        }),
      ).toBeNull()

      expect(
        buildReturnPreviewPayload({
          kind: 'sale',
          lines: [line],
          selections: {
            'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '-2' },
          },
        }),
      ).toBeNull()
    })

    it('ignores exhausted lines even if selections still hold a positive quantity', () => {
      const exhaustedLine = makeSaleSourceLine({
        originalLineId: 'sale-line-1',
        remainingBaseQuantity: '0.000',
      })
      const activeLine = makeSaleSourceLine({
        originalLineId: 'sale-line-2',
        remainingBaseQuantity: '5.000',
      })

      expect(
        buildReturnPreviewPayload({
          kind: 'sale',
          lines: [exhaustedLine],
          selections: {
            'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '3' },
          },
        }),
      ).toBeNull()

      expect(
        buildReturnPreviewPayload({
          kind: 'sale',
          lines: [exhaustedLine, activeLine],
          selections: {
            'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '3' },
            'sale-line-2': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '2' },
          },
        }),
      ).toEqual({
        uomContractVersion: 1,
        items: [
          {
            originalSaleItemId: 'sale-line-2',
            itemUnitId: 'unit-pcs',
            unitVersion: 3,
            quantity: '2',
          },
        ],
      })
    })
  })

  describe('parseReturnRefusalResponse & staleness classification', () => {
    it('extracts code, falls back to reason, marks stale codes/409, and strips raw body.error', () => {
      for (const code of [
        'RETURN_ITEM_OVER_QUANTITY',
        'UOM_CONFIG_STALE',
        'UOM_FACTOR_MISMATCH',
        'UOM_BASE_QTY_MISMATCH',
        'UOM_TOTAL_MISMATCH',
        'REFUND_SPLIT_OVER_CAP',
      ]) {
        expect(STALE_RETURN_REFUSAL_CODES).toContain(code)
        expect(isStaleReturnRefusal(code, 400)).toBe(true)
        const parsed = parseReturnRefusalResponse(400, {
          code,
          error: 'RAW_INTERNAL_ERROR_DO_NOT_EXPOSE',
        })
        expect(parsed).toEqual({ status: 400, code, stale: true })
        expect(JSON.stringify(parsed)).not.toContain('RAW_INTERNAL_ERROR_DO_NOT_EXPOSE')
      }

      expect(
        parseReturnRefusalResponse(409, {
          reason: 'VERSION_CONFLICT',
          error: 'RAW_CONFLICT',
        }),
      ).toEqual({ status: 409, code: 'VERSION_CONFLICT', stale: true })

      expect(
        parseReturnRefusalResponse(403, {
          code: 'UOM_PERMISSION_DENIED',
          error: 'Forbidden',
        }),
      ).toEqual({ status: 403, code: 'UOM_PERMISSION_DENIED', stale: false })

      expect(
        parseReturnRefusalResponse(400, {
          code: 'UOM_INCOMPATIBLE_UNIT',
          error: 'Incompatible',
        }),
      ).toEqual({ status: 400, code: 'UOM_INCOMPATIBLE_UNIT', stale: false })

      expect(
        parseReturnRefusalResponse(400, {
          code: 'PRIMARY_CODE',
          reason: 'FALLBACK_REASON',
        }),
      ).toEqual({ status: 400, code: 'PRIMARY_CODE', stale: false })
    })
  })

  describe('fetchReturnPreview', () => {
    it('maps network failure to NETWORK_ERROR and AbortError to aborted outcome', async () => {
      const payload = {
        uomContractVersion: 1 as const,
        items: [
          {
            originalSaleItemId: 'sale-line-1',
            itemUnitId: 'unit-pcs',
            unitVersion: 3,
            quantity: '3',
          },
        ],
      }

      const networkOutcome = await fetchReturnPreview<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload,
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch')
        },
      })
      expect(networkOutcome).toEqual({
        ok: false,
        aborted: false,
        refusal: { status: 0, code: 'NETWORK_ERROR', stale: false },
      })

      const abortError = new Error('The operation was aborted')
      abortError.name = 'AbortError'
      const abortOutcome = await fetchReturnPreview<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload,
        fetchImpl: async () => {
          throw abortError
        },
      })
      expect(abortOutcome).toEqual({ ok: false, aborted: true })
    })

    it('returns UNKNOWN 500 refusal when a 200 sale preview omits lines[0].sourceLineId or tenderCaps.refundableMoneyTotal', async () => {
      const payload = {
        uomContractVersion: 1 as const,
        items: [
          {
            originalSaleItemId: 'sale-line-1',
            itemUnitId: 'unit-pcs',
            unitVersion: 3,
            quantity: '3',
          },
        ],
      }

      const basePreview = makeSalePreview('0.975')
      const [firstLine] = basePreview.lines
      const lineWithoutSourceLineId: Record<string, unknown> = { ...firstLine }
      delete lineWithoutSourceLineId.sourceLineId
      const missingSourceLineId = {
        ...basePreview,
        lines: [lineWithoutSourceLineId],
      }

      const missingSourceLineOutcome = await fetchReturnPreview<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload,
        fetchImpl: async () => mockJsonResponse(missingSourceLineId, 200),
      })
      expect(missingSourceLineOutcome).toEqual({
        ok: false,
        aborted: false,
        refusal: { status: 500, code: 'UNKNOWN', stale: false },
      })

      const tenderCapsWithoutTotal: Record<string, unknown> = { ...basePreview.tenderCaps }
      delete tenderCapsWithoutTotal.refundableMoneyTotal
      const missingRefundableMoneyTotal = {
        ...basePreview,
        tenderCaps: tenderCapsWithoutTotal,
      }

      const missingTotalOutcome = await fetchReturnPreview<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload,
        fetchImpl: async () => mockJsonResponse(missingRefundableMoneyTotal, 200),
      })
      expect(missingTotalOutcome).toEqual({
        ok: false,
        aborted: false,
        refusal: { status: 500, code: 'UNKNOWN', stale: false },
      })
    })

    it('returns aborted when response.json() rejects while signal.aborted is true', async () => {
      const abortController = new AbortController()
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
        ok: true,
        status: 200,
        json: async () => {
          abortController.abort()
          throw new Error('Body stream aborted')
        },
      }) as unknown as Response)

      const outcome = await fetchReturnPreview<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload: {
          uomContractVersion: 1,
          items: [
            {
              originalSaleItemId: 'sale-line-1',
              itemUnitId: 'unit-pcs',
              unitVersion: 3,
              quantity: '3',
            },
          ],
        },
        signal: abortController.signal,
        fetchImpl,
      })

      expect(outcome).toEqual({ ok: false, aborted: true })
    })
  })

  describe('createReturnPreviewController', () => {
    it('aborts superseded request and discards its late resolution even when fetch ignores AbortSignal', async () => {
      const firstDeferred = createDeferred<Response>()
      const secondDeferred = createDeferred<Response>()
      const signals: Array<AbortSignal | undefined> = []

      const fetchImpl = jest.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        signals.push(init?.signal ?? undefined)
        return signals.length === 1 ? firstDeferred.promise : secondDeferred.promise
      })

      const controller = createReturnPreviewController({ fetchImpl })
      const basePayload = {
        uomContractVersion: 1 as const,
        items: [
          {
            originalSaleItemId: 'sale-line-1',
            itemUnitId: 'unit-pcs',
            unitVersion: 3,
            quantity: '1',
          },
        ],
      }

      const firstPromise = controller.request<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload: basePayload,
      })

      const secondPromise = controller.request<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload: {
          ...basePayload,
          items: [{ ...basePayload.items[0], quantity: '3' }],
        },
      })

      expect(signals[0]?.aborted).toBe(true)
      expect(signals[1]?.aborted).toBe(false)

      // Resolve second first, then resolve first late (ignoring AbortSignal).
      secondDeferred.resolve(mockJsonResponse(makeSalePreview('0.975')))
      const secondOutcome = await secondPromise
      expect(secondOutcome.ok).toBe(true)
      if (secondOutcome.ok) {
        expect(secondOutcome.data.totals.netRefund).toBe('0.975')
      }

      firstDeferred.resolve(mockJsonResponse(makeSalePreview('0.325')))
      const firstOutcome = await firstPromise
      expect(firstOutcome).toEqual({ ok: false, aborted: true })
    })

    it('cancel() aborts the active signal and suppresses its late resolution', async () => {
      const deferred = createDeferred<Response>()
      let capturedSignal: AbortSignal | undefined

      const controller = createReturnPreviewController({
        fetchImpl: (_input: RequestInfo | URL, init?: RequestInit) => {
          capturedSignal = init?.signal ?? undefined
          return deferred.promise
        },
      })

      const pending = controller.request<SaleReturnPreviewData>({
        kind: 'sale',
        documentId: 'sale-1',
        payload: {
          uomContractVersion: 1,
          items: [
            {
              originalSaleItemId: 'sale-line-1',
              itemUnitId: 'unit-pcs',
              unitVersion: 3,
              quantity: '2',
            },
          ],
        },
      })

      controller.cancel()
      expect(capturedSignal?.aborted).toBe(true)

      deferred.resolve(mockJsonResponse(makeSalePreview('0.650')))
      expect(await pending).toEqual({ ok: false, aborted: true })
    })

    it('refreshAfterRefusal refreshes entitlement and retries preview, or skips retry when cancelled', async () => {
      const controller = createReturnPreviewController({
        fetchImpl: async () => mockJsonResponse(makeSalePreview('0.975')),
      })

      const staleRefusal: ReturnPreviewRefusal = {
        status: 400,
        code: 'RETURN_ITEM_OVER_QUANTITY',
        stale: true,
      }
      const onRefreshEntitlement = jest.fn(async () => undefined)
      const retryRequest = jest.fn(() => ({
        kind: 'sale' as const,
        documentId: 'sale-1',
        payload: {
          uomContractVersion: 1 as const,
          items: [
            {
              originalSaleItemId: 'sale-line-1',
              itemUnitId: 'unit-pcs',
              unitVersion: 3,
              quantity: '3',
            },
          ],
        },
      }))

      const outcome: ReturnPreviewOutcome<SaleReturnPreviewData> =
        await controller.refreshAfterRefusal({
          refusal: staleRefusal,
          onRefreshEntitlement,
          retryRequest,
        })

      expect(onRefreshEntitlement).toHaveBeenCalledTimes(1)
      expect(retryRequest).toHaveBeenCalledTimes(1)
      expect(outcome.ok).toBe(true)

      const pendingRefresh = createDeferred<void>()
      const cancelledRetry = jest.fn(() => ({
        kind: 'sale' as const,
        documentId: 'sale-1',
        payload: {
          uomContractVersion: 1 as const,
          items: [
            {
              originalSaleItemId: 'sale-line-1',
              itemUnitId: 'unit-pcs',
              unitVersion: 3,
              quantity: '1',
            },
          ],
        },
      }))
      const cancelledOutcomePromise = controller.refreshAfterRefusal({
        refusal: staleRefusal,
        onRefreshEntitlement: () => pendingRefresh.promise,
        retryRequest: cancelledRetry,
      })

      controller.cancel()
      pendingRefresh.resolve(undefined)

      expect(await cancelledOutcomePromise).toEqual({ ok: false, aborted: true })
      expect(cancelledRetry).not.toHaveBeenCalled()
    })

    it('refreshAfterRefusal returns aborted when cancel() runs during await retryRequest()', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse(makeSalePreview('0.975')),
      )
      const controller = createReturnPreviewController({ fetchImpl })
      const staleRefusal: ReturnPreviewRefusal = {
        status: 400,
        code: 'RETURN_ITEM_OVER_QUANTITY',
        stale: true,
      }
      const retryStarted = createDeferred<void>()
      const pendingRetry = createDeferred<{
        kind: 'sale'
        documentId: string
        payload: {
          uomContractVersion: 1
          items: Array<{
            originalSaleItemId: string
            itemUnitId: string
            unitVersion: number
            quantity: string
          }>
        }
      }>()

      const outcomePromise: Promise<ReturnPreviewOutcome<SaleReturnPreviewData>> =
        controller.refreshAfterRefusal({
          refusal: staleRefusal,
          onRefreshEntitlement: async () => undefined,
          retryRequest: () => {
            retryStarted.resolve()
            return pendingRetry.promise
          },
        })

      await retryStarted.promise
      controller.cancel()
      pendingRetry.resolve({
        kind: 'sale',
        documentId: 'sale-1',
        payload: {
          uomContractVersion: 1,
          items: [
            {
              originalSaleItemId: 'sale-line-1',
              itemUnitId: 'unit-pcs',
              unitVersion: 3,
              quantity: '3',
            },
          ],
        },
      })

      expect(await outcomePromise).toEqual({ ok: false, aborted: true })
      expect(fetchImpl).not.toHaveBeenCalled()
    })
  })

  describe('selection initialization, reconciliation & preview helpers', () => {
    it('creates initial selections and reconciles updated unitVersion, deactivated alternatives, and new lines', () => {
      const initialLine = makeSaleSourceLine({ originalLineId: 'sale-line-1' })
      const initial = createInitialReturnSelections([initialLine])
      expect(initial['sale-line-1']).toMatchObject({
        itemUnitId: 'unit-ctn',
        unitVersion: 2,
      })

      const current: Record<string, ReturnLineSelection> = {
        'sale-line-1': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '4' },
        'sale-line-2': { itemUnitId: 'unit-box', unitVersion: 1, quantity: '2' },
      }

      const updatedLine1 = makeSaleSourceLine({
        originalLineId: 'sale-line-1',
        compatibleUnits: [
          makeUnitOption({
            itemUnitId: 'unit-ctn',
            unitCode: 'CTN',
            unitVersion: 2,
            conversionFactor: '24',
            isActive: true,
            isOriginalUnit: true,
          }),
          makeUnitOption({
            itemUnitId: 'unit-pcs',
            unitCode: 'PCS',
            unitVersion: 7,
            conversionFactor: '1',
            isActive: true,
          }),
        ],
      })
      const updatedLine2 = makeSaleSourceLine({
        originalLineId: 'sale-line-2',
        compatibleUnits: [
          makeUnitOption({
            itemUnitId: 'unit-ctn',
            unitCode: 'CTN',
            unitVersion: 4,
            conversionFactor: '24',
            isActive: false,
            isOriginalUnit: true,
          }),
          makeUnitOption({
            itemUnitId: 'unit-box',
            unitCode: 'BOX',
            unitVersion: 1,
            conversionFactor: '6',
            isActive: false,
            isOriginalUnit: false,
          }),
        ],
        originalUnitVersion: 4,
      })
      const newLine3 = makeSaleSourceLine({ originalLineId: 'sale-line-3' })

      const reconciled = reconcileReturnSelections(
        [updatedLine1, updatedLine2, newLine3],
        current,
      )

      // Preserves quantity and refreshes unitVersion for active PCS.
      expect(reconciled['sale-line-1']).toEqual({
        itemUnitId: 'unit-pcs',
        unitVersion: 7,
        quantity: '4',
      })
      // Falls back to original historical unit when chosen alternative becomes inactive.
      expect(reconciled['sale-line-2']).toEqual({
        itemUnitId: 'unit-ctn',
        unitVersion: 4,
        quantity: '2',
      })
      // Adds newly appeared line with default original unit.
      expect(reconciled['sale-line-3']).toMatchObject({
        itemUnitId: 'unit-ctn',
        unitVersion: 2,
        quantity: '',
      })
    })

    it('zeroes quantity when a line transitions to remainingBaseQuantity 0.000 (positive/invalid, kept/fallback unit)', () => {
      const current: Record<string, ReturnLineSelection> = {
        'sale-line-kept-pos': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: '3' },
        'sale-line-kept-invalid': { itemUnitId: 'unit-pcs', unitVersion: 3, quantity: 'abc' },
        'sale-line-fallback-pos': { itemUnitId: 'unit-box', unitVersion: 1, quantity: '3' },
        'sale-line-fallback-invalid': { itemUnitId: 'unit-box', unitVersion: 1, quantity: 'abc' },
      }

      const keptUnits = [
        makeUnitOption({
          itemUnitId: 'unit-ctn',
          unitCode: 'CTN',
          unitVersion: 2,
          conversionFactor: '24',
          isActive: true,
          isOriginalUnit: true,
        }),
        makeUnitOption({
          itemUnitId: 'unit-pcs',
          unitCode: 'PCS',
          unitVersion: 7,
          conversionFactor: '1',
          isActive: true,
        }),
      ]
      const fallbackUnits = [
        makeUnitOption({
          itemUnitId: 'unit-ctn',
          unitCode: 'CTN',
          unitVersion: 4,
          conversionFactor: '24',
          isActive: false,
          isOriginalUnit: true,
        }),
        makeUnitOption({
          itemUnitId: 'unit-box',
          unitCode: 'BOX',
          unitVersion: 1,
          conversionFactor: '6',
          isActive: false,
          isOriginalUnit: false,
        }),
      ]

      const reconciled = reconcileReturnSelections(
        [
          makeSaleSourceLine({
            originalLineId: 'sale-line-kept-pos',
            remainingBaseQuantity: '0.000',
            compatibleUnits: keptUnits,
          }),
          makeSaleSourceLine({
            originalLineId: 'sale-line-kept-invalid',
            remainingBaseQuantity: '0.000',
            compatibleUnits: keptUnits,
          }),
          makeSaleSourceLine({
            originalLineId: 'sale-line-fallback-pos',
            remainingBaseQuantity: '0.000',
            originalUnitVersion: 4,
            compatibleUnits: fallbackUnits,
          }),
          makeSaleSourceLine({
            originalLineId: 'sale-line-fallback-invalid',
            remainingBaseQuantity: '0.000',
            originalUnitVersion: 4,
            compatibleUnits: fallbackUnits,
          }),
        ],
        current,
      )

      expect(reconciled['sale-line-kept-pos']).toEqual({
        itemUnitId: 'unit-pcs',
        unitVersion: 7,
        quantity: '',
      })
      expect(reconciled['sale-line-kept-invalid']).toEqual({
        itemUnitId: 'unit-pcs',
        unitVersion: 7,
        quantity: '',
      })
      expect(reconciled['sale-line-fallback-pos']).toEqual({
        itemUnitId: 'unit-ctn',
        unitVersion: 4,
        quantity: '',
      })
      expect(reconciled['sale-line-fallback-invalid']).toEqual({
        itemUnitId: 'unit-ctn',
        unitVersion: 4,
        quantity: '',
      })
    })

    it('distinguishes sale vs purchase previews and indexes lines by sourceLineId', () => {
      const salePreview = makeSalePreview()
      const purchasePreview = makePurchasePreview()

      expect(isSaleReturnPreview(salePreview)).toBe(true)
      expect(isSaleReturnPreview(purchasePreview)).toBe(false)

      const indexed = indexPreviewLines(salePreview)
      expect(indexed.get('sale-line-1')?.remainingBaseQuantityAfter).toBe('21.000')
    })
  })

  describe('capReturnQuantity regression smoke check', () => {
    it('remains exported and caps in exact thousandths', () => {
      expect(
        capReturnQuantity({ wanted: -2, alreadyInCart: 0, remaining: '1.000' }),
      ).toBe(-1)
    })
  })
})
