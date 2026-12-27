/** @jest-environment node */
import {
  DELIVERY_PLATFORM_DISPOSITIONS,
  DELIVERY_PLATFORM_ORIGINS,
  DELIVERY_PLATFORM_REFUSAL_CODES,
  DELIVERY_PLATFORM_REFUSAL_STATUS,
  PLATFORM_COMMISSION_MAX_BPS,
  PLATFORM_COMMISSION_MIN_BPS,
  PLATFORM_NAME_MAX_LENGTH,
  PLATFORM_REASON_MAX_LENGTH,
  PLATFORM_REFERENCE_MAX_LENGTH,
  availableDeliveryPlatformsQuerySchema,
  createDeliveryPlatformSchema,
  deliveryPlatformReportQuerySchema,
  extractPlatformValidationRefusal,
  isDeliveryPlatformRefusalCode,
  normalizePlatformName,
  normalizePlatformReason,
  normalizePlatformReference,
  parsePlatformCommissionPercent,
  parsePlatformMoneyAmount,
  platformBranchConfigInputSchema,
  platformCollectionInputSchema,
  platformOrderIdentityInputSchema,
  platformRefundInputSchema,
  platformReturnDispositionSchema,
  platformVoidInputSchema,
  updateDeliveryPlatformSchema,
  validatePlatformOrigin,
} from '../delivery-platforms'
import {
  createPlatformAwareRestaurantOrderSchema,
  createRestaurantOrderSchema,
  platformAwareRestaurantOrdersListSchema,
  restaurantOrdersListSchema,
  updatePlatformAwareRestaurantOrderSchema,
  updateRestaurantOrderSchema,
} from '../restaurant'
import { createPlatformAwareSaleSchema, createSaleSchema } from '../sales'
import { validateBody, validateSearchParams } from '../../helpers'
import {
  isPlatformDuplicateConstraintError,
  platformOrderSourceOf,
} from '@/lib/pos/delivery-platform'

const PLATFORM_ID = '11111111-1111-4111-8111-111111111111'
const BRANCH_A = '22222222-2222-4222-8222-222222222221'
const BRANCH_B = '22222222-2222-4222-8222-222222222222'
const ITEM_ID = '33333333-3333-4333-8333-333333333331'
const ORDER_ID = '44444444-4444-4444-8444-444444444441'
const ORDER_ITEM_ID = '55555555-5555-4555-8555-555555555551'
const SALE_ID = '66666666-6666-4666-8666-666666666661'
const SALE_ITEM_ID = '77777777-7777-4777-8777-777777777771'
const CUSTOMER_ID = '88888888-8888-4888-8888-888888888881'
const TABLE_ID = '99999999-9999-4999-8999-999999999991'
const UPDATED_AT = '2026-12-26T10:00:00.000Z'

function basePlatformOrderPayload(overrides: Record<string, unknown> = {}) {
  return {
    orderType: 'delivery',
    platform: {
      platformId: PLATFORM_ID,
      externalReference: 'TB-008451',
    },
    items: [
      {
        itemId: ITEM_ID,
        quantity: 2,
        unitPrice: '5.000',
      },
    ],
    ...overrides,
  }
}

function basePlatformCollectionSale(overrides: Record<string, unknown> = {}) {
  return {
    restaurantOrderId: ORDER_ID,
    orderType: 'delivery',
    expectedUpdatedAt: UPDATED_AT,
    platformCollection: { confirmed: true },
    subtotal: '10.000',
    discount: '0.000',
    tax: '0.500',
    total: '10.500',
    cartItems: [
      {
        itemId: ITEM_ID,
        restaurantOrderItemId: ORDER_ITEM_ID,
        name: 'Burger',
        quantity: 2,
        unitPrice: '5.000',
        discount: '0.000',
        taxAmount: '0.500',
        total: '10.500',
      },
    ],
    ...overrides,
  }
}

function basePlatformRefundSale(overrides: Record<string, unknown> = {}) {
  return {
    isReturn: true,
    returnAgainst: SALE_ID,
    platformRefund: { confirmed: true, reason: 'Refund confirmed on platform' },
    refundAmount: '4.200',
    subtotal: '4.000',
    discount: '0.000',
    tax: '0.200',
    total: '4.200',
    cartItems: [
      {
        itemId: ITEM_ID,
        originalSaleItemId: SALE_ITEM_ID,
        name: 'Burger',
        quantity: -2,
        unitPrice: '2.000',
        discount: '0.000',
        disposition: 'waste',
      },
    ],
    ...overrides,
  }
}

