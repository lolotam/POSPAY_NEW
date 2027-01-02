/** @jest-environment node */

import { NextRequest } from 'next/server'
import { registerPermissionOverrides, resetPermissionOverrides } from '@/lib/auth/roles'
import { ctx, purchasing, req, result, v1 } from '@/lib/uom/test-support/purchasing'
import { GET as list, POST as create } from '@/app/api/suppliers/route'
import { GET as read, PUT as update } from '@/app/api/suppliers/[id]/route'
import { GET as balance } from '@/app/api/suppliers/[id]/balance-history/route'
import { GET as costs } from '@/app/api/suppliers/[id]/item-costs/route'
import { POST as createOrder } from '@/app/api/purchase-orders/route'

const get = () => new NextRequest('http://localhost/api/suppliers')
const put = (body: object) => new NextRequest('http://localhost/api/suppliers', {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

it('S117/S024 enforces purchasing role and tenant boundaries on supplier routes and order creation', () =>
  purchasing(async ({ a, b, w, doc, line, login, sql, pg }) => {
    const name = 'Synthetic access supplier'
    login(b)
    const foreign = await result(create(req({ name, email: 'foreign@example.test' })))
    login(a)
    const own = await result(create(req({ name, email: 'own@example.test' })))
    expect(own.id).not.toBe(foreign.id)
    expect((await read(get(), ctx(own.id))).status).toBe(200)
    expect((await read(get(), ctx(foreign.id))).status).toBe(404)
    expect((await balance(get(), ctx(foreign.id)))?.status).toBe(404)
    expect((await update(put({ name: 'Unauthorized mutation' }), ctx(foreign.id))).status).toBe(404)
    const foreignOrder = await createOrder(v1({ ...doc, supplierId: foreign.id, items: [{ ...line, itemUnitId: w.baseMappingId }] }))
    expect({ status: foreignOrder?.status, body: await foreignOrder?.json() }).toMatchObject({ status: 400, body: { code: 'UOM_REFERENCE_INVALID' } })
    expect(await sql('select id from purchase_orders where tenant_id=$1')).toEqual([])
    const unchanged = await pg.query('select name, email from suppliers where tenant_id=$1 and id=$2', [b.tenantId, foreign.id])
    expect(unchanged.rows).toEqual([{ name, email: 'foreign@example.test' }])

    login(a, 'cashier')
    for (const answer of [
      list(get()), create(req({ name: 'Denied supplier' })), read(get(), ctx(own.id)),
      update(put({ name: 'Denied change' }), ctx(own.id)), balance(get(), ctx(own.id)), costs(get(), ctx(own.id)),
    ]) {
      expect((await answer)?.status).toBe(403)
    }
    const ownState = await pg.query('select name, email from suppliers where tenant_id=$1 and id=$2', [a.tenantId, own.id])
    expect(ownState.rows).toEqual([{ name, email: 'own@example.test' }])
  }), 240_000)

it('S117 omits the supplier count for a cashier while keeping permitted metrics available', () =>
  purchasing(async ({ a, login }) => {
    const { GET } = await import('@/app/api/workspace/number-card/route')
    const metrics = () => GET(new NextRequest('http://localhost/api/workspace/number-card?keys=total_suppliers,total_items'))
    login(a)
    const owner = await metrics()
    expect(owner.status).toBe(200)
    expect(await owner.json()).toHaveProperty('total_suppliers')
    login(a, 'cashier')
    const cashier = await metrics()
    expect(cashier.status).toBe(200)
    const body = await cashier.json()
    expect(body).toHaveProperty('total_items')
    expect(body).not.toHaveProperty('total_suppliers')
  }), 240_000)


it('S117 rechecks the effective purchasing grant and fails closed when overrides are unavailable', () =>
  purchasing(async ({ a, login }) => {
    const { GET } = await import('@/app/api/workspace/number-card/route')
    const metrics = () => GET(new NextRequest('http://localhost/api/workspace/number-card?keys=total_suppliers,total_items'))
    let grant = true
    let unavailable = false
    registerPermissionOverrides({
      getPermissionOverride: (tenantId, role, permission) =>
        tenantId === a.tenantId && role === 'cashier' && permission === 'managePurchases' ? grant : undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
      arePermissionOverridesUnknown: (tenantId) => tenantId === a.tenantId && unavailable,
    })
    try {
      login(a, 'cashier')
      expect(await (await metrics()).json()).toHaveProperty('total_suppliers')
      grant = false
      expect(await (await metrics()).json()).not.toHaveProperty('total_suppliers')
      grant = true
      unavailable = true
      const body = await (await metrics()).json()
      expect(body).not.toHaveProperty('total_suppliers')
      expect(body).toHaveProperty('total_items')
    } finally {
      resetPermissionOverrides()
    }
  }), 240_000)

it('S117 protects purchase-order workspace summaries with purchasing permission', () =>
  purchasing(async ({ a, login }) => {
    const { GET: numberCard } = await import('@/app/api/workspace/number-card/route')
    const { GET: quickList } = await import('@/app/api/workspace/quick-list/route')
    const { GET: chart } = await import('@/app/api/workspace/chart-data/route')
    const number = () => numberCard(new NextRequest('http://localhost/api/workspace/number-card?keys=pending_purchase_orders,total_items'))
    const list = () => quickList(new NextRequest('http://localhost/api/workspace/quick-list?key=recent_purchase_orders'))
    const graph = () => chart(new NextRequest('http://localhost/api/workspace/chart-data?key=purchase_orders_by_status'))
    login(a)
    expect(await (await number()).json()).toHaveProperty('pending_purchase_orders')
    expect((await list()).status).toBe(200)
    expect((await graph()).status).toBe(200)
    login(a, 'cashier')
    const body = await (await number()).json()
    expect(body).toHaveProperty('total_items')
    expect({ countVisible: 'pending_purchase_orders' in body, listStatus: (await list()).status, chartStatus: (await graph()).status })
      .toEqual({ countVisible: false, listStatus: 403, chartStatus: 403 })
  }), 240_000)

it('S117 applies grant, revocation and unavailable overrides to purchase-order summaries', () =>
  purchasing(async ({ a, login }) => {
    const { GET: quickList } = await import('@/app/api/workspace/quick-list/route')
    const { GET: chart } = await import('@/app/api/workspace/chart-data/route')
    const statuses = async () => [
      (await quickList(new NextRequest('http://localhost/api/workspace/quick-list?key=recent_purchase_orders'))).status,
      (await chart(new NextRequest('http://localhost/api/workspace/chart-data?key=purchase_orders_by_status'))).status,
    ]
    let grant = true
    let unavailable = false
    registerPermissionOverrides({
      getPermissionOverride: (tenantId, role, permission) =>
        tenantId === a.tenantId && role === 'cashier' && permission === 'managePurchases' ? grant : undefined,
      getCustomRolePermission: () => undefined,
      getCustomRoleBaseRole: () => undefined,
      arePermissionOverridesUnknown: (tenantId) => tenantId === a.tenantId && unavailable,
    })
    try {
      login(a, 'cashier')
      expect(await statuses()).toEqual([200, 200])
      grant = false
      expect(await statuses()).toEqual([403, 403])
      grant = true
      unavailable = true
      expect(await statuses()).toEqual([503, 503])
    } finally {
      resetPermissionOverrides()
    }
  }), 240_000)

it('S024 isolates foreign supplier options, performance and populated item costs', () =>
  purchasing(async ({ a, b, w, foreign, pg, login }) => {
    const { GET: options } = await import('@/app/api/suppliers/options/route')
    const { GET: performance } = await import('@/app/api/suppliers/[id]/performance/route')
    await pg.query(`INSERT INTO item_supplier_costs
      (tenant_id, item_id, supplier_id, last_cost_price, supplier_part_number)
      VALUES ($1, $2, $3, '7.000', 'OWN-SYNTHETIC'), ($4, $5, $6, '99.000', 'FOREIGN-SYNTHETIC')`,
    [a.tenantId, w.itemId, a.supplierId, b.tenantId, foreign.itemId, b.supplierId])
    const picker = (id: string) => options(new NextRequest(`http://localhost/api/suppliers/options?id=${id}`))
    login(a)
    expect(await (await picker(a.supplierId)).json()).toEqual([{ id: a.supplierId, name: 'Supplier' }])
    expect(await (await picker(b.supplierId)).json()).toEqual([])
    const ownCosts = await costs(get(), ctx(a.supplierId))
    expect(ownCosts.status).toBe(200)
    expect(await ownCosts.json()).toMatchObject({ data: [{ supplierPartNumber: 'OWN-SYNTHETIC' }], pagination: { total: 1 } })
    const foreignCosts = await costs(get(), ctx(b.supplierId))
    expect(foreignCosts.status).toBe(200)
    expect(await foreignCosts.json()).toMatchObject({ data: [], pagination: { total: 0 } })
    expect((await performance(get(), ctx(a.supplierId)))?.status).toBe(200)
    expect((await performance(get(), ctx(b.supplierId)))?.status).toBe(404)
    login(a, 'cashier')
    expect((await picker(a.supplierId)).status).toBe(403)
    expect((await performance(get(), ctx(a.supplierId)))?.status).toBe(403)
  }), 240_000)

it('S024 treats percent and underscore as literal characters in supplier names', () =>
  purchasing(async ({ a, login }) => {
    login(a)
    const first = await create(req({ name: 'Supplier%' }))
    expect(first?.status).toBe(200)
    const second = await create(req({ name: 'Supplie_' }))
    expect(second?.status).toBe(200)
    expect((await create(req({ name: 'supplier%' })))?.status).toBe(400)
    expect((await create(req({ name: 'Supplier\\' })))?.status).toBe(200)
    expect((await create(req({ name: 'sUPPLIER\\' })))?.status).toBe(400)
    const third = await result(create(req({ name: 'Temporary synthetic supplier' })))
    expect((await update(put({ name: 'Supplier_' }), ctx(third.id)))?.status).toBe(200)
    expect((await update(put({ name: 'SUPPLIER%' }), ctx(third.id)))?.status).toBe(400)
  }), 240_000)

it('S024 rejects a supplier rename that differs from an existing name only by case', () =>
  purchasing(async ({ a, login, pg }) => {
    login(a)
    const other = await result(create(req({ name: 'Another synthetic supplier' })))
    const response = await update(put({ name: 'sUPPLIER' }), ctx(other.id))
    expect(response?.status).toBe(400)
    const stored = await pg.query('select name from suppliers where tenant_id=$1 and id=$2', [a.tenantId, other.id])
    expect(stored.rows).toEqual([{ name: 'Another synthetic supplier' }])
  }), 240_000)

it('S024 rejects deleting another tenant supplier and a denied role cannot delete its own supplier', () =>
  purchasing(async ({ a, b, pg, login }) => {
    const { DELETE } = await import('@/app/api/suppliers/[id]/route')
    login(b)
    const foreign = await result(create(req({ name: 'Foreign delete isolation' })))
    login(a)
    const own = await result(create(req({ name: 'Own delete isolation' })))
    expect((await DELETE(get(), ctx(foreign.id)))?.status).toBe(404)
    login(a, 'cashier')
    expect((await DELETE(get(), ctx(own.id)))?.status).toBe(403)
    expect((await pg.query('select name from suppliers where tenant_id=$1 and id=$2', [b.tenantId, foreign.id])).rows)
      .toEqual([{ name: 'Foreign delete isolation' }])
    expect((await pg.query('select name from suppliers where tenant_id=$1 and id=$2', [a.tenantId, own.id])).rows)
      .toEqual([{ name: 'Own delete isolation' }])
    login(a)
    expect((await DELETE(get(), ctx(own.id)))?.status).toBe(200)
    expect((await pg.query('select id from suppliers where tenant_id=$1 and id=$2', [a.tenantId, own.id])).rows).toEqual([])
  }), 240_000)

it('S024 refuses a foreign supplier in a direct purchase without changing invoice, stock, balance or ledger', () =>
  purchasing(async ({ a, b, doc, line, pg, login }) => {
    const { POST: purchase } = await import('@/app/api/purchases/route')
    const { PUT: submit } = await import('@/app/api/purchases/[id]/route')
    const state = async () => (await pg.query(`SELECT
      (SELECT count(*) FROM purchases WHERE tenant_id IN ($1,$2)) AS invoices,
      (SELECT count(*) FROM purchase_items WHERE tenant_id IN ($1,$2)) AS invoice_items,
      (SELECT count(*) FROM stock_movements WHERE tenant_id IN ($1,$2)) AS stock_movements,
      (SELECT count(*) FROM gl_entries WHERE tenant_id IN ($1,$2)) AS ledger_entries,
      (SELECT json_agg(row_to_json(s) ORDER BY s.id) FROM
        (SELECT id, balance FROM suppliers WHERE tenant_id IN ($1,$2)) s) AS supplier_balances,
      (SELECT json_agg(row_to_json(w) ORDER BY w.id) FROM
        (SELECT id, current_stock FROM warehouse_stock WHERE tenant_id IN ($1,$2)) w) AS stock
    `, [a.tenantId, b.tenantId])).rows
    login(a)
    const before = await state()
    const foreign = await purchase(v1({ ...doc, supplierId: b.supplierId, items: [line] }))
    expect({ status: foreign?.status, body: await foreign?.json() })
      .toMatchObject({ status: 400, body: { code: 'UOM_REFERENCE_INVALID' } })
    expect(await state()).toEqual(before)
    login(a, 'cashier')
    expect((await purchase(v1({ ...doc, items: [line] })))?.status).toBe(403)
    expect(await state()).toEqual(before)
    login(a)
    const own = await result(purchase(v1({ ...doc, items: [line] })))
    expect(own.supplierId).toBe(a.supplierId)
    await result(submit(req({ status: 'pending' }), ctx(own.id)))
    expect((await pg.query('select supplier_id, status from purchases where tenant_id=$1 and id=$2', [a.tenantId, own.id])).rows)
      .toEqual([{ supplier_id: a.supplierId, status: 'pending' }])
    expect((await pg.query('select balance from suppliers where tenant_id=$1 and id=$2', [b.tenantId, b.supplierId])).rows)
      .toEqual([{ balance: '0.000' }])
  }), 240_000)

it('S024 rejects a linked invoice with a different supplier without consuming receipts', () =>
  purchasing(async ({ a, b, po, line, doc, pg, login }) => {
    const { POST: purchase } = await import('@/app/api/purchases/route')
    login(a)
    const other = await result(create(req({ name: 'Second local supplier' })))
    const order = await po(line)
    const received = await result(order.accept())
    const item = { purchaseReceiptItemId: received.receivedItems[0].id, baseQuantity: '12' }
    const before = (await pg.query(`SELECT
      (SELECT count(*) FROM purchases WHERE tenant_id=$1) AS invoices,
      (SELECT count(*) FROM purchase_items WHERE tenant_id=$1) AS lines,
      (SELECT count(*) FROM stock_movements WHERE tenant_id=$1) AS stock_movements,
      (SELECT count(*) FROM gl_entries WHERE tenant_id=$1) AS ledger_entries,
      (SELECT json_agg(row_to_json(s) ORDER BY s.id) FROM
        (SELECT id, balance FROM suppliers WHERE tenant_id IN ($1,$2)) s) AS balances`,
    [a.tenantId, b.tenantId])).rows
    for (const supplierId of [other.id, b.supplierId]) {
      const answer = await purchase(v1({ ...doc, supplierId, purchaseOrderId: order.id, items: [item] }, crypto.randomUUID()))
      expect(answer?.status).toBe(400)
    }
    const after = (await pg.query(`SELECT
      (SELECT count(*) FROM purchases WHERE tenant_id=$1) AS invoices,
      (SELECT count(*) FROM purchase_items WHERE tenant_id=$1) AS lines,
      (SELECT count(*) FROM stock_movements WHERE tenant_id=$1) AS stock_movements,
      (SELECT count(*) FROM gl_entries WHERE tenant_id=$1) AS ledger_entries,
      (SELECT json_agg(row_to_json(s) ORDER BY s.id) FROM
        (SELECT id, balance FROM suppliers WHERE tenant_id IN ($1,$2)) s) AS balances`,
    [a.tenantId, b.tenantId])).rows
    expect(after).toEqual(before)
    const valid = await result(purchase(v1({ ...doc, purchaseOrderId: order.id, items: [item] }, crypto.randomUUID())))
    expect(valid).toMatchObject({ supplierId: a.supplierId, purchaseOrderId: order.id })
  }), 240_000)
