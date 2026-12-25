import { kitchenDocument, publicNumber } from '@/lib/print/documents'
import { capturePrintContext, createPrintFormatting } from '@/lib/print/print-context'
import { receiptDocument } from '@/lib/print/saved-receipt'
import { guestBoard, publicOrderNumber } from '../contracts'
import { projectPreparation, type Portion, type PreparationOrder } from '../projection'

const TENANT_A = '11111111-1111-4111-8111-11111111111a'
const TENANT_B = '22222222-2222-4222-8222-22222222222b'
const BRANCH_A = 'a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const BRANCH_B = 'b1a7f2b4-45ad-45d9-9513-897fc83256a4'
const INTERNAL_UUID = 'c2b8e3a1-7d45-4f6c-9e12-34567890abcd'
const ORDER_ID = 'd4f1a2b3-5678-49ab-8cde-0123456789ef'
const BATCH_ID = 'e5a2b3c4-6789-4abc-9def-1234567890f1'
const LINE_ID = 'f6b3c4d5-789a-4bcd-8ef0-2345678901f2'
const PORTION_ID = '07c4d5e6-89ab-4cde-9f01-3456789012f3'
const FIXED_TIME = new Date('2026-12-22T09:00:00Z')
const CURSOR = 'c'.repeat(40)
const SCOPE = { tenantId: TENANT_A, branchId: BRANCH_A, orderTypes: ['takeaway'] as const }

function makeOrder(
  orderNo: string | null,
  overrides: Partial<PreparationOrder> & { statusValue?: Portion['status'] } = {},
): PreparationOrder {
  const { statusValue = 'ready', id = ORDER_ID, ...rest } = overrides
  const lineId = `${id}-line`
  return {
    tenantId: TENANT_A,
    branchId: BRANCH_A,
    id,
    orderType: 'takeaway',
    orderNo,
    status: 'open',
    commercial: 'unbilled',
    underReview: false,
    items: [{ id: lineId, quantity: 1 }],
    kitchenOrders: [
      {
        id: `${id}-batch`,
        createdAt: FIXED_TIME,
        batchNo: 1,
        leftScreenAt: null,
        offlineHandoff: null,
        items: [
          {
            id: `${id}-portion`,
            restaurantOrderItemId: lineId,
            status: statusValue,
            submittedQuantity: 1,
            legacyBaselineQuantity: null,
            voidedQuantity: 0,
          },
        ],
      },
    ],
    ...rest,
  }
}

function projectSummary(orders: readonly PreparationOrder[], scope: typeof SCOPE | {
  tenantId: string
  branchId: string
  orderTypes: readonly PreparationOrder['orderType'][]
} = SCOPE) {
  return projectPreparation(scope, orders).map(({ orderId, orderNo, state }) => ({ orderId, orderNo, state }))
}

function buildReceipt(orderNo: string, locale: 'ar' | 'en', copy: boolean) {
  const context = capturePrintContext({ locale, currency: 'KWD', referenceTime: FIXED_TIME })
  return receiptDocument(
    {
      branchId: BRANCH_A,
      invoiceNo: 'INV-000008',
      createdAt: FIXED_TIME.toISOString(),
      restaurantOrderNo: orderNo,
      restaurantOrderType: 'takeaway',
      subtotal: '3.750',
      taxAmount: '0.000',
      discountAmount: '0.000',
      total: '3.750',
      items: [
        {
          id: LINE_ID,
          itemName: 'Tea',
          quantity: '1',
          unitPrice: '3.750',
          discount: '0.000',
          total: '3.750',
        },
      ],
    },
    {
      locale,
      copy,
      fallbackCurrency: 'KWD',
      t: (key) => key,
      formatting: createPrintFormatting(context),
    },
    new Map<string, string>(),
  )
}

function buildKitchenTicket(orderNo: string, locale: 'ar' | 'en', status: 'preparing' | 'ready') {
  const context = capturePrintContext({ locale, currency: 'KWD', referenceTime: FIXED_TIME })
  return kitchenDocument(
    {
      id: BATCH_ID,
      batchNo: 1,
      orderNo,
      orderType: 'takeaway',
      createdAt: FIXED_TIME.toISOString(),
      status,
      printItems: [
        {
          id: PORTION_ID,
          itemName: 'Tea',
          remainingQuantity: 1,
          voidedQuantity: 0,
        },
      ],
      withdrawals: [],
    },
    context,
    (key) => key,
  )
}