function jsonRequest(body: unknown) {
  return new Request('http://localhost/test', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

const VALID_ORDINARY_ORDER = {
  orderType: 'delivery',
  deliveryAddress: 'Salmiya Block 4',
  deliveryPhone: '+96550000001',
  deliveryFee: '0.750',
  items: [{ itemId: ITEM_ID, quantity: 1, unitPrice: '4.000' }],
}

const VALID_ORDINARY_SALE = {
  customerId: CUSTOMER_ID,
  cartItems: [
    {
      itemId: ITEM_ID,
      name: 'Burger',
      quantity: 1,
      unitPrice: 4,
      discount: 0,
    },
  ],
  subtotal: 4,
  discount: 0,
  tax: 0,
  total: 4,
  paymentMethod: 'cash',
}

describe('delivery platform constants and refusal contract', () => {
  it('exports expected constants and maps every refusal code to an HTTP >= 400 status', () => {
    expect(DELIVERY_PLATFORM_ORIGINS).toContain('manual')
    expect(DELIVERY_PLATFORM_DISPOSITIONS).toEqual(expect.arrayContaining(['restock', 'waste']))
    expect(PLATFORM_NAME_MAX_LENGTH).toBe(120)
    expect(PLATFORM_REFERENCE_MAX_LENGTH).toBe(160)
    expect(PLATFORM_REASON_MAX_LENGTH).toBeGreaterThan(0)
    expect(PLATFORM_COMMISSION_MIN_BPS).toBe(0)
    expect(PLATFORM_COMMISSION_MAX_BPS).toBe(10000)

    const requiredCodes = [
      'PLATFORM_INELIGIBLE',
      'PLATFORM_RATE_INVALID',
      'PLATFORM_REFERENCE_REQUIRED',
      'PLATFORM_REFERENCE_INVALID',
      'PLATFORM_ORIGIN_INVALID',
      'PLATFORM_ITEM_REQUIRED',
      'PLATFORM_AMOUNT_INVALID',
      'PLATFORM_CHARGE_NOT_ALLOWED',
      'PLATFORM_TENDER_NOT_ALLOWED',
      'PLATFORM_PAYMENT_INELIGIBLE',
      'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED',
      'PLATFORM_REFUND_METHOD_NOT_ALLOWED',
      'PLATFORM_REFUND_CONFIRMATION_REQUIRED',
      'PLATFORM_REASON_REQUIRED',
      'PLATFORM_DISPOSITION_REQUIRED',
      'PLATFORM_SETTINGS_FORBIDDEN',
      'PLATFORM_ORDER_FORBIDDEN',
      'PLATFORM_PRICE_OVERRIDE_FORBIDDEN',
      'PLATFORM_DISCOUNT_FORBIDDEN',
      'PLATFORM_SETTLEMENT_FORBIDDEN',
      'PLATFORM_KITCHEN_FORBIDDEN',
      'PLATFORM_CANCELLATION_FORBIDDEN',
      'PLATFORM_REFUND_FORBIDDEN',
      'PLATFORM_VOID_FORBIDDEN',
      'PLATFORM_REPORT_FORBIDDEN',
      'PLATFORM_NOT_FOUND',
      'PLATFORM_ALREADY_EXISTS',
      'PLATFORM_INACTIVE',
      'PLATFORM_ORDER_DUPLICATE',
      'PLATFORM_IDENTITY_LOCKED',
      'PLATFORM_TOTAL_MISMATCH',
      'PLATFORM_SPLIT_NOT_ALLOWED',
      'PLATFORM_DISPATCH_NOT_APPLICABLE',
      'PLATFORM_ALREADY_SETTLED',
      'PLATFORM_REFUND_EXCEEDED',
      'PLATFORM_ONLINE_REQUIRED',
    ]
    for (const code of requiredCodes) {
      expect(DELIVERY_PLATFORM_REFUSAL_CODES).toContain(code)
    }
    for (const code of DELIVERY_PLATFORM_REFUSAL_CODES) {
      expect(DELIVERY_PLATFORM_REFUSAL_STATUS[code]).toBeGreaterThanOrEqual(400)
      expect(isDeliveryPlatformRefusalCode(code)).toBe(true)
    }
    expect(isDeliveryPlatformRefusalCode('NOT_A_PLATFORM_CODE')).toBe(false)
    expect(isDeliveryPlatformRefusalCode(null)).toBe(false)
  })
})

describe('delivery platform primitive validators', () => {
  it('normalizes platform names and rejects empty, control characters, and overlong values', () => {
    expect(normalizePlatformName('  Talabat   Express  ')).toEqual({
      ok: true,
      name: 'Talabat Express',
      nameKey: 'talabat express',
    })
    expect(normalizePlatformName('  طلبات  ')).toEqual({
      ok: true,
      name: 'طلبات',
      nameKey: 'طلبات',
    })
    expect(normalizePlatformName(' talabat ')).toEqual({
      ok: true,
      name: 'talabat',
      nameKey: 'talabat',
    })
    expect(normalizePlatformName('a'.repeat(120)).ok).toBe(true)

    for (const invalid of ['', '   ', 'Bad\nName', 'Bad\u0000Name', 'a'.repeat(121), 123, null]) {
      expect(normalizePlatformName(invalid)).toMatchObject({ ok: false, status: 400 })
    }
  })

  it('preserves leading zeros, case, punctuation, and mixed Arabic/Latin in references (AC-010, AC-083)', () => {
    for (const [raw, expected] of [
      [' 00084 ', '00084'],
      ['84', '84'],
      ['TB-84', 'TB-84'],
      ['tb-84', 'tb-84'],
      ['طلب-TB/84#1', 'طلب-TB/84#1'],
      ['R'.repeat(160), 'R'.repeat(160)],
    ] as const) {
      expect(normalizePlatformReference(raw)).toEqual({ ok: true, value: expected })
    }

    for (const missing of [undefined, null, '', '   ']) {
      expect(normalizePlatformReference(missing)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_REFERENCE_REQUIRED',
      })
    }
    for (const invalid of ['TB\n84', 'TB\u000784', 'R'.repeat(161), 8451, {}]) {
      expect(normalizePlatformReference(invalid)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_REFERENCE_INVALID',
      })
    }
  })

  it('parses commission percentages strictly within 0..100 and at most 2 decimals (AC-004)', () => {
    expect(parsePlatformCommissionPercent('0')).toMatchObject({
      ok: true,
      commissionBps: 0,
      commissionPercent: '0.00',
    })
    expect(parsePlatformCommissionPercent('20')).toMatchObject({
      ok: true,
      commissionBps: 2000,
      commissionPercent: '20.00',
    })
    expect(parsePlatformCommissionPercent('22.50')).toMatchObject({
      ok: true,
      commissionBps: 2250,
      commissionPercent: '22.50',
    })
    expect(parsePlatformCommissionPercent('100')).toMatchObject({
      ok: true,
      commissionBps: 10000,
      commissionPercent: '100.00',
    })

    for (const bad of ['-1', '100.01', '1.001', '1e2', '10,5', '', 'abc', null, undefined]) {
      expect(parsePlatformCommissionPercent(bad)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_RATE_INVALID',
      })
    }
  })

  it('validates exact currency money amounts without float noise (AC-087)', () => {
    expect(parsePlatformMoneyAmount('10.500', 'KWD')).toEqual({ ok: true, value: '10.500' })
    expect(parsePlatformMoneyAmount('0.000', 'KWD')).toEqual({ ok: true, value: '0.000' })
    expect(parsePlatformMoneyAmount('10.50', 'SAR')).toEqual({ ok: true, value: '10.50' })

    for (const [bad, currency] of [
      ['1.0001', 'KWD'],
      ['10.500', 'SAR'],
      ['-0.001', 'KWD'],
      ['NaN', 'KWD'],
      ['Infinity', 'KWD'],
      ['1e2', 'KWD'],
      ['', 'KWD'],
      [null, 'KWD'],
    ] as const) {
      expect(parsePlatformMoneyAmount(bad, currency)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_AMOUNT_INVALID',
      })
    }
  })

  it('accepts only manual origin in Phase 1 (AC-085) and requires non-blank reasons', () => {
    expect(validatePlatformOrigin('manual')).toEqual({ ok: true, origin: 'manual' })
    for (const bad of ['api', 'webhook', 'import', '', null, 1]) {
      expect(validatePlatformOrigin(bad)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_ORIGIN_INVALID',
      })
    }

    expect(normalizePlatformReason('  Cancelled by platform  ')).toEqual({
      ok: true,
      value: 'Cancelled by platform',
    })
    for (const blank of [undefined, null, '', '   ']) {
      expect(normalizePlatformReason(blank)).toMatchObject({
        ok: false,
        status: 400,
        code: 'PLATFORM_REASON_REQUIRED',
      })
    }
  })
})

