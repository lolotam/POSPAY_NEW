import { assertClosureRuntimeReady } from '../../salon-closure.config'
import {
  assertControlCompanyUnchanged,
  assertZeroExternalEgress,
  captureControlCompanySnapshot,
  createIsolatedContext,
  createValidatedClosurePool,
  expect,
  isolatedApiRequest,
  loginAsSalonPersona,
  SALON_CLOSURE_LAYOUTS,
  seedSalonClosureDataset,
  teardownSalonClosureDataset,
  test,
  type SalonClosureDataset,
} from './fixtures'

// This test uses the closure harness: synthetic tenants only, local URLs,
// a real credential session, guarded browser egress and tenant teardown.
test('S117/S024 authenticated buying permissions and same-name supplier isolation', async ({ browser, closureBoundary, egressAudit }) => {
  test.setTimeout(300_000)
  const layout = SALON_CLOSURE_LAYOUTS.find((value) => value.key === 'en-1440')!
  const pool = createValidatedClosurePool(assertClosureRuntimeReady(process.env))
  let dataset: SalonClosureDataset | null = null
  const contexts: Awaited<ReturnType<typeof createIsolatedContext>>[] = []
  try {
    dataset = await seedSalonClosureDataset(pool, layout)
    const { companyA: a, companyB: b } = dataset
    const base = closureBoundary.baseURL
    const origins = closureBoundary.allowedOrigins
    const name = `Synthetic supplier ${dataset.datasetId.slice(0, 8)}`
    const open = async (company: typeof a, key: 'owner' | 'hr') => {
      const context = await createIsolatedContext(browser, base, origins, egressAudit)
      contexts.push(context)
      const page = await context.newPage()
      await loginAsSalonPersona(page, base, company.slug, company.id, company.personas[key], 'en', origins, egressAudit)
      return page
    }
    const request = (page: Awaited<ReturnType<typeof open>>, method: string, path: string, data?: object) =>
      isolatedApiRequest(page.request, method, `${base}${path}`, origins, egressAudit, data ? { data } : undefined)

    const foreignOwner = await open(b, 'owner')
    const foreignResponse = await request(foreignOwner, 'POST', '/api/suppliers', { name })
    expect(foreignResponse.status()).toBe(200)
    const foreign = await foreignResponse.json() as { id: string }
    const controlBefore = await captureControlCompanySnapshot(pool.pool, b.id)

    const owner = await open(a, 'owner')
    const pageErrors: string[] = []
    owner.on('pageerror', (error) => pageErrors.push(error.message))
    owner.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()) })
    const buyingResponse = await owner.goto(`${base}/c/${a.slug}/buying`)
    try {
      await expect(owner.locator(`a[href="/c/${a.slug}/suppliers"]`).first()).toBeVisible({ timeout: 45_000 })
    } catch (error) {
      console.error('Buying page diagnostic:', JSON.stringify({ status: buyingResponse?.status(), path: new URL(owner.url()).pathname, body: (await owner.locator('body').innerText()).slice(0, 800), pageErrors }))
      throw error
    }
    await owner.goto(`${base}/c/${a.slug}/suppliers`)
    await owner.getByRole('button', { name: 'Add Supplier', exact: true }).first().click()
    await owner.getByPlaceholder('e.g., ABC Trading, XYZ Supplies').fill(name)
    const createdPromise = owner.waitForResponse((response) =>
      response.url() === `${base}/api/suppliers` && response.request().method() === 'POST')
    await owner.getByRole('button', { name: 'Create Supplier', exact: true }).click()
    const created = await createdPromise
    expect(created.status()).toBe(200)
    const own = await created.json() as { id: string }
    expect(own.id).not.toBe(foreign.id)
    await owner.getByPlaceholder('Search suppliers...').fill(name)
    await expect(owner.getByText(name, { exact: true }).first()).toBeVisible()

    const search = await request(owner, 'GET', `/api/suppliers?search=${encodeURIComponent(name)}`)
    expect(search.status()).toBe(200)
    const found = await search.json() as { data: Array<{ id: string }> }
    expect(found.data.map((row) => row.id)).toEqual([own.id])
    expect((await request(owner, 'GET', `/api/suppliers/${foreign.id}`)).status()).toBe(404)
    expect((await request(owner, 'GET', `/api/suppliers/${foreign.id}/balance-history`)).status()).toBe(404)
    const invoicePayload = { supplierId: foreign.id, warehouseId: a.warehouses.eastId, items: [] }
    const foreignInvoice = await request(owner, 'POST', '/api/purchases', invoicePayload)
    expect(foreignInvoice.status()).toBe(400)
    const localInvoice = await request(owner, 'POST', '/api/purchases', { ...invoicePayload, supplierId: own.id })
    expect(localInvoice.status()).toBe(200)
    const invoice = await localInvoice.json() as { id: string; supplierId: string }
    expect(invoice.supplierId).toBe(own.id)
    const stored = await pool.pool.query('SELECT supplier_id FROM purchases WHERE tenant_id=$1 AND id=$2', [a.id, invoice.id])
    expect(stored.rows).toEqual([{ supplier_id: own.id }])
    expect((await pool.pool.query('SELECT id FROM purchases WHERE tenant_id=$1 AND supplier_id=$2', [a.id, foreign.id])).rows).toEqual([])
    expect((await pool.pool.query('SELECT id FROM suppliers WHERE tenant_id=$1 AND id=$2', [b.id, foreign.id])).rows).toEqual([{ id: foreign.id }])

    const denied = await open(a, 'hr')
    expect((await request(denied, 'GET', '/api/suppliers')).status()).toBe(403)
    expect((await request(denied, 'GET', `/api/suppliers/${own.id}`)).status()).toBe(403)
    expect((await request(denied, 'POST', '/api/suppliers', { name: 'Denied synthetic supplier' })).status()).toBe(403)
    expect((await request(denied, 'GET', '/api/purchases')).status()).toBe(403)
    expect((await request(denied, 'POST', '/api/purchases', { ...invoicePayload, supplierId: own.id })).status()).toBe(403)
    expect((await request(denied, 'GET', '/api/workspace/quick-list?key=recent_purchase_orders')).status()).toBe(403)
    expect((await request(denied, 'GET', '/api/workspace/chart-data?key=purchase_orders_by_status')).status()).toBe(403)
    const metrics = await request(denied, 'GET', '/api/workspace/number-card?keys=total_suppliers,pending_purchase_orders,total_items')
    expect(metrics.status()).toBe(200)
    const values = await metrics.json() as Record<string, unknown>
    expect(values).not.toHaveProperty('total_suppliers')
    expect(values).not.toHaveProperty('pending_purchase_orders')
    await denied.goto(`${base}/c/${a.slug}/buying`)
    await expect(denied.locator(`a[href="/c/${a.slug}/suppliers"]`)).toHaveCount(0)
    await assertControlCompanyUnchanged(pool.pool, controlBefore)
    assertZeroExternalEgress(egressAudit)
  } finally {
    for (const context of contexts) await context.close()
    try {
      if (dataset) await teardownSalonClosureDataset(pool, dataset)
    } finally {
      await pool.end()
    }
  }
})