describe('accepted RO public order numbers and boundaries', () => {
  const acceptedNumbers = [
    ['6-digit all zeros (regex accepts; counter starts at 1)', 'RO-000000'],
    ['6-digit first counter value', 'RO-000001'],
    ['6-digit canonical example', 'RO-000042'],
    ['6-digit maximum padded value', 'RO-999999'],
    ['7-digit with extra leading zero', 'RO-0000042'],
    ['7-digit counter rollover past padding', 'RO-1000000'],
    ['17-digit value above Number.MAX_SAFE_INTEGER', 'RO-9007199254740993'],
    ['19-digit max signed PostgreSQL bigint', 'RO-9223372036854775807'],
    ['46-digit suffix (length 49)', `RO-${'1'.repeat(46)}`],
    ['47-digit max suffix with nines (length 50)', `RO-${'9'.repeat(47)}`],
    ['47-digit suffix with 46 leading zeros (length 50)', `RO-${'0'.repeat(46)}1`],
  ] as const

  test.each(acceptedNumbers)('accepts %s verbatim in preparing and ready states', (_label, orderNo) => {
    expect(publicOrderNumber.safeParse(orderNo)).toEqual({ success: true, data: orderNo })
    expect(publicNumber(orderNo)).toBe(orderNo)

    for (const statusValue of ['preparing', 'ready'] as const) {
      expect(projectSummary([makeOrder(orderNo, { statusValue })])).toEqual([
        { orderId: ORDER_ID, orderNo, state: statusValue },
      ])
    }

    expect(
      guestBoard.safeParse({ preparing: [orderNo], ready: [], announcements: [], cursor: CURSOR }).success,
    ).toBe(true)
    expect(
      guestBoard.safeParse({ preparing: [], ready: [orderNo], announcements: [orderNo], cursor: CURSOR }).success,
    ).toBe(true)
  })

  it('keeps distinct leading-zero widths and unsafe-integer suffixes separate without numeric conversion', () => {
    const leadingZeroVariants = ['RO-000042', 'RO-0000042', 'RO-00000042']
    const longSiblings = ['RO-9007199254740992', 'RO-9007199254740993']
    const allNumbers = [...leadingZeroVariants, ...longSiblings]

    // Both 16-digit+ suffixes collapse to the same JS Number value if coerced.
    expect(Number('9007199254740992')).toBe(Number('9007199254740993'))

    const orders = allNumbers.map((orderNo, index) =>
      makeOrder(orderNo, { id: `order-${index}`, statusValue: index % 2 === 0 ? 'preparing' : 'ready' }),
    )

    expect(projectSummary(orders)).toEqual(
      allNumbers.map((orderNo, index) => ({
        orderId: `order-${index}`,
        orderNo,
        state: index % 2 === 0 ? 'preparing' : 'ready',
      })),
    )

    const preparing = allNumbers.filter((_, index) => index % 2 === 0)
    const ready = allNumbers.filter((_, index) => index % 2 === 1)

    expect(
      guestBoard.safeParse({
        preparing,
        ready,
        announcements: [longSiblings[0]],
        cursor: CURSOR,
      }).success,
    ).toBe(true)
    expect(
      guestBoard.safeParse({
        preparing,
        ready,
        announcements: [longSiblings[1]],
        cursor: CURSOR,
      }).success,
    ).toBe(false)
  })

  test.each([
    ['5-digit all zeros', 'RO-00000'],
    ['5-digit padded value', 'RO-00042'],
    ['5-digit upper bound below minimum', 'RO-99999'],
    ['48-digit suffix (length 51 exceeds varchar(50))', `RO-${'1'.repeat(48)}`],
    ['50-digit suffix', `RO-${'9'.repeat(50)}`],
  ] as const)('rejects out-of-range boundary %s', (_label, orderNo) => {
    expect(publicOrderNumber.safeParse(orderNo).success).toBe(false)
    expect(projectSummary([makeOrder(orderNo, { statusValue: 'preparing' })])).toEqual([])
    expect(projectSummary([makeOrder(orderNo, { statusValue: 'ready' })])).toEqual([])
    expect(
      guestBoard.safeParse({ preparing: [], ready: [orderNo], announcements: [], cursor: CURSOR }).success,
    ).toBe(false)
  })
})

