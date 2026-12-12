/**
 * The request the screen of the invoice of a sale really sends.
 *
 * The screen test asserts that the body it captured is this body, and the
 * route test drives this body into POST /api/sales: the total the screen shows
 * is the total the route accepts (station 2.7d, review round 1, P1-1).
 *
 * The ids belong to the fixture of both suites, so the line of the screen and
 * the line of the route are the same line.
 */

/** The rows of the fixture: the company, its branch, its register and its line. */
export const SCREEN_SALE_IDS = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  accountId: '22222222-2222-4222-8222-222222222222',
  userId: '33333333-3333-4333-8333-333333333333',
  activityId: '44444444-4444-4444-8444-444444444444',
  branchId: '55555555-5555-4555-8555-555555555555',
  warehouseId: '66666666-6666-4666-8666-666666666666',
  customerId: '77777777-7777-4777-8777-777777777777',
  itemId: '88888888-8888-4888-8888-888888888888',
  posProfileId: '99999999-9999-4999-8999-999999999999',
  shiftId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  taxTemplateId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  taxComponentId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
} as const

/**
 * The body of the invoice of a sale with a value added tax of 5% that is not
 * in the price: a line of 1.000 KWD is 1.050 KWD for the route.
 *
 * The line carries its own tax with its breakdown (review round 2, P1-2): the
 * route stores the tax of every line, so a partial return of a line carries
 * the tax of that line.
 */
export const SCREEN_VAT_SALE_BODY = {
  customerId: SCREEN_SALE_IDS.customerId,
  customerName: 'John Doe',
  warehouseId: SCREEN_SALE_IDS.warehouseId,
  costCenterId: null,
  cartItems: [
    {
      itemId: SCREEN_SALE_IDS.itemId,
      name: 'Widget',
      quantity: 1,
      unitPrice: 1,
      discount: 0,
      taxAmount: '0.050',
      taxRate: 5,
      taxTemplateId: SCREEN_SALE_IDS.taxTemplateId,
      taxBreakdown: [
        {
          // The breakdown of a line names its component: the stable id of the
          // component of the template.
          taxComponentId: SCREEN_SALE_IDS.taxComponentId,
          taxName: 'VAT',
          rate: 5,
          amount: 0.05,
          accountId: null,
          includedInPrice: false,
        },
      ],
    },
  ],
  subtotal: '1.000',
  discount: '0.000',
  tax: '0.050',
  taxBreakdown: [
    {
      // The breakdown of the document names no component: the aggregate of the
      // lines is a summary of the document (see the aggregate of the tax
      // template module).
      taxName: 'VAT',
      rate: 5,
      amount: 0.05,
      accountId: null,
      includedInPrice: false,
    },
  ],
  // The screen could read the tax templates of the company, so it priced the
  // invoice itself (review round 2, P1-1).
  taxComputedOnServer: false,
  total: '1.050',
  amountPaid: 0,
  paymentMethod: 'cash',
  notes: null,
} as const

/**
 * The body the screen sends when it could not read the tax templates of the
 * company (review round 2, P1-1).
 *
 * A cashier has no `viewAccounting`, so the accounting module refuses the
 * read of the templates. The screen then asks the server to price the
 * invoice: it sends no tax and no total of its own, and the server computes
 * the tax of the document and of every line of it.
 */
export const SCREEN_SERVER_PRICED_SALE_BODY = {
  customerId: SCREEN_SALE_IDS.customerId,
  customerName: 'John Doe',
  warehouseId: SCREEN_SALE_IDS.warehouseId,
  costCenterId: null,
  cartItems: [
    {
      itemId: SCREEN_SALE_IDS.itemId,
      name: 'Widget',
      quantity: 1,
      unitPrice: 1,
      discount: 0,
      // No tax of the line: the server prices the line and stores its tax
      // with it.
      taxAmount: undefined,
      taxRate: undefined,
      taxTemplateId: undefined,
      taxBreakdown: undefined,
    },
  ],
  subtotal: '1.000',
  discount: '0.000',
  tax: '0.000',
  taxBreakdown: undefined,
  taxComputedOnServer: true,
  total: 0,
  amountPaid: 0,
  paymentMethod: 'cash',
  notes: null,
} as const
