import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

/**
 * Two tenants with independent branches, warehouses, master data, catalogues
 * and documents, for the tenant-scoped reference suites of spec 007.
 *
 * Tenant A has two branches (A1 and A2) so a branch-scoped actor can be given a
 * same-tenant reference that is outside their scope. Tenant B owns an
 * equivalent set of rows with different identifiers.
 *
 * This file lives outside `__tests__` on purpose: Jest discovers every file of
 * a `__tests__` folder as a suite.
 */

/** The identifiers of the fixture. Every id is a valid uuid that no row uses twice. */
export const IDS = {
  tenantA: '0a000000-0000-4000-8000-000000000001',
  tenantB: '0b000000-0000-4000-8000-000000000002',

  activityA: '0a000000-0000-4000-8000-000000000010',
  branchA1: '0a000000-0000-4000-8000-000000000011',
  branchA2: '0a000000-0000-4000-8000-000000000012',
  activityB: '0b000000-0000-4000-8000-000000000020',
  branchB1: '0b000000-0000-4000-8000-000000000021',

  warehouseA1: '0a000000-0000-4000-8000-000000000031',
  warehouseA2: '0a000000-0000-4000-8000-000000000032',
  warehouseB1: '0b000000-0000-4000-8000-000000000033',

  ownerA: '0a000000-0000-4000-8000-000000000041',
  branchUserA: '0a000000-0000-4000-8000-000000000042',
  activityUserA: '0a000000-0000-4000-8000-000000000043',
  emptyUserA: '0a000000-0000-4000-8000-000000000044',
  ownerB: '0b000000-0000-4000-8000-000000000045',
  otherUserA: '0a000000-0000-4000-8000-000000000046',

  customerA: '0a000000-0000-4000-8000-000000000051',
  customerB: '0b000000-0000-4000-8000-000000000052',

  vehicleA: '0a000000-0000-4000-8000-000000000061',
  vehicleB: '0b000000-0000-4000-8000-000000000062',

  costCenterA: '0a000000-0000-4000-8000-000000000071',
  costCenterB: '0b000000-0000-4000-8000-000000000072',

  serviceTypeA: '0a000000-0000-4000-8000-000000000081',
  serviceTypeB: '0b000000-0000-4000-8000-000000000082',

  itemA: '0a000000-0000-4000-8000-000000000091',
  itemB: '0b000000-0000-4000-8000-000000000092',

  insuranceCompanyA: '0a000000-0000-4000-8000-000000000101',
  insuranceCompanyB: '0b000000-0000-4000-8000-000000000102',
  assessorA: '0a000000-0000-4000-8000-000000000111',
  assessorB: '0b000000-0000-4000-8000-000000000112',

  workOrderA1: '0a000000-0000-4000-8000-000000000121',
  workOrderA2: '0a000000-0000-4000-8000-000000000122',
  workOrderB: '0b000000-0000-4000-8000-000000000123',

  appointmentA: '0a000000-0000-4000-8000-000000000131',
  appointmentB: '0b000000-0000-4000-8000-000000000132',

  estimateA: '0a000000-0000-4000-8000-000000000141',
  estimateB: '0b000000-0000-4000-8000-000000000142',
  estimateLineA: '0a000000-0000-4000-8000-000000000143',
  estimateLineB: '0b000000-0000-4000-8000-000000000144',

  inspectionA: '0a000000-0000-4000-8000-000000000151',
  inspectionA2: '0a000000-0000-4000-8000-000000000152',

  vehicleTypeSystem: '0a000000-0000-4000-8000-000000000161',
  vehicleTypeA: '0a000000-0000-4000-8000-000000000162',
  vehicleTypeB: '0b000000-0000-4000-8000-000000000163',

  diagramViewA: '0a000000-0000-4000-8000-000000000171',
  diagramViewB: '0b000000-0000-4000-8000-000000000172',

  templateSystem: '0a000000-0000-4000-8000-000000000181',
  templateA: '0a000000-0000-4000-8000-000000000182',
  templateB: '0b000000-0000-4000-8000-000000000183',

  categorySystem: '0a000000-0000-4000-8000-000000000191',
  categoryA: '0a000000-0000-4000-8000-000000000192',
  categoryB: '0b000000-0000-4000-8000-000000000193',

  checklistItemSystem: '0a000000-0000-4000-8000-0000000001a1',
  checklistItemA: '0a000000-0000-4000-8000-0000000001a2',
  checklistItemB: '0b000000-0000-4000-8000-0000000001a3',

  estimateTemplateA: '0a000000-0000-4000-8000-0000000001b1',
  estimateTemplateB: '0b000000-0000-4000-8000-0000000001b2',

  /** A well-formed identifier that names no row of any tenant. */
  missing: '00000000-0000-4000-8000-0000000000ff',
} as const

