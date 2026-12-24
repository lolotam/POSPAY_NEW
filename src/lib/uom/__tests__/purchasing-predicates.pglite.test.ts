/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { ctx, purchasing, req, result, v1 } from '../test-support/purchasing'
import { GET as list, POST as create } from '@/app/api/purchases/route'
import { PUT as submit } from '@/app/api/purchases/[id]/route'
import { GET as receipts } from '@/app/api/purchase-receipts/route'
import { GET as receipt } from '@/app/api/purchase-receipts/[id]/route'
import { GET as orders } from '@/app/api/purchase-orders/route'

test('US2 FR-109 AC-1 bind tenant on each purchasing relation and refuse hidden parents', () =>
  purchasing(async ({ po, a, b, queries, login, doc, sql }) => {
    const o = await po()
    const { receiptId, receivedItems: [r] } = await result(o.accept())
    await result(receipt(req(), ctx(receiptId)))
    await result(receipts(req()))
    const items = [{ purchaseReceiptItemId: r.id, baseQuantity: '12' }]
    const { id } = await result(create(v1({ ...doc, purchaseOrderId: o.id, items }, randomUUID())))
    await result(submit(req({ status: 'pending' }), ctx(id)))
    await result(o.bill(items))
    await result(list(req()))
    await result(orders(req()))
    expect(queries.some(q => q.sql === 'set local role app_user')).toBe(true)
    for (const table of ['purchase_orders', 'purchase_order_items', 'purchase_receipts', 'purchase_receipt_items',
      'purchases', 'purchase_items', 'warehouse_stock', 'suppliers', 'warehouses']) {
      const mentions = new RegExp('(?:from|join|^update) ' + table + ' ')
      const hits = queries.filter(q => mentions.test(q.sql))
      expect(hits.length).toBeGreaterThan(0)
      for (const q of hits) {
        const prefix = q.sql.includes(' join ') ? table + '\\.' : '(?:' + table + '\\.)?'
        const predicate = new RegExp(prefix + 'tenant_id = \\$(\\d+)').exec(q.sql)
        expect([q.sql, predicate && q.args[Number(predicate[1]) - 1]]).toEqual([q.sql, a.tenantId])
      }
    }
    login(b)
    await result(receipt(req(), ctx(receiptId)), 404)
    await sql("update users set role='purchase_manager',access_mode='scoped' where tenant_id=$1 and id=$2", a.userId)
    login()
    await result(receipt(req(), ctx(receiptId)), 404)
    expect([403, 404]).toContain((await o.bill(items))!.status)
  }), 240000)