test('S117/S024 real credential API sessions enforce role and tenant isolation', async ({ browser, closureBoundary, egressAudit }) => {
  test.setTimeout(300_000)
  const layout = SALON_CLOSURE_LAYOUTS.find((value) => value.key === 'en-1440')!
  const pool = createValidatedClosurePool(assertClosureRuntimeReady(process.env))
  let dataset: SalonClosureDataset | null = null
  const contexts: Awaited<ReturnType<typeof createIsolatedContext>>[] = []
  try {
    dataset = await seedSalonClosureDataset(pool, layout)
    const { companyA: a, companyB: b } = dataset
    const base = closureBoundary.baseURL
    const origins = closureBoundary.allowedOrigins
    const name = `Synthetic api supplier ${dataset.datasetId.slice(0, 8)}`
    const open = async (company: typeof a, key: 'owner' | 'hr') => {
      const context = await createIsolatedContext(browser, base, origins, egressAudit)
      contexts.push(context)
      const page = await context.newPage()
      await loginAsSalonPersona(page, base, company.slug, company.id, company.personas[key], 'en', origins, egressAudit)
      return page
    }
    const request = (page: Awaited<ReturnType<typeof open>>, method: string, path: string, data?: object) =>
      isolatedApiRequest(page.request, method, `${base}${path}`, origins, egressAudit, data ? { data } : undefined)
    const ownerA = await open(a, 'owner')
    const ownerB = await open(b, 'owner')
    const local = await request(ownerA, 'POST', '/api/suppliers', { name })
    const remote = await request(ownerB, 'POST', '/api/suppliers', { name })
    expect(local.status()).toBe(200)
    expect(remote.status()).toBe(200)
    const own = await local.json() as { id: string }
    const foreign = await remote.json() as { id: string }
    expect(own.id).not.toBe(foreign.id)
    const control = await captureControlCompanySnapshot(pool.pool, b.id)
    const query = await request(ownerA, 'GET', `/api/suppliers?search=${encodeURIComponent(name)}`)
    expect(query.status()).toBe(200)
    expect((await query.json() as { data: Array<{ id: string }> }).data.map((row) => row.id)).toEqual([own.id])
    expect((await request(ownerA, 'GET', `/api/suppliers/${foreign.id}`)).status()).toBe(404)
    expect((await request(ownerA, 'GET', `/api/suppliers/${foreign.id}/balance-history`)).status()).toBe(404)
    const invoice = { supplierId: foreign.id, warehouseId: a.warehouses.eastId, items: [] }
    expect((await request(ownerA, 'POST', '/api/purchases', invoice)).status()).toBe(400)
    expect((await pool.pool.query('SELECT id FROM purchases WHERE tenant_id=$1 AND supplier_id=$2', [a.id, foreign.id])).rows).toEqual([])
    const localInvoice = await request(ownerA, 'POST', '/api/purchases', { ...invoice, supplierId: own.id })
    expect(localInvoice.status()).toBe(200)
    const saved = await localInvoice.json() as { id: string; supplierId: string }
    expect(saved.supplierId).toBe(own.id)
    expect((await pool.pool.query('SELECT supplier_id FROM purchases WHERE tenant_id=$1 AND id=$2', [a.id, saved.id])).rows)
      .toEqual([{ supplier_id: own.id }])
    const ownerCounts = await request(ownerA, 'GET', '/api/workspace/number-card?keys=total_suppliers,pending_purchase_orders')
    expect(ownerCounts.status()).toBe(200)
    const ownerValues = await ownerCounts.json() as Record<string, unknown>
    expect(ownerValues).toHaveProperty('total_suppliers')
    expect(ownerValues).toHaveProperty('pending_purchase_orders')
    expect((await request(ownerA, 'GET', '/api/workspace/quick-list?key=recent_purchase_orders')).status()).toBe(200)
    expect((await request(ownerA, 'GET', '/api/workspace/chart-data?key=purchase_orders_by_status')).status()).toBe(200)
    const denied = await open(a, 'hr')
    for (const path of ['/api/suppliers', `/api/suppliers/${own.id}`, '/api/purchases', '/api/workspace/quick-list?key=recent_purchase_orders', '/api/workspace/chart-data?key=purchase_orders_by_status']) {
      expect((await request(denied, 'GET', path)).status()).toBe(403)
    }
    expect((await request(denied, 'POST', '/api/suppliers', { name: 'Denied synthetic supplier' })).status()).toBe(403)
    expect((await request(denied, 'POST', '/api/purchases', { ...invoice, supplierId: own.id })).status()).toBe(403)
    const deniedCounts = await request(denied, 'GET', '/api/workspace/number-card?keys=total_suppliers,pending_purchase_orders,total_items')
    expect(deniedCounts.status()).toBe(200)
    const counts = await deniedCounts.json() as Record<string, unknown>
    expect(counts).not.toHaveProperty('total_suppliers')
    expect(counts).not.toHaveProperty('pending_purchase_orders')
    expect(counts).toHaveProperty('total_items')
    expect((await pool.pool.query('SELECT name, balance FROM suppliers WHERE tenant_id=$1 AND id=$2', [b.id, foreign.id])).rows)
      .toEqual([{ name, balance: '0.000' }])
    await assertControlCompanyUnchanged(pool.pool, control)
    assertZeroExternalEgress(egressAudit)
  } finally {
    for (const context of contexts) await context.close()
    try {
      if (dataset) await teardownSalonClosureDataset(pool, dataset)
    } finally {
      await pool.end()
    }
  }
})