export type TenantReferenceIds = typeof IDS

/** The pool look-alike the suites hand to `jest.mock('@/lib/db/pool')`. */
export type TenantReferencePool = ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

export interface TenantReferenceFixture {
  pglite: PGliteType
  pool: TenantReferencePool
  ids: TenantReferenceIds
  /** Empties every table the suites write to and seeds the two tenants again. */
  reseed: () => Promise<void>
  close: () => Promise<void>
}

/** A fresh migrated database and the pool the tenant transactions run on. */
export async function createTenantReferenceFixture(): Promise<TenantReferenceFixture> {
  const pglite = await createMigratedPglite()
  const basePool = pgliteAsPool(pglite)
  const pool: TenantReferencePool = {
    ...basePool,
    async query(queryOrText, values) {
      const client = await basePool.connect()
      try {
        return await client.query(queryOrText, values)
      } finally {
        client.release()
      }
    },
  }

  const fixture: TenantReferenceFixture = {
    pglite,
    pool,
    ids: IDS,
    reseed: () => seed(pglite),
    close: () => pglite.close(),
  }

  await fixture.reseed()
  return fixture
}

async function exec(pglite: PGliteType, sql: string): Promise<void> {
  await pglite.exec(sql)
}

/** Deletes the rows of the previous run, in an order the foreign keys accept. */
async function truncateAll(pglite: PGliteType): Promise<void> {
  await exec(
    pglite,
    `TRUNCATE TABLE
      work_order_assignment_history,
      work_order_services,
      work_order_parts,
      inspection_photos,
      inspection_damage_marks,
      inspection_responses,
      vehicle_inspections,
      insurance_estimate_attachments,
      insurance_estimate_items,
      insurance_estimate_revisions,
      insurance_estimates,
      appointments,
      work_orders,
      warehouse_stock,
      warehouses,
      files,
      estimate_templates,
      inspection_checklist_items,
      inspection_categories,
      inspection_templates,
      vehicle_type_diagram_views,
      vehicle_types,
      insurance_assessors,
      insurance_companies,
      items,
      service_types,
      cost_centers,
      vehicles,
      customers,
      user_scopes,
      branches,
      activities,
      document_counters,
      users,
      tenants
    RESTART IDENTITY CASCADE`,
  )
}

async function seed(pglite: PGliteType): Promise<void> {
  await truncateAll(pglite)
  await insertRows(pglite)
}

