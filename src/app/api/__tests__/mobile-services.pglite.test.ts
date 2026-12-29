/** @jest-environment node */

import { randomUUID } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { MOBILE_HOST, OWNER, PASSWORD, seedMobileFoundation } from '@/lib/db/test-support/mobile-foundation'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

// T034/T035 (037-E2 US4, FR-017): the PosPayServices v1 bridge endpoint over
// the real mobile session, tenant RLS and fresh permission code, writing the
// shared web records of the salon, workshop and dealership tenants:
// service_appointments with their lines and events, work_orders with their
// services, vehicles, vehicle_inventory, the sales ledger with its items and
// performers, warehouse_stock and vehicle_sale_details. Authorized flows and
// denials (role, live override, non-service tenant, foreign-branch record)
// are proven against the canonical tables. All data is synthetic.

const VERSION = 'X-PosPay-Mobile-Version'
const SESSION = '/api/mobile/session'
const CONTEXT = '/api/mobile/context'
const SERVICES = '/api/mobile/services'

// The demo routes run only on the isolated pospay_android_demo database
// (verifyDemoDatabase). PGlite has no database rename, so the fixture pool
// answers that one probe with the demo database name.
const DEMO_DATABASE = 'pospay_android_demo'

const originalHost = process.env.MOBILE_API_HOST
const originalRole = process.env.DATABASE_APP_ROLE
const originalSecret = process.env.NEXTAUTH_SECRET
const originalDemo = process.env.POSPAY_MOBILE_DEMO

let database: PGlite
let mockPool: ReturnType<typeof pgliteAsPool> & {
  query: Awaited<ReturnType<ReturnType<typeof pgliteAsPool>['connect']>>['query']
}
let passwordHash: string

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
  closeSharedPool: jest.fn(),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn(async () => null) }),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

type Handler = (request: NextRequest) => Promise<Response>
let sessionPost: Handler
let contextGet: Handler
let contextPost: Handler
let servicesPost: Handler

function request(
  url: string,
  options: { method?: string; token?: string; body?: unknown; version?: string } = {},
): NextRequest {
  const headers = new Headers()
  headers.set('Host', MOBILE_HOST)
  headers.set(VERSION, options.version ?? '1')
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.body !== undefined) headers.set('Content-Type', 'application/json')
  return new NextRequest(`https://${MOBILE_HOST}${url}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
}

function expectPrivate(response: Response) {
  expect(response.headers.get('Cache-Control')).toMatch(/\bno-store\b/i)
  expect(response.headers.get('Set-Cookie')).toBeNull()
}

async function expectError(response: Response, status: number, code: string, extra: Record<string, unknown> = {}) {
  expect(response.status).toBe(status)
  expectPrivate(response)
  expect(await response.json()).toEqual({ error: code, ...extra })
}

async function login(email: string): Promise<string> {
  const response = await sessionPost(request(SESSION, { method: 'POST', body: { email, password: PASSWORD } }))
  expect(response.status).toBe(200)
  return (await response.json()).token
}

async function bind(token: string, selection?: { tenantId: string; branchId?: string }) {
  const response = selection
    ? await contextPost(request(CONTEXT, { method: 'POST', token, body: selection }))
    : await contextGet(request(CONTEXT, { token }))
  expect(response.status).toBe(200)
  return response.json()
}

function action(token: string, name: string, input: unknown = {}) {
  return servicesPost(request(SERVICES, { method: 'POST', token, body: { action: name, input } }))
}

async function ok<T = Record<string, unknown>>(response: Response): Promise<T> {
  expect(response.status).toBe(200)
  expectPrivate(response)
  return response.json() as Promise<T>
}

// ---------------------------------------------------------------------------
// Shared-record fixtures of the three service businesses
// ---------------------------------------------------------------------------

interface TenantFixture {
  tenantId: string
  activityId: string
  branchId: string
  branch2Id?: string
  warehouseId: string
  warehouse2Id?: string
}

interface Member {
  accountId: string
  userId: string
  email: string
}

async function seedServiceTenant(
  businessType: 'salon' | 'auto_service' | 'dealership',
  label: string,
  secondBranch = false,
): Promise<TenantFixture> {
  const tenantId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const warehouseId = randomUUID()
  const branch2Id = secondBranch ? randomUUID() : undefined
  const warehouse2Id = secondBranch ? randomUUID() : undefined
  await database.query(
    `INSERT INTO tenants (id, name, slug, email, country, currency, business_type, timezone, plan_expires_at)
     VALUES ($1, $2, $3, $4, 'KW', 'KWD', $5, 'UTC', now() + interval '30 days')`,
    [tenantId, `${label} Fixture`, `${label}-fixture`, `${label}@mobile-fixture.test`, businessType])
  await database.query(
    `INSERT INTO activities (id, tenant_id, name, name_ar, business_type, is_default)
     VALUES ($1, $2, $3, $3, $4, true)`,
    [activityId, tenantId, label, businessType])
  await database.query(
    `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
     VALUES ($1, $2, $3, 'Main', 'الفرع الرئيسي', 'MAIN', 'UTC', true, true)`,
    [branchId, tenantId, activityId])
  await database.query(
    `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
     VALUES ($1, $2, 'Main Store', 'MAIN', true, true, $3)`,
    [warehouseId, tenantId, branchId])
  if (branch2Id && warehouse2Id) {
    await database.query(
      `INSERT INTO branches (id, tenant_id, activity_id, name, name_ar, code, timezone, is_default, is_active)
       VALUES ($1, $2, $3, 'Second', 'الفرع الثاني', 'SECOND', 'UTC', false, true)`,
      [branch2Id, tenantId, activityId])
    await database.query(
      `INSERT INTO warehouses (id, tenant_id, name, code, is_default, is_active, branch_id)
       VALUES ($1, $2, 'Second Store', 'SECOND', false, true, $3)`,
      [warehouse2Id, tenantId, branch2Id])
  }
  return { tenantId, activityId, branchId, branch2Id, warehouseId, warehouse2Id }
}

async function seedMember(tenantId: string, role: string, fullName: string, options: { accessMode?: 'company' | 'scoped'; branchIds?: string[]; isOwner?: boolean } = {}): Promise<Member> {
  const accountId = randomUUID()
  const userId = randomUUID()
  const email = `${role}.${randomUUID().slice(0, 8)}@mobile-fixture.test`
  await database.query(
    `INSERT INTO accounts (id, email, password_hash, full_name, language) VALUES ($1, $2, $3, $4, 'en')`,
    [accountId, email, passwordHash, fullName])
  await database.query(
    `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner, accepted_at) VALUES ($1, $2, $3, $4, now())`,
    [accountId, tenantId, role, options.isOwner === true])
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, $2, $3, $4, '', $5, $6, $7)`,
    [userId, accountId, tenantId, email, fullName, role, options.accessMode ?? 'company'])
  for (const branchId of options.branchIds ?? []) {
    await database.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1, $2, $3)', [tenantId, userId, branchId])
  }
  return { accountId, userId, email }
}

