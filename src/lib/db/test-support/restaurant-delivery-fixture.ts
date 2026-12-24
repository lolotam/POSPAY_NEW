import type { PGlite } from '@electric-sql/pglite'
import type { Pool } from 'pg'
import { createHash } from 'crypto'
import type { DeliveryDayHours, WeeklyHours } from '@/lib/pos/delivery/types'

/**
 * Shared delivery fixture (spec 020, task T017).
 *
 * Seeds two restaurant companies (A and B), two branches each (A1/A2, B1/B2),
 * the five restaurant roles per company, active/inactive/absent delivery
 * policies, named areas, a dated closure, deterministic KWD monetary evidence
 * and a prepared register identity (warehouse, profile, shift and offline
 * device) for every branch. Raw SQL keeps the fixture usable on PGlite and on
 * an isolated local PostgreSQL pool.
 */

const FIXED_AT = '2026-12-19T00:00:00.000Z'
const TIMEZONE = 'Asia/Kuwait'

const DELIVERY_HOURS_JSON: WeeklyHours = {
  sunday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  monday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  tuesday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  wednesday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  thursday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  friday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
  saturday: { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] },
}

const CLOSED_DAY: DeliveryDayHours = { mode: 'closed' }

/** Deterministic monetary evidence of the delivery workflow. */
export const DELIVERY_FIXTURE_MONEY = {
  currency: 'KWD',
  hummusPrice: '1.250',
  hummusCost: '0.300',
  fattoushPrice: '1.000',
  fattoushCost: '0.250',
  // 4 x 1.250 Hummus + 1 x 1.000 Fattoush = eligible 6.000.
  basketHummusQuantity: 4,
  basketFattoushQuantity: 1,
  eligibleAmount: '6.000',
  // Below the active A1 minimum of 3.000.
  shortfallEligibleAmount: '2.500',
  shortfall: '0.500',
  activeFee: '0.750',
  activeMinimum: '3.000',
  activeFreeFrom: '8.000',
  inactiveFee: '1.000',
  inactiveMinimum: '5.000',
  a2Fee: '1.250',
  a2Minimum: '4.000',
  b1Fee: '0.900',
  b1Minimum: '2.000',
  b1FreeFrom: '10.000',
  amountDue: '6.750',
  closedLocalDate: '2026-12-31',
} as const

type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface FixtureRole {
  id: string
  role: string
  name: string
  email: string
}

export interface FixtureBranch {
  tenantId: string
  branchId: string
  code: string
  isDefault: boolean
  activityId: string
  timezone: string
  warehouseId: string
  posProfileId: string
  openingEntryId: string
  deviceId: string
  receiptPrefix: string
  keyThumbprint: string
  register: {
    tenantId: string
    branchId: string
    warehouseId: string
    posProfileId: string
    openingEntryId: string
    deviceId: string
    userId: string
    receiptPrefix: string
    keyThumbprint: string
  }
  items: {
    hummus: { id: string; name: string; sku: string; sellingPrice: string; costPrice: string }
    fattoush: { id: string; name: string; sku: string; sellingPrice: string; costPrice: string }
  }
}

export interface FixturePolicy {
  tenantId: string
  branchId: string
  isActive: boolean
  revision: number
  weeklyHours: WeeklyHours | null
  activatedAt: string | Date | null
  updatedBy: string
  updatedAt: string | Date
}

export interface FixtureArea {
  id: string
  tenantId: string
  branchId: string
  nameAr: string
  nameEn: string
  normalizedNameAr: string
  normalizedNameEn: string
  fee: string
  minimumOrder: string | null
  freeDeliveryFrom: string | null
  isActive: boolean
}

export interface FixtureCalendarException {
  id: string
  tenantId: string
  branchId: string
  localDate: string
  hours: DeliveryDayHours
}

export interface FixtureTenant {
  tenantId: string
  slug: string
  name: string
  activityId: string
  roles: {
    owner: FixtureRole
    manager: FixtureRole
    cashier: FixtureRole
    waiter: FixtureRole
    chef: FixtureRole
  }
  branches: { first: FixtureBranch; second: FixtureBranch }
}

export interface FixturePolicyResult {
  tenantId: string
  branchId: string
  isActive: boolean
  revision: number
  weeklyHours: WeeklyHours | null
  activatedAt: string | Date | null
  updatedBy: string
  updatedAt: string | Date
}