describe('delivery platform configuration and command schemas', () => {
  it('validates create/update platform schemas and rejects duplicates or unknown fields', () => {
    expect(
      platformBranchConfigInputSchema.safeParse({
        branchId: BRANCH_A,
        enabled: true,
        commissionPercent: '20.00',
      }).success,
    ).toBe(true)

    expect(
      createDeliveryPlatformSchema.safeParse({
        name: 'Talabat',
        active: true,
        branches: [
          { branchId: BRANCH_A, enabled: true, commissionPercent: '20.00' },
          { branchId: BRANCH_B, enabled: true, commissionPercent: '22.50' },
        ],
      }).success,
    ).toBe(true)

    // Duplicate branch assignment rejected.
    expect(
      createDeliveryPlatformSchema.safeParse({
        name: 'Talabat',
        active: true,
        branches: [
          { branchId: BRANCH_A, enabled: true, commissionPercent: '20.00' },
          { branchId: BRANCH_A, enabled: false, commissionPercent: '15.00' },
        ],
      }).success,
    ).toBe(false)

    // Update requires expectedRevision and rejects unknown fields.
    expect(
      updateDeliveryPlatformSchema.safeParse({
        name: 'Talabat Renamed',
        expectedRevision: 1,
      }).success,
    ).toBe(true)
    expect(
      updateDeliveryPlatformSchema.safeParse({
        name: 'Talabat Renamed',
      }).success,
    ).toBe(false)
    expect(
      updateDeliveryPlatformSchema.safeParse({
        name: 'Talabat Renamed',
        expectedRevision: 1,
        unexpectedField: true,
      }).success,
    ).toBe(false)

    expect(
      platformOrderIdentityInputSchema.safeParse({
        platformId: PLATFORM_ID,
        externalReference: 'TB-008451',
      }).success,
    ).toBe(true)
    expect(platformCollectionInputSchema.safeParse({ confirmed: true }).success).toBe(true)
    expect(
      platformRefundInputSchema.safeParse({
        confirmed: true,
        reason: 'Confirmed refund',
      }).success,
    ).toBe(true)
    expect(platformReturnDispositionSchema.safeParse('waste').success).toBe(true)
    expect(platformReturnDispositionSchema.safeParse('restock').success).toBe(true)
    expect(platformReturnDispositionSchema.safeParse('discard').success).toBe(false)
    for (const overflow of [
      { restockQuantity: '1000000000.000', wasteQuantity: '0' },
      { restockQuantity: '0', wasteQuantity: '100000000.000' },
    ]) {
      const res = platformReturnDispositionSchema.safeParse(overflow)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_AMOUNT_INVALID',
          status: 400,
        })
      }
    }
    expect(
      platformReturnDispositionSchema.safeParse({
        restockQuantity: '999999999.999',
        wasteQuantity: '99999999.999',
      }).success,
    ).toBe(true)
    expect(
      platformVoidInputSchema.safeParse({
        confirmed: true,
        reason: 'Entered in error',
      }).success,
    ).toBe(true)
    // Duplicate originalSaleItemId in void dispositions is rejected (DeepSeek R2 P3 #9).
    expect(
      platformVoidInputSchema.safeParse({
        confirmed: true,
        reason: 'Entered in error',
        dispositions: [
          { originalSaleItemId: SALE_ITEM_ID, disposition: 'waste' },
          { originalSaleItemId: SALE_ITEM_ID, disposition: 'restock' },
        ],
      }).success,
    ).toBe(false)
    expect(availableDeliveryPlatformsQuerySchema.safeParse({}).success).toBe(true)
    expect(deliveryPlatformReportQuerySchema.safeParse({}).success).toBe(true)
  })
})

