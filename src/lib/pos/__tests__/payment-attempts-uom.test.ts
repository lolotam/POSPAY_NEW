/** @jest-environment node */
import { AbortWrite } from '@/lib/idempotency'
import type { posPaymentAttempts } from '@/lib/db/schema'
import { unitCheckoutBinding, type UnitCheckoutBinding } from '@/lib/pos/checkout-intent'
import {
  checkRawPaymentAttemptBody,
  paymentAttemptBodyOptions,
  PROTECTED_SALE_PRESERVE_FIELDS,
  unitBindingOfAttempt,
  validateProtectedSaleUomSnapshot,
  verifyPaymentAttempt,
} from '@/lib/pos/payment-attempts'

type AttemptRow = typeof posPaymentAttempts.$inferSelect

const TERMINAL = { terminalId: 'POS-1', businessDate: '2026-12-18' }
const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111'
const ITEM_ID = '22222222-2222-4222-8222-222222222222'
const ITEM_UNIT_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_ITEM_UNIT_ID = '44444444-4444-4444-8444-444444444444'
const ATTEMPT_KEY = 'a0000000-0000-4000-8000-000000000010'
const OPENING_ENTRY_ID = 'b0000000-0000-4000-8000-000000000010'

function makeCartonSale(): Record<string, unknown> {
  return {
    uomContractVersion: 1,
    isReturn: false,
    warehouseId: WAREHOUSE_ID,
    subtotal: '8.400',
    total: '8.400',
    cartItems: [
      {
        itemId: ITEM_ID,
        itemUnitId: ITEM_UNIT_ID,
        unitVersion: 1,
        conversionFactor: '24',
        baseQuantity: '24',
        quantity: '1',
        unitPrice: '8.400',
        total: '8.400',
      },
    ],
  }
}

function makeMeasuredSale(): Record<string, unknown> {
  return {
    uomContractVersion: 1,
    isReturn: false,
    warehouseId: WAREHOUSE_ID,
    subtotal: '0.840',
    total: '0.840',
    cartItems: [
      {
        itemId: ITEM_ID,
        itemUnitId: ITEM_UNIT_ID,
        unitVersion: 1,
        conversionFactor: '1',
        baseQuantity: '0.350',
        measuredQuantity: '350',
        measurementUnitCode: 'g',
        quantity: '1',
        unitPrice: '0.840',
        total: '0.840',
      },
    ],
  }
}

function makeLegacySale(): Record<string, unknown> {
  return {
    warehouseId: WAREHOUSE_ID,
    subtotal: '8.400',
    total: '8.400',
    cartItems: [
      {
        itemId: ITEM_ID,
        quantity: 1,
        unitPrice: '8.400',
        total: '8.400',
      },
    ],
  }
}

function makeProtectBody(sale: unknown, total = '8.400'): Record<string, unknown> {
  return {
    action: 'protect_payment',
    operation: 'pos_sale',
    attemptKey: ATTEMPT_KEY,
    posOpeningEntryId: OPENING_ENTRY_ID,
    currency: 'KWD',
    total,
    payments: [{ method: 'card', amount: total, ...TERMINAL }],
    sale,
  }
}

function makeAttemptRow(sale: Record<string, unknown> | undefined, total = '8.400'): AttemptRow {
  return {
    attemptKey: ATTEMPT_KEY,
    version: 2,
    state: 'approved',
    currency: 'KWD',
    amount: total,
    saleId: null,
    terms: {
      payments: [{ method: 'card', amount: total, ...TERMINAL }],
      currency: 'KWD',
      creditAmount: '0',
      loyaltyPointsRedeemed: 0,
      depositApplied: '0',
      ...(sale !== undefined ? { sale } : {}),
    },
    results: {
      evidence: {
        0: { outcome: 'approved', reference: 'REF-UOM-1', actualAmount: total, currency: 'KWD' },
      },
    },
  } as unknown as AttemptRow
}

async function expectAbortRefusal(
  fn: () => void,
  expectedStatus: number,
  expectedCode: string,
): Promise<void> {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AbortWrite)
  const response = (caught as AbortWrite).response
  expect(response.status).toBe(expectedStatus)
  const body = (await response.json()) as { code?: unknown }
  expect(body.code).toBe(expectedCode)
}

async function expectRawRefusal(
  rawBody: unknown,
  expectedStatus: number,
  expectedCode: string,
): Promise<void> {
  const response = checkRawPaymentAttemptBody(rawBody)
  expect(response).not.toBeNull()
  expect(response?.status).toBe(expectedStatus)
  const body = (await response!.json()) as { code?: unknown }
  expect(body.code).toBe(expectedCode)
}

