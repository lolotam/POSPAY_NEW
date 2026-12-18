/**
 * Local-only seed and reset for the restaurant kitchen e2e suites.
 *
 * The suites in e2e/tests/ui-workflows (09-order-to-kitchen,
 * 10-order-to-kitchen-handover and 12-browser-printing) read their fixtures
 * from the environment: the KITCHEN_* keys listed in e2e/fixtures/KITCHEN_E2E.md.
 * This script writes those keys into a local env file and prepares the rows
 * they point at.
 *
 * Safety rules (the script refuses to run otherwise):
 *   - DATABASE_URL must be a postgres:/postgresql: URL that points at
 *     localhost, 127.0.0.1 or ::1. Any port and any database name is allowed,
 *     the host is what is checked, and it is parsed with new URL(), never with
 *     a pattern on the raw string. The query string parameters that can move
 *     the connection (host, hostaddr, service) are refused, and the host the
 *     pg client really uses is checked again before it connects.
 *   - NODE_ENV=production is refused.
 *   - The company is never created: the tenant has to exist already, because
 *     the registration writes the branch, the stock location and the register
 *     that the suites need.
 *
 * The script is idempotent. Every row is looked up on a stable key (the email
 * of the person, the sku of the item, the name of the table) and then written
 * with an insert or an update, no row of anybody else is touched and nothing
 * is truncated. The passwords of the seeded people are rotated on every run
 * and the new ones are written to the env file, so the file always holds the
 * passwords that work.
 *
 * Usage:
 *   npx tsx e2e/fixtures/kitchen-seed.ts seed
 *   npx tsx e2e/fixtures/kitchen-seed.ts reset
 *
 * Environment:
 *   DATABASE_URL              connection string (falls back to the .env of the
 *                             repo root or of the working directory)
 *   KITCHEN_TEST_SLUG         slug of the restaurant company (default kitchen-e2e)
 *   KITCHEN_DISPOSABLE_ORIGIN origin of the throwaway app (default http://localhost:3000)
 *   KITCHEN_ENV_OUT           path of the env file (default .env.kitchen-e2e.local
 *                             in the repo root)
 */

import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import bcrypt from 'bcryptjs'
import { getTableColumns, getTableName } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import pg from 'pg'

import { utcPostgresConfig } from '../../src/lib/db/utc-postgres.cjs'
import {
  accountTenants,
  accounts,
  branches,
  categories,
  documentCounters,
  items,
  kitchenOrderItems,
  kitchenOrders,
  posOpeningEntries,
  posProfileUsers,
  posProfiles,
  reservations,
  restaurantOrders,
  restaurantTables,
  users,
  warehouses,
} from '../../src/lib/db/schema'

import { assertLocalDatabaseHost, assertLocalDatabaseUrl } from './kitchen-seed-guard'

// ──────────────────────────────────────────────────────────────────────────
// Configuration
// ──────────────────────────────────────────────────────────────────────────

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const SLUG = process.env.KITCHEN_TEST_SLUG?.trim() || 'kitchen-e2e'
const ORIGIN = process.env.KITCHEN_DISPOSABLE_ORIGIN?.trim() || 'http://localhost:3000'
const ENV_OUT =
  process.env.KITCHEN_ENV_OUT?.trim() || path.join(REPO_ROOT, '.env.kitchen-e2e.local')
const CASHIER_ROLE = 'cashier'

const ITEM_NAME = 'Hummus'
const ITEM_SKU = 'E2E-HUMMUS'
const ITEM_PRICE = '1.250'
const AVAILABLE_TABLE = 'E2E-T1'
const RESERVED_TABLE = 'E2E-T2'
const EMAIL_DOMAIN = 'e2e-kitchen.test'

/**
 * The email of a seeded person. Accounts are global, so the slug is part of
 * the address: seeding a second company never rotates the passwords of the
 * first one's people.
 */
function seededEmail(key: string): string {
  return key.toLowerCase() + '.' + SLUG + '@' + EMAIL_DOMAIN
}

/**
 * The roles that may open a restaurant order today.
 *
 * The list is the takeRestaurantOrders permission of src/lib/auth/roles.ts.
 */
const ROLES_WITH_RESTAURANT_ORDERS = ['owner', 'manager', 'chef', 'waiter', 'cashier']

interface PersonPlan {
  key: 'CASHIER' | 'SECOND_CASHIER' | 'COOK' | 'SALES' | 'MANAGER' | 'WAITER'
  role: string
}

