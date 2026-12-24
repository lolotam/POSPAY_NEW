/**
 * Station 6.1 (018 T141): unit coverage for return-sources mapping, exact 3dp
 * remaining allowance math, inactive historical original preservation, split
 * ownership fractions, unit loading deduplication, and v1 purchase return POST.
 */

import {
  buildPurchaseReturnSourceLines,
  buildSaleReturnSourceLines,
  computeRemainingBaseQuantity,
  fetchCompatibleItemUnitsMap,
  loadPurchaseReturnSourceLines,
  loadSaleReturnSourceLines,
  mapItemUnitsToCompatibleOptions,
  submitPurchaseReturn,
} from '@/lib/pos/return-sources'
import type { PurchaseReturnPreviewData, ReturnPreviewRequestPayload } from '@/lib/pos/return-cart'

function mockJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response
}

const ITEM_WATER_ID = '11111111-1111-4111-8111-111111111111'
const ITEM_JUICE_ID = '22222222-2222-4222-8222-222222222222'
const UNIT_PCS_ID = '33333333-3333-4333-8333-333333333333'
const UNIT_CTN_ID = '44444444-4444-4444-8444-444444444444'
const UNIT_BOX_ID = '55555555-5555-4555-8555-555555555555'
const UOM_PCS_ID = '66666666-6666-4666-8666-666666666666'
const UOM_CTN_ID = '77777777-7777-4777-8777-777777777777'
const UOM_BOX_ID = '88888888-8888-4888-8888-888888888888'
const SALE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SALE_LINE_1_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const SALE_LINE_2_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const SALE_LINE_3_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const SALE_LINE_4_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const PURCHASE_ID = '99999999-9999-4999-8999-999999999999'
const PURCHASE_LINE_1_ID = '12121212-1212-4121-8121-121212121212'
const PURCHASE_LINE_2_ID = '23232323-2323-4232-8232-232323232323'

function makeItemUnitsView(overrides?: Record<string, unknown>) {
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
      {
        id: UNIT_BOX_ID,
        unitId: UOM_BOX_ID,
        unitCode: 'BOX',
        unitNameEn: 'Box',
        unitNameAr: 'علبة',
        unitIsActive: false,
        conversionFactor: '6.000000000',
        quantityIncrement: '1.0000',
        isBase: false,
        isActive: true,
        version: 4,
      },
    ],
    ...overrides,
  }
}

