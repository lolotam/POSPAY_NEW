// src/lib/payroll/test-support/fixtures.ts
import {randomUUID} from 'node:crypto'
import type {Company, Fixture} from '@/lib/attendance/test-support/fixtures'

export interface SeededEmployee { userId: string, profileId: string, department: string, baseSalary: string }
export interface LockBarrier { entered: Promise<void>, signal: () => void, wait: () => Promise<void>, release: () => void }

export function createLockBarrier(): LockBarrier {
  let signal = (): void => undefined
  let release = (): void => undefined
  const entered = new Promise<void>(resolve => { signal = () => resolve() })
  const gate = new Promise<void>(resolve => { release = () => resolve() })
  return {entered, signal, wait: () => gate, release}
}

async function withTenantTx<T>(
  fixture: Fixture,
  tenantId: string,
  fn: (tx: Parameters<Parameters<Fixture['pg']['transaction']>[0]>[0]) => Promise<T>,
): Promise<T> {
  return fixture.pg.transaction(async (tx) => {
    await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
    await tx.query(`select set_config('app.branch_ids', '*', true)`)
    return fn(tx)
  })
}

async function setSalonTenant(fixture: Fixture, company: Company): Promise<void> {
  await withTenantTx(fixture, company.tenantId, async tx => {
    const updated = await tx.query<{business_type: string}>(
      `update tenants set business_type = 'salon', currency = 'KWD' where id = $1 returning business_type`,
      [company.tenantId]
    )
    const row = updated.rows[0]
    if (!row || updated.rows.length !== 1 || row.business_type !== 'salon') {
      throw new Error(`Expected tenant ${company.tenantId} business_type to persist as salon`)
    }
  })
}

export async function seedMonthlyEmployee(
  fixture: Fixture,
  company: Company,
  options: {userId?: string, department?: string, baseSalary?: string} = {}
): Promise<SeededEmployee> {
  const userId = options.userId ?? company.employee
  const department = options.department ?? 'Support'
  const baseSalary = options.baseSalary ?? '300.000'
  const profileId = await withTenantTx(fixture, company.tenantId, async tx => {
    const updated = await tx.query<{id: string}>(
      `update employee_profiles set department = $3, base_salary = $4, salary_frequency = 'monthly'
       where tenant_id = $1 and user_id = $2 returning id`,
      [company.tenantId, userId, department, baseSalary]
    )
    const profile = updated.rows[0]
    if (!profile || updated.rows.length !== 1) {
      throw new Error(`Expected 1 existing employee_profiles row for tenant ${company.tenantId} and user ${userId}, updated ${updated.rows.length}`)
    }
    return profile.id
  })
  return {userId, profileId, department, baseSalary}
}

export async function seedSupportEmployees(fixture: Fixture): Promise<{a: SeededEmployee, b: SeededEmployee}> {
  await setSalonTenant(fixture, fixture.a)
  await setSalonTenant(fixture, fixture.b)
  const a = await seedMonthlyEmployee(fixture, fixture.a)
  const b = await seedMonthlyEmployee(fixture, fixture.b)
  return {a, b}
}

function addUtcDays(year: number, month: number, dayOffset: number): string {
  return new Date(Date.UTC(year, month - 1, 1 + dayOffset)).toISOString().slice(0, 10)
}

export async function transferEmployeeBranch(
  fixture: Fixture,
  company: Company,
  userId: string,
  fromBranchId: string,
  toBranchId: string
): Promise<void> {
  await withTenantTx(fixture, company.tenantId, async tx => {
    const updated = await tx.query<{branch_id: string}>(
      `update user_scopes set branch_id = $3
       where tenant_id = $1 and user_id = $2 and branch_id = $4
       returning branch_id`,
      [company.tenantId, userId, toBranchId, fromBranchId]
    )
    if (updated.rows.length !== 1) {
      throw new Error(`Expected 1 user_scopes row for tenant ${company.tenantId}, user ${userId}, and branch ${fromBranchId}, updated ${updated.rows.length}`)
    }
  })
}