const PEOPLE: PersonPlan[] = [
  { key: 'CASHIER', role: CASHIER_ROLE },
  { key: 'SECOND_CASHIER', role: CASHIER_ROLE },
  { key: 'COOK', role: 'chef' },
  { key: 'SALES', role: 'sales_manager' },
  // The manager of the station of the restaurant: it may cancel an order
  // that was already sent to the kitchen.
  { key: 'MANAGER', role: 'manager' },
  // The waiter of the tables and of the cars: it takes orders and never
  // touches a takeaway.
  { key: 'WAITER', role: 'waiter' },
]

// ──────────────────────────────────────────────────────────────────────────
// Small query helpers: the table and the column names come from the schema of
// the application (src/lib/db/schema.ts), the values are always parameters.
// ──────────────────────────────────────────────────────────────────────────

type SqlValue = string | number | boolean | null | Date

interface Statement {
  text: string
  values: SqlValue[]
}

interface TenantRow {
  id: string
  name: string
  slug: string
  timezone: string
  business_type: string
}

interface IdRow {
  id: string
}

interface SeededPerson {
  email: string
  password: string
  userId: string
}

function tableName(table: PgTable): string {
  return getTableName(table)
}

function columnName(table: PgTable, property: string): string {
  const columns = getTableColumns(table) as unknown as Record<string, { name: string }>
  const column = columns[property]
  if (!column) {
    throw new Error('Unknown column "' + property + '" on "' + getTableName(table) + '"')
  }
  return column.name
}

function insertStatement(
  table: PgTable,
  values: Record<string, SqlValue>,
  conflict?: string
): Statement {
  const properties = Object.keys(values)
  const columns = properties.map((property) => columnName(table, property))
  const placeholders = properties.map((_, index) => '$' + (index + 1))
  const tail = conflict ? ' ' + conflict : ''
  return {
    text:
      'insert into ' +
      tableName(table) +
      ' (' +
      columns.join(', ') +
      ') values (' +
      placeholders.join(', ') +
      ')' +
      tail,
    values: properties.map((property) => values[property]),
  }
}

/** An insert that returns the id of the row it wrote. */
function insertReturningId(table: PgTable, values: Record<string, SqlValue>): Statement {
  return insertStatement(table, values, 'returning ' + columnName(table, 'id'))
}

function updateStatement(
  table: PgTable,
  values: Record<string, SqlValue>,
  where: Record<string, SqlValue>
): Statement {
  const properties = Object.keys(values)
  const whereProperties = Object.keys(where)
  const assignments = properties.map(
    (property, index) => columnName(table, property) + ' = $' + (index + 1)
  )
  const conditions = whereProperties.map(
    (property, index) => columnName(table, property) + ' = $' + (properties.length + index + 1)
  )
  return {
    text:
      'update ' +
      tableName(table) +
      ' set ' +
      assignments.join(', ') +
      ' where ' +
      conditions.join(' and '),
    values: [
      ...properties.map((property) => values[property]),
      ...whereProperties.map((property) => where[property]),
    ],
  }
}

async function run(client: pg.Client, statement: Statement): Promise<pg.QueryResult> {
  return client.query(statement.text, statement.values)
}

// ──────────────────────────────────────────────────────────────────────────
// Safety
// ──────────────────────────────────────────────────────────────────────────

function fail(message: string): never {
  console.error('Error: ' + message)
  process.exit(1)
}

/** The connection string of the environment, or the one of a .env file. */
function resolveDatabaseUrl(): string {
  const fromEnvironment = process.env.DATABASE_URL?.trim()
  if (fromEnvironment) return fromEnvironment

  for (const candidate of [path.join(REPO_ROOT, '.env'), path.join(process.cwd(), '.env')]) {
    if (!existsSync(candidate)) continue
    for (const line of readFileSync(candidate, 'utf8').split('\n')) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('DATABASE_URL')) continue
      const after = trimmed.slice('DATABASE_URL'.length).trim()
      if (!after.startsWith('=')) continue
      let value = after.slice(1).trim()
      const first = value.charAt(0)
      const last = value.charAt(value.length - 1)
      if ((first === '"' || first === "'") && first === last && value.length > 1) {
        value = value.slice(1, -1)
      }
      if (value) return value
    }
  }

  return fail(
    'DATABASE_URL is not set and no .env file with DATABASE_URL was found in the repo root or in the working directory.'
  )
}

/**
 * The script only ever writes into a database on this machine.
 *
 * The guard throws and the caller catches it, so the reason of the refusal is
 * printed the same way the other refusals of the script are.
 */
function assertLocalDatabase(databaseUrl: string): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to run with NODE_ENV=production.')
  }
  assertLocalDatabaseUrl(databaseUrl)
}