describe('payment attempts UOM snapshot validation (018 Slice 2P)', () => {
  it('exports preserve-field list and raw validation options', () => {
    expect(Array.isArray(PROTECTED_SALE_PRESERVE_FIELDS)).toBe(true)
    expect(PROTECTED_SALE_PRESERVE_FIELDS.length).toBeGreaterThan(0)
    expect(PROTECTED_SALE_PRESERVE_FIELDS.every((field) => typeof field === 'string' && field.length > 0)).toBe(true)
    expect(typeof paymentAttemptBodyOptions.checkRaw).toBe('function')
  })

  it('allows legacy sales, valid v1 carton sales, valid v1 measured 350 g sales, and non-protect actions', () => {
    const legacy = makeLegacySale()
    const carton = makeCartonSale()
    const measured = makeMeasuredSale()

    expect(() => validateProtectedSaleUomSnapshot(undefined)).not.toThrow()
    expect(() => validateProtectedSaleUomSnapshot(legacy)).not.toThrow()
    expect(() => validateProtectedSaleUomSnapshot(carton)).not.toThrow()
    expect(() => validateProtectedSaleUomSnapshot(measured)).not.toThrow()

    expect(checkRawPaymentAttemptBody(makeProtectBody(legacy))).toBeNull()
    expect(checkRawPaymentAttemptBody(makeProtectBody(carton))).toBeNull()
    expect(checkRawPaymentAttemptBody(makeProtectBody(measured, '0.840'))).toBeNull()

    expect(
      checkRawPaymentAttemptBody({
        action: 'record_terminal_evidence',
        attemptKey: ATTEMPT_KEY,
        sale: { uomContractVersion: null, cartItems: [] },
      }),
    ).toBeNull()

    expect(
      checkRawPaymentAttemptBody({
        action: 'resolve_terminal_payment',
        attemptKey: ATTEMPT_KEY,
        sale: { uomContractVersion: 2, itemUnitId: '' },
      }),
    ).toBeNull()
  })

  it('allows valid optional v1 line and root decimal amount fields', () => {
    const saleWithOptionalAmounts = {
      ...makeCartonSale(),
      discount: '0.000',
      tax: '0.100',
      amountPaid: '8.400',
      creditAmount: '0',
      refundAmount: '0',
      cartItems: [
        {
          ...(makeCartonSale().cartItems as Record<string, unknown>[])[0],
          taxAmount: '0.100',
        },
      ],
    }

    expect(() => validateProtectedSaleUomSnapshot(saleWithOptionalAmounts)).not.toThrow()
    expect(checkRawPaymentAttemptBody(makeProtectBody(saleWithOptionalAmounts))).toBeNull()
  })

  test.each<{
    label: string
    code: string
    sale: unknown
  }>([
    {
      label: 'uomContractVersion null',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: { ...makeCartonSale(), uomContractVersion: null },
    },
    {
      label: 'uomContractVersion string "1"',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: { ...makeCartonSale(), uomContractVersion: '1' },
    },
    {
      label: 'uomContractVersion integer 2',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: { ...makeCartonSale(), uomContractVersion: 2 },
    },
    {
      label: 'line-level uomContractVersion',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], uomContractVersion: 1 }],
      },
    },
    {
      label: 'server-owned unitCode',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], unitCode: 'CTN' }],
      },
    },
    {
      label: 'missing unitVersion on non-return',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: (() => {
        const sale = makeCartonSale()
        const line = { ...(sale.cartItems as Record<string, unknown>[])[0] }
        delete line.unitVersion
        return { ...sale, cartItems: [line] }
      })(),
    },
    {
      label: 'bad conversionFactor',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], conversionFactor: '0' }],
      },
    },
    {
      label: 'bad baseQuantity',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], baseQuantity: '-1' }],
      },
    },
    {
      label: 'empty cartItems',
      code: 'UOM_SNAPSHOT_INVALID',
      sale: { ...makeCartonSale(), cartItems: [] },
    },
    {
      label: 'root itemUnitId',
      code: 'UOM_REFERENCE_INVALID',
      sale: { ...makeCartonSale(), itemUnitId: ITEM_UNIT_ID },
    },
    {
      label: 'explicit itemUnitId null',
      code: 'UOM_REFERENCE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], itemUnitId: null }],
      },
    },
    {
      label: 'explicit itemUnitId empty string',
      code: 'UOM_REFERENCE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], itemUnitId: '' }],
      },
    },
    {
      label: 'explicit itemUnitId malformed string',
      code: 'UOM_REFERENCE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], itemUnitId: 'bad-id' }],
      },
    },
    {
      label: 'valid itemId missing itemUnitId',
      code: 'UOM_UNIT_REQUIRED',
      sale: (() => {
        const sale = makeCartonSale()
        const line = { ...(sale.cartItems as Record<string, unknown>[])[0] }
        delete line.itemUnitId
        return { ...sale, cartItems: [line] }
      })(),
    },
    {
      label: 'unpaired measuredQuantity without measurementUnitCode',
      code: 'UOM_MEASUREMENT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], measuredQuantity: '350' }],
      },
    },
    {
      label: 'unpaired measurementUnitCode without measuredQuantity',
      code: 'UOM_MEASUREMENT_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], measurementUnitCode: 'g' }],
      },
    },
    {
      label: 'measuredQuantity zero',
      code: 'UOM_MEASUREMENT_INVALID',
      sale: {
        ...makeMeasuredSale(),
        cartItems: [{ ...(makeMeasuredSale().cartItems as Record<string, unknown>[])[0], measuredQuantity: '0' }],
      },
    },
    {
      label: 'measuredQuantity negative',
      code: 'UOM_MEASUREMENT_INVALID',
      sale: {
        ...makeMeasuredSale(),
        cartItems: [{ ...(makeMeasuredSale().cartItems as Record<string, unknown>[])[0], measuredQuantity: '-1' }],
      },
    },
    {
      label: 'measured line with commercial quantity 2',
      code: 'UOM_MEASUREMENT_INVALID',
      sale: {
        ...makeMeasuredSale(),
        cartItems: [{ ...(makeMeasuredSale().cartItems as Record<string, unknown>[])[0], quantity: '2' }],
      },
    },
    {
      label: 'scientific notation quantity',
      code: 'UOM_QTY_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], quantity: '1e-4' }],
      },
    },
    {
      label: 'zero quantity',
      code: 'UOM_QTY_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], quantity: '0' }],
      },
    },
    {
      label: 'blank quantity',
      code: 'UOM_QTY_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], quantity: '   ' }],
      },
    },
    {
      label: 'negative unitPrice on non-return',
      code: 'UOM_PRICE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], unitPrice: '-1.000' }],
      },
    },
    {
      label: 'negative discount on non-return',
      code: 'UOM_PRICE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], discount: '-0.500' }],
      },
    },
    {
      label: 'negative total on non-return',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), total: '-8.400' },
    },
    {
      label: 'negative subtotal on non-return',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), subtotal: '-8.400' },
    },
    {
      label: 'omitted line.unitPrice',
      code: 'UOM_PRICE_INVALID',
      sale: (() => {
        const sale = makeCartonSale()
        const line = { ...(sale.cartItems as Record<string, unknown>[])[0] }
        delete line.unitPrice
        return { ...sale, cartItems: [line] }
      })(),
    },
    {
      label: 'explicit line.unitPrice null',
      code: 'UOM_PRICE_INVALID',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], unitPrice: null }],
      },
    },
    {
      label: 'omitted sale.subtotal',
      code: 'UOM_TOTAL_MISMATCH',
      sale: (() => {
        const sale = makeCartonSale()
        delete sale.subtotal
        return sale
      })(),
    },
    {
      label: 'omitted sale.total',
      code: 'UOM_TOTAL_MISMATCH',
      sale: (() => {
        const sale = makeCartonSale()
        delete sale.total
        return sale
      })(),
    },
    {
      label: 'invalid line.taxAmount',
      code: 'UOM_TOTAL_MISMATCH',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], taxAmount: 'abc' }],
      },
    },
    {
      label: 'negative line.taxAmount',
      code: 'UOM_TOTAL_MISMATCH',
      sale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], taxAmount: '-0.100' }],
      },
    },
    {
      label: 'negative root sale.discount',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), discount: '-0.500' },
    },
    {
      label: 'negative root sale.tax',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), tax: '-0.250' },
    },
    {
      label: 'invalid root sale.amountPaid',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), amountPaid: 'abc' },
    },
    {
      label: 'negative root sale.creditAmount',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), creditAmount: '-1.000' },
    },
    {
      label: 'scientific root sale.refundAmount',
      code: 'UOM_TOTAL_MISMATCH',
      sale: { ...makeCartonSale(), refundAmount: '1e-2' },
    },
  ])('refuses $label with 400 $code in both snapshot validator and raw body check', async ({ code, sale }) => {
    await expectAbortRefusal(() => validateProtectedSaleUomSnapshot(sale), 400, code)
    await expectRawRefusal(makeProtectBody(sale), 400, code)
  })
})

