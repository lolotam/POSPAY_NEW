/** @jest-environment node */

import { drizzle } from 'drizzle-orm/pglite'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createReplayPglite } from '@/lib/db/test-support/replay-pglite'
import { listSalonStatements, readSalonStatement } from '@/lib/commissions/statements/read'
import { salonStatementReviewDigest } from '@/lib/commissions/statements/review'
const T = '11111111-1111-4111-8111-111111114701'
const USER = 'cccc1111-1111-4111-8111-111111114701'
const ACTOR = 'cccc0000-0000-4000-8000-111111114701'
const RESOURCE = 'dddd1111-1111-4111-8111-111111114701'
const NO_CARRY = 'a0000000-0000-4000-8000-000000000011'
const REVERSAL = 'a0000000-0000-4000-8000-000000000012'
const CARRY_OUT = 'a0000000-0000-4000-8000-000000000013'
const SIGNED = 'a0000000-0000-4000-8000-000000000014'
const CARRY_ONLY = 'a0000000-0000-4000-8000-000000000015'
const CARRY_POS = 'a0000000-0000-4000-8000-000000000016'
const E1 = 'b0000000-0000-4000-8000-000000000011'
const E2 = 'b0000000-0000-4000-8000-000000000012'
const E3 = 'b0000000-0000-4000-8000-000000000013'
const E4 = 'b0000000-0000-4000-8000-000000000014'
const NAME = 'Stylist Zero'
let pglite: ReturnType<typeof createReplayPglite>
let db: TenantDb
async function listItem(id: string) {
  const page = await listSalonStatements(db, T, { page: 1, pageSize: 20 })
  return page.items.find((item) => item.id === id)
}
async function detailOf(id: string) {
  return readSalonStatement(db, T, id, { page: 1, pageSize: 20 })
}
describe('salon statement zero precision', () => {
  beforeAll(async () => {
    pglite = createReplayPglite()
    db = drizzle(pglite) as unknown as TenantDb
    await pglite.exec(`
      CREATE TABLE commission_payouts (
        id uuid, tenant_id uuid DEFAULT '${T}', origin text DEFAULT 'salon', payout_no text,
        user_id uuid DEFAULT '${USER}', employee_name text DEFAULT '${NAME}',
        currency varchar(3) DEFAULT 'KWD', period_start date, period_end date, edition integer,
        status text DEFAULT 'approved', commissions_count integer, total_amount numeric(14,3),
        disposition text, approved_by uuid DEFAULT '${ACTOR}', paid_by uuid, paid_at timestamptz,
        approved_at timestamptz DEFAULT '2026-11-01T00:00:00Z',
        payment_method text, payment_reference text, settled_amount numeric(14,3),
        auto_posted boolean, posting_note text, created_by uuid DEFAULT '${ACTOR}',
        created_at timestamptz DEFAULT '2026-11-01T00:00:00Z'
      );
      CREATE TABLE salon_commission_entries (
        id uuid, tenant_id uuid DEFAULT '${T}', kind text, commission_amount numeric(14,3),
        posted_at timestamptz DEFAULT '2026-10-15T10:00:00Z',
        business_date date DEFAULT '2026-10-15', posting_zone text DEFAULT 'Asia/Kuwait',
        earning_branch_id uuid DEFAULT '${RESOURCE}', branch_id uuid DEFAULT '${RESOURCE}',
        source_sale_id uuid DEFAULT '${RESOURCE}', source_line_id uuid DEFAULT '${RESOURCE}',
        item_id uuid DEFAULT '${RESOURCE}', share_bps integer DEFAULT 10000, parent_id uuid);
      CREATE TABLE salon_statement_lines (tenant_id uuid DEFAULT '${T}',
        payout_id uuid, event_id uuid, carry_from_id uuid, claimed boolean DEFAULT true);
      CREATE TABLE salon_payroll_allocations (tenant_id uuid, payout_id uuid,
        slip_id uuid, currency varchar(3), payable numeric(14,3), difference numeric(14,3),
        created_at timestamptz, released_at timestamptz);
      CREATE TABLE salary_slips (tenant_id uuid, id uuid, slip_no text, payroll_run_id uuid);
      CREATE TABLE payroll_runs (tenant_id uuid, id uuid, run_no text);
    `)
    await pglite.exec(`
      INSERT INTO commission_payouts (id, payout_no, period_start, period_end, edition,
        commissions_count, total_amount, disposition)
      VALUES
        ('${NO_CARRY}', 'ST-011', '2026-10-01', '2026-10-31', 1, 1, 12.500, 'payable'),
        ('${REVERSAL}', 'ST-012', '2026-09-01', '2026-09-30', 1, 1, -5.250, 'carry_forward'),
        ('${CARRY_OUT}', 'ST-013', '2026-08-01', '2026-08-31', 1, 1, -3.000, 'carry_forward'),
        ('${SIGNED}', 'ST-014', '2026-10-01', '2026-10-31', 2, 2, 18.500, 'payable'),
        ('${CARRY_ONLY}', 'ST-015', '2026-11-01', '2026-11-30', 1, 1, 4.250, 'payable'),
        ('${CARRY_POS}', 'ST-016', '2026-07-01', '2026-07-31', 1, 1, 4.250, 'carry_forward');
      INSERT INTO salon_commission_entries (id, kind, commission_amount) VALUES
        ('${E1}', 'earn', 12.500), ('${E2}', 'return', -5.250),
        ('${E3}', 'earn', 20.750), ('${E4}', 'return', -2.250);
      INSERT INTO salon_statement_lines (payout_id, event_id, carry_from_id) VALUES
        ('${NO_CARRY}', '${E1}', NULL), ('${REVERSAL}', '${E2}', NULL),
        ('${SIGNED}', '${E3}', NULL), ('${SIGNED}', '${E4}', NULL),
        ('${SIGNED}', NULL, '${CARRY_OUT}'), ('${CARRY_ONLY}', NULL, '${CARRY_POS}');
    `)
  })
  afterAll(async () => {
    if (pglite) await pglite.close()
  })
  it('returns exact zero carryIn for a list item without a carry', async () => {
    expect(await listItem(NO_CARRY)).toMatchObject({
      id: NO_CARRY, net: '12.500', carryIn: '0.000', due: '12.500',
    })
  })
  it('returns exact zero gross for a reversal-only detail and keeps its digest', async () => {
    const detail = await detailOf(REVERSAL)
    expect(detail).not.toBeNull()
    expect(detail?.totals).toMatchObject({
      gross: '0.000', deductions: '5.250', net: '-5.250', carryIn: '0.000', due: '-5.250',
    })
    expect(detail?.reviewDigest).toBe(salonStatementReviewDigest({
      tenantId: T, statementId: REVERSAL, employeeId: USER, employeeName: NAME,
      currency: 'KWD', periodStart: '2026-09-01', periodEnd: '2026-09-30', edition: 1,
      events: [{ id: E2, amount: '-5.250', postingZone: 'Asia/Kuwait' }],
      carrySources: [],
      totals: { gross: '0.000', deductions: '5.250', net: '-5.250', carryIn: '0.000', due: '-5.250' },
    }))
  })
  it('returns exact zero net for a carry-only projection in list and detail', async () => {
    const listed = await listItem(CARRY_ONLY)
    const detail = await detailOf(CARRY_ONLY)
    expect({ listNet: listed?.net, detailNet: detail?.totals.net }).toEqual({
      listNet: '0.000', detailNet: '0.000',
    })
    expect(listed).toMatchObject({ carryIn: '4.250', due: '4.250' })
    expect(detail?.totals).toMatchObject({ carryIn: '4.250', due: '4.250' })
  })
  it('preserves signed nonzero list and detail totals and the canonical digest', async () => {
    expect(await listItem(SIGNED)).toMatchObject({
      net: '18.500', carryIn: '-3.000', due: '15.500',
    })
    const detail = await detailOf(SIGNED)
    expect(detail?.totals).toMatchObject({
      gross: '20.750', deductions: '2.250', net: '18.500', carryIn: '-3.000', due: '15.500',
    })
    expect(detail?.reviewDigest).toBe(salonStatementReviewDigest({
      tenantId: T, statementId: SIGNED, employeeId: USER, employeeName: NAME,
      currency: 'KWD', periodStart: '2026-10-01', periodEnd: '2026-10-31', edition: 2,
      events: [
        { id: E3, amount: '20.750', postingZone: 'Asia/Kuwait' },
        { id: E4, amount: '-2.250', postingZone: 'Asia/Kuwait' },
      ],
      carrySources: [{ id: CARRY_OUT, amount: '-3.000' }],
      totals: { gross: '20.750', deductions: '2.250', net: '18.500', carryIn: '-3.000', due: '15.500' },
    }))
  })
  it('gives equivalent decimal scales the same review digest', () => {
    const base = {
      tenantId: T, statementId: REVERSAL, employeeId: USER, employeeName: NAME,
      currency: 'KWD', periodStart: '2026-09-01', periodEnd: '2026-09-30', edition: 1,
      events: [{ id: E2, postingZone: 'Asia/Kuwait' }], carrySources: [{ id: CARRY_OUT }],
    }
    const sparse = salonStatementReviewDigest({ ...base,
      events: [{ ...base.events[0], amount: '-5.25' }],
      carrySources: [{ ...base.carrySources[0], amount: '-3' }],
      totals: { gross: '0', deductions: '5.25', net: '-5.25', carryIn: '0', due: '-5.25' } })
    const canonical = salonStatementReviewDigest({ ...base,
      events: [{ ...base.events[0], amount: '-5.250' }],
      carrySources: [{ ...base.carrySources[0], amount: '-3.000' }],
      totals: { gross: '0.000', deductions: '5.250', net: '-5.250', carryIn: '0.000',
        due: '-5.250' } })
    expect(sparse).toBe(canonical)
    expect(sparse).toMatch(/^[0-9a-f]{64}$/)
  })
})