/** A bookable/assignable staff member without an account (performer of a salon line). */
async function seedStaffMember(tenantId: string, fullName: string): Promise<string> {
  const userId = randomUUID()
  await database.query(
    `INSERT INTO users (id, account_id, tenant_id, email, password_hash, full_name, role, access_mode)
     VALUES ($1, NULL, $2, $3, '', $4, 'technician', 'company')`,
    [userId, tenantId, `${fullName.toLowerCase()}.${randomUUID().slice(0, 6)}@staff-fixture.test`, fullName])
  await database.query(
    `INSERT INTO employee_profiles (tenant_id, user_id) VALUES ($1, $2)`, [tenantId, userId])
  return userId
}

async function seedCustomer(tenantId: string, name: string): Promise<string> {
  const id = randomUUID()
  await database.query(`INSERT INTO customers (id, tenant_id, name) VALUES ($1, $2, $3)`, [id, tenantId, name])
  return id
}

async function seedService(tenantId: string, name: string, price: string, durationMinutes: number): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO items (id, tenant_id, name, kind, duration_minutes, track_stock, selling_price)
     VALUES ($1, $2, $3, 'service', $4, false, $5)`,
    [id, tenantId, name, durationMinutes, price])
  return id
}

async function seedProduct(tenantId: string, fixture: TenantFixture, name: string, price: string, stock: string): Promise<string> {
  const id = randomUUID()
  await database.query(
    `INSERT INTO items (id, tenant_id, name, kind, track_stock, selling_price)
     VALUES ($1, $2, $3, 'product', true, $4)`,
    [id, tenantId, name, price])
  await database.query(
    `INSERT INTO warehouse_stock (tenant_id, warehouse_id, item_id, current_stock, reserved_stock)
     VALUES ($1, $2, $3, $4, 0)`,
    [tenantId, fixture.warehouseId, id, stock])
  return id
}

/** A covered UTC attendance shift on the given working day for the staff member. */
async function seedShift(tenantId: string, branchId: string, userId: string, actorId: string, day: string) {
  const definitionId = randomUUID()
  const occurrenceId = randomUUID()
  await database.query(
    `INSERT INTO attendance_shift_definitions (id, tenant_id, branch_id, name, start_time, end_time, retired, version, updated_by)
     VALUES ($1, $2, $3, 'Coverage', '08:00', '18:00', false, 1, $4)`,
    [definitionId, tenantId, branchId, actorId])
  await database.query(
    `INSERT INTO attendance_occurrences (id, tenant_id, definition_id, definition_version, branch_id, user_id, name,
       working_date, end_date, time_zone, start_time, end_time, start_offset_minutes, end_offset_minutes,
       starts_at, ends_at, grace_minutes, policy_version, published_by, published_at)
     VALUES ($1, $2, $3, 1, $4, $5, 'Coverage', $6, $6, 'UTC', '08:00', '18:00', 0, 0,
       ($6::date + time '08:00') AT TIME ZONE 'UTC', ($6::date + time '18:00') AT TIME ZONE 'UTC',
       0, 1, $7, clock_timestamp())`,
    [occurrenceId, tenantId, definitionId, branchId, userId, day, actorId])
}

const SALON_SLOT = '2099-01-02'

let salon: TenantFixture
let salonOwner: Member
let salonCashier: Member
let salonTechnician: Member
let salonStaffSara: string
let salonStaffNoura: string
let salonCustomerLayla: string
let salonHaircut: string
let salonColor: string
let salonShampoo: string

let workshop: TenantFixture
let workshopOwner: Member
let workshopCashier: Member
let workshopTechnician: Member
let workshopCustomer: string
let workshopVehicle: string
let workshopOilFilter: string

let dealership: TenantFixture
let dealershipOwner: Member
let dealershipSales: Member
let dealershipCustomer: string
let dealershipMakeId: string
let dealershipModelId: string
let dealershipInventory: string
let dealershipInventory2: string
let dealershipForeignInventory: string

beforeAll(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXTAUTH_SECRET = 'test-only-mobile-services-secret-037e'
  process.env.POSPAY_MOBILE_DEMO = '1'
  __resetAppRoleCheckForTests()

  database = await createMigratedPglite()
  mockPool = {
    ...pgliteAsPool(database),
    async query(query, values) {
      const text = typeof query === 'string' ? query : String((query as { text?: unknown } | null)?.text ?? '')
      if (text.replace(/\s+/g, ' ').trim() === 'SELECT current_database() AS name') {
        return { rows: [{ name: DEMO_DATABASE }], rowCount: 1, fields: [], command: 'SELECT' }
      }
      const client = await mockPool.connect()
      try {
        return await client.query(query, values)
      } finally {
        client.release()
      }
    },
  }
  await seedMobileFoundation(database)
  passwordHash = await bcrypt.hash(PASSWORD, 4)

  salon = await seedServiceTenant('salon', 'Salon')
  salonOwner = await seedMember(salon.tenantId, 'owner', 'Salon Owner', { isOwner: true })
  salonCashier = await seedMember(salon.tenantId, 'cashier', 'Salon Cashier')
  salonTechnician = await seedMember(salon.tenantId, 'technician', 'Salon Technician')
  salonStaffSara = await seedStaffMember(salon.tenantId, 'Sara')
  salonStaffNoura = await seedStaffMember(salon.tenantId, 'Noura')
  salonCustomerLayla = await seedCustomer(salon.tenantId, 'Layla')
  salonHaircut = await seedService(salon.tenantId, 'Haircut', '5.000', 30)
  salonColor = await seedService(salon.tenantId, 'Color', '12.500', 90)
  salonShampoo = await seedProduct(salon.tenantId, salon, 'Shampoo', '3.250', '8.000')
  await seedShift(salon.tenantId, salon.branchId, salonStaffSara, salonOwner.userId, SALON_SLOT)
  await seedShift(salon.tenantId, salon.branchId, salonStaffNoura, salonOwner.userId, SALON_SLOT)

  workshop = await seedServiceTenant('auto_service', 'Workshop')
  workshopOwner = await seedMember(workshop.tenantId, 'owner', 'Workshop Owner', { isOwner: true })
  workshopCashier = await seedMember(workshop.tenantId, 'cashier', 'Workshop Cashier')
  workshopTechnician = await seedMember(workshop.tenantId, 'technician', 'Workshop Technician')
  workshopCustomer = await seedCustomer(workshop.tenantId, 'Ahmed')
  workshopVehicle = randomUUID()
  await database.query(
    `INSERT INTO vehicles (id, tenant_id, customer_id, make, model, year, vin, license_plate)
     VALUES ($1, $2, $3, 'Toyota', 'Camry', 2020, 'JT1234567890', 'KWT-123')`,
    [workshopVehicle, workshop.tenantId, workshopCustomer])
  await seedProduct(workshop.tenantId, workshop, 'Brake pads', '7.500', '6.000')
  workshopOilFilter = await seedProduct(workshop.tenantId, workshop, 'Oil filter', '2.000', '10.000')

  dealership = await seedServiceTenant('dealership', 'Dealership', true)
  dealershipOwner = await seedMember(dealership.tenantId, 'owner', 'Dealership Owner', { isOwner: true })
  dealershipSales = await seedMember(dealership.tenantId, 'dealer_sales', 'Dealer Sales')
  dealershipCustomer = await seedCustomer(dealership.tenantId, 'Fahad')
  dealershipMakeId = randomUUID()
  dealershipModelId = randomUUID()
  await database.query(`INSERT INTO vehicle_makes (id, name) VALUES ($1, 'Honda')`, [dealershipMakeId])
  await database.query(`INSERT INTO vehicle_models (id, make_id, name) VALUES ($1, $2, 'Civic')`, [dealershipModelId, dealershipMakeId])
  dealershipInventory = randomUUID()
  dealershipInventory2 = randomUUID()
  dealershipForeignInventory = randomUUID()
  await database.query(
    `INSERT INTO vehicle_inventory (id, tenant_id, vin, stock_no, make_id, model_id, year, asking_price, status, warehouse_id, is_active)
     VALUES ($1, $2, '2HGFB2F50NH123456', 'STK-001', $3, $4, 2022, '4500.000', 'available', $5, true)`,
    [dealershipInventory, dealership.tenantId, dealershipMakeId, dealershipModelId, dealership.warehouseId])
  await database.query(
    `INSERT INTO vehicle_inventory (id, tenant_id, vin, stock_no, make_id, model_id, year, asking_price, status, warehouse_id, is_active)
     VALUES ($1, $2, '1HGFA16526L000002', 'STK-002', $3, $4, 2021, '3900.000', 'available', $5, true)`,
    [dealershipInventory2, dealership.tenantId, dealershipMakeId, dealershipModelId, dealership.warehouseId])
  await database.query(
    `INSERT INTO vehicle_inventory (id, tenant_id, vin, stock_no, make_id, model_id, year, asking_price, status, warehouse_id, is_active)
     VALUES ($1, $2, '1HGFA16526L000003', 'STK-003', $3, $4, 2019, '2500.000', 'available', $5, true)`,
    [dealershipForeignInventory, dealership.tenantId, dealershipMakeId, dealershipModelId, dealership.warehouse2Id])

  sessionPost = (await import('@/app/api/mobile/session/route')).POST
  contextGet = (await import('@/app/api/mobile/context/route')).GET
  contextPost = (await import('@/app/api/mobile/context/route')).POST
  servicesPost = (await import('@/app/api/mobile/services/route')).POST
}, 240_000)

beforeEach(async () => {
  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.POSPAY_MOBILE_DEMO = '1'
  await database.exec('TRUNCATE account_sessions, rate_limit_attempts')
})

afterAll(async () => {
  if (originalHost === undefined) delete process.env.MOBILE_API_HOST
  else process.env.MOBILE_API_HOST = originalHost
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  if (originalSecret === undefined) delete process.env.NEXTAUTH_SECRET
  else process.env.NEXTAUTH_SECRET = originalSecret
  if (originalDemo === undefined) delete process.env.POSPAY_MOBILE_DEMO
  else process.env.POSPAY_MOBILE_DEMO = originalDemo
  __resetAppRoleCheckForTests()
  if (database) await database.close()
})

interface AppointmentView {
  appointmentId: string
  version: number
  status: string
  customerId: string
  customerName: string
  staffUserId: string
  performerName: string
  scheduledDate: string
  scheduledTime: string
  serviceItemIds: string[]
  serviceNames: string[]
}

interface SaleView {
  saleId: string
  invoiceNo: string
  total: string
  appointmentId?: string
  workOrderId?: string
  vehicleInventoryId?: string
  customerId?: string
  payment?: string
  lines?: Array<{ itemId: string; name: string; quantity: number; price: string; subtotal: string; performers?: Array<{ userId: string; name: string; shareBps: number }> }>
}

interface WorkOrderView {
  workOrderId: string
  orderNo: string
  status: string
  total: string
  odometerIn: number
  complaint: string
  parts?: Array<{ itemId: string; name: string; quantity: number; unitPrice: string; subtotal: string }>
  invoiceId?: string
  updatedAt: string
}

interface VehicleView {
  vehicleId: string
  customerId: string
  customerName: string
  make: string
  model: string
  year: number
  vin: string
  licensePlate: string
  updatedAt: string
}

interface ServicesStateView {
  businessType: string
  permissions: Record<string, boolean>
  appointments: AppointmentView[]
  services: Array<{ id: string; name: string; price: string; durationMinutes: number }>
  staff: Array<{ id: string; name: string }>
  products: Array<{ id: string; name: string; price: string; stock: number }>
  customers: Array<{ id: string; name: string }>
  workOrders: WorkOrderView[]
  vehicles: VehicleView[]
  vehicleInventory: Array<{ vehicleInventoryId: string; stockNo: string; make: string; model: string; year: number; askingPrice: string; status: string }>
}

describe('T034 salon appointments, performer invoice and product sale over the shared records', () => {
  it('creates and edits an appointment in the shared appointment tables and refuses non-service tenants', async () => {
    const token = await login(salonOwner.email)
    expect(await bind(token)).toMatchObject({ tenantId: salon.tenantId, branchId: salon.branchId })

    const state = await ok<ServicesStateView>(await action(token, 'state'))
    expect(state).toMatchObject({
      businessType: 'salon',
      permissions: { manageServiceAppointments: true, manageWorkOrders: true, createSales: true, manageVehicles: true },
      appointments: [],
    })
    expect(state.services).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: salonHaircut, name: 'Haircut', price: '5.000', durationMinutes: 30 }),
      expect.objectContaining({ id: salonColor, name: 'Color', price: '12.500', durationMinutes: 90 }),
    ]))
    expect(state.products).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: salonShampoo, name: 'Shampoo', price: '3.250', stock: 8 }),
    ]))
    expect(state.staff).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: salonStaffSara, name: 'Sara' }),
      expect.objectContaining({ id: salonStaffNoura, name: 'Noura' }),
    ]))

    // Create: one appointment row, one ordered line snapshot, one created event.
    const created = await ok<AppointmentView>(await action(token, 'appointmentCreate', {
      customerId: salonCustomerLayla, staffUserId: salonStaffSara,
      serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '10:00',
    }))
    expect(created).toMatchObject({
      version: 1, status: 'scheduled', customerId: salonCustomerLayla, customerName: 'Layla',
      staffUserId: salonStaffSara, performerName: 'Sara',
      scheduledDate: SALON_SLOT, scheduledTime: '10:00', serviceItemIds: [salonHaircut], serviceNames: ['Haircut'],
    })
    const stored = await database.query<{
      branch_id: string; staff_user_id: string; customer_id: string; status: string; version: number; time_zone: string
    }>(`SELECT branch_id, staff_user_id, customer_id, status, version, time_zone FROM service_appointments WHERE id = $1`, [created.appointmentId])
    expect(stored.rows[0]).toEqual({
      branch_id: salon.branchId, staff_user_id: salonStaffSara, customer_id: salonCustomerLayla,
      status: 'scheduled', version: 1, time_zone: 'UTC',
    })
    const lines = await database.query<{ item_id: string; position: number; service_name: string; duration_minutes: number }>(
      `SELECT item_id, position, service_name, duration_minutes FROM service_appointment_lines
        WHERE tenant_id = $1 AND appointment_id = $2 ORDER BY position`, [salon.tenantId, created.appointmentId])
    expect(lines.rows).toEqual([{ item_id: salonHaircut, position: 1, service_name: 'Haircut', duration_minutes: 30 }])
    const events = await database.query<{ version: number; kind: string; status: string }>(
      `SELECT version, kind, status FROM service_appointment_events WHERE tenant_id = $1 AND appointment_id = $2 ORDER BY version`,
      [salon.tenantId, created.appointmentId])
    expect(events.rows).toEqual([{ version: 1, kind: 'created', status: 'scheduled' }])

    // The same slot repeats the existing appointment: no second row and no second line.
    const replay = await ok<AppointmentView>(await action(token, 'appointmentCreate', {
      customerId: salonCustomerLayla, staffUserId: salonStaffSara,
      serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '10:00',
    }))
    expect(replay.appointmentId).toBe(created.appointmentId)
    expect(replay).toMatchObject({ customerName: 'Layla', performerName: 'Sara' })
    const count = await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM service_appointments WHERE tenant_id = $1', [salon.tenantId])
    expect(count.rows[0].count).toBe(1)

    // Edit: performer, service and time change with the expected version.
    const edited = await ok<AppointmentView>(await action(token, 'appointmentUpdate', {
      appointmentId: created.appointmentId, expectedVersion: 1,
      staffUserId: salonStaffNoura, serviceItemIds: [salonColor], scheduledDate: SALON_SLOT, scheduledTime: '11:00',
    }))
    expect(edited).toMatchObject({
      appointmentId: created.appointmentId, version: 2, customerName: 'Layla',
      staffUserId: salonStaffNoura, performerName: 'Noura',
      serviceItemIds: [salonColor], serviceNames: ['Color'], scheduledTime: '11:00',
    })
    const afterEdit = await database.query<{ staff_user_id: string; version: number; duration_minutes: number }>(
      'SELECT staff_user_id, version, duration_minutes FROM service_appointments WHERE id = $1', [created.appointmentId])
    expect(afterEdit.rows[0]).toEqual({ staff_user_id: salonStaffNoura, version: 2, duration_minutes: 90 })
    const editedLines = await database.query<{ item_id: string; position: number; duration_minutes: number }>(
      `SELECT item_id, position, duration_minutes FROM service_appointment_lines
        WHERE tenant_id = $1 AND appointment_id = $2 ORDER BY position`, [salon.tenantId, created.appointmentId])
    expect(editedLines.rows).toEqual([{ item_id: salonColor, position: 1, duration_minutes: 90 }])

    // A stale expected version is APPOINTMENT_CHANGED and leaves the row as it was.
    await expectError(await action(token, 'appointmentUpdate', {
      appointmentId: created.appointmentId, expectedVersion: 1, staffUserId: salonStaffSara,
    }), 409, 'APPOINTMENT_CHANGED')
    expect((await database.query<{ staff_user_id: string }>(
      'SELECT staff_user_id FROM service_appointments WHERE id = $1', [created.appointmentId])).rows[0].staff_user_id).toBe(salonStaffNoura)

    // The restaurant tenant of the foundation is not a service business.
    const restaurantToken = await login(OWNER.email)
    await bind(restaurantToken)
    await expectError(await action(restaurantToken, 'state'), 403, 'FORBIDDEN')
  })

  it('refuses salon appointment writes for roles without manageServiceAppointments and leaves the records untouched', async () => {
    const ownerToken = await login(salonOwner.email)
    await bind(ownerToken)
    const cashierToken = await login(salonCashier.email)
    expect((await bind(cashierToken)).tenantId).toBe(salon.tenantId)

    const cashierState = await ok<ServicesStateView>(await action(cashierToken, 'state'))
    expect(cashierState.permissions).toEqual({
      manageServiceAppointments: false, manageWorkOrders: false, createSales: true, manageVehicles: false,
    })
    expect(cashierState.appointments).toEqual([])
    await expectError(await action(cashierToken, 'appointmentCreate', {
      customerId: salonCustomerLayla, staffUserId: salonStaffSara,
      serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '12:00',
    }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'appointmentStatus', {
      appointmentId: randomUUID(), expectedVersion: 1, action: 'confirm',
    }), 403, 'FORBIDDEN')

    // A company override revokes the permission of the manager role at once (fresh read).
    const manager = await seedMember(salon.tenantId, 'manager', 'Salon Manager')
    const managerToken = await login(manager.email)
    await bind(managerToken)
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'manager', 'manageServiceAppointments', false)`, [salon.tenantId])
    try {
      await expectError(await action(managerToken, 'appointmentCreate', {
        customerId: salonCustomerLayla, staffUserId: salonStaffSara,
        serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '12:00',
      }), 403, 'FORBIDDEN')
    } finally {
      await database.query('DELETE FROM role_permission_overrides WHERE tenant_id = $1', [salon.tenantId])
    }
    // The owner holds the permission whatever the override says.
    await database.query(
      `INSERT INTO role_permission_overrides (tenant_id, role, permission_key, is_granted)
       VALUES ($1, 'owner', 'manageServiceAppointments', false)`, [salon.tenantId])
    try {
      const ownerStill = await action(ownerToken, 'appointmentCreate', {
        customerId: salonCustomerLayla, staffUserId: salonStaffSara,
        serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '12:30',
      })
      expect(ownerStill.status).toBe(200)
    } finally {
      await database.query('DELETE FROM role_permission_overrides WHERE tenant_id = $1', [salon.tenantId])
    }
    const count = await database.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM service_appointments WHERE tenant_id = $1 AND scheduled_time = '12:00:00'`, [salon.tenantId])
    expect(count.rows[0].count).toBe(0)
  })

  it('walks confirm, arrive and complete, then invoices the service against the appointment and its performer', async () => {
    const token = await login(salonOwner.email)
    await bind(token)
    const created = await ok<AppointmentView>(await action(token, 'appointmentCreate', {
      customerId: salonCustomerLayla, staffUserId: salonStaffSara,
      serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '14:00',
    }))

    const confirmed = await ok<AppointmentView>(await action(token, 'appointmentStatus', {
      appointmentId: created.appointmentId, expectedVersion: 1, action: 'confirm',
    }))
    expect(confirmed).toMatchObject({ status: 'confirmed', version: 2, customerName: 'Layla', performerName: 'Sara' })
    const arrived = await ok<AppointmentView>(await action(token, 'appointmentStatus', {
      appointmentId: created.appointmentId, expectedVersion: 2, action: 'arrive',
    }))
    expect(arrived).toMatchObject({ status: 'arrived', version: 3, customerName: 'Layla', performerName: 'Sara' })
    // A step outside the lifecycle is APPOINTMENT_CHANGED and writes no event.
    await expectError(await action(token, 'appointmentStatus', {
      appointmentId: created.appointmentId, expectedVersion: 3, action: 'confirm',
    }), 409, 'APPOINTMENT_CHANGED')

    const invoiceInput = {
      appointmentId: created.appointmentId,
      lines: [{ itemId: salonHaircut, quantity: 1, performers: [{ userId: salonStaffSara, shareBps: 10000 }] }],
    }
    const sale = await ok<SaleView>(await action(token, 'serviceInvoice', invoiceInput))
    expect(sale).toMatchObject({
      appointmentId: created.appointmentId, total: '5.000', payment: 'simulated',
      lines: [{
        itemId: salonHaircut, name: 'Haircut', quantity: 1, price: '5.000', subtotal: '5.000',
        performers: [{ userId: salonStaffSara, name: 'Sara', shareBps: 10000 }],
      }],
    })
    expect(sale.invoiceNo).toMatch(/^INV-\d+$/)

    // Shared sale rows: the invoice, its line, and the performer share.
    const storedSale = await database.query<{
      branch_id: string; customer_id: string; work_order_id: string | null; total: string; status: string;
      paid_amount: string; notes: string; is_return: boolean;
    }>(`SELECT branch_id, customer_id, work_order_id, total::text AS total, status, paid_amount::text AS paid_amount, notes, is_return
          FROM sales WHERE id = $1`, [sale.saleId])
    expect(storedSale.rows[0]).toEqual({
      branch_id: salon.branchId, customer_id: salonCustomerLayla, work_order_id: null,
      total: '5.000', status: 'completed', paid_amount: '5.000', notes: `service-appointment:${created.appointmentId}`, is_return: false,
    })
    const storedLines = await database.query<{ item_id: string; item_name: string; quantity: string; unit_price: string; total: string }>(
      `SELECT item_id, item_name, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total
         FROM sale_items WHERE tenant_id = $1 AND sale_id = $2`, [salon.tenantId, sale.saleId])
    expect(storedLines.rows).toEqual([{ item_id: salonHaircut, item_name: 'Haircut', quantity: '1.000', unit_price: '5.000', total: '5.000' }])
    const performers = await database.query<{ user_id: string; share_bps: number }>(
      `SELECT p.user_id, p.share_bps FROM sale_item_performers p
         JOIN sale_items si ON si.tenant_id = p.tenant_id AND si.id = p.sale_item_id
        WHERE p.tenant_id = $1 AND si.sale_id = $2`, [salon.tenantId, sale.saleId])
    expect(performers.rows).toEqual([{ user_id: salonStaffSara, share_bps: 10000 }])

    // Repeating the same lines returns the same invoice; a different line set is refused.
    const replay = await ok<SaleView>(await action(token, 'serviceInvoice', invoiceInput))
    expect(replay.saleId).toBe(sale.saleId)
    expect(replay.invoiceNo).toBe(sale.invoiceNo)
    await expectError(await action(token, 'serviceInvoice', {
      appointmentId: created.appointmentId,
      lines: [{ itemId: salonColor, quantity: 1, performers: [{ userId: salonStaffSara, shareBps: 10000 }] }],
    }), 409, 'INVALID_STATE')
    const saleCount = await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1', [salon.tenantId])
    expect(saleCount.rows[0].count).toBe(1)

    // The performers rule of the shared sale path: the shares must sum to 10000.
    const second = await ok<AppointmentView>(await action(token, 'appointmentCreate', {
      customerId: salonCustomerLayla, staffUserId: salonStaffSara,
      serviceItemIds: [salonHaircut], scheduledDate: SALON_SLOT, scheduledTime: '15:00',
    }))
    await action(token, 'appointmentStatus', { appointmentId: second.appointmentId, expectedVersion: 1, action: 'confirm' })
    await action(token, 'appointmentStatus', { appointmentId: second.appointmentId, expectedVersion: 2, action: 'arrive' })
    await expectError(await action(token, 'serviceInvoice', {
      appointmentId: second.appointmentId,
      lines: [{ itemId: salonHaircut, quantity: 1, performers: [{ userId: salonStaffSara, shareBps: 6000 }] }],
    }), 400, 'PERFORMERS_INVALID', { reason: 'SUM' })
    const afterRefusal = await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1', [salon.tenantId])
    expect(afterRefusal.rows[0].count).toBe(1)
  })

  it('sells a salon product, decrements the shared stock and refuses the write for a role without createSales', async () => {
    const ownerToken = await login(salonOwner.email)
    await bind(ownerToken)
    const stockBefore = await database.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2',
      [salon.tenantId, salonShampoo])

    const sold = await ok<SaleView>(await action(ownerToken, 'productSale', {
      lines: [{ itemId: salonShampoo, quantity: 1 }], customerId: salonCustomerLayla,
    }))
    expect(sold).toMatchObject({
      total: '3.250', payment: 'simulated',
      lines: [{ itemId: salonShampoo, name: 'Shampoo', quantity: 1, price: '3.250', subtotal: '3.250' }],
    })
    const stockAfter = await database.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2',
      [salon.tenantId, salonShampoo])
    expect(Number(stockAfter.rows[0].current_stock)).toBe(Number(stockBefore.rows[0].current_stock) - 1)
    const saleRow = await database.query<{ branch_id: string; customer_id: string; total: string; status: string }>(
      'SELECT branch_id, customer_id, total::text AS total, status FROM sales WHERE id = $1', [sold.saleId])
    expect(saleRow.rows[0]).toEqual({ branch_id: salon.branchId, customer_id: salonCustomerLayla, total: '3.250', status: 'completed' })

    // The shared stock ledger records the outbound movement of the sale: its
    // warehouse and its sale reference, in the same transaction.
    const movements = await database.query<{
      warehouse_id: string; branch_id: string; item_id: string; type: string; quantity: string;
      reference_type: string; reference_id: string;
    }>(`SELECT warehouse_id, branch_id, item_id, type, quantity::text AS quantity, reference_type, reference_id
          FROM stock_movements WHERE tenant_id = $1 ORDER BY created_at, id`, [salon.tenantId])
    expect(movements.rows).toEqual([{
      warehouse_id: salon.warehouseId, branch_id: salon.branchId, item_id: salonShampoo, type: 'out',
      quantity: '1.000', reference_type: 'sale', reference_id: sold.saleId,
    }])

    // Requesting more than the available stock is refused with no sale and no movement.
    const saleCountBefore = (await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1', [salon.tenantId])).rows[0].count
    await expectError(await action(ownerToken, 'productSale', {
      lines: [{ itemId: salonShampoo, quantity: 999 }],
    }), 409, 'INSUFFICIENT_STOCK')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1', [salon.tenantId])).rows[0].count).toBe(saleCountBefore)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_movements WHERE tenant_id = $1', [salon.tenantId])).rows[0].count).toBe(1)

    // The technician holds neither createSales nor manageServiceAppointments.
    const technicianToken = await login(salonTechnician.email)
    await bind(technicianToken)
    const techState = await ok<ServicesStateView>(await action(technicianToken, 'state'))
    expect(techState.permissions).toEqual({
      manageServiceAppointments: false, manageWorkOrders: true, createSales: false, manageVehicles: true,
    })
    await expectError(await action(technicianToken, 'productSale', { lines: [{ itemId: salonShampoo, quantity: 1 }] }), 403, 'FORBIDDEN')
    await expectError(await action(technicianToken, 'serviceInvoice', {
      appointmentId: randomUUID(), lines: [{ itemId: salonHaircut, quantity: 1 }],
    }), 403, 'FORBIDDEN')
  })
})

describe('T035 workshop work orders and dealership vehicle file and sale over the shared records', () => {
  it('opens, executes and invoices a workshop work order once, and scopes execution to manageWorkOrders', async () => {
    const ownerToken = await login(workshopOwner.email)
    expect((await bind(ownerToken)).tenantId).toBe(workshop.tenantId)
    const state = await ok<ServicesStateView>(await action(ownerToken, 'state'))
    expect(state.businessType).toBe('auto_service')
    expect(state.vehicles).toEqual(expect.arrayContaining([
      expect.objectContaining({ vehicleId: workshopVehicle, customerId: workshopCustomer, make: 'Toyota', model: 'Camry', year: 2020 }),
    ]))

    const created = await ok<WorkOrderView>(await action(ownerToken, 'workOrderCreate', {
      customerId: workshopCustomer, vehicleId: workshopVehicle, odometerIn: 47000, complaint: 'Brake vibration',
      services: [{ description: 'Brake service', hours: 1.5, rate: '4.000' }],
    }))
    expect(created).toMatchObject({
      status: 'draft', odometerIn: 47000, complaint: 'Brake vibration', total: '6.000',
      customerId: workshopCustomer, vehicleId: workshopVehicle,
      services: [{ description: 'Brake service', hours: 1.5, rate: '4.000', subtotal: '6.000' }],
    })
    expect(created.orderNo).toMatch(/^WO-\d+$/)
    const storedRow = await database.query<{ branch_id: string; status: string; total: string; odometer_in: number; sale_id: string | null }>(
      `SELECT branch_id, status, total::text AS total, odometer_in, sale_id FROM work_orders WHERE id = $1`, [created.workOrderId])
    expect(storedRow.rows[0]).toEqual({
      branch_id: workshop.branchId, status: 'draft', total: '6.000', odometer_in: 47000, sale_id: null,
    })
    const serviceRows = await database.query<{ description: string; hours: string; rate: string; amount: string }>(
      `SELECT description, hours::text AS hours, rate::text AS rate, amount::text AS amount
         FROM work_order_services WHERE tenant_id = $1 AND work_order_id = $2`, [workshop.tenantId, created.workOrderId])
    expect(serviceRows.rows).toEqual([{ description: 'Brake service', hours: '1.50', rate: '4.000', amount: '6.000' }])

    // The transition path draft -> confirmed -> in_progress -> completed, by the technician.
    const technicianToken = await login(workshopTechnician.email)
    expect((await bind(technicianToken)).tenantId).toBe(workshop.tenantId)
    let view = created
    for (const status of ['confirmed', 'in_progress', 'completed']) {
      view = await ok<WorkOrderView>(await action(technicianToken, 'workOrderUpdate', {
        workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt, status,
      }))
      expect(view.status).toBe(status)
    }
    // A stale timestamp or an invalid transition is refused and leaves the row completed.
    await expectError(await action(technicianToken, 'workOrderUpdate', {
      workOrderId: created.workOrderId, expectedUpdatedAt: created.updatedAt, status: 'cancelled',
    }), 409, 'WORK_ORDER_CHANGED')
    await expectError(await action(technicianToken, 'workOrderUpdate', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt, status: 'draft',
    }), 409, 'INVALID_STATE')

    const invoiced = await ok<SaleView>(await action(technicianToken, 'workOrderInvoice', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt,
    }))
    expect(invoiced).toMatchObject({ workOrderId: created.workOrderId, total: '6.000', payment: 'simulated' })
    expect(invoiced.invoiceNo).toMatch(/^INV-\d+$/)
    const afterInvoice = await database.query<{ status: string; sale_id: string | null }>(
      'SELECT status, sale_id FROM work_orders WHERE id = $1', [created.workOrderId])
    expect(afterInvoice.rows[0]).toEqual({ status: 'invoiced', sale_id: invoiced.saleId })
    const saleRow = await database.query<{ work_order_id: string; branch_id: string; customer_id: string; total: string; status: string }>(
      `SELECT work_order_id, branch_id, customer_id, total::text AS total, status FROM sales WHERE id = $1`, [invoiced.saleId])
    expect(saleRow.rows[0]).toEqual({
      work_order_id: created.workOrderId, branch_id: workshop.branchId, customer_id: workshopCustomer,
      total: '6.000', status: 'completed',
    })
    const saleLines = await database.query<{ item_id: string | null; item_name: string; quantity: string; unit_price: string; total: string }>(
      `SELECT item_id, item_name, quantity::text AS quantity, unit_price::text AS unit_price, total::text AS total
         FROM sale_items WHERE tenant_id = $1 AND sale_id = $2`, [workshop.tenantId, invoiced.saleId])
    expect(saleLines.rows).toEqual([
      { item_id: null, item_name: 'Labor: Brake service', quantity: '1.500', unit_price: '4.000', total: '6.000' },
    ])

    // Repeating the invoice returns the same sale: one invoice per work order.
    const replay = await ok<SaleView>(await action(technicianToken, 'workOrderInvoice', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt,
    }))
    expect(replay.saleId).toBe(invoiced.saleId)
    expect(replay.invoiceNo).toBe(invoiced.invoiceNo)
    const saleCount = await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1 AND work_order_id = $2', [workshop.tenantId, created.workOrderId])
    expect(saleCount.rows[0].count).toBe(1)

    // The cashier holds no manageWorkOrders: neither create nor execute nor invoice.
    const cashierToken = await login(workshopCashier.email)
    await bind(cashierToken)
    await expectError(await action(cashierToken, 'workOrderCreate', {
      customerId: workshopCustomer, vehicleId: workshopVehicle, odometerIn: 48000,
      services: [{ description: 'Oil', hours: 1, rate: '3.000' }],
    }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'workOrderUpdate', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt, status: 'cancelled',
    }), 403, 'FORBIDDEN')
    await expectError(await action(cashierToken, 'workOrderInvoice', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt,
    }), 403, 'FORBIDDEN')
    expect((await database.query<{ status: string }>(
      'SELECT status FROM work_orders WHERE id = $1', [created.workOrderId])).rows[0].status).toBe('invoiced')
  })

  it('invoices a completed work order of six tracked parts from stock ten once, leaving four and preserving other reservations', async () => {
    const ownerToken = await login(workshopOwner.email)
    await bind(ownerToken)
    const technicianToken = await login(workshopTechnician.email)
    await bind(technicianToken)

    // Another draft order of the same branch reserves two of the part: the
    // invoice of this order must keep that reservation intact.
    const other = await ok<WorkOrderView>(await action(ownerToken, 'workOrderCreate', {
      customerId: workshopCustomer, vehicleId: workshopVehicle, odometerIn: 48000,
      parts: [{ itemId: workshopOilFilter, quantity: 2, unitPrice: '2.000' }],
    }))
    expect(other.status).toBe('draft')

    const created = await ok<WorkOrderView>(await action(ownerToken, 'workOrderCreate', {
      customerId: workshopCustomer, vehicleId: workshopVehicle, odometerIn: 50000,
      parts: [{ itemId: workshopOilFilter, quantity: 6, unitPrice: '2.000' }],
    }))
    expect(created).toMatchObject({ status: 'draft', total: '12.000' })
    expect(created.parts).toEqual([
      expect.objectContaining({ itemId: workshopOilFilter, quantity: 6, unitPrice: '2.000', subtotal: '12.000' }),
    ])
    const stockBefore = await database.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3',
      [workshop.tenantId, workshopOilFilter, workshop.warehouseId])
    expect(Number(stockBefore.rows[0].current_stock)).toBe(10)

    let view = created
    for (const status of ['confirmed', 'in_progress', 'completed']) {
      view = await ok<WorkOrderView>(await action(technicianToken, 'workOrderUpdate', {
        workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt, status,
      }))
    }
    expect(view.status).toBe('completed')

    // Demand (6) is more than half of the stock (10) and fits with the other
    // order's reservation (2): the invoice succeeds and deducts exactly six.
    const invoiced = await ok<SaleView>(await action(technicianToken, 'workOrderInvoice', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt,
    }))
    expect(invoiced).toMatchObject({ workOrderId: created.workOrderId, total: '12.000', payment: 'simulated' })
    const stockAfter = await database.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3',
      [workshop.tenantId, workshopOilFilter, workshop.warehouseId])
    expect(Number(stockAfter.rows[0].current_stock)).toBe(4)
    const movements = await database.query<{
      warehouse_id: string; item_id: string; type: string; quantity: string;
      reference_type: string; reference_id: string;
    }>(`SELECT warehouse_id, item_id, type, quantity::text AS quantity, reference_type, reference_id
          FROM stock_movements WHERE tenant_id = $1 AND item_id = $2 ORDER BY created_at, id`,
      [workshop.tenantId, workshopOilFilter])
    expect(movements.rows).toEqual([{
      warehouse_id: workshop.warehouseId, item_id: workshopOilFilter, type: 'out', quantity: '6.000',
      reference_type: 'work_order', reference_id: created.workOrderId,
    }])

    // Replaying the invoice returns the same sale and deducts nothing again.
    const replay = await ok<SaleView>(await action(technicianToken, 'workOrderInvoice', {
      workOrderId: created.workOrderId, expectedUpdatedAt: view.updatedAt,
    }))
    expect(replay.saleId).toBe(invoiced.saleId)
    expect(replay.invoiceNo).toBe(invoiced.invoiceNo)
    const stockReplay = await database.query<{ current_stock: string }>(
      'SELECT current_stock::text AS current_stock FROM warehouse_stock WHERE tenant_id = $1 AND item_id = $2 AND warehouse_id = $3',
      [workshop.tenantId, workshopOilFilter, workshop.warehouseId])
    expect(Number(stockReplay.rows[0].current_stock)).toBe(4)
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM stock_movements WHERE tenant_id = $1 AND item_id = $2',
      [workshop.tenantId, workshopOilFilter])).rows[0].count).toBe(1)

    // The other draft order still holds its two parts untouched.
    const otherAfter = await database.query<{ status: string; quantity: string }>(
      `SELECT wo.status, wop.quantity::text AS quantity FROM work_orders wo
         JOIN work_order_parts wop ON wop.tenant_id = wo.tenant_id AND wop.work_order_id = wo.id
        WHERE wo.id = $1`, [other.workOrderId])
    expect(otherAfter.rows).toEqual([{ status: 'draft', quantity: '2.000' }])
  })

  it('maintains a dealership vehicle file and sells a vehicle once, bound to the branch and the attempt', async () => {
    const ownerToken = await login(dealershipOwner.email)
    expect(await bind(ownerToken, { tenantId: dealership.tenantId, branchId: dealership.branchId }))
      .toMatchObject({ tenantId: dealership.tenantId, branchId: dealership.branchId })

    const state = await ok<ServicesStateView>(await action(ownerToken, 'state'))
    expect(state.businessType).toBe('dealership')
    expect(state.vehicleInventory).toEqual([
      expect.objectContaining({
        vehicleInventoryId: dealershipInventory, stockNo: 'STK-001', make: 'Honda', model: 'Civic',
        year: 2022, askingPrice: '4500.000', status: 'available',
      }),
      expect.objectContaining({
        vehicleInventoryId: dealershipInventory2, stockNo: 'STK-002', status: 'available',
      }),
    ])

    // Vehicle file: create and edit in the shared vehicles table.
    const created = await ok<VehicleView>(await action(ownerToken, 'vehicleCreate', {
      customerId: dealershipCustomer, make: 'Nissan', model: 'Altima', year: 2021,
      vin: '1N4BL4BV1MN123456', licensePlate: 'KWT-456',
    }))
    expect(created).toMatchObject({
      customerId: dealershipCustomer, customerName: 'Fahad', make: 'Nissan', model: 'Altima', year: 2021,
      vin: '1N4BL4BV1MN123456', licensePlate: 'KWT-456',
    })
    const edited = await ok<VehicleView>(await action(ownerToken, 'vehicleUpdate', {
      vehicleId: created.vehicleId, expectedUpdatedAt: created.updatedAt, model: 'Altima SR',
    }))
    expect(edited).toMatchObject({ vehicleId: created.vehicleId, make: 'Nissan', model: 'Altima SR', year: 2021 })
    expect(edited.updatedAt).not.toBe(created.updatedAt)
    const storedVehicle = await database.query<{ customer_id: string; make: string; model: string; year: number; vin: string }>(
      'SELECT customer_id, make, model, year, vin FROM vehicles WHERE id = $1', [created.vehicleId])
    expect(storedVehicle.rows[0]).toEqual({
      customer_id: dealershipCustomer, make: 'Nissan', model: 'Altima SR', year: 2021, vin: '1N4BL4BV1MN123456',
    })
    await expectError(await action(ownerToken, 'vehicleUpdate', {
      vehicleId: created.vehicleId, expectedUpdatedAt: created.updatedAt, model: 'Stale',
    }), 409, 'VEHICLE_CHANGED')

    // Vehicle sale: the attempt is recorded on the shared sale and the inventory row is sold.
    const attemptId = randomUUID()
    const saleInput = {
      vehicleInventoryId: dealershipInventory, customerId: dealershipCustomer,
      askingPrice: '4500.000', attemptId,
    }
    const sale = await ok<SaleView>(await action(ownerToken, 'vehicleSale', saleInput))
    expect(sale).toMatchObject({
      vehicleInventoryId: dealershipInventory, customerId: dealershipCustomer, total: '4500.000', payment: 'simulated',
    })
    expect(sale.invoiceNo).toMatch(/^VS-\d+$/)
    const inventoryRow = await database.query<{ status: string; sale_id: string | null; sold_price: string }>(
      'SELECT status, sale_id, sold_price::text AS sold_price FROM vehicle_inventory WHERE id = $1', [dealershipInventory])
    expect(inventoryRow.rows[0]).toEqual({ status: 'sold', sale_id: sale.saleId, sold_price: '4500.000' })
    const saleRow = await database.query<{ branch_id: string; customer_id: string | null; total: string; notes: string; status: string }>(
      'SELECT branch_id, customer_id, total::text AS total, notes, status FROM sales WHERE id = $1', [sale.saleId])
    expect(saleRow.rows[0]).toEqual({
      branch_id: dealership.branchId, customer_id: dealershipCustomer, total: '4500.000',
      notes: `vehicle-attempt:${attemptId}`, status: 'completed',
    })
    const details = await database.query<{ vehicle_inventory_id: string }>(
      'SELECT vehicle_inventory_id FROM vehicle_sale_details WHERE tenant_id = $1 AND sale_id = $2', [dealership.tenantId, sale.saleId])
    expect(details.rows).toEqual([{ vehicle_inventory_id: dealershipInventory }])

    // The same attempt replays its sale; another attempt is VEHICLE_SOLD.
    const replay = await ok<SaleView>(await action(ownerToken, 'vehicleSale', saleInput))
    expect(replay.saleId).toBe(sale.saleId)
    await expectError(await action(ownerToken, 'vehicleSale', { ...saleInput, attemptId: randomUUID() }), 409, 'VEHICLE_SOLD')
    expect((await database.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM sales WHERE tenant_id = $1', [dealership.tenantId])).rows[0].count).toBe(1)

    // A vehicle of another branch of the same company is outside the bound branch.
    await expectError(await action(ownerToken, 'vehicleSale', {
      vehicleInventoryId: dealershipForeignInventory, customerId: dealershipCustomer,
      askingPrice: '3900.000', attemptId: randomUUID(),
    }), 404, 'NOT_FOUND')

    // dealer_sales holds createSales but not manageVehicles: the file is refused, the sale of the second vehicle succeeds.
    const salesToken = await login(dealershipSales.email)
    expect(await bind(salesToken, { tenantId: dealership.tenantId, branchId: dealership.branchId }))
      .toMatchObject({ tenantId: dealership.tenantId, branchId: dealership.branchId })
    await expectError(await action(salesToken, 'vehicleCreate', {
      customerId: dealershipCustomer, make: 'Kia', model: 'K5', year: 2023,
    }), 403, 'FORBIDDEN')
    await expectError(await action(salesToken, 'vehicleUpdate', {
      vehicleId: created.vehicleId, expectedUpdatedAt: edited.updatedAt, model: 'Blocked',
    }), 403, 'FORBIDDEN')
    const secondSale = await ok<SaleView>(await action(salesToken, 'vehicleSale', {
      vehicleInventoryId: dealershipInventory2, customerId: dealershipCustomer,
      askingPrice: '3900.000', attemptId: randomUUID(),
    }))
    expect(secondSale).toMatchObject({ vehicleInventoryId: dealershipInventory2, total: '3900.000' })
    expect((await database.query<{ status: string }>(
      'SELECT status FROM vehicle_inventory WHERE id = $1', [dealershipInventory2])).rows[0].status).toBe('sold')
    // The other branch's vehicle stays available and invisible to the bound branch.
    expect((await database.query<{ status: string }>(
      'SELECT status FROM vehicle_inventory WHERE id = $1', [dealershipForeignInventory])).rows[0].status).toBe('available')
  })
})