describe('createPlatformAwareRestaurantOrderSchema and updatePlatformAwareRestaurantOrderSchema platform guards', () => {
  it('accepts a valid platform delivery order without customer, address, phone, table, or driver (AC-011)', () => {
    const parsed = createPlatformAwareRestaurantOrderSchema.safeParse(basePlatformOrderPayload())
    expect(parsed.success).toBe(true)
  })

  it('refuses non-delivery orderType, customer/table/delivery contact fields, empty destination strings, and unsupported charges', () => {
    for (const override of [
      { orderType: 'dine_in' },
      { orderType: 'takeaway' },
      { customerId: CUSTOMER_ID },
      { tableId: TABLE_ID, orderType: 'dine_in' },
      { deliveryAddress: 'Salmiya' },
      { deliveryPhone: '+96550000000' },
      { deliveryNotes: 'Call gate' },
      { deliveryAddress: '' },
      { deliveryPhone: '' },
      { deliveryNotes: '' },
    ]) {
      const res = createPlatformAwareRestaurantOrderSchema.safeParse(basePlatformOrderPayload(override))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_INELIGIBLE',
          status: 400,
        })
      }
    }

    for (const chargeOverride of [
      { deliveryFee: '0.500' },
      { tipAmount: '0.250' },
    ]) {
      const res = createPlatformAwareRestaurantOrderSchema.safeParse(basePlatformOrderPayload(chargeOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_CHARGE_NOT_ALLOWED',
          status: 400,
        })
      }
    }
  })

  it('keeps legacy direct delivery order creation unchanged', () => {
    const parsed = createPlatformAwareRestaurantOrderSchema.safeParse({
      orderType: 'delivery',
      deliveryAddress: 'Salmiya Block 4',
      deliveryPhone: '+96550000001',
      deliveryFee: '0.750',
      items: [{ itemId: ITEM_ID, quantity: 1, unitPrice: '4.000' }],
    })
    expect(parsed.success).toBe(true)
  })

  it('guards updatePlatformAwareRestaurantOrderSchema against identity mutation and tenders on platformCollection', () => {
    const locked = updatePlatformAwareRestaurantOrderSchema.safeParse({
      platform: { platformId: PLATFORM_ID, externalReference: 'TB-NEW' },
      expectedUpdatedAt: UPDATED_AT,
    })
    expect(locked.success).toBe(false)
    if (!locked.success) {
      expect(extractPlatformValidationRefusal(locked.error)).toMatchObject({
        code: 'PLATFORM_IDENTITY_LOCKED',
        status: 409,
      })
    }

    const okCollection = updatePlatformAwareRestaurantOrderSchema.safeParse({
      status: 'completed',
      expectedUpdatedAt: UPDATED_AT,
      platformCollection: { confirmed: true },
    })
    expect(okCollection.success).toBe(true)

    const tenderRejected = updatePlatformAwareRestaurantOrderSchema.safeParse({
      status: 'completed',
      expectedUpdatedAt: UPDATED_AT,
      platformCollection: { confirmed: true },
      payments: [{ method: 'cash', amount: '10.500' }],
    })
    expect(tenderRejected.success).toBe(false)
    if (!tenderRejected.success) {
      expect(extractPlatformValidationRefusal(tenderRejected.error)).toMatchObject({
        code: 'PLATFORM_TENDER_NOT_ALLOWED',
        status: 400,
      })
    }

    // Contradictory platformCollection commands rejected (Sol R2 P2 #4).
    const missingExpectedUpdatedAt = updatePlatformAwareRestaurantOrderSchema.safeParse({
      platformCollection: { confirmed: true },
    })
    expect(missingExpectedUpdatedAt.success).toBe(false)
    if (!missingExpectedUpdatedAt.success) {
      expect(extractPlatformValidationRefusal(missingExpectedUpdatedAt.error)).toMatchObject({
        code: 'PLATFORM_PAYMENT_INELIGIBLE',
        status: 400,
      })
    }

    const cancelledWithCollection = updatePlatformAwareRestaurantOrderSchema.safeParse({
      status: 'cancelled',
      expectedUpdatedAt: UPDATED_AT,
      platformCollection: { confirmed: true },
    })
    expect(cancelledWithCollection.success).toBe(false)
    if (!cancelledWithCollection.success) {
      expect(extractPlatformValidationRefusal(cancelledWithCollection.error)).toMatchObject({
        code: 'PLATFORM_PAYMENT_INELIGIBLE',
        status: 400,
      })
    }

    // Legacy update untouched.
    expect(
      updatePlatformAwareRestaurantOrderSchema.safeParse({
        status: 'closed',
        expectedUpdatedAt: UPDATED_AT,
      }).success,
    ).toBe(true)
  })

  it('enforces strict allowlist on updatePlatformAwareRestaurantOrderSchema with platformCollection (Sol R3 P2 #2, DeepSeek R3 F2 P2)', () => {
    const withCollection = (override: Record<string, unknown>) =>
      updatePlatformAwareRestaurantOrderSchema.safeParse({
        status: 'completed',
        expectedUpdatedAt: UPDATED_AT,
        platformCollection: { confirmed: true },
        ...override,
      })

    for (const ineligibleOverride of [
      { orderType: 'dine_in' },
      { orderType: 'delivery' },
      { deliveryAddress: 'Block 1' },
      { deliveryPhone: '+96550000001' },
      { deliveryNotes: 'Ring bell' },
      { deliveryStatus: 'delivered' },
      { estimatedDeliveryTime: '2026-12-26T11:00:00.000Z' },
    ]) {
      const res = withCollection(ineligibleOverride)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_INELIGIBLE',
          status: 400,
        })
      }
    }

    for (const paymentIneligibleOverride of [
      { cancellationReason: 'oops' },
      { discountType: 'fixed' },
      { discountValue: '1.000' },
      { discountReason: 'promo' },
      { skipSaleCreation: true },
      { saleId: SALE_ID },
    ]) {
      const res = withCollection(paymentIneligibleOverride)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_PAYMENT_INELIGIBLE',
          status: 400,
        })
      }
    }

    for (const chargeOverride of [
      { deliveryFee: '0.500' },
      { tipAmount: '0.500' },
    ]) {
      const res = withCollection(chargeOverride)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_CHARGE_NOT_ALLOWED',
          status: 400,
        })
      }
    }
  })

  it('enforces raw-body allowlist on updatePlatformAwareRestaurantOrderSchema via validateBody before stripNullValues (Sol R4 P2 #1)', async () => {
    for (const [override, expectedCode] of [
      [{ discountReason: '' }, 'PLATFORM_PAYMENT_INELIGIBLE'],
      [{ status: '' }, 'PLATFORM_PAYMENT_INELIGIBLE'],
      [{ deliveryAddress: '' }, 'PLATFORM_INELIGIBLE'],
      [{ deliveryNotes: null }, 'PLATFORM_INELIGIBLE'],
    ] as const) {
      const res = await validateBody(
        jsonRequest({
          status: 'completed',
          expectedUpdatedAt: UPDATED_AT,
          platformCollection: { confirmed: true },
          ...override,
        }),
        updatePlatformAwareRestaurantOrderSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: expectedCode })
      }
    }
  })
})

