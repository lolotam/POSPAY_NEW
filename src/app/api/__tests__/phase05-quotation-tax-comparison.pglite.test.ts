/** @jest-environment node */

import { NextRequest } from 'next/server'
import { ctx, purchasing, req, result, v1 } from '@/lib/uom/test-support/purchasing'
import { GET as readQuotation } from '@/app/api/supplier-quotations/[id]/route'
import { GET as compare } from '@/app/api/supplier-quotations/compare/route'
import { POST as quote } from '@/app/api/supplier-quotations/route'

it('S026/S136 preserves each supplier’s stored tax and total when comparing equivalent piece and carton offers', () =>
  purchasing(async ({ a, line, sql, w }) => {
    const [other] = await sql("insert into suppliers(tenant_id,name) values ($1,'Phase 05 piece supplier') returning id")
    const carton = await result(quote(v1({ supplierId: a.supplierId, validUntil: '2000-01-15', items: [{
      ...line, quantity: '1', unitPrice: '6.000', tax: '0.600',
    }] })), 201)
    const pieces = await result(quote(v1({ supplierId: other.id, items: [{
      ...line, itemUnitId: w.baseMappingId, quantity: '24', unitPrice: '0.260', tax: '0.312',
    }] })), 201)
    const cartonRead = await result(readQuotation(req(), ctx(carton.id)))
    const pieceRead = await result(readQuotation(req(), ctx(pieces.id)))
    expect(cartonRead).toMatchObject({ supplierId: a.supplierId, validUntil: '2000-01-15', subtotal: '6.000', taxAmount: '0.600', total: '6.600' })
    expect(pieceRead).toMatchObject({ supplierId: other.id, subtotal: '6.240', taxAmount: '0.312', total: '6.552' })
    const compared = await result(compare(new NextRequest(`http://localhost/api/supplier-quotations/compare?ids=${carton.id},${pieces.id}`)))
    expect(compared.quotations).toHaveLength(2)
    expect(compared.comparison).toHaveLength(1)
    const [row] = compared.comparison
    expect(row).toMatchObject({ itemId: w.itemId, currency: 'KWD' })
    expect(row.offers).toHaveLength(2)
    for (const original of [cartonRead, pieceRead]) {
      const { id, supplierId, subtotal, taxAmount, total, validUntil } = original
      const [stored] = original.items
      expect(compared.quotations).toContainEqual(expect.objectContaining({ id, supplierId, subtotal, taxAmount, total, validUntil }))
      expect(row.offers).toContainEqual(expect.objectContaining({
        id: stored.id, quotationId: id, quantity: stored.quantity, baseQuantity: '24.000', itemUnitId: stored.itemUnitId,
        unitPrice: stored.unitPrice, tax: stored.tax, total: stored.total,
      }))
      expect(row.quotations[id]).toMatchObject({ quotationId: id, quantity: stored.quantity, unitPrice: stored.unitPrice, tax: stored.tax, total: stored.total })
    }
    expect(await sql('select current_stock from warehouse_stock where tenant_id=$1 and item_id=$2', w.itemId))
      .toEqual([{ current_stock: '0.000' }])
    expect(await sql('select id from stock_movements where tenant_id=$1')).toEqual([])
  }), 240_000)