function makePurchasePreview(): PurchaseReturnPreviewData {
  return {
    currency: 'KWD',
    purchaseId: PURCHASE_ID,
    lines: [],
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

describe('return-sources', () => {
  describe('computeRemainingBaseQuantity', () => {
    it('subtracts prior returns exactly to 3dp using absolute values of negative rows', () => {
      expect(computeRemainingBaseQuantity('24.000', [])).toBe('24.000')
      expect(computeRemainingBaseQuantity('24.000', ['-6.000', '2.500'])).toBe('15.500')
      expect(computeRemainingBaseQuantity('10.000', ['-10.000'])).toBe('0.000')
    })

    it('preserves exact decimal thousandths without floating-point drift', () => {
      expect(computeRemainingBaseQuantity('1.000', ['0.333', '0.333', '0.333'])).toBe('0.001')
    })

    it('clamps over-returned totals to 0.000', () => {
      expect(computeRemainingBaseQuantity('5.000', ['-3.000', '-4.000'])).toBe('0.000')
    })
  })

  describe('mapItemUnitsToCompatibleOptions', () => {
    it('uses EN vs AR unitName, marks unitIsActive=false inactive, and propagates baseUnitCode', () => {
      const view = makeItemUnitsView()
      const enOptions = mapItemUnitsToCompatibleOptions(view, 'en')
      const arOptions = mapItemUnitsToCompatibleOptions(view, 'ar')

      expect(enOptions).toHaveLength(3)
      expect(enOptions.find((o) => o.itemUnitId === UNIT_PCS_ID)).toMatchObject({
        unitCode: 'PCS',
        unitName: 'Piece',
        baseUnitCode: 'PCS',
        isBase: true,
        isActive: true,
        unitVersion: 3,
      })
      expect(enOptions.find((o) => o.itemUnitId === UNIT_CTN_ID)).toMatchObject({
        unitCode: 'CTN',
        unitName: 'Carton',
        baseUnitCode: 'PCS',
        isBase: false,
        isActive: true,
      })
      expect(enOptions.find((o) => o.itemUnitId === UNIT_BOX_ID)).toMatchObject({
        unitCode: 'BOX',
        unitName: 'Box',
        baseUnitCode: 'PCS',
        isActive: false,
      })

      expect(arOptions.find((o) => o.itemUnitId === UNIT_PCS_ID)?.unitName).toBe('قطعة')
      expect(arOptions.find((o) => o.itemUnitId === UNIT_CTN_ID)?.unitName).toBe('كرتون')
      expect(arOptions.find((o) => o.itemUnitId === UNIT_BOX_ID)?.unitName).toBe('علبة')
    })
  })

  describe('buildSaleReturnSourceLines', () => {
    it('excludes service_charge and gift cards, matches prior returns case-insensitively, handles legacy fallback, and preserves inactive historical original (FR-052 AC-4)', () => {
      const unitMap = new Map([
        [
          ITEM_WATER_ID.toLowerCase(),
          makeItemUnitsView({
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
          }),
        ],
      ])

      const sale = {
        id: SALE_ID,
        invoiceNo: 'INV-100',
        items: [
          {
            id: SALE_LINE_1_ID,
            itemId: ITEM_WATER_ID,
            itemName: 'Water Carton',
            lineKind: 'item',
            itemUnitId: UNIT_CTN_ID,
            unitId: UOM_CTN_ID,
            unitCode: 'CTN',
            baseUnitCode: 'PCS',
            conversionFactor: '24.000000000',
            quantityIncrement: '1.0000',
            unitVersion: 2,
            quantity: '2.000',
            baseQuantity: '48.000',
            unitPrice: '7.800',
            total: '15.600',
          },
          {
            id: SALE_LINE_2_ID,
            itemId: ITEM_JUICE_ID,
            itemName: 'Legacy Juice',
            lineKind: 'item',
            itemUnitId: null,
            baseUnit: 'BTL',
            quantity: '5.000',
            unitPrice: '1.200',
            total: '6.000',
          },
          {
            id: 'line-service',
            itemId: null,
            itemName: 'Service Charge',
            lineKind: 'service_charge',
            quantity: '1.000',
            unitPrice: '1.000',
            total: '1.000',
          },
          {
            id: 'line-gift-card',
            itemId: 'gift-item-id',
            itemName: 'Gift Card',
            item: { isGiftCard: true },
            itemUnitId: UNIT_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            quantity: '1.000',
            baseQuantity: '1.000',
            unitPrice: '10.000',
            total: '10.000',
          },
          {
            id: 'line-unmapped-legacy',
            itemId: 'legacy-unknown',
            itemName: 'Legacy Without Unit',
            lineKind: 'item',
            itemUnitId: null,
            baseUnit: null,
            quantity: '1.000',
            unitPrice: '2.000',
            total: '2.000',
          },
        ],
        returns: [
          {
            items: [
              {
                originalSaleItemId: SALE_LINE_1_ID.toUpperCase(),
                quantity: '-6.000',
                baseQuantity: '-6.000',
              },
              {
                originalSaleItemId: SALE_LINE_2_ID.toUpperCase(),
                quantity: '-2.000',
              },
            ],
          },
        ],
      }

      const lines = buildSaleReturnSourceLines(sale, unitMap, { locale: 'en' })
      expect(lines.map((l) => l.originalLineId)).toEqual([SALE_LINE_1_ID, SALE_LINE_2_ID])

      const waterLine = lines[0]
      expect(waterLine.remainingBaseQuantity).toBe('42.000')
      expect(waterLine.historicalUnitPrice).toBe('7.800')
      const historicalCtn = waterLine.compatibleUnits.find((u) => u.itemUnitId === UNIT_CTN_ID)
      expect(historicalCtn).toMatchObject({
        unitCode: 'CTN',
        isOriginalUnit: true,
        isActive: false,
      })
      expect(historicalCtn?.unitName).toBeUndefined()
      const activePcs = waterLine.compatibleUnits.find((u) => u.itemUnitId === UNIT_PCS_ID)
      expect(activePcs).toMatchObject({
        unitCode: 'PCS',
        isActive: true,
      })

      const legacyLine = lines[1]
      expect(legacyLine.originalUnitCode).toBe('BTL')
      expect(legacyLine.baseUnitCode).toBe('BTL')
      expect(legacyLine.remainingBaseQuantity).toBe('3.000')
    })

    it('populates splitOwnership remainingPieces for exhausted, integer, terminating 3dp, and non-terminating fractions', () => {
      const unitMap = new Map([[ITEM_WATER_ID.toLowerCase(), makeItemUnitsView()]])

      const sale = {
        id: SALE_ID,
        invoiceNo: 'INV-SPLIT',
        restaurantPartNo: 1,
        restaurantPartCount: 3,
        items: [
          {
            id: SALE_LINE_1_ID,
            restaurantBillPartLineId: 'alloc-exhausted',
            itemId: ITEM_WATER_ID,
            itemName: 'Exhausted',
            itemUnitId: UNIT_PCS_ID,
            unitId: UOM_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            conversionFactor: '1',
            quantityIncrement: '1',
            unitVersion: 3,
            quantity: '2.000',
            baseQuantity: '2.000',
            unitPrice: '1.000',
            total: '2.000',
          },
          {
            id: SALE_LINE_2_ID,
            restaurantBillPartLineId: 'alloc-int',
            itemId: ITEM_WATER_ID,
            itemName: 'Integer',
            itemUnitId: UNIT_PCS_ID,
            unitId: UOM_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            conversionFactor: '1',
            quantityIncrement: '1',
            unitVersion: 3,
            quantity: '4.000',
            baseQuantity: '4.000',
            unitPrice: '1.000',
            total: '4.000',
          },
          {
            id: SALE_LINE_3_ID,
            restaurantBillPartLineId: 'alloc-eighth',
            itemId: ITEM_WATER_ID,
            itemName: 'Terminating',
            itemUnitId: UNIT_PCS_ID,
            unitId: UOM_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            conversionFactor: '1',
            quantityIncrement: '1',
            unitVersion: 3,
            quantity: '1.000',
            baseQuantity: '1.000',
            unitPrice: '1.000',
            total: '1.000',
          },
          {
            id: SALE_LINE_4_ID,
            restaurantBillPartLineId: 'alloc-third',
            itemId: ITEM_WATER_ID,
            itemName: 'NonTerminating',
            itemUnitId: UNIT_PCS_ID,
            unitId: UOM_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            conversionFactor: '1',
            quantityIncrement: '1',
            unitVersion: 3,
            quantity: '1.000',
            baseQuantity: '1.000',
            unitPrice: '1.000',
            total: '1.000',
          },
        ],
        returns: [],
        splitRefundBasis: {
          invoice: {
            total: '8.000',
            restaurantAllocatedTotal: '8.000',
            restaurantAllocatedTip: '0.000',
            restaurantReceiptEvidence: null,
          },
          items: [
            {
              id: SALE_LINE_1_ID,
              restaurantBillPartLineId: 'alloc-exhausted',
              quantity: '2.000',
              serialNumberIds: null,
              itemId: ITEM_WATER_ID,
              itemName: 'Exhausted',
              unitPrice: '1.000',
              taxTemplateId: null,
            },
            {
              id: SALE_LINE_2_ID,
              restaurantBillPartLineId: 'alloc-int',
              quantity: '4.000',
              serialNumberIds: null,
              itemId: ITEM_WATER_ID,
              itemName: 'Integer',
              unitPrice: '1.000',
              taxTemplateId: null,
            },
            {
              id: SALE_LINE_3_ID,
              restaurantBillPartLineId: 'alloc-eighth',
              quantity: '1.000',
              serialNumberIds: null,
              itemId: ITEM_WATER_ID,
              itemName: 'Terminating',
              unitPrice: '1.000',
              taxTemplateId: null,
            },
            {
              id: SALE_LINE_4_ID,
              restaurantBillPartLineId: 'alloc-third',
              quantity: '1.000',
              serialNumberIds: null,
              itemId: ITEM_WATER_ID,
              itemName: 'NonTerminating',
              unitPrice: '1.000',
              taxTemplateId: null,
            },
          ],
          history: [
            {
              originalSaleItemId: SALE_LINE_1_ID,
              restaurantReturnQuantityNumerator: '2',
              restaurantReturnQuantityDenominator: '1',
            },
          ],
          allocations: [
            {
              id: 'alloc-exhausted',
              quantityNumerator: '2',
              quantityDenominator: '1',
              total: '2.000',
              taxAmount: '0.000',
              discountAmount: '0.000',
              taxBreakdown: [],
              allocatedCost: null,
            },
            {
              id: 'alloc-int',
              quantityNumerator: '2',
              quantityDenominator: '1',
              total: '2.000',
              taxAmount: '0.000',
              discountAmount: '0.000',
              taxBreakdown: [],
              allocatedCost: null,
            },
            {
              id: 'alloc-eighth',
              quantityNumerator: '1',
              quantityDenominator: '8',
              total: '0.125',
              taxAmount: '0.000',
              discountAmount: '0.000',
              taxBreakdown: [],
              allocatedCost: null,
            },
            {
              id: 'alloc-third',
              quantityNumerator: '1',
              quantityDenominator: '3',
              total: '0.333',
              taxAmount: '0.000',
              discountAmount: '0.000',
              taxBreakdown: [],
              allocatedCost: null,
            },
          ],
        },
      }

      const lines = buildSaleReturnSourceLines(sale, unitMap, { locale: 'en' })
      expect(lines[0].splitOwnership?.remainingPieces).toBe('0.000')
      expect(lines[0].splitOwnership?.partNo).toBe(1)
      expect(lines[0].splitOwnership?.partCount).toBe(3)
      expect(lines[1].splitOwnership?.remainingPieces).toBe('2.000')
      expect(lines[2].splitOwnership?.remainingPieces).toBe('0.125')
      expect(lines[3].splitOwnership?.remainingPieces).toBe('0.333')
    })

    it('degrades gracefully with remainingPieces 0.000 when splitRefundBasis history has null numerator', () => {
      const unitMap = new Map([[ITEM_WATER_ID.toLowerCase(), makeItemUnitsView()]])

      const sale = {
        id: SALE_ID,
        invoiceNo: 'INV-SPLIT-NULL',
        restaurantPartNo: 1,
        restaurantPartCount: 2,
        items: [
          {
            id: SALE_LINE_1_ID,
            restaurantBillPartLineId: 'alloc-null',
            itemId: ITEM_WATER_ID,
            itemName: 'Null History Numerator',
            itemUnitId: UNIT_PCS_ID,
            unitId: UOM_PCS_ID,
            unitCode: 'PCS',
            baseUnitCode: 'PCS',
            conversionFactor: '1',
            quantityIncrement: '1',
            unitVersion: 3,
            quantity: '2.000',
            baseQuantity: '2.000',
            unitPrice: '1.000',
            total: '2.000',
          },
        ],
        returns: [],
        splitRefundBasis: {
          invoice: {
            total: '2.000',
            restaurantAllocatedTotal: '2.000',
            restaurantAllocatedTip: '0.000',
            restaurantReceiptEvidence: null,
          },
          items: [
            {
              id: SALE_LINE_1_ID,
              restaurantBillPartLineId: 'alloc-null',
              quantity: '2.000',
              serialNumberIds: null,
              itemId: ITEM_WATER_ID,
              itemName: 'Null History Numerator',
              unitPrice: '1.000',
              taxTemplateId: null,
            },
          ],
          history: [
            {
              originalSaleItemId: SALE_LINE_1_ID,
              restaurantReturnQuantityNumerator: null,
              restaurantReturnQuantityDenominator: '1',
            },
          ],
          allocations: [
            {
              id: 'alloc-null',
              quantityNumerator: '2',
              quantityDenominator: '1',
              total: '2.000',
              taxAmount: '0.000',
              discountAmount: '0.000',
              taxBreakdown: [],
              allocatedCost: null,
            },
          ],
        },
      }

      let lines: ReturnType<typeof buildSaleReturnSourceLines> = []
      expect(() => {
        lines = buildSaleReturnSourceLines(sale, unitMap, { locale: 'en' })
      }).not.toThrow()
      expect(lines).toHaveLength(1)
      expect(lines[0].splitOwnership?.remainingPieces).toBe('0.000')
    })
  })

  describe('buildPurchaseReturnSourceLines', () => {
    it('subtracts negative prior supplier returns, falls back to catalogItemName, keeps historicalUnitPrice, and preserves inactive historical original', () => {
      const unitMap = new Map([
        [
          ITEM_WATER_ID.toLowerCase(),
          makeItemUnitsView({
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
          }),
        ],
      ])

      const purchase = {
        id: PURCHASE_ID,
        purchaseNo: 'PO-200',
        items: [
          {
            id: PURCHASE_LINE_1_ID,
            itemId: ITEM_WATER_ID,
            itemName: '',
            catalogItemName: 'Catalog Water',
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
          {
            id: PURCHASE_LINE_2_ID,
            itemId: ITEM_JUICE_ID,
            itemName: 'Legacy Juice',
            itemUnitId: null,
            baseUnit: 'BTL',
            quantity: '10.000',
            unitPrice: '0.800',
            total: '8.000',
          },
        ],
        returns: [
          {
            items: [
              {
                originalPurchaseItemId: PURCHASE_LINE_1_ID.toUpperCase(),
                quantity: '-6.000',
                baseQuantity: '-6.000',
              },
            ],
          },
        ],
      }

      const lines = buildPurchaseReturnSourceLines(purchase, unitMap, { locale: 'en' })
      expect(lines).toHaveLength(2)

      expect(lines[0]).toMatchObject({
        originalLineId: PURCHASE_LINE_1_ID,
        itemName: 'Catalog Water',
        historicalUnitPrice: '6.000',
        remainingBaseQuantity: '18.000',
      })
      expect(lines[0].compatibleUnits.find((u) => u.itemUnitId === UNIT_CTN_ID)).toMatchObject({
        unitCode: 'CTN',
        isOriginalUnit: true,
        isActive: false,
      })

      expect(lines[1]).toMatchObject({
        originalLineId: PURCHASE_LINE_2_ID,
        itemName: 'Legacy Juice',
        originalUnitCode: 'BTL',
        historicalUnitPrice: '0.800',
        remainingBaseQuantity: '10.000',
      })
    })
  })

  describe('fetchCompatibleItemUnitsMap', () => {
    it('deduplicates itemIds case-insensitively and skips individual 404 or rejected fetches', async () => {
      const fetchImpl = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input)
        if (url.includes(ITEM_WATER_ID.toLowerCase())) {
          return mockJsonResponse(makeItemUnitsView())
        }
        if (url.includes(ITEM_JUICE_ID.toLowerCase())) {
          return mockJsonResponse({ error: 'Not found' }, 404)
        }
        throw new Error('network boom')
      })

      const result = await fetchCompatibleItemUnitsMap({
        itemIds: [ITEM_WATER_ID.toUpperCase(), ITEM_WATER_ID, ITEM_JUICE_ID, 'bad-item-id'],
        context: 'customer-return',
        fetchImpl,
      })

      expect(fetchImpl).toHaveBeenCalledTimes(3)
      expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
        `/api/items/${ITEM_WATER_ID.toLowerCase()}/units?context=customer-return`,
      )
      expect(result.has(ITEM_WATER_ID.toLowerCase())).toBe(true)
      expect(result.has(ITEM_JUICE_ID.toLowerCase())).toBe(false)
      expect(result.has('bad-item-id')).toBe(false)
    })
  })

  describe('loadSaleReturnSourceLines & loadPurchaseReturnSourceLines', () => {
    it('loads sale return source lines with document metadata and handles 404 and network errors', async () => {
      const okFetch = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input)
        if (url === `/api/sales/${SALE_ID}`) {
          return mockJsonResponse({
            id: SALE_ID,
            invoiceNo: 'INV-100',
            currency: 'KWD',
            items: [
              {
                id: SALE_LINE_1_ID,
                itemId: ITEM_WATER_ID,
                itemName: 'Water',
                itemUnitId: UNIT_CTN_ID,
                unitId: UOM_CTN_ID,
                unitCode: 'CTN',
                baseUnitCode: 'PCS',
                conversionFactor: '24',
                quantityIncrement: '1',
                unitVersion: 2,
                quantity: '1.000',
                baseQuantity: '24.000',
                unitPrice: '7.800',
                total: '7.800',
              },
            ],
            returns: [],
          })
        }
        return mockJsonResponse(makeItemUnitsView())
      })

      const okResult = await loadSaleReturnSourceLines({ saleId: SALE_ID, fetchImpl: okFetch })
      expect(okResult.ok).toBe(true)
      expect(okFetch.mock.calls.map((call) => String(call[0]))).toContain(
        `/api/items/${ITEM_WATER_ID}/units?context=customer-return`,
      )
      if (okResult.ok) {
        expect(okResult.documentNo).toBe('INV-100')
        expect(okResult.currency).toBe('KWD')
        expect(okResult.lines).toHaveLength(1)
      }

      const notFoundFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ code: 'UOM_REFERENCE_INVALID' }, 404),
      )
      const notFoundResult = await loadSaleReturnSourceLines({
        saleId: SALE_ID,
        fetchImpl: notFoundFetch,
      })
      expect(notFoundResult).toEqual({
        ok: false,
        refusal: expect.objectContaining({ status: 404, code: 'UOM_REFERENCE_INVALID' }),
      })

      const networkFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
        throw new TypeError('Failed to fetch')
      })
      const networkResult = await loadSaleReturnSourceLines({
        saleId: SALE_ID,
        fetchImpl: networkFetch,
      })
      expect(networkResult).toEqual({
        ok: false,
        refusal: { status: 0, code: 'NETWORK_ERROR', stale: false },
      })
    })

    it('loads purchase return source lines and handles 403 and network errors', async () => {
      const okFetch = jest.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input)
        if (url === `/api/purchases/${PURCHASE_ID}`) {
          return mockJsonResponse({
            id: PURCHASE_ID,
            purchaseNo: 'PO-200',
            currencyCode: 'KWD',
            items: [
              {
                id: PURCHASE_LINE_1_ID,
                itemId: ITEM_WATER_ID,
                itemName: 'Water',
                itemUnitId: UNIT_CTN_ID,
                unitId: UOM_CTN_ID,
                unitCode: 'CTN',
                baseUnitCode: 'PCS',
                conversionFactor: '24',
                quantityIncrement: '1',
                unitVersion: 2,
                quantity: '1.000',
                baseQuantity: '24.000',
                unitPrice: '6.000',
                total: '6.000',
              },
            ],
            returns: [],
          })
        }
        return mockJsonResponse(makeItemUnitsView())
      })

      const okResult = await loadPurchaseReturnSourceLines({
        purchaseId: PURCHASE_ID,
        fetchImpl: okFetch,
      })
      expect(okResult.ok).toBe(true)
      expect(okFetch.mock.calls.map((call) => String(call[0]))).toContain(
        `/api/items/${ITEM_WATER_ID}/units?context=supplier-return`,
      )
      if (okResult.ok) {
        expect(okResult.documentNo).toBe('PO-200')
        expect(okResult.currency).toBe('KWD')
        expect(okResult.lines).toHaveLength(1)
      }

      const forbiddenFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ code: 'UOM_PERMISSION_DENIED' }, 403),
      )
      const forbiddenResult = await loadPurchaseReturnSourceLines({
        purchaseId: PURCHASE_ID,
        fetchImpl: forbiddenFetch,
      })
      expect(forbiddenResult).toEqual({
        ok: false,
        refusal: expect.objectContaining({ status: 403, code: 'UOM_PERMISSION_DENIED' }),
      })

      const networkFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
        throw new TypeError('Failed to fetch')
      })
      const networkResult = await loadPurchaseReturnSourceLines({
        purchaseId: PURCHASE_ID,
        fetchImpl: networkFetch,
      })
      expect(networkResult).toEqual({
        ok: false,
        refusal: { status: 0, code: 'NETWORK_ERROR', stale: false },
      })
    })
  })

  describe('submitPurchaseReturn', () => {
    const validRequest: ReturnPreviewRequestPayload = {
      uomContractVersion: 1,
      items: [
        {
          originalPurchaseItemId: PURCHASE_LINE_1_ID,
          itemUnitId: UNIT_PCS_ID,
          unitVersion: 3,
          quantity: '6',
        },
      ],
    }

    it('posts strict v1 payload with total and trimmed reason when provided', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ id: 'ret-po-1', purchaseNo: 'PO-RET-1', total: '-1.500' }, 201),
      )

      const result = await submitPurchaseReturn({
        purchaseId: PURCHASE_ID,
        request: validRequest,
        preview: makePurchasePreview(),
        reason: '  Damaged box  ',
        fetchImpl,
      })

      expect(result).toEqual({
        ok: true,
        purchaseReturn: { id: 'ret-po-1', purchaseNo: 'PO-RET-1', total: '-1.500' },
      })
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(`/api/purchases/${PURCHASE_ID}/return`)
      const init = fetchImpl.mock.calls[0]?.[1] as RequestInit
      expect(init.method).toBe('POST')
      expect(JSON.parse(String(init.body))).toEqual({
        uomContractVersion: 1,
        items: [
          {
            originalPurchaseItemId: PURCHASE_LINE_1_ID,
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

    it('omits total, returnReason, and reason when preview and reason are absent', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ id: 'ret-po-2' }, 201),
      )

      const result = await submitPurchaseReturn({
        purchaseId: PURCHASE_ID,
        request: validRequest,
        reason: '   ',
        fetchImpl,
      })

      expect(result.ok).toBe(true)
      const body = JSON.parse(String((fetchImpl.mock.calls[0]?.[1] as RequestInit).body)) as Record<
        string,
        unknown
      >
      expect('total' in body).toBe(false)
      expect('returnReason' in body).toBe(false)
      expect('reason' in body).toBe(false)
    })

    it('refuses missing originalPurchaseItemId with UOM_ORIGINAL_LINE_REQUIRED without calling fetch', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({}, 201),
      )

      const result = await submitPurchaseReturn({
        purchaseId: PURCHASE_ID,
        request: {
          uomContractVersion: 1,
          items: [
            {
              itemUnitId: UNIT_PCS_ID,
              unitVersion: 3,
              quantity: '1',
            },
          ],
        },
        fetchImpl,
      })

      expect(fetchImpl).not.toHaveBeenCalled()
      expect(result).toEqual({
        ok: false,
        refusal: expect.objectContaining({ code: 'UOM_ORIGINAL_LINE_REQUIRED' }),
      })
    })

    it('returns stale refusal on 409 UOM_SUPPLIER_RETURN_OVER_QUANTITY', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        mockJsonResponse({ code: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY', error: 'RAW' }, 409),
      )

      const result = await submitPurchaseReturn({
        purchaseId: PURCHASE_ID,
        request: validRequest,
        preview: makePurchasePreview(),
        fetchImpl,
      })

      expect(result).toEqual({
        ok: false,
        refusal: {
          status: 409,
          code: 'UOM_SUPPLIER_RETURN_OVER_QUANTITY',
          stale: true,
        },
      })
    })

    it('returns NETWORK_ERROR when fetch throws', async () => {
      const fetchImpl = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
        throw new TypeError('offline')
      })

      const result = await submitPurchaseReturn({
        purchaseId: PURCHASE_ID,
        request: validRequest,
        fetchImpl,
      })

      expect(result).toEqual({
        ok: false,
        refusal: { status: 0, code: 'NETWORK_ERROR', stale: false },
      })
    })
  })
})