describe('createPlatformAwareSaleSchema platform collection and refund guards', () => {
  it('accepts valid platform collection and refuses unconfirmed, tenders, split, charges, return, or missing order', () => {
    expect(createPlatformAwareSaleSchema.safeParse(basePlatformCollectionSale()).success).toBe(true)

    const unconfirmed = createPlatformAwareSaleSchema.safeParse(
      basePlatformCollectionSale({ platformCollection: { confirmed: false } }),
    )
    expect(unconfirmed.success).toBe(false)
    if (!unconfirmed.success) {
      expect(extractPlatformValidationRefusal(unconfirmed.error)).toMatchObject({
        code: 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED',
        status: 400,
      })
    }

    for (const tenderOverride of [
      { payments: [{ method: 'cash', amount: '10.500' }] },
      { paymentMethod: 'cash' },
      { creditAmount: '1.000' },
      { loyaltyPointsRedeemed: 10 },
      { customerId: CUSTOMER_ID },
      { attemptKey: ORDER_ID },
      { amountPaid: '10.500' },
      { addOverpaymentToCredit: true },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformCollectionSale(tenderOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_TENDER_NOT_ALLOWED',
          status: 400,
        })
      }
    }

    const splitRejected = createPlatformAwareSaleSchema.safeParse(
      basePlatformCollectionSale({
        restaurantBillPartId: ORDER_ID,
        allocationDigest: 'a'.repeat(64),
      }),
    )
    expect(splitRejected.success).toBe(false)
    if (!splitRejected.success) {
      expect(extractPlatformValidationRefusal(splitRejected.error)).toMatchObject({
        code: 'PLATFORM_SPLIT_NOT_ALLOWED',
        status: 409,
      })
    }

    for (const chargeOverride of [
      { tipAmount: '0.500' },
      { serviceAmount: '0.500' },
      { deliveryFee: '0.500' },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformCollectionSale(chargeOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_CHARGE_NOT_ALLOWED',
          status: 400,
        })
      }
    }

    for (const ineligibleOverride of [
      { isReturn: true },
      { restaurantOrderId: undefined },
      { expectedUpdatedAt: undefined },
      { refundMethod: 'cash' },
      { refundAmount: '1.000' },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformCollectionSale(ineligibleOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_PAYMENT_INELIGIBLE',
          status: 400,
        })
      }
    }

    // Contradictory orderType on platform collection sale rejected (Sol R2 P2 #4).
    const dineInCollection = createPlatformAwareSaleSchema.safeParse(
      basePlatformCollectionSale({ orderType: 'dine_in' }),
    )
    expect(dineInCollection.success).toBe(false)
    if (!dineInCollection.success) {
      expect(extractPlatformValidationRefusal(dineInCollection.error)).toMatchObject({
        code: 'PLATFORM_INELIGIBLE',
        status: 400,
      })
    }

    // Legacy ordinary cash sale untouched.
    expect(
      createPlatformAwareSaleSchema.safeParse({
        customerId: CUSTOMER_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Burger',
            quantity: 1,
            unitPrice: 4,
            discount: 0,
          },
        ],
        subtotal: 4,
        discount: 0,
        tax: 0,
        total: 4,
        paymentMethod: 'cash',
      }).success,
    ).toBe(true)
  })

  it('accepts valid platform refund and enforces confirmation, reason, split ban, method bans, and disposition (AC-068, AC-069, AC-104)', () => {
    const validRefund = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale())
    expect(validRefund.success).toBe(true)
    if (validRefund.success) {
      expect(validRefund.data.refundAmount).toBe('4.200')
      expect(typeof validRefund.data.refundAmount).toBe('string')
      expect('platformRefund' in validRefund.data ? validRefund.data.platformRefund.refundAmount : undefined).toBe('4.200')
    }

    // Required exact-text refundAmount without float coercion (Sol R3 P2 #1, DeepSeek R3 F3 P3).
    const missingRefundAmount = createPlatformAwareSaleSchema.safeParse(
      basePlatformRefundSale({ refundAmount: undefined }),
    )
    expect(missingRefundAmount.success).toBe(false)
    if (!missingRefundAmount.success) {
      expect(extractPlatformValidationRefusal(missingRefundAmount.error)).toMatchObject({
        code: 'PLATFORM_AMOUNT_INVALID',
        status: 400,
      })
    }

    for (const ineligibleOverride of [
      { isReturn: false },
      { returnAgainst: undefined },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale(ineligibleOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_PAYMENT_INELIGIBLE',
          status: 400,
        })
      }
    }

    const splitRejected = createPlatformAwareSaleSchema.safeParse(
      basePlatformRefundSale({
        restaurantBillPartId: ORDER_ID,
        allocationDigest: 'a'.repeat(64),
      }),
    )
    expect(splitRejected.success).toBe(false)
    if (!splitRejected.success) {
      expect(extractPlatformValidationRefusal(splitRejected.error)).toMatchObject({
        code: 'PLATFORM_SPLIT_NOT_ALLOWED',
        status: 409,
      })
    }

    const unconfirmed = createPlatformAwareSaleSchema.safeParse(
      basePlatformRefundSale({ platformRefund: { confirmed: false, reason: 'Confirmed' } }),
    )
    expect(unconfirmed.success).toBe(false)
    if (!unconfirmed.success) {
      expect(extractPlatformValidationRefusal(unconfirmed.error)).toMatchObject({
        code: 'PLATFORM_REFUND_CONFIRMATION_REQUIRED',
        status: 400,
      })
    }

    const blankReason = createPlatformAwareSaleSchema.safeParse(
      basePlatformRefundSale({ platformRefund: { confirmed: true, reason: '   ' } }),
    )
    expect(blankReason.success).toBe(false)
    if (!blankReason.success) {
      expect(extractPlatformValidationRefusal(blankReason.error)).toMatchObject({
        code: 'PLATFORM_REASON_REQUIRED',
        status: 400,
      })
    }

    for (const methodOverride of [
      { refundMethod: 'cash' },
      { refundTenders: [{ method: 'cash', amount: '4.200' }] },
      { paymentMethod: 'cash' },
      { payments: [{ method: 'cash', amount: '4.200' }] },
      { creditAmount: 1 },
      { loyaltyPointsRedeemed: 5 },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale(methodOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_REFUND_METHOD_NOT_ALLOWED',
          status: 400,
        })
      }
    }

    const missingDisposition = createPlatformAwareSaleSchema.safeParse(
      basePlatformRefundSale({
        cartItems: [
          {
            itemId: ITEM_ID,
            originalSaleItemId: SALE_ITEM_ID,
            name: 'Burger',
            quantity: -2,
            unitPrice: '2.000',
            discount: '0.000',
          },
        ],
      }),
    )
    expect(missingDisposition.success).toBe(false)
    if (!missingDisposition.success) {
      expect(extractPlatformValidationRefusal(missingDisposition.error)).toMatchObject({
        code: 'PLATFORM_DISPOSITION_REQUIRED',
        status: 400,
      })
    }

    // Refund tender/customer and charge bans (DeepSeek R2 P2 #6).
    for (const tenderOverride of [
      { customerId: CUSTOMER_ID },
      { amountPaid: '4.200' },
      { addOverpaymentToCredit: true },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale(tenderOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_TENDER_NOT_ALLOWED',
          status: 400,
        })
      }
    }

    for (const chargeOverride of [
      { tipAmount: '0.500' },
      { deliveryFee: '0.500' },
      { serviceAmount: '0.500' },
    ]) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale(chargeOverride))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_CHARGE_NOT_ALLOWED',
          status: 400,
        })
      }
    }
  })

  it('rejects boolean coercion on creditAmount, loyaltyPointsRedeemed, and tipAmount for platform collection and refund (Sol R4 P2 #2)', () => {
    for (const [override, expectedCode] of [
      [{ creditAmount: true }, 'PLATFORM_TENDER_NOT_ALLOWED'],
      [{ loyaltyPointsRedeemed: true }, 'PLATFORM_TENDER_NOT_ALLOWED'],
      [{ tipAmount: true }, 'PLATFORM_CHARGE_NOT_ALLOWED'],
    ] as const) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformCollectionSale(override))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: expectedCode,
          status: 400,
        })
      }
    }

    expect(
      createPlatformAwareSaleSchema.safeParse(
        basePlatformCollectionSale({ creditAmount: '0.000', loyaltyPointsRedeemed: 0, tipAmount: '0.000' }),
      ).success,
    ).toBe(true)

    for (const [override, expectedCode] of [
      [{ creditAmount: true }, 'PLATFORM_REFUND_METHOD_NOT_ALLOWED'],
      [{ loyaltyPointsRedeemed: true }, 'PLATFORM_REFUND_METHOD_NOT_ALLOWED'],
      [{ tipAmount: true }, 'PLATFORM_CHARGE_NOT_ALLOWED'],
    ] as const) {
      const res = createPlatformAwareSaleSchema.safeParse(basePlatformRefundSale(override))
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: expectedCode,
          status: 400,
        })
      }
    }
  })
})