// ──────────────────────────────────────────────────────────────────────────
// The company and its rows
// ──────────────────────────────────────────────────────────────────────────

async function requireTenant(client: pg.Client): Promise<TenantRow> {
  const result = await client.query(
    'select id, name, slug, timezone, business_type from tenants where slug = $1',
    [SLUG]
  )
  const tenant = result.rows[0] as TenantRow | undefined
  if (!tenant) {
    return fail(
      'the company "' +
        SLUG +
        '" does not exist in this database. ' +
        'Register a restaurant company locally first (the registration writes the company, ' +
        'its branch, its stock location and its register), then run this script again. ' +
        'This script never creates a company.'
    )
  }
  if (tenant.business_type !== 'restaurant') {
    console.warn(
      'Warning: the company "' +
        SLUG +
        '" is a ' +
        tenant.business_type +
        ' company, not a restaurant one.'
    )
  }
  return tenant
}

async function ensurePeople(
  client: pg.Client,
  tenantId: string
): Promise<Map<string, SeededPerson>> {
  const seeded = new Map<string, SeededPerson>()

  for (const person of PEOPLE) {
    const email = seededEmail(person.key)
    const password = 'Kt-' + randomBytes(9).toString('base64url') + '1!'
    const passwordHash = await bcrypt.hash(password, 10)
    const fullName = 'Kitchen ' + person.key

    const account = await client.query(
      'select ' +
        columnName(accounts, 'id') +
        ' from ' +
        tableName(accounts) +
        ' where ' +
        columnName(accounts, 'email') +
        ' = $1',
      [email]
    )
    let accountId: string
    if (account.rows.length > 0) {
      accountId = (account.rows[0] as IdRow).id
      await run(
        client,
        updateStatement(
          accounts,
          { passwordHash, fullName, emailVerified: true, isActive: true },
          { id: accountId }
        )
      )
    } else {
      const inserted = await run(
        client,
        insertReturningId(accounts, {
          email,
          passwordHash,
          fullName,
          emailVerified: true,
          isActive: true,
        })
      )
      accountId = (inserted.rows[0] as IdRow).id
    }

    const membership = await client.query(
      'select ' +
        columnName(accountTenants, 'id') +
        ' from ' +
        tableName(accountTenants) +
        ' where ' +
        columnName(accountTenants, 'accountId') +
        ' = $1 and ' +
        columnName(accountTenants, 'tenantId') +
        ' = $2',
      [accountId, tenantId]
    )
    if (membership.rows.length > 0) {
      await run(
        client,
        updateStatement(
          accountTenants,
          { role: person.role, isActive: true, isOwner: false, acceptedAt: new Date() },
          { id: (membership.rows[0] as IdRow).id }
        )
      )
    } else {
      await run(
        client,
        insertStatement(accountTenants, {
          accountId,
          tenantId,
          role: person.role,
          isActive: true,
          isOwner: false,
          acceptedAt: new Date(),
        })
      )
    }

    const existing = await client.query(
      'select ' +
        columnName(users, 'id') +
        ', ' +
        columnName(users, 'sessionVersion') +
        ' from ' +
        tableName(users) +
        ' where ' +
        columnName(users, 'tenantId') +
        ' = $1 and ' +
        columnName(users, 'email') +
        ' = $2',
      [tenantId, email]
    )
    let userId: string
    if (existing.rows.length > 0) {
      const row = existing.rows[0] as IdRow & { session_version: number }
      userId = row.id
      await run(
        client,
        updateStatement(
          users,
          {
            passwordHash,
            fullName,
            role: person.role,
            isActive: true,
            accountId,
            // The password of the person changed, so the sessions that were
            // signed with the old one have to end (users.session_version).
            sessionVersion: Number(row.session_version ?? 0) + 1,
          },
          { id: userId }
        )
      )
    } else {
      const inserted = await run(
        client,
        insertReturningId(users, {
          tenantId,
          email,
          passwordHash,
          fullName,
          role: person.role,
          isActive: true,
          accountId,
          accessMode: 'company',
        })
      )
      userId = (inserted.rows[0] as IdRow).id
    }

    seeded.set(person.key, { email, password, userId })
  }

  return seeded
}

async function findUserId(
  client: pg.Client,
  tenantId: string,
  email: string
): Promise<string | null> {
  const result = await client.query(
    'select ' +
      columnName(users, 'id') +
      ' from ' +
      tableName(users) +
      ' where ' +
      columnName(users, 'tenantId') +
      ' = $1 and ' +
      columnName(users, 'email') +
      ' = $2',
    [tenantId, email]
  )
  return result.rows.length > 0 ? (result.rows[0] as IdRow).id : null
}

