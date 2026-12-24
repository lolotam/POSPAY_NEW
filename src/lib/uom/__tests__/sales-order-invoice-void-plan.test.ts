/** @jest-environment node */
import {
  planSalesOrderInvoiceVoid,
  type SalesOrderInvoiceVoidOrderLine,
  type SalesOrderInvoiceVoidSaleLine,
  type SalesOrderInvoiceVoidStatus,
} from '../fulfilment'
import { UOM_ERROR_STATUS, isUomError, type UomErrorCode } from '../errors'

// Isolate the unused auth module pulled in at load time via
// fulfilment.ts -> sales-order-reservations.ts -> purchase.ts -> @/lib/db -> with-auth-tenant.ts.
jest.mock('@/lib/auth', () => ({}))

// Pure unit tests for planSalesOrderInvoiceVoid (T110). These tests prove
// the reversal arithmetic, counter updates, reservation eligibility and refusal
// rules only — HTTP idempotency/replay prevention, locks, sale_void movements
// and GL reversals belong to route/PGlite suites (sales-order-invoice-void.pglite.test.ts).

const ORDER_ID = '10000000-0000-4000-8000-000000000001'
const OTHER_ORDER_ID = '10000000-0000-4000-8000-000000000002'
const LINE_1 = '20000000-0000-4000-8000-000000000001'
const LINE_2 = '20000000-0000-4000-8000-000000000002'
const UNKNOWN_LINE = '20000000-0000-4000-8000-000000000099'
const ITEM_WD = '30000000-0000-4000-8000-000000000001'
const ITEM_OTHER = '30000000-0000-4000-8000-000000000002'

function orderLine(
  overrides: Partial<SalesOrderInvoiceVoidOrderLine> = {},
): SalesOrderInvoiceVoidOrderLine {
  return {
    id: LINE_1,
    salesOrderId: ORDER_ID,
    itemId: ITEM_WD,
    quantity: '2.000',
    baseQuantity: '48.000',
    fulfilledQuantity: '1.000',
    fulfilledBaseQuantity: '24.000',
    ...overrides,
  }
}

function saleLine(
  overrides: Partial<SalesOrderInvoiceVoidSaleLine> = {},
): SalesOrderInvoiceVoidSaleLine {
  return {
    salesOrderItemId: LINE_1,
    itemId: ITEM_WD,
    quantity: '1.000',
    baseQuantity: '24.000',
    ...overrides,
  }
}

function expectCode(fn: () => unknown, code: UomErrorCode): void {
  try {
    fn()
    throw new Error('Expected refusal ' + code)
  } catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) {
      expect(error.code).toBe(code)
      expect(error.status).toBe(UOM_ERROR_STATUS[code])
    }
  }
}