export async function seedScaleStaff(
  fixture: Fixture,
  company: Company,
  options: {count?: number, department?: string, baseSalary?: string, transferFirstToSecond?: boolean} = {}
): Promise<SeededEmployee[]> {
  const count = options.count ?? 50
  const department = options.department ?? 'Scale'
  const baseSalary = options.baseSalary ?? '300.000'
  const transferFirstToSecond = options.transferFirstToSecond ?? false
  if (!Number.isInteger(count) || count < 0) {
    throw new Error(`Expected non-negative integer count, received ${count}`)
  }

  const eastCount = Math.ceil(count / 2)
  const staff: SeededEmployee[] = []
  for (let i = 0; i < count; i += 1) {
    const branchId = i < eastCount ? company.branchId : company.second
    const userId = await company.person('cashier', branchId, 'active')
    staff.push(await seedMonthlyEmployee(fixture, company, {userId, department, baseSalary}))
  }

  if (transferFirstToSecond && staff.length > 0) {
    const first = staff[0]
    const definitionId = randomUUID()
    const shiftName = `Scale Transfer ${definitionId.slice(0, 8)}`
    await withTenantTx(fixture, company.tenantId, async tx => {
      await tx.query(
        `insert into attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired)
         values ($1, $2, 1, $3, $4, $5, '08:00', '16:00', false)`,
        [company.tenantId, company.owner, company.branchId, definitionId, shiftName]
      )
      await tx.query(
        `insert into attendance_occurrences (
           tenant_id, published_by, published_at, branch_id, user_id, definition_id,
           definition_version, name, working_date, end_date, time_zone, start_time, end_time,
           start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
         ) values (
           $1, $2, '2026-08-15Z', $3, $4, $5,
           1, $6, '2026-09-10', '2026-09-10', 'UTC', '08:00', '16:00',
           0, 0, '2026-09-10 08:00Z', '2026-09-10 16:00Z', 0, 1
         )`,
        [company.tenantId, company.owner, company.branchId, first.userId, definitionId, shiftName]
      )
    })
    await transferEmployeeBranch(fixture, company, first.userId, company.branchId, company.second)
  }

  return staff
}

export async function seedOver50PeriodIdentities(
  fixture: Fixture,
  company: Company,
  options: {userId?: string, branchId?: string, year?: number, month?: number, count?: number} = {}
): Promise<{userId: string, profileId: string, branchId: string, occurrenceIds: string[], from: string, to: string}> {
  const year = options.year ?? 2026
  const month = options.month ?? 10
  const count = options.count ?? 56
  const branchId = options.branchId ?? company.branchId
  if (!Number.isInteger(count) || count < 1 || count > 366) {
    throw new Error(`Expected count between 1 and 366, received ${count}`)
  }

  let userId: string
  let profileId: string
  if (options.userId === undefined) {
    userId = await company.person('cashier', branchId, 'active')
    const seeded = await seedMonthlyEmployee(fixture, company, {userId, department: 'Pagination'})
    profileId = seeded.profileId
  } else {
    const existingUserId = options.userId
    userId = existingUserId
    profileId = await withTenantTx(fixture, company.tenantId, async tx => {
      const result = await tx.query<{id: string}>(
        `select id from employee_profiles where tenant_id = $1 and user_id = $2`,
        [company.tenantId, existingUserId]
      )
      const row = result.rows[0]
      if (!row || result.rows.length !== 1) {
        throw new Error(`Expected 1 existing employee_profiles row for tenant ${company.tenantId} and user ${existingUserId}, found ${result.rows.length}`)
      }
      return row.id
    })
  }

  const morningId = randomUUID()
  const afternoonId = randomUUID()
  const shifts = [
    {id: morningId, name: `Pagination Morning ${morningId.slice(0, 8)}`, startTime: '08:00', endTime: '12:00'},
    {id: afternoonId, name: `Pagination Afternoon ${afternoonId.slice(0, 8)}`, startTime: '14:00', endTime: '18:00'},
  ] as const
  const from = addUtcDays(year, month, 0)
  const to = addUtcDays(year, month, count - 1)
  const publishedAt = `${addUtcDays(year, month, -30)}T00:00:00Z`
  const occurrenceIds: string[] = []

  // attendance_occurrences_day enforces one active occurrence per (tenant_id, user_id, working_date),
  // so active occurrences span consecutive calendar dates starting at YYYY-MM-01 (within MAX_ROSTER_DAYS).
  await withTenantTx(fixture, company.tenantId, async tx => {
    for (const shift of shifts) {
      await tx.query(
        `insert into attendance_shift_definitions (tenant_id, updated_by, version, branch_id, id, name, start_time, end_time, retired)
         values ($1, $2, 1, $3, $4, $5, $6, $7, false)`,
        [company.tenantId, company.owner, branchId, shift.id, shift.name, shift.startTime, shift.endTime]
      )
    }
    for (let i = 0; i < count; i += 1) {
      const shift = shifts[i % shifts.length]
      const workingDate = addUtcDays(year, month, i)
      const occurrenceId = randomUUID()
      occurrenceIds.push(occurrenceId)
      await tx.query(
        `insert into attendance_occurrences (
           id, tenant_id, published_by, published_at, branch_id, user_id, definition_id,
           definition_version, name, working_date, end_date, time_zone, start_time, end_time,
           start_offset_minutes, end_offset_minutes, starts_at, ends_at, grace_minutes, policy_version
         ) values (
           $1, $2, $3, $4, $5, $6, $7,
           1, $8, $9, $9, 'UTC', $10, $11,
           0, 0, $12, $13, 0, 1
         )`,
        [
          occurrenceId,
          company.tenantId,
          company.owner,
          publishedAt,
          branchId,
          userId,
          shift.id,
          shift.name,
          workingDate,
          shift.startTime,
          shift.endTime,
          `${workingDate} ${shift.startTime}Z`,
          `${workingDate} ${shift.endTime}Z`,
        ]
      )
    }
  })

  return {userId, profileId, branchId, occurrenceIds, from, to}
}