describe('unitBindingOfAttempt and verifyPaymentAttempt unit binding (018 Slice 2P)', () => {
  it('reads null for legacy attempts and the structured binding for v1 attempts', () => {
    expect(unitBindingOfAttempt({ terms: makeAttemptRow(undefined).terms })).toBeNull()
    expect(unitBindingOfAttempt({ terms: makeAttemptRow(makeLegacySale()).terms })).toBeNull()

    const binding: UnitCheckoutBinding | null = unitBindingOfAttempt({
      terms: makeAttemptRow(makeCartonSale()).terms,
    })
    expect(binding).not.toBeNull()
    expect(binding?.uomContractVersion).toBe(1)
    expect(binding?.warehouseId).toBe(WAREHOUSE_ID)
    expect(binding?.lines[0]?.itemUnitId).toBe(ITEM_UNIT_ID)
    expect(binding?.lines[0]?.unitVersion).toBe(1)
  })

  it('verifies matching v1 carton via unitBinding and via saleSnapshot', () => {
    const carton = makeCartonSale()
    const row = makeAttemptRow(carton, '8.400')
    const binding = unitCheckoutBinding(carton)
    const saleInput = {
      total: '8.400',
      depositApplied: '0',
      credit: '0',
      currency: 'KWD',
      points: 0,
      legs: [{ method: 'card', amount: '8.400' }],
    }

    expect(verifyPaymentAttempt(row, { ...saleInput, unitBinding: binding })).toEqual([
      { reference: 'REF-UOM-1', terminalId: TERMINAL.terminalId, terminalBusinessDate: TERMINAL.businessDate },
    ])
    expect(verifyPaymentAttempt(row, { ...saleInput, saleSnapshot: carton })).toEqual([
      { reference: 'REF-UOM-1', terminalId: TERMINAL.terminalId, terminalBusinessDate: TERMINAL.businessDate },
    ])
  })

  test.each<{
    label: string
    attemptSale: Record<string, unknown>
    total: string
    settledSale: Record<string, unknown>
  }>([
    {
      label: 'swapped itemUnitId at same total',
      attemptSale: makeCartonSale(),
      total: '8.400',
      settledSale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], itemUnitId: OTHER_ITEM_UNIT_ID }],
      },
    },
    {
      label: 'bumped unitVersion at same total',
      attemptSale: makeCartonSale(),
      total: '8.400',
      settledSale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], unitVersion: 2 }],
      },
    },
    {
      label: 'changed conversionFactor at same total',
      attemptSale: makeCartonSale(),
      total: '8.400',
      settledSale: {
        ...makeCartonSale(),
        cartItems: [{ ...(makeCartonSale().cartItems as Record<string, unknown>[])[0], conversionFactor: '12' }],
      },
    },
    {
      label: 'changed measuredQuantity at same total',
      attemptSale: makeMeasuredSale(),
      total: '0.840',
      settledSale: {
        ...makeMeasuredSale(),
        cartItems: [{ ...(makeMeasuredSale().cartItems as Record<string, unknown>[])[0], measuredQuantity: '400' }],
      },
    },
    {
      label: 'legacy sale settling a v1 attempt',
      attemptSale: makeCartonSale(),
      total: '8.400',
      settledSale: makeLegacySale(),
    },
  ])('throws 409 POS_ATTEMPT_TERMS on $label', async ({ attemptSale, total, settledSale }) => {
    const row = makeAttemptRow(attemptSale, total)
    const saleInput = {
      total,
      depositApplied: '0',
      credit: '0',
      currency: 'KWD',
      points: 0,
      legs: [{ method: 'card', amount: total }],
    }

    await expectAbortRefusal(
      () => verifyPaymentAttempt(row, { ...saleInput, saleSnapshot: settledSale }),
      409,
      'POS_ATTEMPT_TERMS',
    )
    await expectAbortRefusal(
      () => verifyPaymentAttempt(row, { ...saleInput, unitBinding: unitCheckoutBinding(settledSale) }),
      409,
      'POS_ATTEMPT_TERMS',
    )
  })

  it('keeps legacy callers omitting both unitBinding and saleSnapshot unchanged', () => {
    const v1Row = makeAttemptRow(makeCartonSale(), '8.400')
    const saleInput = {
      total: '8.400',
      depositApplied: '0',
      credit: '0',
      currency: 'KWD',
      points: 0,
      legs: [{ method: 'card', amount: '8.400' }],
    }

    expect(verifyPaymentAttempt(v1Row, saleInput)).toEqual([
      { reference: 'REF-UOM-1', terminalId: TERMINAL.terminalId, terminalBusinessDate: TERMINAL.businessDate },
    ])
  })
})