async function insertRows(pglite: PGliteType): Promise<void> {
  const u = (value: string | null) => (value === null ? 'NULL' : `'${value}'`)

  await exec(
    pglite,
    `INSERT INTO tenants (id, name, slug, email, business_type, currency) VALUES
      (${u(IDS.tenantA)}, 'Alpha Garage', 'alpha-garage', 'owner@alpha.test', 'auto_service', 'KWD'),
      (${u(IDS.tenantB)}, 'Beta Garage', 'beta-garage', 'owner@beta.test', 'auto_service', 'KWD')`,
  )

  await exec(
    pglite,
    `INSERT INTO activities (id, tenant_id, name, business_type, is_default, is_active) VALUES
      (${u(IDS.activityA)}, ${u(IDS.tenantA)}, 'Auto Service', 'auto_service', true, true),
      (${u(IDS.activityB)}, ${u(IDS.tenantB)}, 'Auto Service', 'auto_service', true, true)`,
  )

  await exec(
    pglite,
    `INSERT INTO branches (id, tenant_id, activity_id, name, code, is_default, is_active) VALUES
      (${u(IDS.branchA1)}, ${u(IDS.tenantA)}, ${u(IDS.activityA)}, 'Alpha One', 'A1', true, true),
      (${u(IDS.branchA2)}, ${u(IDS.tenantA)}, ${u(IDS.activityA)}, 'Alpha Two', 'A2', false, true),
      (${u(IDS.branchB1)}, ${u(IDS.tenantB)}, ${u(IDS.activityB)}, 'Beta One', 'B1', true, true)`,
  )

  await exec(
    pglite,
    `INSERT INTO warehouses (id, tenant_id, branch_id, name, code, is_default, is_active) VALUES
      (${u(IDS.warehouseA1)}, ${u(IDS.tenantA)}, ${u(IDS.branchA1)}, 'Alpha Bay One', 'A1-WH', true, true),
      (${u(IDS.warehouseA2)}, ${u(IDS.tenantA)}, ${u(IDS.branchA2)}, 'Alpha Bay Two', 'A2-WH', false, true),
      (${u(IDS.warehouseB1)}, ${u(IDS.tenantB)}, ${u(IDS.branchB1)}, 'Beta Bay', 'B1-WH', true, true)`,
  )

  await exec(
    pglite,
    `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, is_active, access_mode) VALUES
      (${u(IDS.ownerA)}, ${u(IDS.tenantA)}, 'owner@alpha.test', 'hash', 'Alpha Owner', 'owner', true, 'company'),
      (${u(IDS.branchUserA)}, ${u(IDS.tenantA)}, 'branch@alpha.test', 'hash', 'Alpha Advisor', 'manager', true, 'scoped'),
      (${u(IDS.activityUserA)}, ${u(IDS.tenantA)}, 'activity@alpha.test', 'hash', 'Alpha Supervisor', 'manager', true, 'scoped'),
      (${u(IDS.emptyUserA)}, ${u(IDS.tenantA)}, 'empty@alpha.test', 'hash', 'Alpha New Hire', 'manager', true, 'scoped'),
      (${u(IDS.otherUserA)}, ${u(IDS.tenantA)}, 'tech@alpha.test', 'hash', 'Alpha Technician', 'technician', true, 'company'),
      (${u(IDS.ownerB)}, ${u(IDS.tenantB)}, 'owner@beta.test', 'hash', 'Beta Owner', 'owner', true, 'company')`,
  )

  await exec(
    pglite,
    `INSERT INTO user_scopes (id, tenant_id, user_id, activity_id, branch_id) VALUES
      ('0a000000-0000-4000-8000-0000000002a1', ${u(IDS.tenantA)}, ${u(IDS.branchUserA)}, NULL, ${u(IDS.branchA1)}),
      ('0a000000-0000-4000-8000-0000000002a2', ${u(IDS.tenantA)}, ${u(IDS.activityUserA)}, ${u(IDS.activityA)}, NULL)`,
  )

  await exec(
    pglite,
    `INSERT INTO customers (id, tenant_id, name) VALUES
      (${u(IDS.customerA)}, ${u(IDS.tenantA)}, 'Alpha Driver'),
      (${u(IDS.customerB)}, ${u(IDS.tenantB)}, 'Beta Driver')`,
  )

  await exec(
    pglite,
    `INSERT INTO vehicle_types (id, tenant_id, name, body_type, is_system_default, is_active) VALUES
      (${u(IDS.vehicleTypeSystem)}, NULL, 'System Sedan', 'sedan', true, true),
      (${u(IDS.vehicleTypeA)}, ${u(IDS.tenantA)}, 'Alpha SUV', 'suv', false, true),
      (${u(IDS.vehicleTypeB)}, ${u(IDS.tenantB)}, 'Beta SUV', 'suv', false, true)`,
  )

  await exec(
    pglite,
    `INSERT INTO vehicles (id, tenant_id, customer_id, vehicle_type_id, make, model, year, license_plate, vin) VALUES
      (${u(IDS.vehicleA)}, ${u(IDS.tenantA)}, ${u(IDS.customerA)}, ${u(IDS.vehicleTypeA)}, 'Toyota', 'Land Cruiser', 2022, 'ALPHA-1', 'VIN-ALPHA-0001'),
      (${u(IDS.vehicleB)}, ${u(IDS.tenantB)}, ${u(IDS.customerB)}, ${u(IDS.vehicleTypeB)}, 'Nissan', 'Patrol', 2021, 'BETA-1', 'VIN-BETA-0001')`,
  )

  await exec(
    pglite,
    `INSERT INTO cost_centers (id, tenant_id, name, is_active) VALUES
      (${u(IDS.costCenterA)}, ${u(IDS.tenantA)}, 'Alpha Service', true),
      (${u(IDS.costCenterB)}, ${u(IDS.tenantB)}, 'Beta Service', true)`,
  )

  await exec(
    pglite,
    `INSERT INTO service_types (id, tenant_id, name, is_active) VALUES
      (${u(IDS.serviceTypeA)}, ${u(IDS.tenantA)}, 'Alpha Alignment', true),
      (${u(IDS.serviceTypeB)}, ${u(IDS.tenantB)}, 'Beta Alignment', true)`,
  )

  await exec(
    pglite,
    `INSERT INTO items (id, tenant_id, name, track_stock, cost_price, selling_price) VALUES
      (${u(IDS.itemA)}, ${u(IDS.tenantA)}, 'Alpha Shock Absorber', true, '30.000', '45.000'),
      (${u(IDS.itemB)}, ${u(IDS.tenantB)}, 'Beta Shock Absorber', true, '30.000', '45.000')`,
  )

  await exec(
    pglite,
    `INSERT INTO warehouse_stock (id, tenant_id, warehouse_id, item_id, current_stock, min_stock) VALUES
      ('0a000000-0000-4000-8000-0000000003a1', ${u(IDS.tenantA)}, ${u(IDS.warehouseA1)}, ${u(IDS.itemA)}, '100.000', '0.000'),
      ('0a000000-0000-4000-8000-0000000003a2', ${u(IDS.tenantA)}, ${u(IDS.warehouseA2)}, ${u(IDS.itemA)}, '100.000', '0.000'),
      ('0b000000-0000-4000-8000-0000000003b1', ${u(IDS.tenantB)}, ${u(IDS.warehouseB1)}, ${u(IDS.itemB)}, '100.000', '0.000')`,
  )

  await exec(
    pglite,
    `INSERT INTO insurance_companies (id, tenant_id, name, is_active) VALUES
      (${u(IDS.insuranceCompanyA)}, ${u(IDS.tenantA)}, 'Alpha Insurance', true),
      (${u(IDS.insuranceCompanyB)}, ${u(IDS.tenantB)}, 'Beta Insurance', true)`,
  )

  await exec(
    pglite,
    `INSERT INTO insurance_assessors (id, tenant_id, insurance_company_id, name, is_active) VALUES
      (${u(IDS.assessorA)}, ${u(IDS.tenantA)}, ${u(IDS.insuranceCompanyA)}, 'Alpha Assessor', true),
      (${u(IDS.assessorB)}, ${u(IDS.tenantB)}, ${u(IDS.insuranceCompanyB)}, 'Beta Assessor', true)`,
  )

  await exec(
    pglite,
    `INSERT INTO inspection_templates (id, tenant_id, vehicle_type_id, name, is_active) VALUES
      (${u(IDS.templateSystem)}, NULL, ${u(IDS.vehicleTypeSystem)}, 'System Check In', true),
      (${u(IDS.templateA)}, ${u(IDS.tenantA)}, ${u(IDS.vehicleTypeA)}, 'Alpha Check In', true),
      (${u(IDS.templateB)}, ${u(IDS.tenantB)}, ${u(IDS.vehicleTypeB)}, 'Beta Check In', true)`,
  )

  await exec(
    pglite,
    `INSERT INTO inspection_categories (id, tenant_id, template_id, name, sort_order) VALUES
      (${u(IDS.categorySystem)}, NULL, ${u(IDS.templateSystem)}, 'System Exterior', 0),
      (${u(IDS.categoryA)}, ${u(IDS.tenantA)}, ${u(IDS.templateA)}, 'Alpha Exterior', 0),
      (${u(IDS.categoryB)}, ${u(IDS.tenantB)}, ${u(IDS.templateB)}, 'Beta Exterior', 0)`,
  )

  await exec(
    pglite,
    `INSERT INTO inspection_checklist_items (id, tenant_id, category_id, item_name, is_required, sort_order) VALUES
      (${u(IDS.checklistItemSystem)}, NULL, ${u(IDS.categorySystem)}, 'System Lights', false, 0),
      (${u(IDS.checklistItemA)}, ${u(IDS.tenantA)}, ${u(IDS.categoryA)}, 'Alpha Lights', false, 0),
      (${u(IDS.checklistItemB)}, ${u(IDS.tenantB)}, ${u(IDS.categoryB)}, 'Beta Lights', false, 0)`,
  )

  await exec(
    pglite,
    `INSERT INTO vehicle_type_diagram_views (id, tenant_id, vehicle_type_id, view_name, sort_order) VALUES
      (${u(IDS.diagramViewA)}, ${u(IDS.tenantA)}, ${u(IDS.vehicleTypeA)}, 'top', 0),
      (${u(IDS.diagramViewB)}, ${u(IDS.tenantB)}, ${u(IDS.vehicleTypeB)}, 'top', 0)`,
  )

  await exec(
    pglite,
    `INSERT INTO estimate_templates (id, tenant_id, name, items_template, is_active) VALUES
      (${u(IDS.estimateTemplateA)}, ${u(IDS.tenantA)}, 'Alpha Template', '[{"serviceTypeId":"${IDS.serviceTypeA}","itemId":"${IDS.itemA}"}]'::jsonb, true),
      (${u(IDS.estimateTemplateB)}, ${u(IDS.tenantB)}, 'Beta Template', '[]'::jsonb, true)`,
  )

  await exec(
    pglite,
    `INSERT INTO work_orders (id, tenant_id, order_no, customer_id, vehicle_id, warehouse_id, branch_id, status, created_by) VALUES
      (${u(IDS.workOrderA1)}, ${u(IDS.tenantA)}, 'WO-A1', ${u(IDS.customerA)}, ${u(IDS.vehicleA)}, ${u(IDS.warehouseA1)}, ${u(IDS.branchA1)}, 'draft', ${u(IDS.ownerA)}),
      (${u(IDS.workOrderA2)}, ${u(IDS.tenantA)}, 'WO-A2', ${u(IDS.customerA)}, ${u(IDS.vehicleA)}, ${u(IDS.warehouseA2)}, ${u(IDS.branchA2)}, 'draft', ${u(IDS.ownerA)}),
      (${u(IDS.workOrderB)}, ${u(IDS.tenantB)}, 'WO-B1', ${u(IDS.customerB)}, ${u(IDS.vehicleB)}, ${u(IDS.warehouseB1)}, ${u(IDS.branchB1)}, 'draft', ${u(IDS.ownerB)})`,
  )

  await exec(
    pglite,
    `INSERT INTO vehicle_inspections (id, tenant_id, work_order_id, vehicle_id, template_id, status) VALUES
      (${u(IDS.inspectionA)}, ${u(IDS.tenantA)}, ${u(IDS.workOrderA1)}, ${u(IDS.vehicleA)}, ${u(IDS.templateA)}, 'draft'),
      (${u(IDS.inspectionA2)}, ${u(IDS.tenantA)}, ${u(IDS.workOrderA2)}, ${u(IDS.vehicleA)}, ${u(IDS.templateA)}, 'draft')`,
  )

  await exec(
    pglite,
    `INSERT INTO appointments (id, tenant_id, customer_id, vehicle_id, service_type_id, scheduled_date, scheduled_time, status, branch_id) VALUES
      (${u(IDS.appointmentA)}, ${u(IDS.tenantA)}, ${u(IDS.customerA)}, ${u(IDS.vehicleA)}, ${u(IDS.serviceTypeA)}, '2026-12-20', '09:00', 'scheduled', ${u(IDS.branchA1)}),
      (${u(IDS.appointmentB)}, ${u(IDS.tenantB)}, ${u(IDS.customerB)}, ${u(IDS.vehicleB)}, ${u(IDS.serviceTypeB)}, '2026-12-20', '09:00', 'scheduled', ${u(IDS.branchB1)})`,
  )

  await exec(
    pglite,
    `INSERT INTO insurance_estimates (id, tenant_id, estimate_no, estimate_type, customer_id, vehicle_id, warehouse_id, insurance_company_id, status, created_by) VALUES
      (${u(IDS.estimateA)}, ${u(IDS.tenantA)}, 'EST-A1', 'insurance', ${u(IDS.customerA)}, ${u(IDS.vehicleA)}, ${u(IDS.warehouseA1)}, ${u(IDS.insuranceCompanyA)}, 'approved', ${u(IDS.ownerA)}),
      (${u(IDS.estimateB)}, ${u(IDS.tenantB)}, 'EST-B1', 'insurance', ${u(IDS.customerB)}, ${u(IDS.vehicleB)}, ${u(IDS.warehouseB1)}, ${u(IDS.insuranceCompanyB)}, 'approved', ${u(IDS.ownerB)})`,
  )

  await exec(
    pglite,
    `INSERT INTO insurance_estimate_items (id, tenant_id, estimate_id, item_type, item_id, part_name, quantity, unit_price, original_amount, approved_amount, status) VALUES
      (${u(IDS.estimateLineA)}, ${u(IDS.tenantA)}, ${u(IDS.estimateA)}, 'part', ${u(IDS.itemA)}, 'Alpha Shock Absorber', '2.000', '45.000', '90.000', '90.000', 'approved'),
      (${u(IDS.estimateLineB)}, ${u(IDS.tenantB)}, ${u(IDS.estimateB)}, 'part', ${u(IDS.itemB)}, 'Beta Shock Absorber', '2.000', '45.000', '90.000', '90.000', 'approved')`,
  )
}