/**
 * The role the database really stores for these people.
 *
 * The warning about the role of the cashiers has to read the stored role and
 * not the default of the environment: the seed writes the role of the people
 * once, a run in the mode "reset" writes nothing, and the owner can also
 * change the role of a person in the product itself. The role lives in two
 * places, the membership of the company (account_tenants.role) and the row of
 * the person (users.role), and the membership is the one the session of the
 * product uses.
 */
interface StoredRole {
  email: string
  userRole: string | null
  membershipRole: string | null
}

async function readStoredRoles(
  client: pg.Client,
  tenantId: string,
  emails: string[]
): Promise<StoredRole[]> {
  if (emails.length === 0) return []
  const result = await client.query(
    // Both tables carry account_id, role and tenant_id: every column is
    // qualified by its alias so the join is never ambiguous.
    'select u.' +
      columnName(users, 'email') +
      ' as email, u.' +
      columnName(users, 'role') +
      ' as user_role, m.' +
      columnName(accountTenants, 'role') +
      ' as membership_role' +
      ' from ' +
      tableName(users) +
      ' u left join ' +
      tableName(accountTenants) +
      ' m on m.' +
      columnName(accountTenants, 'accountId') +
      ' = u.' +
      columnName(users, 'accountId') +
      ' and m.' +
      columnName(accountTenants, 'tenantId') +
      ' = u.' +
      columnName(users, 'tenantId') +
      ' where u.' +
      columnName(users, 'tenantId') +
      ' = $1 and u.' +
      columnName(users, 'email') +
      ' = any($2)',
    [tenantId, emails]
  )
  return result.rows.map((row: { email: string; user_role?: string; membership_role?: string }) => ({
    email: String(row.email),
    userRole: row.user_role ?? null,
    membershipRole: row.membership_role ?? null,
  }))
}

/** The role that counts for the session of the product. */
function effectiveRole(person: StoredRole): string {
  return person.membershipRole ?? person.userRole ?? ''
}

async function ensureCategory(client: pg.Client, tenantId: string): Promise<string | null> {
  const existing = await client.query(
    'select ' +
      columnName(categories, 'id') +
      ' from ' +
      tableName(categories) +
      ' where ' +
      columnName(categories, 'tenantId') +
      ' = $1 order by ' +
      columnName(categories, 'createdAt') +
      ' asc limit 1',
    [tenantId]
  )
  if (existing.rows.length > 0) return (existing.rows[0] as IdRow).id

  const inserted = await run(
    client,
    insertReturningId(categories, { tenantId, name: 'E2E Menu', isActive: true })
  )
  return (inserted.rows[0] as IdRow).id
}

async function ensureItem(client: pg.Client, tenantId: string): Promise<string | null> {
  const categoryId = await ensureCategory(client, tenantId)
  const existing = await client.query(
    'select ' +
      columnName(items, 'id') +
      ' from ' +
      tableName(items) +
      ' where ' +
      columnName(items, 'tenantId') +
      ' = $1 and ' +
      columnName(items, 'sku') +
      ' = $2',
    [tenantId, ITEM_SKU]
  )

  const values: Record<string, SqlValue> = {
    tenantId,
    sku: ITEM_SKU,
    name: ITEM_NAME,
    categoryId,
    sellingPrice: ITEM_PRICE,
    costPrice: '0',
    unit: 'pcs',
    kind: 'product',
    // A dish of the menu is not a good the company holds, so the stock of the
    // location is not tracked and the item is always sellable in the POS.
    trackStock: false,
    isActive: true,
  }

  if (existing.rows.length > 0) {
    const id = (existing.rows[0] as IdRow).id
    await run(client, updateStatement(items, values, { id }))
    return id
  }

  const inserted = await run(client, insertReturningId(items, values))
  return (inserted.rows[0] as IdRow).id
}

async function firstBranchName(client: pg.Client, tenantId: string): Promise<string | null> {
  const result = await client.query(
    'select ' +
      columnName(branches, 'name') +
      ' from ' +
      tableName(branches) +
      ' where ' +
      columnName(branches, 'tenantId') +
      ' = $1 and ' +
      columnName(branches, 'isActive') +
      ' = true order by ' +
      columnName(branches, 'isDefault') +
      ' desc, ' +
      columnName(branches, 'createdAt') +
      ' asc limit 1',
    [tenantId]
  )
  return result.rows.length > 0 ? String(result.rows[0].name) : null
}

