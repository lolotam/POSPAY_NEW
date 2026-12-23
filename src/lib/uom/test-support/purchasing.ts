import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { asAppUser, createUomTenant, seedReferenceFixture, setStock } from './fixtures'
import { POST as order } from '@/app/api/purchase-orders/route'
import { GET as read, PUT as change } from '@/app/api/purchase-orders/[id]/route'
import { POST as receive } from '@/app/api/purchase-orders/[id]/receive/route'
import { POST as invoice } from '@/app/api/purchase-orders/[id]/create-invoice/route'

let mockPool: unknown
export function usePool(pool: unknown) { mockPool = pool }
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool, getTenantPool: () => mockPool }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: async () => null }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/audit/realtime-hooks', () => ({ auditPurchaseIntegrity: jest.fn() }))
jest.mock('@/lib/ai/anomaly-detector', () => ({ checkPurchaseAnomalies: jest.fn() }))

export const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
export const req = (body: object = {}, key?: string) => new NextRequest('http://localhost/api', {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
})
export const v1 = (body: object, key?: string) => req({ uomContractVersion: 1, ...body }, key)
export async function result(response: Promise<Response | undefined>, status = 200, code?: string) {
  const res = await response
  const body = await res!.json()
  if (status >= 400) expect(body.error).toEqual(expect.any(String))
  expect([res!.status, code && body.code]).toEqual([status, code])
  return body
}

export async function purchasing(run: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) {
  const role = process.env.DATABASE_APP_ROLE
  const pg = await createMigratedPglite()
  try {
    process.env.DATABASE_APP_ROLE = 'app_user'
    await run(await fixture(pg))
  } finally {
    if (role === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = role
    await pg.close()
  }
}

async function fixture(pg: Awaited<ReturnType<typeof createMigratedPglite>>) {
  const pool = pgliteAsPool(pg)
  const client = await pool.connect()
  const query = client.query.bind(client)
  const queries: { sql: string; args: unknown[] }[] = []
  client.query = async (input, values) => {
    const sql = typeof input === 'string' ? input : input.text
    queries.push({ sql: sql.toLowerCase().replace(/"/g, '').replace(/\s+/g, ' ').trim(),
      args: values ?? (typeof input === 'string' ? [] : input.values ?? []) })
    return query(input, values)
  }
  mockPool = { ...pool, query: client.query }
  const a = await createUomTenant(pg, 'buyer-a')
  const b = await createUomTenant(pg, 'buyer-b')
  const w = await seedReferenceFixture(pg, a, 'W')
  const foreign = await seedReferenceFixture(pg, b, 'W12')
  const { tenantId, supplierId, warehouseId } = a
  await setStock(pg, tenantId, warehouseId, w.itemId, '0')
  function login(user = a, role: 'owner' | 'cashier' = 'owner') {
    jest.mocked(authWithCompany).mockResolvedValue({ user: {
      ...user, id: user.userId, name: 'Buyer', email: 'owner@example.test', role, accountId: null,
      mode: 'company', isOwner: role === 'owner', isSuperAdmin: false, tenantName: user.slug, tenantSlug: user.slug,
      aiEnabled: false, businessType: 'retail',
    } })
  }
  login()
  const sql = (text: string, ...args: unknown[]) => asAppUser(pg, tenantId, async () =>
    (await pg.query<Record<string, unknown>>(text, [tenantId, ...args])).rows)
  const doc = { supplierId, warehouseId }
  const carton = { itemUnitId: w.cartonMappingId, unitVersion: 1 }
  const line = { ...carton, itemId: w.itemId, itemName: 'W', unitPrice: '6', quantity: '1' }
  async function confirm(id: string) {
    for (const status of ['submitted', 'confirmed']) await result(change(req({ status }), ctx(id)))
    return result(read(req(), ctx(id)))
  }
  async function poWithTerms(documentDiscount: string | undefined, ...items: object[]) {
    const { id } = await result(order(v1({ ...doc, documentDiscount, items: items.length ? items : [line] })))
    const view = await confirm(id)
    const entry = { ...carton, itemId: view.items.find((i: { itemId: string }) => i.itemId)?.id, receivedQuantity: '1' }
    return { id, view, entry, reload: () => result(read(req(), ctx(id))),
      accept: (...rows: object[]) => receive(v1({ updateStock: true, items: rows.length ? rows : [entry] }), ctx(id)),
      bill: (items: object[], key: string = randomUUID()) => invoice(v1({ items }, key), ctx(id)) }
  }
  const po = (...items: object[]) => poWithTerms(undefined, ...items)
  return { poWithTerms, pg, a, b, w, foreign, login, queries, doc, line, carton, sql, confirm, po }
}