describe('malformed values, unsafe text and internal identifiers', () => {
  const rejectedOrderNumbers: ReadonlyArray<readonly [string, string | null]> = [
    ['empty string', ''],
    ['null', null],
    ['prefix only', 'RO-'],
    ['single digit', 'RO-1'],
    ['lowercase prefix', 'ro-000042'],
    ['mixed-case prefix', 'Ro-000042'],
    ['underscore separator', 'RO_000042'],
    ['space separator', 'RO 000042'],
    ['missing prefix', '000042'],
    ['invoice prefix', 'INV-000042'],
    ['return prefix', 'RTN-000042'],
    ['vehicle sale prefix', 'VS-000042'],
    ['work order prefix', 'WO-000042'],
    ['held sale prefix', 'HOLD-0042'],
    ['legacy ORD prefix', 'ORD-32'],
    ['Arabic-Indic digits', 'RO-٠٠٠٠٤٢'],
    ['Extended Arabic-Indic (Persian) digits', 'RO-۰۰۰۰۴۲'],
    ['fullwidth digits', 'RO-００００４２'],
    ['leading space', ' RO-000042'],
    ['trailing space', 'RO-000042 '],
    ['trailing newline', 'RO-000042\n'],
    ['trailing CRLF', 'RO-000042\r\n'],
    ['trailing tab', 'RO-000042\t'],
    ['null byte', 'RO-000042\0'],
    ['leading bidi override', '\u202eRO-000042'],
    ['trailing RTL mark', 'RO-000042\u200f'],
    ['trailing bidi pop', 'RO-000042\u202c'],
    ['plus sign', 'RO-+00042'],
    ['minus sign', 'RO--00042'],
    ['decimal suffix', 'RO-00042.0'],
    ['scientific notation', 'RO-1e0005'],
    ['hex/letter suffix', 'RO-00004a'],
    ['extra hyphen segment', 'RO-000042-1'],
    ['script tag', '<script>alert(1)</script>'],
    ['HTML wrapper', '<b>RO-000042</b>'],
    ['HTML injection suffix', 'RO-000042<img src=x>'],
    ['SQL-like suffix', "RO-000042';--"],
    ['lowercase UUID', INTERNAL_UUID],
    ['uppercase UUID', INTERNAL_UUID.toUpperCase()],
    ['RO-prefixed UUID', `RO-${INTERNAL_UUID}`],
    ['RO number with embedded UUID', `RO-000042-${INTERNAL_UUID}`],
    ['8-char offline shortRef', INTERNAL_UUID.slice(0, 8)],
  ]

  test.each(rejectedOrderNumbers)('withholds %s', (_label, orderNo) => {
    expect(publicOrderNumber.safeParse(orderNo).success).toBe(false)
    expect(projectSummary([makeOrder(orderNo, { statusValue: 'preparing' })])).toEqual([])
    expect(projectSummary([makeOrder(orderNo, { statusValue: 'ready' })])).toEqual([])

    if (orderNo !== null) {
      expect(
        guestBoard.safeParse({ preparing: [], ready: [orderNo], announcements: [], cursor: CURSOR }).success,
      ).toBe(false)
    }
  })

  test.each([undefined, 42, 100042, {}, []])('rejects non-string runtime input %p', (value) => {
    expect(publicOrderNumber.safeParse(value).success).toBe(false)
  })

  it('withholds invalid sibling entries without hiding valid accepted numbers', () => {
    const result = projectSummary([
      makeOrder(INTERNAL_UUID, { id: 'bad-uuid' }),
      makeOrder('<b>RO-000042</b>', { id: 'bad-html' }),
      makeOrder('RO-000042', { id: 'valid-order', statusValue: 'ready' }),
    ])

    expect(result).toEqual([{ orderId: 'valid-order', orderNo: 'RO-000042', state: 'ready' }])
  })
})