describe('slice 1 fail-closed live route schemas', () => {
  it('refuses platform order creation on live createRestaurantOrderSchema while preserving legacy direct delivery', () => {
    const platformOrder = createRestaurantOrderSchema.safeParse(basePlatformOrderPayload())
    expect(platformOrder.success).toBe(false)
    if (!platformOrder.success) {
      expect(extractPlatformValidationRefusal(platformOrder.error)).toMatchObject({
        code: 'PLATFORM_INELIGIBLE',
        status: 400,
      })
    }

    expect(
      createRestaurantOrderSchema.safeParse({
        orderType: 'delivery',
        deliveryAddress: 'Salmiya Block 4',
        deliveryPhone: '+96550000001',
        deliveryFee: '0.750',
        items: [{ itemId: ITEM_ID, quantity: 1, unitPrice: '4.000' }],
      }).success,
    ).toBe(true)
  })

  it('refuses platform collection and identity mutation on live updateRestaurantOrderSchema while preserving legacy update', () => {
    const collection = updateRestaurantOrderSchema.safeParse({
      status: 'completed',
      expectedUpdatedAt: UPDATED_AT,
      platformCollection: { confirmed: true },
    })
    expect(collection.success).toBe(false)
    if (!collection.success) {
      expect(extractPlatformValidationRefusal(collection.error)).toMatchObject({
        code: 'PLATFORM_PAYMENT_INELIGIBLE',
        status: 400,
      })
    }

    const locked = updateRestaurantOrderSchema.safeParse({
      platform: { platformId: PLATFORM_ID, externalReference: 'TB-NEW' },
      expectedUpdatedAt: UPDATED_AT,
    })
    expect(locked.success).toBe(false)
    if (!locked.success) {
      expect(extractPlatformValidationRefusal(locked.error)).toMatchObject({
        code: 'PLATFORM_IDENTITY_LOCKED',
        status: 409,
      })
    }

    expect(
      updateRestaurantOrderSchema.safeParse({
        status: 'closed',
        expectedUpdatedAt: UPDATED_AT,
      }).success,
    ).toBe(true)
  })

  it('refuses platform collection and refund on live createSaleSchema while preserving legacy cash sale', () => {
    const collection = createSaleSchema.safeParse(basePlatformCollectionSale())
    expect(collection.success).toBe(false)
    if (!collection.success) {
      expect(extractPlatformValidationRefusal(collection.error)).toMatchObject({
        code: 'PLATFORM_PAYMENT_INELIGIBLE',
        status: 400,
      })
    }

    const refund = createSaleSchema.safeParse(basePlatformRefundSale())
    expect(refund.success).toBe(false)
    if (!refund.success) {
      expect(extractPlatformValidationRefusal(refund.error)).toMatchObject({
        code: 'PLATFORM_PAYMENT_INELIGIBLE',
        status: 400,
      })
    }

    expect(
      createSaleSchema.safeParse({
        customerId: CUSTOMER_ID,
        cartItems: [
          {
            itemId: ITEM_ID,
            name: 'Burger',
            quantity: 1,
            unitPrice: 4,
            discount: 0,
          },
        ],
        subtotal: 4,
        discount: 0,
        tax: 0,
        total: 4,
        paymentMethod: 'cash',
      }).success,
    ).toBe(true)
  })

  it('fails closed in validateBody before stripNullValues strips null or empty platform keys (Sol R2 P1 #2)', async () => {
    for (const badValue of [null, '']) {
      const res = await validateBody(
        jsonRequest({ ...VALID_ORDINARY_ORDER, platform: badValue }),
        createRestaurantOrderSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
      }
    }

    for (const badValue of [null, '']) {
      const res = await validateBody(
        jsonRequest({ status: 'closed', expectedUpdatedAt: UPDATED_AT, platformCollection: badValue }),
        updateRestaurantOrderSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_PAYMENT_INELIGIBLE' })
      }
    }

    const lockedNull = await validateBody(
      jsonRequest({ status: 'closed', expectedUpdatedAt: UPDATED_AT, platform: null }),
      updateRestaurantOrderSchema,
    )
    expect(lockedNull.success).toBe(false)
    if (!lockedNull.success) {
      expect(lockedNull.response.status).toBe(409)
      expect(await lockedNull.response.json()).toMatchObject({ code: 'PLATFORM_IDENTITY_LOCKED' })
    }

    for (const key of ['platformCollection', 'platformRefund'] as const) {
      for (const badValue of [null, '']) {
        const res = await validateBody(
          jsonRequest({ ...VALID_ORDINARY_SALE, [key]: badValue }),
          createSaleSchema,
        )
        expect(res.success).toBe(false)
        if (!res.success) {
          expect(res.response.status).toBe(400)
          expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_PAYMENT_INELIGIBLE' })
        }
      }
    }

    // Control: valid ordinary payloads without platform keys pass validateBody.
    expect((await validateBody(jsonRequest(VALID_ORDINARY_ORDER), createRestaurantOrderSchema)).success).toBe(true)
    expect(
      (await validateBody(jsonRequest({ status: 'closed', expectedUpdatedAt: UPDATED_AT }), updateRestaurantOrderSchema)).success,
    ).toBe(true)
    expect((await validateBody(jsonRequest(VALID_ORDINARY_SALE), createSaleSchema)).success).toBe(true)
  })

  it('rejects raw null or empty platform keys on platform-aware schemas via safeParse and validateBody (Sol R3 P1 #4)', async () => {
    for (const [key, expectedCode] of [
      ['platformCollection', 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED'],
      ['platformRefund', 'PLATFORM_REFUND_CONFIRMATION_REQUIRED'],
    ] as const) {
      for (const badValue of [null, '']) {
        const payload = { ...VALID_ORDINARY_SALE, [key]: badValue }
        const parsed = createPlatformAwareSaleSchema.safeParse(payload)
        expect(parsed.success).toBe(false)
        if (!parsed.success) {
          expect(extractPlatformValidationRefusal(parsed.error)).toMatchObject({
            code: expectedCode,
            status: 400,
          })
        }
        const res = await validateBody(jsonRequest(payload), createPlatformAwareSaleSchema)
        expect(res.success).toBe(false)
        if (!res.success) {
          expect(res.response.status).toBe(400)
          expect(await res.response.json()).toMatchObject({ code: expectedCode })
        }
      }
    }

    for (const badValue of [null, '']) {
      const res = await validateBody(
        jsonRequest({ ...VALID_ORDINARY_ORDER, platform: badValue }),
        createPlatformAwareRestaurantOrderSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
      }
    }

    for (const badValue of [null, '']) {
      const res = await validateBody(
        jsonRequest({ status: 'completed', expectedUpdatedAt: UPDATED_AT, platformCollection: badValue }),
        updatePlatformAwareRestaurantOrderSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_COLLECTION_CONFIRMATION_REQUIRED' })
      }
    }

    const lockedNull = await validateBody(
      jsonRequest({ status: 'closed', expectedUpdatedAt: UPDATED_AT, platform: null }),
      updatePlatformAwareRestaurantOrderSchema,
    )
    expect(lockedNull.success).toBe(false)
    if (!lockedNull.success) {
      expect(lockedNull.response.status).toBe(409)
      expect(await lockedNull.response.json()).toMatchObject({ code: 'PLATFORM_IDENTITY_LOCKED' })
    }

    // Positive validateBody controls on platform-aware schemas.
    expect(
      (await validateBody(jsonRequest(basePlatformOrderPayload()), createPlatformAwareRestaurantOrderSchema)).success,
    ).toBe(true)
    expect(
      (
        await validateBody(
          jsonRequest({ status: 'completed', expectedUpdatedAt: UPDATED_AT, platformCollection: { confirmed: true } }),
          updatePlatformAwareRestaurantOrderSchema,
        )
      ).success,
    ).toBe(true)
    expect(
      (await validateBody(jsonRequest(basePlatformCollectionSale()), createPlatformAwareSaleSchema)).success,
    ).toBe(true)
    expect(
      (await validateBody(jsonRequest(basePlatformRefundSale()), createPlatformAwareSaleSchema)).success,
    ).toBe(true)
  })

  it('refuses platform list filters on live restaurantOrdersListSchema while accepting them on platformAwareRestaurantOrdersListSchema (DeepSeek R2 P2 #7)', () => {
    expect(
      platformAwareRestaurantOrdersListSchema.safeParse({
        platformId: PLATFORM_ID,
        platformReference: 'TB-008451',
      }).success,
    ).toBe(true)

    for (const filter of [
      { platformId: PLATFORM_ID },
      { platformReference: 'TB-008451' },
    ]) {
      const res = restaurantOrdersListSchema.safeParse(filter)
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(extractPlatformValidationRefusal(res.error)).toMatchObject({
          code: 'PLATFORM_INELIGIBLE',
          status: 400,
        })
      }
    }

    expect(restaurantOrdersListSchema.safeParse({ status: 'open' }).success).toBe(true)
  })

  it('surfaces PLATFORM_INELIGIBLE from validateSearchParams on live restaurantOrdersListSchema (Sol R4 P2 #3)', async () => {
    for (const query of ['platformReference=TB-008451', `platformId=${PLATFORM_ID}`]) {
      const res = validateSearchParams(
        new Request(`http://localhost/api/restaurant-orders?${query}`),
        restaurantOrdersListSchema,
      )
      expect(res.success).toBe(false)
      if (!res.success) {
        expect(res.response.status).toBe(400)
        expect(await res.response.json()).toMatchObject({ code: 'PLATFORM_INELIGIBLE' })
      }
    }

    const ok = validateSearchParams(
      new Request('http://localhost/api/restaurant-orders?status=open'),
      restaurantOrdersListSchema,
    )
    expect(ok.success).toBe(true)
  })

  it('counts Unicode code points for platformReference length on platformAwareRestaurantOrdersListSchema (Sol R4 P3 #1)', () => {
    const maxEmoji = '🍔'.repeat(160)
    const ok = platformAwareRestaurantOrdersListSchema.safeParse({ platformReference: maxEmoji })
    expect(ok.success).toBe(true)
    if (ok.success) {
      expect(ok.data.platformReference).toBe(maxEmoji)
    }

    const tooLong = platformAwareRestaurantOrdersListSchema.safeParse({ platformReference: '🍔'.repeat(161) })
    expect(tooLong.success).toBe(false)
    if (!tooLong.success) {
      expect(extractPlatformValidationRefusal(tooLong.error)).toMatchObject({
        code: 'PLATFORM_REFERENCE_INVALID',
        status: 400,
      })
    }
  })
})

describe('delivery platform runtime helpers (Sol R2 P2 #5, P3 #1)', () => {
  it('recognizes both sale_live_order and sales_platform_order_once_uidx as duplicate platform constraints', () => {
    expect(isPlatformDuplicateConstraintError({ code: '23505', constraint: 'sale_live_order' })).toBe(true)
    expect(isPlatformDuplicateConstraintError({ code: '23505', constraint: 'sales_platform_order_once_uidx' })).toBe(true)
  })

  it('defensively clones platformAcceptedAt in platformOrderSourceOf', () => {
    const acceptedAt = new Date('2026-12-26T10:00:00.000Z')
    const row = {
      deliveryPlatformId: PLATFORM_ID,
      platformReference: 'TB-008451',
      platformNameSnapshot: 'Talabat',
      platformOrigin: 'manual',
      platformCommissionBps: 2000,
      platformPolicyRevision: 1,
      platformCurrency: 'KWD',
      platformAcceptedAt: acceptedAt,
    }
    const source = platformOrderSourceOf(row)
    expect(source).not.toBeNull()
    source!.platformAcceptedAt.setUTCFullYear(2000)
    expect(row.platformAcceptedAt.getUTCFullYear()).toBe(2026)
  })
})
