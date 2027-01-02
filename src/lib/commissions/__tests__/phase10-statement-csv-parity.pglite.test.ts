/** @jest-environment node */

import { NextRequest } from 'next/server'
import { parse } from 'papaparse'
import { GET as getDetail } from '@/app/api/salon-statements/[id]/route'
import { GET as getExport } from '@/app/api/salon-statements/[id]/export/route'
import { authWithCompany } from '@/lib/auth'
import type { SalonStatementDetail } from '@/lib/commissions/statements/read'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { createSalon46Fixture, SALON_46_IDS as ids, type Salon46Fixture } from './salon-4-6-fixture'

let fixture: Salon46Fixture
let pool: ReturnType<typeof pgliteAsPool>
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserId: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const originalRole = process.env.DATABASE_APP_ROLE
const statementId = 'c010abcd-0000-4000-8000-000000000001'
const number = 'QA-V002-READONLY'
const employeeName = 'عينة الكشف, "V002"'
const events = [
  { id: 'f010abcd-0000-4000-8000-000000000002', saleId: 'c010abcd-0000-4000-8000-000000000011', lineId: 'c010abcd-0000-4000-8000-000000000021', postedAt: '2026-11-10T08:00:00.123100Z', branchId: ids.branchKuwait, zone: 'Asia/Kuwait', base: '4.000', amount: '0.400' },
  { id: 'a010abcd-0000-4000-8000-000000000001', saleId: 'c010abcd-0000-4000-8000-000000000012', lineId: 'c010abcd-0000-4000-8000-000000000022', postedAt: '2026-11-10T08:00:00.123900Z', branchId: ids.branchDubai, zone: 'Asia/Dubai', base: '6.000', amount: '0.600' },
] as const
const params = { params: Promise.resolve({ id: statementId }) }

async function actAs(userId: string, tenantId = ids.tenantA as string) {
  const session = await fixture.session(userId, tenantId)
  jest.mocked(authWithCompany).mockResolvedValue(session as never)
}

const detailResponse = (page = 1, pageSize = 25) => getDetail(new NextRequest(
  `http://localhost/api/salon-statements/${statementId}?page=${page}&pageSize=${pageSize}`,
), params)
const exportResponse = () => getExport(new NextRequest(
  `http://localhost/api/salon-statements/${statementId}/export?page=1&pageSize=1`,
), params)

async function openCsv() {
  const response = await exportResponse()
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const bytes = new Uint8Array(await response.arrayBuffer())
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  const text = new TextDecoder().decode(bytes)
  const csv = parse<Record<string, string>>(text, { header: true, skipEmptyLines: true })
  expect(csv.errors).toEqual([])
  return { text, data: csv.data }
}

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  fixture = await createSalon46Fixture({ migrations: 'all' })
  pool = pgliteAsPool(fixture.pglite)
  const [version] = await fixture.query<{ id: string }>(
    'SELECT id FROM commission_plan_versions WHERE tenant_id=$1 AND user_id=$2 AND version=1', [ids.tenantA, ids.stylistA],
  )
  // Seed the already-recorded read inputs, without invoking a sale, approval, or payout writer.
  await fixture.query(`INSERT INTO salon_commission_periods (tenant_id,user_id,currency,tier_month,qualifying_amount,sessions,last_seq)
    VALUES ($1,$2,'KWD','2026-11-01',10.000,2,2)`, [ids.tenantA, ids.stylistA])
  await fixture.inTenantTransaction(ids.tenantA, '*', async (_tx, run) => {
    for (const [index, event] of events.entries()) {
      await run(`INSERT INTO sales (id,tenant_id,invoice_no,branch_id,subtotal,discount_amount,tax_amount,total,paid_amount,status,is_return,
          salon_posting_epoch,salon_posting_writer,salon_commission_owner)
        VALUES ($1,$2,$3,$4,$5,0,0,$5,0,'completed',false,1,'pos','salon_v1')`,
      [event.saleId, ids.tenantA, `QA-V002-SOURCE-${index + 1}`, event.branchId, event.base])
      await run(`INSERT INTO sale_items (id,tenant_id,sale_id,item_id,item_name,quantity,unit_price,total,
          salon_commission_expected_count,salon_commission_expected_staff)
        VALUES ($1,$2,$3,$4,'QA V002 service',1,$5,$5,1,$6::jsonb)`,
      [event.lineId, ids.tenantA, event.saleId, ids.itemA, event.base, JSON.stringify([{ userId: ids.stylistA, shareBps: 10000 }])])
      await run('INSERT INTO sale_item_performers (tenant_id,sale_item_id,user_id,share_bps) VALUES ($1,$2,$3,10000)',
        [ids.tenantA, event.lineId, ids.stylistA])
      await run(`INSERT INTO salon_commission_entries (id,tenant_id,kind,user_id,currency,source_tier_month,progress_month,statement_month,seq,
          event_sale_id,event_line_id,branch_id,source_sale_id,source_line_id,earning_branch_id,item_id,posted_at,posting_zone,pool_zone,business_date,
          line_ordinal,share_bps,quantity_delta,base_delta,session_delta,commission_amount,rule_kind,version_id,pre_tax_line_net,allocated_discount,pricing_snapshot)
        VALUES ($1,$2,'earn',$3,'KWD','2026-11-01','2026-11-01','2026-11-01',$4,$5,$6,$7,$5,$6,$7,$8,$9::timestamptz,$10,
          'Asia/Kuwait','2026-11-10',0,10000,1,$11,1,$12,'FOLLOW_PLAN',$13,$11,0,'{}'::jsonb)`,
      [event.id, ids.tenantA, ids.stylistA, index + 1, event.saleId, event.lineId, event.branchId, ids.itemA, event.postedAt, event.zone, event.base, event.amount, version.id])
    }
  })
  await fixture.query(`INSERT INTO commission_payouts (id,tenant_id,origin,payout_no,user_id,employee_name,period_start,period_end,currency,edition,
      total_amount,commissions_count,status,created_by)
    VALUES ($1,$2,'salon',$3,$4,$5,'2026-11-01','2026-11-30','KWD',1,1.000,2,'draft',$6)`,
  [statementId, ids.tenantA, number, ids.stylistA, employeeName, ids.managerA])
  for (const event of events) {
    await fixture.query('INSERT INTO salon_statement_lines (tenant_id,payout_id,event_id) VALUES ($1,$2,$3)',
      [ids.tenantA, statementId, event.id])
  }
}, 240_000)

afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  __resetAppRoleCheckForTests()
  if (fixture) await fixture.close()
})

it('V002: orders the opened CSV and its last event as the same authorized detail and the full-precision persisted reference', async () => {
  await actAs(ids.managerA)
  const reference = await fixture.query<{ id: string; utc: string }>(`SELECT id,
      to_char(posted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS utc
    FROM salon_commission_entries WHERE tenant_id=$1 AND id IN ($2,$3) ORDER BY posted_at,id`,
  [ids.tenantA, events[0].id, events[1].id])
  expect(reference).toEqual(events.map(({ id, postedAt }) => ({ id, utc: postedAt })))
  expect(reference[0].id > reference[1].id).toBe(true)

  const all = await detailResponse()
  const pageOne = await detailResponse(1, 1)
  const pageTwo = await detailResponse(2, 1)
  expect([all.status, pageOne.status, pageTwo.status]).toEqual([200, 200, 200])
  const detail = await all.json() as SalonStatementDetail
  const first = await pageOne.json() as SalonStatementDetail
  const last = await pageTwo.json() as SalonStatementDetail
  const detailIds = detail.events.items.map(({ id }) => id)
  expect(detail).toMatchObject({ id: statementId, number, month: '2026-11', employee: { id: ids.stylistA, name: employeeName }, eventCount: 2 })
  expect(detailIds).toEqual(reference.map(({ id }) => id))
  expect([first.events.items[0].id, last.events.items[0].id]).toEqual(detailIds)
  expect(detail.events.items.map(({ postedAt }) => postedAt)).toEqual(Array(2).fill('2026-11-10T08:00:00.123Z'))

  const rows = (await openCsv()).data.filter(row => row.record_type === 'EVENT')
  expect(rows).toHaveLength(2)
  expect(rows.every(row => row.statement_id === statementId && row.statement_number === number && row.month === detail.month && row.employee_id === detail.employee.id && row.employee_name === employeeName)).toBe(true)
  expect(rows.map(row => row.event_time_utc)).toEqual(Array(2).fill('2026-11-10T08:00:00.123Z'))
  expect({ order: rows.map(row => row.event_id), lastEvent: rows.at(-1)?.event_id }).toEqual({
    order: detailIds, lastEvent: detailIds.at(-1),
  })
})

it('keeps the existing statement evidence when an applicable plan and override change in the fixture', async () => {
  await actAs(ids.managerA)
  const before = await detailResponse()
  expect(before.status).toBe(200)
  const statementBefore = await before.json() as SalonStatementDetail
  const csvBefore = await openCsv()

  const changedPlan = JSON.stringify({ base: { enabled: true, calc: { kind: 'PCT', bps: 2500 } }, tiers: { enabled: false }, package_sale: { enabled: false }, commissionableLines: 'services' })
  await fixture.query(`INSERT INTO commission_plan_versions (tenant_id,plan_id,user_id,version,effective_from,plan)
    VALUES ($1,$2,$3,2,'2026-11-01',$4::jsonb)`, [ids.tenantA, ids.planA, ids.stylistA, changedPlan])
  await fixture.query(`INSERT INTO commission_service_overrides (tenant_id,user_id,service_id,rule_kind,rule_fixed_amount,effective_from)
    VALUES ($1,$2,$3,'FIXED',9.000,'2026-11-01')`, [ids.tenantA, ids.stylistA, ids.itemA])

  const after = await detailResponse()
  expect(after.status).toBe(200)
  const statementAfter = await after.json() as SalonStatementDetail
  const csvAfter = await openCsv()
  expect(statementAfter.events).toEqual(statementBefore.events)
  expect(statementAfter.totals).toEqual(statementBefore.totals)
  expect(statementAfter.totals).toMatchObject({ net: '1.000', carryIn: '0.000', due: '1.000' })
  expect(statementAfter.events.items.map(event => [event.id, event.eventBranchId, event.commissionAmount])).toEqual(
    events.map(event => [event.id, event.branchId, event.amount]),
  )
  expect(csvAfter.text).toBe(csvBefore.text)
})

it('uses the same current authorization for detail and export, without falling back to partial branch data', async () => {
  await actAs(ids.scopedA)
  expect([(await detailResponse()).status, (await exportResponse()).status]).toEqual([403, 403])
  await actAs(ids.ownerB, ids.tenantB)
  expect([(await detailResponse()).status, (await exportResponse()).status]).toEqual([404, 404])
  await actAs(ids.managerA)
  expect([(await detailResponse()).status, (await exportResponse()).status]).toEqual([200, 200])

  await fixture.query("UPDATE users SET role='cashier' WHERE tenant_id=$1 AND id=$2", [ids.tenantA, ids.managerA])
  try {
    expect([(await detailResponse()).status, (await exportResponse()).status]).toEqual([403, 403])
  } finally {
    await fixture.query("UPDATE users SET role='sales_manager' WHERE tenant_id=$1 AND id=$2", [ids.tenantA, ids.managerA])
  }
})