describe('duplicate suppression and scope isolation', () => {
  it('withholds two or three eligible orders sharing the same public number in one branch', () => {
    const first = makeOrder('RO-000042', { id: 'order-1', statusValue: 'preparing' })
    const second = makeOrder('RO-000042', { id: 'order-2', statusValue: 'ready' })
    const third = makeOrder('RO-000042', { id: 'order-3', statusValue: 'ready' })
    const unaffected = makeOrder('RO-000043', { id: 'order-4', statusValue: 'ready' })

    expect(projectSummary([first, second, unaffected])).toEqual([
      { orderId: 'order-4', orderNo: 'RO-000043', state: 'ready' },
    ])
    expect(projectSummary([first, second, third, unaffected])).toEqual([
      { orderId: 'order-4', orderNo: 'RO-000043', state: 'ready' },
    ])
  })

  it('withholds duplicate public numbers across different selected order types in the same branch', () => {
    const multiTypeScope = {
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      orderTypes: ['takeaway', 'delivery'] as const,
    }
    const takeaway = makeOrder('RO-000042', { id: 'order-takeaway', orderType: 'takeaway' })
    const delivery = makeOrder('RO-000042', { id: 'order-delivery', orderType: 'delivery' })

    expect(projectSummary([takeaway, delivery], multiTypeScope)).toEqual([])
  })

  it('withholds duplicate order IDs within scope even when the second copy differs or is ineligible', () => {
    const primary = makeOrder('RO-000042', { id: ORDER_ID, statusValue: 'ready' })
    const differentNumber = makeOrder('RO-000099', { id: ORDER_ID, statusValue: 'ready' })
    const cancelledDuplicate = makeOrder('RO-000042', { id: ORDER_ID, status: 'cancelled' })

    expect(projectSummary([primary, differentNumber])).toEqual([])
    expect(projectSummary([primary, cancelledDuplicate])).toEqual([])
  })

  it('does not let out-of-scope tenant, branch or order-type collisions withhold an eligible order', () => {
    const eligible = makeOrder('RO-000042', { id: ORDER_ID, statusValue: 'ready' })
    const otherTenant = makeOrder('RO-000042', { id: ORDER_ID, tenantId: TENANT_B })
    const otherBranch = makeOrder('RO-000042', { id: ORDER_ID, branchId: BRANCH_B })
    const excludedType = makeOrder('RO-000042', { id: ORDER_ID, orderType: 'delivery' })

    expect(projectSummary([eligible, otherTenant, otherBranch, excludedType])).toEqual([
      { orderId: ORDER_ID, orderNo: 'RO-000042', state: 'ready' },
    ])
  })

  it('allows a unique visible order alongside same-scope ineligible namesakes and withholds two eligible ones', () => {
    const active = makeOrder('RO-000042', { id: 'order-active', statusValue: 'ready' })
    const cancelled = makeOrder('RO-000042', { id: 'order-cancelled', status: 'cancelled' })
    const draft = makeOrder('RO-000042', { id: 'order-draft', kitchenOrders: [] })
    const blocked = makeOrder('RO-000042', { id: 'order-blocked', commercial: 'blocked' })
    const underReview = makeOrder('RO-000042', { id: 'order-review', underReview: true })
    const secondEligible = makeOrder('RO-000042', { id: 'order-second-eligible', statusValue: 'preparing' })

    expect(projectSummary([active, cancelled, draft, blocked, underReview])).toEqual([
      { orderId: 'order-active', orderNo: 'RO-000042', state: 'ready' },
    ])
    expect(projectSummary([cancelled, draft, blocked, underReview, active])).toEqual([
      { orderId: 'order-active', orderNo: 'RO-000042', state: 'ready' },
    ])
    expect(projectSummary([active, secondEligible, cancelled, draft])).toEqual([])
  })

  it('rejects duplicate or overlapping accepted numbers in guestBoard snapshots', () => {
    expect(
      guestBoard.safeParse({
        preparing: ['RO-000042', 'RO-000042'],
        ready: [],
        announcements: [],
        cursor: CURSOR,
      }).success,
    ).toBe(false)
    expect(
      guestBoard.safeParse({
        preparing: ['RO-000042'],
        ready: ['RO-000042'],
        announcements: [],
        cursor: CURSOR,
      }).success,
    ).toBe(false)
    expect(
      guestBoard.safeParse({
        preparing: [],
        ready: ['RO-000042'],
        announcements: ['RO-000043'],
        cursor: CURSOR,
      }).success,
    ).toBe(false)
  })
})