describe('US5 FR-047 AC-3 / FR-048 planSalesOrderInvoiceVoid (T110)', () => {
  it('US5 FR-047 AC-3 / FR-048 reverses the second same-item line using its stored 24.000 base quantity, not 1.000 or a current factor', () => {
    const firstLine = orderLine({
      id: LINE_1,
      itemId: ITEM_WD,
      quantity: '5.000',
      baseQuantity: '5.000',
      fulfilledQuantity: '3.000',
      fulfilledBaseQuantity: '3.000',
    })
    const secondLine = orderLine({
      id: LINE_2,
      itemId: ITEM_WD,
      quantity: '2.000',
      baseQuantity: '48.000',
      fulfilledQuantity: '1.000',
      fulfilledBaseQuantity: '24.000',
    })

    // Input carries no live conversion factor; the stored baseQuantity (24.000)
    // is the sole physical authority even when the first line uses factor 1.
    const plan = planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'partially_fulfilled',
      orderLines: [firstLine, secondLine],
      saleLines: [saleLine({
        salesOrderItemId: LINE_2,
        itemId: ITEM_WD,
        quantity: '1.000',
        baseQuantity: '24.000',
      })],
    })

    expect(plan.orderEligible).toBe(true)
    expect(plan.lines).toEqual([{
      salesOrderItemId: LINE_2,
      itemId: ITEM_WD,
      restoredQuantity: '1.000',
      restoredBaseQuantity: '24.000',
      newFulfilledQuantity: '0.000',
      newFulfilledBaseQuantity: '0.000',
    }])
    expect(Array.from(plan.stockRestore.entries())).toEqual([[ITEM_WD, BigInt(24000)]])
    expect(Array.from(plan.reservationRestore.entries())).toEqual([[ITEM_WD, BigInt(24000)]])
  })

  it('US5 FR-047 AC-3 / FR-048 updates commercial and base counters independently with exact scale-3 precision and leaves the other line untouched', () => {
    const plan = planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'partially_fulfilled',
      orderLines: [
        orderLine({
          id: LINE_1,
          itemId: ITEM_WD,
          quantity: '1.000',
          baseQuantity: '12.000',
          fulfilledQuantity: '0.500',
          fulfilledBaseQuantity: '6.000',
        }),
        orderLine({
          id: LINE_2,
          itemId: ITEM_WD,
          quantity: '0.500',
          baseQuantity: '12.000',
          fulfilledQuantity: '0.300',
          fulfilledBaseQuantity: '7.200',
        }),
      ],
      saleLines: [saleLine({
        salesOrderItemId: LINE_2,
        itemId: ITEM_WD,
        quantity: '0.100',
        baseQuantity: '2.400',
      })],
    })

    expect(plan.lines).toEqual([{
      salesOrderItemId: LINE_2,
      itemId: ITEM_WD,
      restoredQuantity: '0.100',
      restoredBaseQuantity: '2.400',
      newFulfilledQuantity: '0.200',
      newFulfilledBaseQuantity: '4.800',
    }])
    expect(Array.from(plan.stockRestore.entries())).toEqual([[ITEM_WD, BigInt(2400)]])
    expect(Array.from(plan.reservationRestore.entries())).toEqual([[ITEM_WD, BigInt(2400)]])
  })

  it('US5 FR-047 AC-3 sums stock and reservation restorations for the same item across two distinct lines without float drift', () => {
    const plan = planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'confirmed',
      orderLines: [
        orderLine({
          id: LINE_1,
          itemId: ITEM_WD,
          quantity: '1.000',
          baseQuantity: '1.000',
          fulfilledQuantity: '0.100',
          fulfilledBaseQuantity: '0.100',
        }),
        orderLine({
          id: LINE_2,
          itemId: ITEM_WD.toUpperCase(),
          quantity: '1.000',
          baseQuantity: '1.000',
          fulfilledQuantity: '0.200',
          fulfilledBaseQuantity: '0.200',
        }),
      ],
      saleLines: [
        saleLine({ salesOrderItemId: LINE_1, itemId: ITEM_WD, quantity: '0.100', baseQuantity: '0.100' }),
        saleLine({ salesOrderItemId: LINE_2.toUpperCase(), itemId: ITEM_WD.toUpperCase(), quantity: '0.200', baseQuantity: '0.200' }),
      ],
    })

    expect(plan.orderEligible).toBe(true)
    expect(plan.lines.map((line) => line.salesOrderItemId)).toEqual([LINE_1, LINE_2])
    expect(Array.from(plan.stockRestore.entries())).toEqual([[ITEM_WD, BigInt(300)]])
    expect(Array.from(plan.reservationRestore.entries())).toEqual([[ITEM_WD, BigInt(300)]])
  })

  it.each(['confirmed', 'partially_fulfilled', 'fulfilled'] as const satisfies readonly SalesOrderInvoiceVoidStatus[])(
    'US5 FR-047 AC-3 restores both stock and reservation when orderStatus is %s',
    (orderStatus) => {
      const plan = planSalesOrderInvoiceVoid({
        salesOrderId: ORDER_ID,
        orderStatus,
        orderLines: [orderLine()],
        saleLines: [saleLine()],
      })

      expect(plan.orderEligible).toBe(true)
      expect(Array.from(plan.stockRestore.entries())).toEqual([[ITEM_WD, BigInt(24000)]])
      expect(Array.from(plan.reservationRestore.entries())).toEqual([[ITEM_WD, BigInt(24000)]])
    },
  )

  it.each(['cancelled', 'draft'] as const satisfies readonly SalesOrderInvoiceVoidStatus[])(
    'US5 FR-047 AC-3 / AC-4 restores stock without re-reserving when orderStatus is %s',
    (orderStatus) => {
      const plan = planSalesOrderInvoiceVoid({
        salesOrderId: ORDER_ID,
        orderStatus,
        orderLines: [orderLine()],
        saleLines: [saleLine()],
      })

      expect(plan.orderEligible).toBe(false)
      expect(plan.lines).toEqual([{
        salesOrderItemId: LINE_1,
        itemId: ITEM_WD,
        restoredQuantity: '1.000',
        restoredBaseQuantity: '24.000',
        newFulfilledQuantity: '0.000',
        newFulfilledBaseQuantity: '0.000',
      }])
      expect(Array.from(plan.stockRestore.entries())).toEqual([[ITEM_WD, BigInt(24000)]])
      expect(plan.reservationRestore.size).toBe(0)
    },
  )

  it('US5 FR-047 AC-3 restores only the commercial counter for a non-catalogue line without base quantities', () => {
    const plan = planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'partially_fulfilled',
      orderLines: [orderLine({
        itemId: null,
        baseQuantity: null,
        fulfilledBaseQuantity: null,
      })],
      saleLines: [saleLine({
        itemId: null,
        baseQuantity: null,
      })],
    })

    expect(plan.lines).toEqual([{
      salesOrderItemId: LINE_1,
      itemId: null,
      restoredQuantity: '1.000',
      restoredBaseQuantity: null,
      newFulfilledQuantity: '0.000',
      newFulfilledBaseQuantity: null,
    }])
    expect(plan.stockRestore.size).toBe(0)
    expect(plan.reservationRestore.size).toBe(0)
  })

  it.each([
    {
      label: 'blank salesOrderId',
      input: { salesOrderId: '   ', orderLines: [orderLine()], saleLines: [saleLine()] },
      code: 'UOM_REFERENCE_INVALID' as const,
    },
    {
      label: 'duplicate order line identifiers (case variant)',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine({ id: LINE_1 }), orderLine({ id: LINE_1.toUpperCase() })],
        saleLines: [saleLine()],
      },
      code: 'UOM_REFERENCE_INVALID' as const,
    },
    {
      label: 'null salesOrderItemId (no fallback to itemId)',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine()],
        saleLines: [saleLine({ salesOrderItemId: null })],
      },
      code: 'UOM_ORIGINAL_LINE_REQUIRED' as const,
    },
    {
      label: 'blank salesOrderItemId',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine()],
        saleLines: [saleLine({ salesOrderItemId: '   ' })],
      },
      code: 'UOM_ORIGINAL_LINE_REQUIRED' as const,
    },
    {
      label: 'duplicate sale lines naming the same source line (case variant)',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine({ quantity: '2.000', baseQuantity: '48.000', fulfilledQuantity: '2.000', fulfilledBaseQuantity: '48.000' })],
        saleLines: [saleLine({ salesOrderItemId: LINE_1 }), saleLine({ salesOrderItemId: LINE_1.toUpperCase() })],
      },
      code: 'UOM_REFERENCE_INVALID' as const,
    },
    {
      label: 'unknown salesOrderItemId even with matching itemId',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine()],
        saleLines: [saleLine({ salesOrderItemId: UNKNOWN_LINE, itemId: ITEM_WD })],
      },
      code: 'UOM_REFERENCE_INVALID' as const,
    },
    {
      label: 'source order line belonging to a different sales order',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine({ salesOrderId: OTHER_ORDER_ID })],
        saleLines: [saleLine()],
      },
      code: 'UOM_REFERENCE_INVALID' as const,
    },
    {
      label: 'mismatched itemId on the linked order line',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine({ itemId: ITEM_WD })],
        saleLines: [saleLine({ itemId: ITEM_OTHER })],
      },
      code: 'UOM_ITEM_MISMATCH' as const,
    },
    {
      label: 'null sale itemId on a catalogue order line',
      input: {
        salesOrderId: ORDER_ID,
        orderLines: [orderLine({ itemId: ITEM_WD })],
        saleLines: [saleLine({ itemId: null })],
      },
      code: 'UOM_ITEM_MISMATCH' as const,
    },
  ])('US5 FR-047 AC-3 / FR-048 refuses wrong or ambiguous linkage: $label', ({ input, code }) => {
    expectCode(() => planSalesOrderInvoiceVoid({ orderStatus: 'partially_fulfilled', ...input }), code)
  })

  it.each([
    {
      label: 'commercial reversal exceeding fulfilledQuantity',
      orderLines: [orderLine({ quantity: '3.000', baseQuantity: '72.000', fulfilledQuantity: '1.000', fulfilledBaseQuantity: '24.000' })],
      saleLines: [saleLine({ quantity: '2.000', baseQuantity: '24.000' })],
      code: 'UOM_FULFILMENT_OVER_QUANTITY' as const,
    },
    {
      label: 'base reversal exceeding fulfilledBaseQuantity by 0.001',
      orderLines: [orderLine({ quantity: '3.000', baseQuantity: '72.000', fulfilledQuantity: '1.000', fulfilledBaseQuantity: '24.000' })],
      saleLines: [saleLine({ quantity: '1.000', baseQuantity: '24.001' })],
      code: 'UOM_FULFILMENT_OVER_QUANTITY' as const,
    },
    {
      label: 'stored fulfilledQuantity exceeding ordered quantity',
      orderLines: [orderLine({ quantity: '2.000', baseQuantity: '48.000', fulfilledQuantity: '2.001', fulfilledBaseQuantity: '48.000' })],
      saleLines: [saleLine({ quantity: '1.000', baseQuantity: '24.000' })],
      code: 'UOM_FULFILMENT_OVER_QUANTITY' as const,
    },
    {
      label: 'stored fulfilledBaseQuantity exceeding ordered baseQuantity',
      orderLines: [orderLine({ quantity: '2.000', baseQuantity: '48.000', fulfilledQuantity: '1.000', fulfilledBaseQuantity: '48.001' })],
      saleLines: [saleLine({ quantity: '1.000', baseQuantity: '24.000' })],
      code: 'UOM_FULFILMENT_OVER_QUANTITY' as const,
    },
    {
      label: 'grouped stockRestore overflowing numeric(12,3)',
      orderLines: [
        orderLine({
          id: LINE_1,
          quantity: '999999999.999',
          baseQuantity: '999999999.999',
          fulfilledQuantity: '999999999.999',
          fulfilledBaseQuantity: '999999999.999',
        }),
        orderLine({
          id: LINE_2,
          quantity: '0.001',
          baseQuantity: '0.001',
          fulfilledQuantity: '0.001',
          fulfilledBaseQuantity: '0.001',
        }),
      ],
      saleLines: [
        saleLine({ salesOrderItemId: LINE_1, quantity: '999999999.999', baseQuantity: '999999999.999' }),
        saleLine({ salesOrderItemId: LINE_2, quantity: '0.001', baseQuantity: '0.001' }),
      ],
      code: 'UOM_QTY_OVERFLOW' as const,
    },
  ])('US5 FR-047 AC-3 refuses excess or overflow: $label', ({ orderLines, saleLines, code }) => {
    expectCode(() => planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'partially_fulfilled',
      orderLines,
      saleLines,
    }), code)
  })

  it.each([
    { label: 'negative sale quantity', orderOverrides: {}, saleOverrides: { quantity: '-1.000' } },
    { label: 'negative sale baseQuantity', orderOverrides: {}, saleOverrides: { baseQuantity: '-24.000' } },
    { label: 'negative order quantity', orderOverrides: { quantity: '-2.000' }, saleOverrides: {} },
    { label: 'negative order baseQuantity', orderOverrides: { baseQuantity: '-48.000' }, saleOverrides: {} },
    { label: 'negative fulfilledQuantity', orderOverrides: { fulfilledQuantity: '-1.000' }, saleOverrides: {} },
    { label: 'negative fulfilledBaseQuantity', orderOverrides: { fulfilledBaseQuantity: '-24.000' }, saleOverrides: {} },
    { label: 'zero sale quantity', orderOverrides: {}, saleOverrides: { quantity: '0.000' } },
    { label: 'zero sale baseQuantity', orderOverrides: {}, saleOverrides: { baseQuantity: '0.000' } },
    { label: 'missing sale baseQuantity on catalogue line', orderOverrides: {}, saleOverrides: { baseQuantity: null } },
    { label: 'missing order baseQuantity on catalogue line', orderOverrides: { baseQuantity: null }, saleOverrides: {} },
    { label: 'missing order fulfilledBaseQuantity on catalogue line', orderOverrides: { fulfilledBaseQuantity: null }, saleOverrides: {} },
    { label: 'unrepresentable scale-4 baseQuantity', orderOverrides: {}, saleOverrides: { baseQuantity: '1.0005' } },
    { label: 'baseQuantity present on non-catalogue line', orderOverrides: { itemId: null, baseQuantity: null, fulfilledBaseQuantity: null }, saleOverrides: { itemId: null, baseQuantity: '1.000' } },
  ])('US5 FR-047 AC-3 refuses invalid stored snapshot values: $label', ({ orderOverrides, saleOverrides }) => {
    expectCode(() => planSalesOrderInvoiceVoid({
      salesOrderId: ORDER_ID,
      orderStatus: 'partially_fulfilled',
      orderLines: [orderLine(orderOverrides)],
      saleLines: [saleLine(saleOverrides)],
    }), 'UOM_SNAPSHOT_INVALID')
  })
})