async function ensureTable(
  client: pg.Client,
  tenantId: string,
  name: string,
  status: 'available' | 'reserved',
  area: string | null
): Promise<string> {
  const existing = await client.query(
    'select ' +
      columnName(restaurantTables, 'id') +
      ' from ' +
      tableName(restaurantTables) +
      ' where ' +
      columnName(restaurantTables, 'tenantId') +
      ' = $1 and ' +
      columnName(restaurantTables, 'name') +
      ' = $2',
    [tenantId, name]
  )

  const values: Record<string, SqlValue> = {
    status,
    currentOrderId: null,
    occupiedAt: null,
    area,
    capacity: 4,
    isActive: true,
  }

  if (existing.rows.length > 0) {
    const id = (existing.rows[0] as IdRow).id
    await run(client, updateStatement(restaurantTables, values, { id }))
    return id
  }

  const inserted = await run(
    client,
    insertReturningId(restaurantTables, { tenantId, name, ...values })
  )
  return (inserted.rows[0] as IdRow).id
}

async function ensureReservation(
  client: pg.Client,
  tenantId: string,
  timezone: string,
  tableId: string
): Promise<void> {
  const existing = await client.query(
    'select ' +
      columnName(reservations, 'id') +
      ' from ' +
      tableName(reservations) +
      ' where ' +
      columnName(reservations, 'tenantId') +
      ' = $1 and ' +
      columnName(reservations, 'tableId') +
      ' = $2 and ' +
      columnName(reservations, 'reservationDate') +
      ' = (now() at time zone $3)::date and ' +
      columnName(reservations, 'status') +
      " in ('pending', 'confirmed')",
    [tenantId, tableId, timezone]
  )

  if (existing.rows.length > 0) {
    await run(
      client,
      updateStatement(
        reservations,
        { status: 'confirmed' },
        { id: (existing.rows[0] as IdRow).id }
      )
    )
    return
  }

  // The date and the hour of the reservation are the ones of the company: the
  // release of a table looks for the reservation of the day of the company
  // (src/lib/pos/restaurant-bill.ts).
  await client.query(
    'insert into ' +
      tableName(reservations) +
      ' (' +
      columnName(reservations, 'tenantId') +
      ', ' +
      columnName(reservations, 'tableId') +
      ', ' +
      columnName(reservations, 'reservationDate') +
      ', ' +
      columnName(reservations, 'reservationTime') +
      ', ' +
      columnName(reservations, 'partySize') +
      ', ' +
      columnName(reservations, 'status') +
      ', ' +
      columnName(reservations, 'customerName') +
      ', ' +
      columnName(reservations, 'source') +
      ', ' +
      columnName(reservations, 'confirmationCode') +
      ') ' +
      'values ($1, $2, (now() at time zone $3)::date, (now() at time zone $3)::time, $4, $5, $6, $7, $8)',
    [
      tenantId,
      tableId,
      timezone,
      2,
      'confirmed',
      'Kitchen E2E Guest',
      'walk_in',
      'E2E-' + randomBytes(4).toString('hex').toUpperCase(),
    ]
  )
}

/** The next number of the daily series of the shifts (src/lib/db/document-number.ts). */
async function nextShiftNumber(client: pg.Client, tenantId: string): Promise<string> {
  const now = new Date()
  const day = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('')

  await client.query('select pg_advisory_xact_lock(hashtext($1))', [
    'pos_opening_entry_' + tenantId,
  ])
  const counter = await client.query(
    'insert into ' +
      tableName(documentCounters) +
      ' (' +
      columnName(documentCounters, 'tenantId') +
      ', ' +
      columnName(documentCounters, 'series') +
      ', ' +
      columnName(documentCounters, 'lastValue') +
      ') values ($1, $2, 1) ' +
      'on conflict (' +
      columnName(documentCounters, 'tenantId') +
      ', ' +
      columnName(documentCounters, 'series') +
      ') do update set ' +
      columnName(documentCounters, 'lastValue') +
      ' = ' +
      tableName(documentCounters) +
      '.' +
      columnName(documentCounters, 'lastValue') +
      ' + 1 returning ' +
      columnName(documentCounters, 'lastValue') +
      '::text',
    [tenantId, 'POS-' + day]
  )
  const value = String(counter.rows[0].last_value)
  return 'POS-' + day + '-' + value.padStart(3, '0')
}