describe('receipt and kitchen identity alignment with existing formatting', () => {
  const sharedNumbers = [
    'RO-000042',
    'RO-0000042',
    'RO-9223372036854775807',
    `RO-${'0'.repeat(46)}1`,
    `RO-${'9'.repeat(47)}`,
  ]

  test.each(sharedNumbers)('preserves %s identically across display, receipt, reprint and kitchen outputs in ar and en', (orderNo) => {
    expect(publicOrderNumber.safeParse(orderNo)).toEqual({ success: true, data: orderNo })
    expect(publicNumber(orderNo)).toBe(orderNo)
    expect(projectSummary([makeOrder(orderNo, { statusValue: 'ready' })])).toEqual([
      { orderId: ORDER_ID, orderNo, state: 'ready' },
    ])

    for (const locale of ['ar', 'en'] as const) {
      const initialReceipt = buildReceipt(orderNo, locale, false)
      const reprintedReceipt = buildReceipt(orderNo, locale, true)
      const kitchenHtml = buildKitchenTicket(orderNo, locale, 'ready')

      expect(initialReceipt.html).toContain(`dir="${locale === 'ar' ? 'rtl' : 'ltr'}"`)
      expect(initialReceipt.html).not.toContain('printCopy.mark')
      expect(reprintedReceipt.html).toContain('<strong>printCopy.mark</strong>')

      // Current saved-receipt.ts wraps service.order in <bdi> without dir="ltr";
      // kitchenDocument uses <bdi dir="ltr">. Flagged to PM for AC-063 alignment.
      expect(initialReceipt.html).toContain(`<div>service.order <bdi>${orderNo}</bdi></div>`)
      expect(reprintedReceipt.html).toContain(`<div>service.order <bdi>${orderNo}</bdi></div>`)
      expect(initialReceipt.html).not.toContain(`<div>service.order <bdi>INV-000008</bdi></div>`)
      expect(kitchenHtml).toContain(`<div>orderNumber <bdi dir="ltr">${orderNo}</bdi></div>`)

      for (const internalId of [INTERNAL_UUID, ORDER_ID, BATCH_ID, LINE_ID, PORTION_ID]) {
        expect(initialReceipt.html + initialReceipt.title).not.toContain(internalId)
        expect(reprintedReceipt.html + reprintedReceipt.title).not.toContain(internalId)
        expect(kitchenHtml).not.toContain(internalId)
      }
    }
  })

  it('omits UUID restaurant order numbers from receipt, kitchen and display without substituting invoiceNo', () => {
    expect(publicNumber(INTERNAL_UUID)).toBe('')
    expect(publicNumber(INTERNAL_UUID.toUpperCase())).toBe('')
    expect(publicNumber(`RO-${INTERNAL_UUID}`)).toBe('')
    expect(publicNumber(`RO-000042-${INTERNAL_UUID}`)).toBe('')
    expect(publicOrderNumber.safeParse(INTERNAL_UUID).success).toBe(false)
    expect(projectSummary([makeOrder(INTERNAL_UUID)])).toEqual([])

    const receipt = buildReceipt(INTERNAL_UUID, 'ar', true)
    const kitchenHtml = buildKitchenTicket(INTERNAL_UUID, 'ar', 'ready')

    expect(receipt.html).not.toContain('service.order')
    expect(receipt.html).not.toContain(INTERNAL_UUID)
    expect(receipt.html).toContain('INV-000008')
    expect(kitchenHtml).not.toContain('orderNumber ')
    expect(kitchenHtml).not.toContain(INTERNAL_UUID)
  })

  // Documents the intentional difference between the legacy UUID-blocklist
  // helper publicNumber() and the strict customer-display allow-list.
  test.each([
    'RO-1',
    'RO-00042',
    'ORD-32',
    'ro-000042',
    'RO-٠٠٠٠٤٢',
    'RO-000042\n',
    '<b>RO-000042</b>',
    `RO-${'9'.repeat(48)}`,
  ])('documents that publicNumber passes non-UUID %p that publicOrderNumber and projectPreparation withhold', (value) => {
    expect(publicNumber(value)).toBe(value)
    expect(publicOrderNumber.safeParse(value).success).toBe(false)
    expect(projectSummary([makeOrder(value)])).toEqual([])
  })
})
