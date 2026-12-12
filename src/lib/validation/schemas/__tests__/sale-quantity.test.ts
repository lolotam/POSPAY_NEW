/**
 * The quantity of a cart line of a sale (station 4.5, section 1.6).
 *
 * The quantity of a line is stored in a numeric(12,3) column and is carried as
 * integer thousandths from here to the exhaustion of the line. A quantity that
 * the column cannot store is refused here, before anything is written; a
 * quantity that it can store keeps the shape it always had, so the fingerprint
 * of a request that was valid before stays the same.
 */

import { createSaleSchema } from '../sales'

const ITEM_ID = 'b0000000-0000-4000-8000-000000000001'

function body(quantity: unknown) {
  return {
    cartItems: [
      {
        itemId: ITEM_ID,
        name: 'Service',
        quantity,
        unitPrice: '1.000',
        discount: '0',
      },
    ],
    subtotal: 1,
    discount: 0,
    tax: 0,
    total: 1,
  }
}

function quantityOf(parsed: ReturnType<typeof createSaleSchema.safeParse>): unknown {
  if (!parsed.success) return undefined
  return parsed.data.cartItems[0].quantity
}

describe('the quantity of a cart line', () => {
  it('refuses a non-zero fourth fractional digit', () => {
    expect(createSaleSchema.safeParse(body(0.0001)).success).toBe(false)
    expect(createSaleSchema.safeParse(body('0.0001')).success).toBe(false)
    expect(createSaleSchema.safeParse(body(1.0005)).success).toBe(false)
  })

  it('accepts the shapes a valid scale-three payload carries', () => {
    for (const quantity of [1, 0.1, '0.100', '0.1000', '2.500', 0.001]) {
      const parsed = createSaleSchema.safeParse(body(quantity))
      expect(parsed.success).toBe(true)
      expect(typeof quantityOf(parsed)).toBe('number')
      expect(quantityOf(parsed)).toBe(Number(quantity))
    }
  })

  it('refuses a quantity that is not a finite number', () => {
    expect(createSaleSchema.safeParse(body('abc')).success).toBe(false)
    expect(createSaleSchema.safeParse(body(null)).success).toBe(false)
    expect(createSaleSchema.safeParse(body(undefined)).success).toBe(false)
  })

  it('refuses a quantity outside the column', () => {
    expect(createSaleSchema.safeParse(body('1000000000.000')).success).toBe(false)
    expect(createSaleSchema.safeParse(body('999999999.999')).success).toBe(true)
  })

  it('keeps refusing a quantity of zero', () => {
    expect(createSaleSchema.safeParse(body(0)).success).toBe(false)
    expect(createSaleSchema.safeParse(body('0.000')).success).toBe(false)
  })

  it('keeps a negative quantity of a return line', () => {
    const parsed = createSaleSchema.safeParse({ ...body(-0.1), isReturn: true })
    expect(parsed.success).toBe(true)
    expect(quantityOf(parsed)).toBe(-0.1)
  })
})