// The people who work on the register of the company: they carry the POS
// profile of the register and they have an open shift on it.
async function ensureShifts(
  client: pg.Client,
  tenantId: string,
  registerUserIds: string[]
): Promise<number> {
  const profile = await client.query(
    'select ' +
      columnName(posProfiles, 'id') +
      ', ' +
      columnName(posProfiles, 'warehouseId') +
      ', ' +
      columnName(posProfiles, 'branchId') +
      ' from ' +
      tableName(posProfiles) +
      ' where ' +
      columnName(posProfiles, 'tenantId') +
      ' = $1 order by (' +
      columnName(posProfiles, 'status') +
      " = 'active') desc, " +
      columnName(posProfiles, 'isDefault') +
      ' desc, ' +
      columnName(posProfiles, 'createdAt') +
      ' asc limit 1',
    [tenantId]
  )
  if (profile.rows.length === 0) {
    console.warn('Note: the company has no POS profile, the open shifts were skipped.')
    return 0
  }

  const row = profile.rows[0] as {
    id: string
    warehouse_id: string | null
    branch_id: string | null
  }
  if (!row.warehouse_id) {
    console.warn(
      'Note: the POS profile of the company has no stock location, the open shifts were skipped.'
    )
    return 0
  }
  if (!row.branch_id) {
    console.warn(
      'Note: the POS profile of the company has no branch, the open shifts were skipped.'
    )
    return 0
  }

  const warehouse = await client.query(
    'select ' +
      columnName(warehouses, 'id') +
      ' from ' +
      tableName(warehouses) +
      ' where ' +
      columnName(warehouses, 'tenantId') +
      ' = $1 and ' +
      columnName(warehouses, 'id') +
      ' = $2',
    [tenantId, row.warehouse_id]
  )
  if (warehouse.rows.length === 0) {
    console.warn(
      'Note: the stock location of the register is not one of the company, the open shifts were skipped.'
    )
    return 0
  }

  let opened = 0
  for (const userId of registerUserIds) {
    const assignment = await client.query(
      'select ' +
        columnName(posProfileUsers, 'id') +
        ' from ' +
        tableName(posProfileUsers) +
        ' where ' +
        columnName(posProfileUsers, 'posProfileId') +
        ' = $1 and ' +
        columnName(posProfileUsers, 'userId') +
        ' = $2',
      [row.id, userId]
    )
    if (assignment.rows.length === 0) {
      await run(
        client,
        insertStatement(posProfileUsers, {
          tenantId,
          posProfileId: row.id,
          userId,
          isDefault: false,
        })
      )
    }

    const open = await client.query(
      'select ' +
        columnName(posOpeningEntries, 'id') +
        ' from ' +
        tableName(posOpeningEntries) +
        ' where ' +
        columnName(posOpeningEntries, 'tenantId') +
        ' = $1 and ' +
        columnName(posOpeningEntries, 'userId') +
        ' = $2 and ' +
        columnName(posOpeningEntries, 'status') +
        " = 'open'",
      [tenantId, userId]
    )
    if (open.rows.length > 0) continue

    await run(
      client,
      insertStatement(posOpeningEntries, {
        tenantId,
        entryNumber: await nextShiftNumber(client, tenantId),
        posProfileId: row.id,
        userId,
        warehouseId: row.warehouse_id,
        branchId: row.branch_id,
        status: 'open',
        openingTime: new Date(),
      })
    )
    opened += 1
  }

  return opened
}

/** Cancels the running orders of the two fixture tables. */
async function cancelRunningOrders(
  client: pg.Client,
  tenantId: string,
  tableIds: string[]
): Promise<number> {
  if (tableIds.length === 0) return 0

  const cancelled = await client.query(
    'update ' +
      tableName(restaurantOrders) +
      " set status = 'cancelled', " +
      columnName(restaurantOrders, 'cancellationReason') +
      " = 'kitchen e2e reset', " +
      columnName(restaurantOrders, 'cancelledAt') +
      ' = now(), ' +
      columnName(restaurantOrders, 'updatedAt') +
      ' = now() where ' +
      columnName(restaurantOrders, 'tenantId') +
      ' = $1 and ' +
      columnName(restaurantOrders, 'tableId') +
      ' = any($2) and ' +
      columnName(restaurantOrders, 'status') +
      " in ('open', 'closed') returning " +
      columnName(restaurantOrders, 'id'),
    [tenantId, tableIds]
  )

  // Only the orders this reset cancelled are touched, not every order that was
  // cancelled before on the two tables of the fixture.
  const ids = cancelled.rows.map((row: IdRow) => row.id)
  if (ids.length > 0) {
    await client.query(
      'update ' +
        tableName(kitchenOrders) +
        ' set ' +
        columnName(kitchenOrders, 'status') +
        " = 'cancelled', " +
        columnName(kitchenOrders, 'updatedAt') +
        ' = now() where ' +
        columnName(kitchenOrders, 'tenantId') +
        ' = $1 and ' +
        columnName(kitchenOrders, 'restaurantOrderId') +
        ' = any($2) and ' +
        columnName(kitchenOrders, 'status') +
        " <> 'cancelled'",
      [tenantId, ids]
    )
    await client.query(
      'update ' +
        tableName(kitchenOrderItems) +
        ' set ' +
        columnName(kitchenOrderItems, 'status') +
        " = 'cancelled' where " +
        columnName(kitchenOrderItems, 'tenantId') +
        ' = $1 and ' +
        columnName(kitchenOrderItems, 'status') +
        " <> 'cancelled' and " +
        columnName(kitchenOrderItems, 'kitchenOrderId') +
        ' in (select ' +
        columnName(kitchenOrders, 'id') +
        ' from ' +
        tableName(kitchenOrders) +
        ' where ' +
        columnName(kitchenOrders, 'tenantId') +
        ' = $1 and ' +
        columnName(kitchenOrders, 'restaurantOrderId') +
        ' = any($2))',
      [tenantId, ids]
    )
  }

  return cancelled.rowCount ?? 0
}