export async function seedRestaurantDeliveryFixture(pg: PGlite | Pool, suffix = '') {
  const query: Query = (sql, values) =>
    (pg as PGlite).query(sql, values) as unknown as Promise<{ rows: Record<string, unknown>[] }>
  const one = async <T extends Record<string, unknown>>(sql: string, values?: unknown[]): Promise<T> => {
    const result = await query(sql, values)
    return result.rows[0] as T
  }

  const policies: {
    a1: FixturePolicy | null
    a2: FixturePolicy | null
    b1: FixturePolicy | null
    b2: FixturePolicy | null
  } = { a1: null, a2: null, b1: null, b2: null }
  const areas: {
    a1Active: FixtureArea | null
    a1Inactive: FixtureArea | null
    a2Active: FixtureArea | null
    b1Active: FixtureArea | null
  } = { a1Active: null, a1Inactive: null, a2Active: null, b1Active: null }
  const exceptions: { a1Closed: FixtureCalendarException | null } = { a1Closed: null }

  async function company(base: string): Promise<FixtureTenant> {
    const slug = base + suffix
    const tenant = await one<{ id: string }>(
      `insert into tenants(slug, name, email, currency, business_type)
       values ($1, $1, $2, 'KWD', 'restaurant') returning id`,
      [slug, slug + '@example.test'],
    )
    const tenantId = tenant.id
    const activity = await one<{ id: string }>(
      `insert into activities(tenant_id, name, business_type, is_default)
       values ($1, 'Restaurant', 'restaurant', true) returning id`,
      [tenantId],
    )
    const activityId = activity.id

    async function role(roleName: string): Promise<FixtureRole> {
      const email = roleName + '@' + slug + '.test'
      const user = await one<{ id: string }>(
        `insert into users(tenant_id, full_name, email, password_hash, role, access_mode)
         values ($1, $2, $3, 'fixture', $4, 'company') returning id`,
        [tenantId, roleName + ' ' + base, email, roleName],
      )
      return { id: user.id, role: roleName, name: roleName + ' ' + base, email }
    }
    const owner = await role('owner')
    const manager = await role('manager')
    const cashier = await role('cashier')
    const waiter = await role('waiter')
    const chef = await role('chef')
    const roles = { owner, manager, cashier, waiter, chef }

    async function branch(code: string, isDefault: boolean): Promise<FixtureBranch> {
      const branch = await one<{ id: string }>(
        `insert into branches(tenant_id, activity_id, name, code, timezone, is_default)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenantId, activityId, code, code, TIMEZONE, isDefault],
      )
      const branchId = branch.id
      const warehouse = await one<{ id: string }>(
        `insert into warehouses(tenant_id, branch_id, name, code, is_default)
         values ($1, $2, $3, $4, $5) returning id`,
        [tenantId, branchId, code, code, isDefault],
      )
      const warehouseId = warehouse.id
      const profile = await one<{ id: string }>(
        `insert into pos_profiles(tenant_id, branch_id, warehouse_id, name, code, status, is_default)
         values ($1, $2, $3, $4, $5, 'active', $6) returning id`,
        [tenantId, branchId, warehouseId, code + '-REG', code + '-R', isDefault],
      )
      const posProfileId = profile.id
      await query(
        `insert into pos_profile_users(tenant_id, pos_profile_id, user_id)
         values ($1, $2, $3)`,
        [tenantId, posProfileId, cashier.id],
      )
      for (const paymentMethod of ['cash', 'card', 'knet']) {
        await query(
          `insert into pos_profile_payment_methods(tenant_id, pos_profile_id, payment_method)
           values ($1, $2, $3)`,
          [tenantId, posProfileId, paymentMethod],
        )
      }
      const shift = await one<{ id: string }>(
        `insert into pos_opening_entries(tenant_id, branch_id, warehouse_id, user_id, pos_profile_id, entry_number)
         values ($1, $2, $3, $4, $5, $6) returning id`,
        [tenantId, branchId, warehouseId, cashier.id, posProfileId, code + '-SHIFT-1'],
      )
      const openingEntryId = shift.id
      await query(
        `insert into pos_opening_balances(tenant_id, opening_entry_id, payment_method, opening_amount)
         values ($1, $2, 'cash', '100.000')`,
        [tenantId, openingEntryId],
      )
      const keyThumbprint = createHash('sha256').update('delivery-fixture-key:' + slug + ':' + code).digest('hex')
      const receiptPrefix = createHash('sha256').update('delivery-fixture-receipt:' + slug + ':' + code).digest('hex').slice(0, 8).toUpperCase()
      const device = await one<{ id: string }>(
        `insert into pos_offline_devices(tenant_id, activity_id, branch_id, pos_profile_id, label,
           receipt_prefix, public_key, key_thumbprint, enrolled_by)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) returning id`,
        [
          tenantId,
          activityId,
          branchId,
          posProfileId,
          code + '-DEVICE',
          receiptPrefix,
          JSON.stringify({ kty: 'EC', crv: 'P-256', fixture: code }),
          keyThumbprint,
          owner.id,
        ],
      )
      const deviceId = device.id

      const hummus = await one<{ id: string }>(
        `insert into items(tenant_id, name, sku, selling_price, cost_price)
         values ($1, 'Hummus', $2, $3, $4) returning id`,
        [tenantId, code + '-H', DELIVERY_FIXTURE_MONEY.hummusPrice, DELIVERY_FIXTURE_MONEY.hummusCost],
      )
      const fattoush = await one<{ id: string }>(
        `insert into items(tenant_id, name, sku, selling_price, cost_price)
         values ($1, 'Fattoush', $2, $3, $4) returning id`,
        [tenantId, code + '-F', DELIVERY_FIXTURE_MONEY.fattoushPrice, DELIVERY_FIXTURE_MONEY.fattoushCost],
      )

      return {
        tenantId,
        branchId,
        code,
        isDefault,
        activityId,
        timezone: TIMEZONE,
        warehouseId,
        posProfileId,
        openingEntryId,
        deviceId,
        receiptPrefix,
        keyThumbprint,
        register: {
          tenantId,
          branchId,
          warehouseId,
          posProfileId,
          openingEntryId,
          deviceId,
          userId: cashier.id,
          receiptPrefix,
          keyThumbprint,
        },
        items: {
          hummus: { id: hummus.id, name: 'Hummus', sku: code + '-H', sellingPrice: DELIVERY_FIXTURE_MONEY.hummusPrice, costPrice: DELIVERY_FIXTURE_MONEY.hummusCost },
          fattoush: { id: fattoush.id, name: 'Fattoush', sku: code + '-F', sellingPrice: DELIVERY_FIXTURE_MONEY.fattoushPrice, costPrice: DELIVERY_FIXTURE_MONEY.fattoushCost },
        },
      }
    }

    const first = await branch(base.toUpperCase() + '1', true)
    const second = await branch(base.toUpperCase() + '2', false)
    return { tenantId, slug, name: slug, activityId, roles, branches: { first, second } }
  }

  async function insertPolicy(
    branch: FixtureBranch,
    updatedBy: string,
    input: { revision: number; isActive: boolean; weeklyHours: WeeklyHours | null; activatedAt: string | null },
  ): Promise<FixturePolicy> {
    const row = await one<{
      tenant_id: string
      branch_id: string
      is_active: boolean
      revision: number
      weekly_hours: WeeklyHours | null
      activated_at: string | Date | null
      updated_by: string
      updated_at: string | Date
    }>(
      `insert into restaurant_delivery_policies
         (tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by, updated_at)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
       returning tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by, updated_at`,
      [
        branch.tenantId,
        branch.branchId,
        input.isActive,
        input.revision,
        input.weeklyHours === null ? null : JSON.stringify(input.weeklyHours),
        input.activatedAt,
        updatedBy,
        FIXED_AT,
      ],
    )
    return {
      tenantId: row.tenant_id,
      branchId: row.branch_id,
      isActive: row.is_active,
      revision: row.revision,
      weeklyHours: row.weekly_hours,
      activatedAt: row.activated_at,
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    }
  }

  async function insertArea(
    branch: FixtureBranch,
    input: {
      nameAr: string
      nameEn: string
      fee: string
      minimumOrder: string | null
      freeDeliveryFrom: string | null
      isActive: boolean
    },
  ): Promise<FixtureArea> {
    const row = await one<{
      id: string
      tenant_id: string
      branch_id: string
      name_ar: string
      name_en: string
      normalized_name_ar: string
      normalized_name_en: string
      fee: string
      minimum_order: string | null
      free_delivery_from: string | null
      is_active: boolean
    }>(
      `insert into restaurant_delivery_areas
         (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
          fee, minimum_order, free_delivery_from, is_active, updated_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       returning id, tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
         fee, minimum_order, free_delivery_from, is_active`,
      [
        branch.tenantId,
        branch.branchId,
        input.nameAr,
        input.nameEn,
        normalizeName(input.nameAr),
        normalizeName(input.nameEn),
        input.fee,
        input.minimumOrder,
        input.freeDeliveryFrom,
        input.isActive,
        FIXED_AT,
      ],
    )
    return {
      id: row.id,
      tenantId: row.tenant_id,
      branchId: row.branch_id,
      nameAr: row.name_ar,
      nameEn: row.name_en,
      normalizedNameAr: row.normalized_name_ar,
      normalizedNameEn: row.normalized_name_en,
      fee: row.fee,
      minimumOrder: row.minimum_order,
      freeDeliveryFrom: row.free_delivery_from,
      isActive: row.is_active,
    }
  }

  const a = await company('delivery-a')
  const b = await company('delivery-b')
  const a1 = a.branches.first
  const a2 = a.branches.second
  const b1 = b.branches.first
  const b2 = b.branches.second

  // A1: active policy revision 3, two areas (one active with the complete tariff,
  // one inactive historic area) and a dated closure.
  policies.a1 = await insertPolicy(a1, a.roles.manager.id, {
    revision: 3,
    isActive: true,
    weeklyHours: DELIVERY_HOURS_JSON,
    activatedAt: FIXED_AT,
  })
  areas.a1Active = await insertArea(a1, {
    nameAr: 'السالمية',
    nameEn: 'Salmiya',
    fee: DELIVERY_FIXTURE_MONEY.activeFee,
    minimumOrder: DELIVERY_FIXTURE_MONEY.activeMinimum,
    freeDeliveryFrom: DELIVERY_FIXTURE_MONEY.activeFreeFrom,
    isActive: true,
  })
  areas.a1Inactive = await insertArea(a1, {
    nameAr: 'السالمية القديمة',
    nameEn: 'Old Salmiya',
    fee: DELIVERY_FIXTURE_MONEY.inactiveFee,
    minimumOrder: DELIVERY_FIXTURE_MONEY.inactiveMinimum,
    freeDeliveryFrom: null,
    isActive: false,
  })
  const exception = await one<{
    id: string
    tenant_id: string
    branch_id: string
    local_date: string
    hours: DeliveryDayHours
  }>(
    `insert into restaurant_delivery_calendar_exceptions
       (tenant_id, branch_id, local_date, hours, updated_at)
     values ($1, $2, $3, $4::jsonb, $5)
     returning id, tenant_id, branch_id, local_date, hours`,
    [
      a1.tenantId,
      a1.branchId,
      DELIVERY_FIXTURE_MONEY.closedLocalDate,
      JSON.stringify(CLOSED_DAY),
      FIXED_AT,
    ],
  )
  exceptions.a1Closed = {
    id: exception.id,
    tenantId: exception.tenant_id,
    branchId: exception.branch_id,
    localDate: exception.local_date,
    hours: exception.hours,
  }

  // A2: inactive policy revision 1 with one area.
  policies.a2 = await insertPolicy(a2, a.roles.manager.id, {
    revision: 1,
    isActive: false,
    weeklyHours: DELIVERY_HOURS_JSON,
    activatedAt: null,
  })
  areas.a2Active = await insertArea(a2, {
    nameAr: 'حولي',
    nameEn: 'Hawally',
    fee: DELIVERY_FIXTURE_MONEY.a2Fee,
    minimumOrder: DELIVERY_FIXTURE_MONEY.a2Minimum,
    freeDeliveryFrom: null,
    isActive: true,
  })

  // B1: active policy revision 2 with one area carrying the same labels as A1
  // (two tenants with identical area names) and its own tariff.
  policies.b1 = await insertPolicy(b1, b.roles.manager.id, {
    revision: 2,
    isActive: true,
    weeklyHours: DELIVERY_HOURS_JSON,
    activatedAt: FIXED_AT,
  })
  areas.b1Active = await insertArea(b1, {
    nameAr: 'السالمية',
    nameEn: 'Salmiya',
    fee: DELIVERY_FIXTURE_MONEY.b1Fee,
    minimumOrder: DELIVERY_FIXTURE_MONEY.b1Minimum,
    freeDeliveryFrom: DELIVERY_FIXTURE_MONEY.b1FreeFrom,
    isActive: true,
  })

  // B2: deliberately no policy row.
  policies.b2 = null

  return {
    suffix,
    money: DELIVERY_FIXTURE_MONEY,
    timezone: TIMEZONE,
    fixedAt: FIXED_AT,
    tenants: { a, b },
    a,
    b,
    a1,
    a2,
    b1,
    b2,
    policies,
    areas,
    exceptions,
    roles: { a: a.roles, b: b.roles },
    // Convenience aliases used by authorization tests.
    ownerA: a.roles.owner,
    managerA: a.roles.manager,
    cashierA: a.roles.cashier,
    waiterA: a.roles.waiter,
    chefA: a.roles.chef,
    ownerB: b.roles.owner,
    managerB: b.roles.manager,
    cashierB: b.roles.cashier,
    waiterB: b.roles.waiter,
    chefB: b.roles.chef,
  }
}
