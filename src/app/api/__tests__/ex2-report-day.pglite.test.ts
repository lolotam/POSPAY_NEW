/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { authWithCompany } from '@/lib/auth'
import { GET as download } from '@/app/api/export/route'
import { GET as daily } from '@/app/api/reports/daily-sales/route'
import { GET as summary } from '@/app/api/reports/sales-summary/route'
import { toMinor } from '@/lib/money'

let pg: PGlite
let pool: ReturnType<typeof pgliteAsPool> & { query: (sql: string, values?: unknown[]) => Promise<unknown> }
const oldRole = process.env.DATABASE_APP_ROLE
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const day = '2026-12-13'
const tomorrow = '2026-12-14'
const prior = '2026-12-12'
const entities = ['sales', 'refunds'] as const
type Entity = typeof entities[number]

function fixture(base: number, zone: string, midnight: string, last: string) {
  const tenant = uuid(base), owner = uuid(base + 1), manager = uuid(base + 2)
  const east = uuid(base + 3), west = uuid(base + 4), activity = uuid(base + 5)
  // UTC wall timestamps as stored in timestamp without time zone, independent of the host and report code.
  const pair = (n: number, tag: string, date: string, instant: string, gross: string, payout: string, branch = east) => ({
    tenant, branch, date, instant, gross, payout, invoice: `S-${tag}`, credit: `R-${tag}`,
    sale: uuid(base + n), reversal: uuid(base + n + 1), refund: uuid(base + n + 2),
  })
  const rows = [
    pair(10, 'before', prior, `${prior} ${last}.500`, '9.001', '0.901'),
    pair(20, 'start', day, midnight, '1.001', '0.101'),
    pair(30, 'west', day, `${day} 05:00:00.000`, '4.004', '0.404', west),
    pair(40, 'second', day, `${day} ${last}.000`, '2.002', '0.202'),
    pair(50, 'tail', day, `${day} ${last}.500`, '3.003', '0.303'),
    pair(60, 'next', tomorrow, `${zone === 'UTC' ? tomorrow : day} ${midnight.slice(11)}`, '8.008', '0.808'),
  ]
  return { tenant, owner, manager, east, west, activity, zone, rows }
}
const companies = [
  fixture(100, 'UTC', '2026-12-13 00:00:00.000', '23:59:59'),
  fixture(200, 'Asia/Kuwait', '2026-12-12 21:00:00.000', '20:59:59'),
]
type Company = typeof companies[number]
type Pair = Company['rows'][number]

async function seed(c: Company) {
  const { tenant, owner, manager, activity, east, west, zone } = c
  const slug = `ex2-${tenant.slice(-3)}`
  await pg.query(`insert into tenants (id,name,slug,email,business_type,currency,timezone)
    values ($1,'Day',$2,$3,'salon','KWD',$4)`, [tenant, slug, `${slug}@example.test`, zone])
  await pg.query(`insert into activities (id,tenant_id,name,business_type,is_default,is_active)
    values ($1,$2,'Day','salon',true,true)`, [activity, tenant])
  await pg.query(`insert into branches (id,tenant_id,activity_id,name,code,is_default,is_active)
    values ($1,$3,$4,'East','E',true,true), ($2,$3,$4,'West','W',false,true)`, [east, west, tenant, activity])
  await pg.query(`insert into users (id,tenant_id,email,password_hash,full_name,role,access_mode)
    values ($1,$3,$4,'test','Owner','owner','company'), ($2,$3,$5,'test','East','manager','scoped')`,
  [owner, manager, tenant, `owner-${slug}@example.test`, `east-${slug}@example.test`])
  await pg.query('insert into user_scopes (tenant_id,user_id,branch_id,created_by) values ($1,$2,$3,$4)',
    [tenant, manager, east, owner])
  for (const p of c.rows) {
    await pg.query(`insert into sales (id,tenant_id,branch_id,invoice_no,subtotal,total,paid_amount,status,
        is_return,return_against,original_branch_id,created_at)
      values ($1,$2,$3,$4,$5,$5,$5,'completed',false,null,null,$6),
             ($7,$2,$3,$8,$9,$9,0,'completed',true,$1,$3,$6)`,
    [p.sale, tenant, p.branch, p.invoice, p.gross, p.instant, p.reversal, p.credit, p.payout])
    await pg.query(`insert into refunds (id,tenant_id,branch_id,sale_id,original_sale_id,amount,method,created_at)
      values ($1,$2,$3,$4,$5,$6,'cash',$7)`, [p.refund, tenant, p.branch, p.reversal, p.sale, p.payout, p.instant])
  }
}

async function snapshot() {
  return (await pg.query(`select s.tenant_id as tenant, s.branch_id as branch, s.id as sale, r.id as reversal,
    f.id as refund, s.invoice_no as invoice, r.invoice_no as credit, s.total::text as gross, f.amount::text as payout,
    to_char(s.created_at,'YYYY-MM-DD HH24:MI:SS.MS') as instant,
    to_char((s.created_at at time zone 'UTC') at time zone t.timezone,'YYYY-MM-DD') as date from sales s
    join tenants t on t.id=s.tenant_id
    join sales r on r.return_against=s.id and r.tenant_id=s.tenant_id and r.branch_id=s.branch_id
    join refunds f on f.sale_id=r.id and f.original_sale_id=s.id and f.tenant_id=s.tenant_id and f.branch_id=s.branch_id
    where not s.is_return and r.is_return and r.total=f.amount and r.created_at=s.created_at and f.created_at=s.created_at
    order by s.id`)).rows
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  pg = await createMigratedPglite()
  const adapter = pgliteAsPool(pg)
  pool = { ...adapter, async query(sql, values) {
    const client = await adapter.connect()
    try { return await client.query(sql, values) } finally { client.release() }
  } }
  __resetAppRoleCheckForTests()
  for (const c of companies) await seed(c)
}, 240000)

