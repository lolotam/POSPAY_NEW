import { randomBytes, randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'
import type { PGlite } from '@electric-sql/pglite'

export const calendar = {
  split: '2026-12-12T20:05:00.000Z',
  spring: ['2026-03-08T06:59:59.999Z', '2026-03-08T07:00:00Z'],
  fall: ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z'],
}

export function signingFixture() {
  return {
    ATTENDANCE_QR_ACTIVE_KID: 'first',
    ATTENDANCE_QR_HMAC_KEYS: JSON.stringify({
      first: randomBytes(32).toString('base64'),
      second: randomBytes(32).toString('base64'),
    }),
  }
}

async function company(pg: PGlite, slug: string, timezone: string) {
  const db = drizzle(pg)
  const tenantId = randomUUID()
  await pg.query(`insert into tenants(id,slug,name,email,business_type,timezone)
    values ($1,$2,$2,$3,'retail',$4)`, [tenantId,slug,slug+'@example.test',timezone])
  const [salon, retail, retired] = await db.insert(schema.activities).values([
    { tenantId, name: 'Salon', businessType: 'salon' },
    { tenantId, name: 'Shop', businessType: 'retail', isDefault: true },
    { tenantId, name: 'Former', businessType: 'salon', isActive: false },
  ]).returning()
  async function branch(code: string, activityId = salon.id, zone?: string, isActive = true) {
    const id = randomUUID()
    await pg.query(
      `insert into branches(id,tenant_id,code,name,activity_id,timezone,is_active,is_default)
       values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, tenantId, code, code, activityId, zone ?? null, isActive, code === 'shop'],
    )
    return id
  }
  const shop = await branch('shop', retail.id)
  const branchId = await branch('first')
  const second = await branch('second', salon.id, 'Asia/Dubai')
  const inactiveBranch = await branch('inactive', salon.id, undefined, false)
  const inactiveParent = await branch('former', retired.id)

  async function person(role: 'manager' | 'cashier' | 'owner' | 'hr_manager', scope: string,
    profile?: 'active' | 'suspended', active = true, accountId?: string) {
    const id = randomUUID()
    // Name only columns that exist at the fixture's historical migration boundary,
    // so a future users column (0193 contact_phone) never leaks into the seed.
    await pg.query(
      `insert into users(id, tenant_id, role, account_id, is_active, email, password_hash, full_name, access_mode)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, tenantId, role, accountId ?? null, active, id + '@example.test',
        randomUUID(), role, scope === 'company' ? 'company' : 'scoped'],
    )
    if (scope !== 'company' && scope !== 'empty') {
      await db.insert(schema.userScopes).values({
        tenantId, userId: id, ...(scope === 'activity' ? { activityId: salon.id } : { branchId: scope }),
      })
    }
    if (profile) await db.insert(schema.employeeProfiles).values({ tenantId, userId: id, employmentStatus: profile })
    return id
  }
  async function linked(active = true) {
    const accountId = randomUUID()
    await db.insert(schema.accounts).values({
      id: accountId, email: accountId + '@example.test', passwordHash: randomUUID(), fullName: 'Linked',
    })
    const [membership] = await db.insert(schema.accountTenants).values({ tenantId, accountId, isActive: active }).returning()
    const id = await person('cashier', branchId, 'active', true, accountId)
    return { id, accountId, membershipId: membership.id }
  }
  const employee = await person('cashier', branchId, 'active')
  const manager = await person('manager', branchId)
  return {
    tenantId, branchId, second, shop, inactiveBranch, inactiveParent, employee, manager, person, linked,
    owner: await person('owner', 'company'),
    managerWithProfile: await person('manager', branchId, 'active'),
    activityManager: await person('manager', 'activity'),
    display: await person('cashier', branchId),
    colleague: await person('cashier', 'activity', 'active'),
    companyUser: await person('cashier', 'company', 'active'),
    otherBranch: await person('cashier', second, 'active'),
    suspended: await person('cashier', branchId, 'suspended'),
    inactive: await person('cashier', branchId, 'active', false),
    empty: await person('cashier', 'empty', 'active'),
    member: await linked(), revoked: await linked(false),
    session: (id: string = employee, accountId?: string) => ({ user: { id, tenantId, accountId } }),
  }
}

export async function attendanceFixture(until?: string) {
  const pg = await createMigratedPglite({ until })
  try {
    const a = await company(pg, 'salon-a', 'Asia/Kuwait')
    const b = await company(pg, 'salon-b', 'America/New_York')
    // Override only the isolated session's unqualified clock, including inside transactions.
    await pg.exec(`CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE sql VOLATILE
      AS $$ SELECT current_setting('fixture.instant')::timestamptz $$;
      SET search_path TO public, pg_catalog`)
    let instant = calendar.split
    const setTime = async (value: string) => {
      const result = await pg.query("SELECT set_config('fixture.instant',$1,false)", [value])
      instant = value
      return result
    }
    await setTime(calendar.split)
    const pool = pgliteAsPool(pg)
    return { pg, a, b, setTime, pool, now: () => instant }
  } catch (error) {
    await pg.close()
    throw error
  }
}

export type Fixture = Awaited<ReturnType<typeof attendanceFixture>>
export type Company = Fixture['a']

export async function interval(pg: PGlite, c: Company, closed = false) {
  const id = randomUUID()
  await pg.query(`INSERT INTO attendance_records
    (id, tenant_id, user_id, branch_id, clock_in_at, clock_in_timezone, clock_in_local_date,
      clock_in_local_time, clock_in_offset_minutes)
    VALUES ($1,$2,$3,$4,'2026-12-11 23:00Z','UTC','2026-12-11','23:00',0)`,
  [id, c.tenantId, c.employee, c.branchId])
  if (closed) await pg.query(`UPDATE attendance_records SET clock_out_at='2026-12-12 00:01Z',
    clock_out_timezone='UTC', clock_out_local_date='2026-12-12', clock_out_local_time='00:01',
    clock_out_offset_minutes=0 WHERE tenant_id=$1 AND id=$2`, [c.tenantId, id])
  return id
}

export function evidence(pg: PGlite, c: Company, id: string, manual: boolean,
  change: Record<string, unknown> = {}) {
  const start = manual ? '2026-12-12 00:05Z' : '2026-12-11 23:00Z'
  const row = {
    tenant_id: c.tenantId, user_id: c.employee, branch_id: c.branchId, attendance_id: id,
    action: manual ? 'clock_out' : 'clock_in', source: manual ? 'manual' : 'qr',
    recorded_by: manual ? c.manager : c.employee, reason: manual ? 'Missed scan' : null,
    occurred_at: manual ? '2026-12-12 00:01Z' : start, recorded_at: start, window_start: start,
    window_end: manual ? '2026-12-12 00:05:30Z' : '2026-12-11 23:00:30Z',
    window_seconds: 30, signing_key_id: manual ? null : 'first', token_version: manual ? null : 1,
    ...change,
  }
  return pg.query(`INSERT INTO attendance_window_consumptions (${Object.keys(row).join(',')})
    VALUES (${Object.keys(row).map((_, i) => '$' + (i + 1)).join(',')})`, Object.values(row))
}
