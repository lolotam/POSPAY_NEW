/** @jest-environment node */
import { randomBytes } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { PGlite, Transaction } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '../test-support/replay-migrations'
import { seedDisplayFixture, cover, type Site } from '../test-support/customer-display-fixture'
import { restaurantOrders as orders } from '../schema'
import { withCustomerDisplay } from '../tenant-context'
import { createDisplayCredential } from '@/lib/restaurant/customer-display/authorization'

jest.setTimeout(120000)
let pg: PGlite
jest.mock('@/lib/db/pool', () => ({ getTenantPool: () => pgliteAsPool(pg) }))
const old = { DATABASE_APP_ROLE: process.env.DATABASE_APP_ROLE, CUSTOMER_DISPLAY_KEY: process.env.CUSTOMER_DISPLAY_KEY }
let sites: Site[]
const tokens: string[] = []
const tables = ['display_policies', 'displays', 'display_readiness', 'collections', 'collection_items']
  .map(name => 'restaurant_customer_' + name)

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.CUSTOMER_DISPLAY_KEY = randomBytes(32).toString('base64')
  pg = await createMigratedPglite()
  sites = (await seedDisplayFixture(pg)).sites
  for (const site of sites) {
    const { tenantId, branchId, orderId, userId } = site
    const displayId = crypto.randomUUID()
    const { token, digest } = createDisplayCredential({ tenantId, branchId, displayId })
    tokens.push(token)
    await pg.query(`insert into restaurant_customer_display_policies(tenant_id,branch_id,enabled,updated_by)
      values($1,$2,true,$3)`, [tenantId, branchId, userId])
    await pg.query(`insert into restaurant_customer_displays
      (tenant_id,branch_id,id,label,created_by,authorization_generation,pairing_digest,pairing_expires_at)
      values($1,$2,$3,'Lobby',$4,1,$5,now()+interval '5 minutes')`, [tenantId, branchId, displayId, userId, randomBytes(32).toString('hex')])
    await pg.query(`update restaurant_customer_displays set device_revision=2,credential_digest=$4,paired_at=now(),
      expires_at=now()+interval '1 day',pairing_digest=null,pairing_expires_at=null
      where tenant_id=$1 and branch_id=$2 and id=$3`, [tenantId, branchId, displayId, digest])
    await pg.query(`insert into restaurant_customer_display_readiness(tenant_id,branch_id,order_id,coverage_digest)
      values($1,$2,$3,repeat('a',64))`, [tenantId, branchId, orderId])
    await cover(pg, site)
  }
})
afterAll(async () => {
  for (const [key, value] of Object.entries(old)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  await pg?.close()
})

function scoped(site: Site, branch: string, run: (tx: Transaction) => Promise<void>) {
  return pg.transaction(async tx => {
    await tx.exec('set local role app_user')
    await tx.query("select set_config('app.tenant_id',$1,true), set_config('app.branch_ids',$2,true)", [site.tenantId, branch])
    await run(tx)
  })
}

it('forces both RLS boundaries on every table even without query filters', async () => {
  for (const table of tables) {
    expect((await pg.query('select relrowsecurity and relforcerowsecurity as forced from pg_class where relname=$1',
      [table])).rows).toEqual([{ forced: true }])
    for (const site of sites) {
      await scoped(site, site.branchId, async tx => {
        expect((await tx.query('select tenant_id,branch_id from ' + table)).rows)
          .toEqual([{ tenant_id: site.tenantId, branch_id: site.branchId }])
      })
      await scoped(site, '*', async tx => {
        expect((await tx.query('select tenant_id from ' + table)).rows).toEqual(Array(2).fill({ tenant_id: site.tenantId }))
      })
    }
  }
})

it('rejects cross-branch writes, cross-tenant actors and history edits', async () => {
  const [a, other, b] = sites
  await expect(scoped(a, a.branchId, async tx => {
    await tx.query(`insert into restaurant_customer_displays
      (tenant_id,branch_id,label,created_by,authorization_generation,pairing_digest,pairing_expires_at)
      values($1,$2,'Wall',$3,1,repeat('c',64),now()+interval '1 minute')`, [a.tenantId, other.branchId, a.userId])
  })).rejects.toMatchObject({ code: '42501' })
  await expect(scoped(a, a.branchId, async tx => {
    await tx.query('update restaurant_customer_display_policies set updated_by=$3,revision=2 where tenant_id=$1 and branch_id=$2',
      [a.tenantId, a.branchId, b.userId])
  })).rejects.toMatchObject({ code: '23503' })
  for (const table of tables.slice(-2)) {
    for (const statement of ['delete from ' + table, 'update ' + table + ' set branch_id=branch_id']) {
      await expect(scoped(a, a.branchId, async tx => { await tx.exec(statement) })).rejects.toMatchObject({ code: '42501' })
    }
  }
})

it('binds explicit tenant predicates even under forced RLS', async () => {
  const queries = jest.spyOn(pg, 'query')
  try {
    await withCustomerDisplay(tokens[2], async (_, scope) => scope.orderTypes)
    const call = queries.mock.calls.find(([query]) => String(query).includes('from "restaurant_customer_displays"'))
    expect(call).toBeDefined()
    for (const table of [tables[0], tables[1], 'branches', 'activities']) {
      expect(call?.[0]).toContain('"' + table + '"."tenant_id" = $')
    }
    expect(call?.[1]).toContain(sites[2].tenantId)
    expect(call?.[1]).toContain(sites[2].branchId)
  } finally {
    queries.mockRestore()
  }
})

it('authenticates before reading one branch in a read-only snapshot', async () => {
  for (const [i, site] of sites.entries()) {
    const rows = await withCustomerDisplay(tokens[i], (db, scope) => db.select({
      id: orders.id, readOnly: sql<string>`current_setting('transaction_read_only')`,
      isolation: sql<string>`current_setting('transaction_isolation')`, branch: sql<string>`current_setting('app.branch_ids')`,
    }).from(orders).where(and(eq(orders.tenantId, scope.tenantId), eq(orders.branchId, scope.branchId),
      eq(orders.id, site.orderId))))
    expect(rows).toEqual([{ id: site.orderId, readOnly: 'on', isolation: 'repeatable read', branch: site.branchId }])
  }
  const read = jest.fn()
  const [a] = sites
  const keys = [a.tenantId, a.branchId]
  await expect(withCustomerDisplay(tokens[0].slice(1), read)).resolves.toBeNull()
  await pg.query("update branches set kitchen_output='cashier' where tenant_id=$1 and id=$2", keys)
  await expect(withCustomerDisplay(tokens[0], read)).resolves.toBeNull()
  await pg.query("update branches set kitchen_output='kds' where tenant_id=$1 and id=$2", keys)
  await pg.query(`update restaurant_customer_display_policies set enabled=false,revision=2,authorization_generation=2
    where tenant_id=$1 and branch_id=$2`, keys)
  await pg.query('update restaurant_customer_display_policies set enabled=true,revision=3 where tenant_id=$1 and branch_id=$2', keys)
  await expect(withCustomerDisplay(tokens[0], read)).resolves.toBeNull()
  expect(read).not.toHaveBeenCalled()
  expect(await withCustomerDisplay(tokens[1], async (_, scope) => scope.branchId)).toBe(sites[1].branchId)
})