afterAll(async () => {
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  await pg?.close()
})

function act(c: Company, scoped: boolean) {
  ;(authWithCompany as jest.Mock).mockImplementation(async () => ({ user: {
    tenantId: c.tenant, id: scoped ? c.manager : c.owner, role: scoped ? 'manager' : 'owner',
    isOwner: !scoped, mode: 'company', businessType: 'salon',
  } }))
}

function expected(entity: Entity, rows: Pair[]) {
  return rows.flatMap(p => entity === 'sales'
    ? [[p.sale, p.invoice, p.gross, 'No'], [p.reversal, p.credit, p.payout, 'Yes']]
    : [[p.refund, p.credit, p.invoice, p.payout, 'cash']]).sort()
}

async function exported(entity: Entity, date?: string) {
  const fields = entity === 'sales' ? 'id,invoiceNo,total,isReturn' : 'id,saleInvoiceNo,originalInvoiceNo,amount,method'
  const params = new URLSearchParams({ entity, format: 'csv', fields })
  if (date) { params.set('startDate', date); params.set('endDate', date) }
  const url = `http://localhost/api/export?${params}`
  const preview = await download(new NextRequest(`${url}&countOnly=true`))
  const file = await download(new NextRequest(url))
  expect([preview.status, file.status]).toEqual([200, 200])
  const [header, ...lines] = (await file.text()).trim().split(/\r?\n/)
  // These selected synthetic values contain no commas or quotes. Sale child fields follow the parent fields.
  const width = fields.split(',').length
  expect(header.split(',').slice(0, width)).toEqual(entity === 'sales'
    ? ['ID', 'Invoice No', 'Total', 'Is Return'] : ['ID', 'Return Invoice', 'Original Invoice', 'Amount', 'Method'])
  const rows = lines.map(line => line.split(',').slice(0, width)).sort()
  return { ...await preview.json(), rows }
}

const fils = (value: string | number) => toMinor(String(value), 'KWD')
const stored = companies.flatMap(c => c.rows)

describe('EX2 report-day export reconciliation', () => {
  it('stores the exact UTC instants, paired invoice IDs and single full cash payout for each partial return', async () => {
    expect(await snapshot()).toEqual(stored)
    console.info('EX2 host and upper bound', Intl.DateTimeFormat().resolvedOptions().timeZone, new Date(`${day}T23:59:59`).toISOString())
  })

  describe.each(companies)('$zone', c => {
    for (const scoped of [false, true]) {
      const visible = c.rows.filter(p => !scoped || p.branch === c.east)
      const label = scoped ? 'East manager' : 'company owner'
      it(`${label}: daily sales and one-day summary reconcile gross, returns and net on both dates`, async () => {
        act(c, scoped)
        for (const date of [day, tomorrow]) {
          const rows = visible.filter(p => p.date === date)
          const gross = rows.reduce((v, p) => v + fils(p.gross), BigInt(0))
          const paidBack = rows.reduce((v, p) => v + fils(p.payout), BigInt(0))
          const period = `fromDate=${date}&toDate=${date}`
          const a = await daily(new NextRequest(`http://localhost/api/reports/daily-sales?${period}`))
          const b = await summary(new NextRequest(`http://localhost/api/reports/sales-summary?${period}&groupBy=day`))
          expect([a.status, b.status]).toEqual([200, 200])
          const report = await a.json()
          const { summary: totals, data } = await b.json()
          expect(report).toEqual([expect.objectContaining({ date, orderCount: rows.length })])
          expect(data).toEqual([expect.objectContaining({ group: date, orderCount: rows.length })])
          expect(fils(report[0].totalSales)).toBe(gross)
          expect([totals.orderCount, totals.returnCount]).toEqual([rows.length, rows.length])
          for (const row of [totals, data[0]]) {
            expect([fils(row.totalSales), fils(row.totalReturns), fils(row.netSales)]).toEqual([gross, paidBack, gross - paidBack])
          }
        }
      })
      for (const entity of entities) {
        const all = expected(entity, visible)
        it(`${label}: ${entity} preview and CSV include only authorized source IDs and exact KWD`, async () => {
          act(c, scoped)
          expect(await exported(entity)).toEqual({ count: all.length, totalCount: all.length, rows: all })
        })
        it(`${label}: ${entity} includes the final fraction and assigns midnight once on adjacent days`, async () => {
          act(c, scoped)
          const actual = []
          const wanted = []
          for (const date of [day, tomorrow]) {
            const rows = expected(entity, visible.filter(p => p.date === date))
            wanted.push({ date, count: rows.length, totalCount: all.length, rows })
            actual.push({ date, ...await exported(entity, date) })
          }
          expect(actual).toEqual(wanted)
        })
      }
    }
  })

  it('leaves stored source amounts, timestamps and links unchanged after the reads', async () => {
    expect(await snapshot()).toEqual(stored)
  })
})