// ──────────────────────────────────────────────────────────────────────────
// The env file of the suites
// ──────────────────────────────────────────────────────────────────────────

function readEnvFile(file: string): Record<string, string> {
  const values: Record<string, string> = {}
  if (!existsSync(file)) return values
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) continue
    const key = trimmed.slice(0, index).trim()
    const value = trimmed.slice(index + 1).trim()
    if (!/^[A-Z0-9_]+$/.test(key)) continue
    values[key] = value
  }
  return values
}

function writeEnvFile(file: string, values: Record<string, string>): void {
  const text = Object.entries(values)
    .map(([key, value]) => key + '=' + value)
    .join('\n')
  // The file holds the passwords of the seeded people: only the user of the
  // machine may read it.
  writeFileSync(file, text + '\n', { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(file, 0o600)
  } catch {
    // Windows has no POSIX mode, the permissions of the folder apply there.
  }
}

// ──────────────────────────────────────────────────────────────────────────
// The two modes
// ──────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'seed'
  if (mode !== 'seed' && mode !== 'reset') {
    fail('the mode must be "seed" or "reset", not "' + mode + '".')
  }

  const databaseUrl = resolveDatabaseUrl()
  try {
    assertLocalDatabase(databaseUrl)
  } catch (error) {
    fail((error as Error).message)
  }

  const client = new pg.Client(utcPostgresConfig(databaseUrl))
  try {
    // The host the client really uses is not always the host of the URL: the
    // query string of the connection string can move the connection elsewhere.
    assertLocalDatabaseHost(client.host)
  } catch (error) {
    fail((error as Error).message)
  }
  await client.connect()

  const summary: string[] = []
  const values: Record<string, string> = readEnvFile(ENV_OUT)
  // The roles the cashiers really have in the database. The warning about them
  // reads these rows and not the default of the environment.
  let cashierRoles: StoredRole[] = []

  try {
    await client.query('BEGIN')

    const tenant = await requireTenant(client)
    // The rows are written inside the context of the company of the fixture:
    // the tables of a tenant carry a row level security policy, so the tenant
    // and its branches have to be set before the first read of the transaction.
    await client.query(
      "select set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)",
      [tenant.id]
    )
    const area = await firstBranchName(client, tenant.id)

    const availableTableId = await ensureTable(
      client,
      tenant.id,
      AVAILABLE_TABLE,
      'available',
      area
    )
    const reservedTableId = await ensureTable(
      client,
      tenant.id,
      RESERVED_TABLE,
      'reserved',
      area
    )

    let itemId: string | null = null
    const people = new Map<string, SeededPerson>()

    if (mode === 'seed') {
      const seeded = await ensurePeople(client, tenant.id)
      seeded.forEach((person, key) => people.set(key, person))
      itemId = await ensureItem(client, tenant.id)
      summary.push('people: ' + people.size + ' (passwords rotated)')
      summary.push('item: ' + ITEM_SKU + ' ready')
    } else {
      const found = await client.query(
        'select ' +
          columnName(items, 'id') +
          ' from ' +
          tableName(items) +
          ' where ' +
          columnName(items, 'tenantId') +
          ' = $1 and ' +
          columnName(items, 'sku') +
          ' = $2',
        [tenant.id, ITEM_SKU]
      )
      itemId = found.rows.length > 0 ? (found.rows[0] as IdRow).id : null
      for (const person of PEOPLE) {
        const email = seededEmail(person.key)
        const userId = await findUserId(client, tenant.id, email)
        if (userId) people.set(person.key, { email, password: '', userId })
      }
      const credentials = Object.keys(values).filter((key) => key.endsWith('_PASSWORD'))
      if (credentials.length === 0) {
        console.warn(
          'Note: the env file holds no credentials yet, run the seed once to get them.'
        )
      }
    }

    const cancelled = await cancelRunningOrders(
      client,
      tenant.id,
      [availableTableId, reservedTableId]
    )
    if (cancelled > 0) summary.push('orders cancelled: ' + cancelled)

    await ensureReservation(client, tenant.id, tenant.timezone, reservedTableId)
    summary.push('reservation: confirmed for today')

    // The people who work on the register of the company: the two cashiers
    // and the waiter. The manager drives the station of the restaurant and
    // never works the register, so it carries no profile and no shift.
    const registerUserIds = ['CASHIER', 'SECOND_CASHIER', 'WAITER']
      .map((key) => people.get(key)?.userId)
      .filter((userId): userId is string => Boolean(userId))
    const opened = await ensureShifts(client, tenant.id, registerUserIds)
    summary.push(
      'shifts open: ' + opened + ' (kept: ' + (registerUserIds.length - opened) + ')'
    )

    // The roles the cashiers have in the database right now, read after the
    // write of the seed and in the mode "reset" as well, where nothing is
    // written.
    const cashierEmails = ['CASHIER', 'SECOND_CASHIER']
      .map((key) => people.get(key)?.email)
      .filter((email): email is string => Boolean(email))
    cashierRoles = await readStoredRoles(client, tenant.id, cashierEmails)
    const storedRoles = [...new Set(cashierRoles.map(effectiveRole).filter(Boolean))]
    if (storedRoles.length > 0) {
      summary.push('cashier role (stored): ' + storedRoles.join(', '))
    }

    // The ids and the origin of the suites.
    values.KITCHEN_DISPOSABLE_ORIGIN = ORIGIN
    values.KITCHEN_TEST_SLUG = SLUG
    if (itemId) values.KITCHEN_ITEM_ID = itemId
    values.KITCHEN_AVAILABLE_TABLE = availableTableId
    values.KITCHEN_RESERVED_TABLE = reservedTableId

    for (const person of PEOPLE) {
      const seeded = people.get(person.key)
      if (!seeded) continue
      values['KITCHEN_' + person.key + '_EMAIL'] = seeded.email
      if (seeded.password) values['KITCHEN_' + person.key + '_PASSWORD'] = seeded.password
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    await client.end()
    const failure = error as { message?: string; detail?: string; constraint?: string }
    console.error('The kitchen fixture failed: ' + (failure.message ?? String(error)))
    if (failure.detail) console.error('  detail: ' + failure.detail)
    if (failure.constraint) console.error('  constraint: ' + failure.constraint)
    process.exitCode = 1
    return
  }

  await client.end()

  writeEnvFile(ENV_OUT, values)
  const keys = Object.keys(values)
    .filter((key) => key.startsWith('KITCHEN_'))
    .sort()

  console.log('kitchen e2e ' + mode + ': done')
  for (const line of summary) console.log('  ' + line)
  console.log('  env file: ' + ENV_OUT)
  console.log('  keys: ' + keys.join(', '))
  // The warning reads the role the database stores for the cashiers and not
  // the default of the environment: the default is only what the next run of
  // the seed would write, and a run in the mode "reset" writes no role at all.
  const blocked = cashierRoles.filter(
    (person) => !ROLES_WITH_RESTAURANT_ORDERS.includes(effectiveRole(person))
  )
  if (blocked.length > 0) {
    const stored = [...new Set(blocked.map(effectiveRole))].join(', ')
    console.warn(
      'Warning: the role stored for ' +
        blocked.map((person) => person.email).join(', ') +
        ' is "' +
        stored +
        '" (users.role / account_tenants.role) and it may not open a restaurant order. ' +
        'Run the seed again to restore the role cashier.'
    )
  }
  console.log(
    'Note: the printing suite needs KITCHEN_PRINT_RUNNING_ID, KITCHEN_PRINT_SETTLED_NUMBER and ' +
      'KITCHEN_PRINT_CANCELLED_NUMBER. This script does not write them.'
  )
}

main().catch((error: unknown) => {
  console.error('The kitchen fixture failed: ' + String(error))
  process.exitCode = 1
})