/**
 * A fresh session object.
 *
 * The branch scope of a request is remembered on the session object itself,
 * so a suite that changes the acting user has to build a new object.
 */
export function sessionOf(options: { userId: string; tenantId: string; role: string; name: string; slug: string }): {
  user: Record<string, unknown>
} {
  return {
    user: {
      id: options.userId,
      accountId: null,
      email: `${options.userId}@fixture.test`,
      name: options.name,
      role: options.role,
      tenantId: options.tenantId,
      tenantSlug: options.slug,
      tenantName: options.slug,
      businessType: 'auto_service',
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: options.role === 'owner',
      mode: 'company' as const,
    },
  }
}

/** The company-wide actor of tenant A. */
export function companyActorA(): { user: Record<string, unknown> } {
  return sessionOf({ userId: IDS.ownerA, tenantId: IDS.tenantA, role: 'owner', name: 'Alpha Owner', slug: 'alpha-garage' })
}

/** The actor of tenant A whose scope is the branch A1. */
export function branchActorA(): { user: Record<string, unknown> } {
  return sessionOf({ userId: IDS.branchUserA, tenantId: IDS.tenantA, role: 'manager', name: 'Alpha Advisor', slug: 'alpha-garage' })
}

/** The actor of tenant A whose activity grant covers every branch of the activity. */
export function activityActorA(): { user: Record<string, unknown> } {
  return sessionOf({ userId: IDS.activityUserA, tenantId: IDS.tenantA, role: 'manager', name: 'Alpha Supervisor', slug: 'alpha-garage' })
}

/** The actor of tenant A whose scope holds no grant at all. */
export function emptyActorA(): { user: Record<string, unknown> } {
  return sessionOf({ userId: IDS.emptyUserA, tenantId: IDS.tenantA, role: 'manager', name: 'Alpha New Hire', slug: 'alpha-garage' })
}

/** The company-wide actor of tenant B. */
export function companyActorB(): { user: Record<string, unknown> } {
  return sessionOf({ userId: IDS.ownerB, tenantId: IDS.tenantB, role: 'owner', name: 'Beta Owner', slug: 'beta-garage' })
}
