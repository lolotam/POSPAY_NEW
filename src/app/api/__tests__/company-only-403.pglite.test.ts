/** @jest-environment node */

/**
 * Station 1.9b, review round 2b: the generic company-only refusal.
 *
 * Every handler the manifest classifies C has to answer 403
 * COMPANY_SCOPE_REQUIRED to a branch-limited person, before the request is
 * parsed and before any id is looked up. The test is driven by
 * HANDLER_DISPOSITIONS, so a handler that is added to the manifest as C is
 * tested without touching this file, and a C handler without the guard fails
 * here.
 *
 * The existence oracle: a handler whose route carries a dynamic segment is
 * called with three ids — a row of the person's own branch, a row of another
 * branch and an id that does not exist — and the three answers have to be the
 * same body. A difference would mean the guard runs after a lookup, and a
 * scoped person could tell whether a row of another branch exists.
 *
 * Review round 3 (finding 4): the two existing rows no longer live in
 * `sales` only. Every C handler that carries a dynamic segment gets a real
 * row in its OWN table (the table its `[id]` names), one in the branch of
 * the person and one in another branch, so a handler that reads its row
 * first and refuses only when the row is there is caught as well. The ids are
 * valid uuids on purpose: the validation of the shape of an id says nothing
 * about the scope of the person and may stay in front of the guard.
 */

import crypto from 'node:crypto'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { getTableName } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { HANDLER_DISPOSITIONS } from '@/lib/branches/scope-coverage'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

let pglite: PGliteType
let testPool: ReturnType<typeof pgliteAsPool> & {
  query: (
    queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
    values?: unknown[]
  ) => Promise<unknown>
}

function getTestPool() {
  if (!testPool) throw new Error('PGlite testPool is not initialized yet')
  return testPool
}

jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => getTestPool(),
  getTenantPool: () => getTestPool(),
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(),
  auth: jest.fn(),
}))

// The permission layer is not what this test proves: a handler that checks the
// permission before the company guard would answer a different 403 and hide
// whether the guard exists.
jest.mock('@/lib/auth/roles', () => {
  const actual = jest.requireActual('@/lib/auth/roles')
  return {
    ...actual,
    requirePermission: jest.fn(() => null),
    hasPermission: jest.fn(() => true),
  }
})

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
  invalidateStorageCache: jest.fn(),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
  notifyUserScopeChanged: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/ai/gemini', () => ({
  generateJSON: jest.fn(async () => ({})),
  generateText: jest.fn(async () => ''),
  isAIEnabledForTenant: jest.fn(() => true),
  getLastError: jest.fn(() => null),
}))

jest.mock('@/lib/notifications/auto-trigger', () => ({
  triggerNotification: jest.fn(async () => {}),
}))

jest.mock('@/lib/accounting/validate-config', () => ({
  requireAccountingConfig: jest.fn(async () => null),
  requireOverpaymentAdvanceAccount: jest.fn(async () => null),
}))

jest.mock('@/lib/accounting/auto-post', () => ({
  postSaleToGL: jest.fn(async () => null),
  postPurchaseToGL: jest.fn(async () => null),
  postStockAdjustmentToGL: jest.fn(async () => null),
  postStockTransferToGL: jest.fn(async () => null),
  postVoidToGL: jest.fn(async () => null),
  postCustomerCreditToGL: jest.fn(async () => null),
  postWorkOrderInvoiceWipToGL: jest.fn(async () => null),
  postPaymentToGL: jest.fn(async () => null),
  postGiftCardRedemptionToGL: jest.fn(async () => null),
  postPosShiftVarianceToGL: jest.fn(async () => null),
  reverseGLEntries: jest.fn(async () => null),
}))

jest.mock('@/lib/audit/realtime-hooks', () => ({
  auditSaleIntegrity: jest.fn(),
  auditPurchaseIntegrity: jest.fn(),
  auditWorkOrderInvoiceIntegrity: jest.fn(),
}))

jest.mock('@/lib/files', () => {
  const actual = jest.requireActual('@/lib/files')
  return {
    ...actual,
    storeFile: jest.fn(async () => ({ fileUrl: 'https://files.test/stored' })),
    deleteStoredFile: jest.fn(async () => {}),
  }
})

import { auth, authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withoutTenant } from '@/lib/db'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'

const mockAuth = auth as jest.Mock
const mockAuthWithCompany = authWithCompany as jest.Mock
const mockResolveUserIdRequired = resolveUserIdRequired as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-1111111111c1'
const OWNER_ID = '22222222-2222-4222-8222-2222222222c1'
const SCOPED_ID = '22222222-2222-4222-8222-2222222222c2'
const ACT_ID = '33333333-3333-4333-8333-3333333333c1'
const BRANCH_A = '44444444-4444-4444-8444-4444444444c1'
const BRANCH_B = '44444444-4444-4444-8444-4444444444c2'
const WH_A = '55555555-5555-4555-8555-5555555555c1'
const WH_B = '55555555-5555-4555-8555-5555555555c2'
const ROW_IN_SCOPE = '77777777-7777-4777-8777-7777777777c1'
const ROW_OTHER_BRANCH = '77777777-7777-4777-8777-7777777777c2'
const ROW_MISSING = '99999999-9999-4999-8999-9999999999c9'

type RouteModule = Record<string, unknown>

/** The keys of every handler the manifest classifies C. */
const C_KEYS = Object.entries(HANDLER_DISPOSITIONS)
  .filter(([, entry]) => entry.d === 'C')
  .map(([key]) => key)
  .sort()

/** True when the route of the key carries a dynamic segment. */
function hasDynamicSegment(key: string): boolean {
  return /\[[^\]]+\]/.test(key.split('#')[0])
}

function routePathOf(key: string): string {
  return key.split('#')[0].slice('src/app/api/'.length).replace(/\/route\.ts$/, '')
}

/**
 * The table a route names with its `[id]` segment, when the segment itself
 * is not the name of a table.
 */
const OWN_SEGMENT_TABLES: Record<string, string> = {
  buffers: 'items',
  allowances: 'leaveAllowances',
  types: 'leaveTypes',
  devices: 'posOfflineDevices',
  merge: 'restaurantTables',
  'period-closing': 'periodClosingVouchers',
  'recurring-entries': 'recurringJournalTemplates',
  'payment-connectors': 'paymentConnections',
  invites: 'staffInvites',
  workspace: 'workspaceConfigs',
  // Station 4.6: the [id] of a salon statement is the id of its payout.
  'salon-statements': 'commissionPayouts',
}

/** The schema symbol of the table the `[id]` of a route names, or null. */
function tableSymbolOf(key: string): string | null {
  const parts = routePathOf(key).split('/')
  const index = parts.findIndex((part) => part.startsWith('['))
  const own = index > 0 ? parts[index - 1] : null
  if (!own) return null

  const override = OWN_SEGMENT_TABLES[own]
  if (override) return override

  const symbol = own.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
  const table = (schema as unknown as Record<string, unknown>)[symbol]
  return table ? symbol : null
}

/** The C handlers with a dynamic segment whose table could not be resolved. */
const UNRESOLVED_TABLES = C_KEYS.filter(hasDynamicSegment).filter((key) => tableSymbolOf(key) === null)

/** The tables of the C handlers with a dynamic segment, as SQL names. */
const SEEDED_TABLES = [
  ...new Set(
    C_KEYS.filter(hasDynamicSegment)
      .map((key) => tableSymbolOf(key))
      .filter((symbol): symbol is string => symbol !== null)
      .map((symbol) =>
        getTableName(
          (schema as unknown as Record<string, unknown>)[symbol] as Parameters<typeof getTableName>[0]
        )
      )
  ),
].sort()

/** The tables the seeder writes the rows of the oracle into. */
const SEEDED_TABLE_SET = new Set(SEEDED_TABLES)

type ColumnInfo = {
  column_name: string
  data_type: string
  udt_name: string
  is_nullable: string
  column_default: string | null
  is_identity: string | null
  is_generated: string | null
  character_maximum_length: number | null
}

type ForeignKeyGroup = { refTable: string; columns: Array<{ column: string; refColumn: string }> }

/**
 * The values a table needs beyond what the catalog says.
 *
 * A CHECK constraint the seeder cannot read from the catalog (the files table
 * refuses a row that is neither a folder nor a file with its size and its
 * type) is answered here.
 */
const EMPTY_COMMISSION_PLAN = JSON.stringify({
  base: { enabled: false },
  tiers: { enabled: false },
  package_sale: { enabled: false },
})

const COLUMN_VALUE_OVERRIDES: Record<string, Record<string, unknown>> = {
  leave_allowances: { calendar_year: 2026, opening_days: 5 },
  files: { is_folder: true },
  commission_plans: { plan: EMPTY_COMMISSION_PLAN },
  commission_plan_versions: { version: 1, plan: EMPTY_COMMISSION_PLAN },
  commission_service_overrides: { rule_kind: 'ZERO' },
}

/**
 * The values of a table that depend on the row itself.
 *
 * The key of the object of a revision of the staff file is derived from its
 * id, its company and its type, and the CHECK constraints of the table say
 * so: the seeder cannot read that from the catalog, so the value is built
 * here. The two rows of the oracle are two revisions, and the unique key of
 * the current revision of one member of the staff needs two types.
 */
const COMPUTED_VALUE_OVERRIDES: Record<
  string,
  (values: Record<string, unknown>, rowIndex: number) => Record<string, unknown>
> = {
  pos_offline_devices: (_, rowIndex) => ({
    key_thumbprint: (rowIndex ? 'b' : 'a').repeat(64),
    receipt_prefix: rowIndex ? 'BBBBBBBB' : 'AAAAAAAA',
  }),
  staff_documents: (values, rowIndex) => {
    const id = typeof values.id === 'string' ? values.id : crypto.randomUUID()
    const tenantId = String(values.tenant_id ?? '')
    const extension = 'pdf'
    return {
      id,
      document_type: rowIndex === 0 ? 'residence_permit' : 'health_certificate',
      mime_type: 'application/pdf',
      extension,
      file_size: 1024,
      object_key: `private/staff-documents/${tenantId}/${id}.${extension}`,
    }
  },
}

/** The rows the seeder could not write, and the tables it did write. */
const seedFailures: string[] = []
const seededTables = new Map<string, string[]>()

const columnsCache = new Map<string, ColumnInfo[]>()

async function columnsOf(table: string): Promise<ColumnInfo[]> {
  const cached = columnsCache.get(table)
  if (cached) return cached
  const result = await pglite.query(
    `SELECT column_name, data_type, udt_name, is_nullable, column_default, is_identity,
            is_generated, character_maximum_length
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table]
  )
  const rows = result.rows as ColumnInfo[]
  columnsCache.set(table, rows)
  return rows
}

/**
 * The foreign keys of a table, one group per constraint (a composite key is
 * one group), read from the catalog of the constraints.
 */
async function foreignKeysOf(table: string): Promise<ForeignKeyGroup[]> {
  const constraints = await pglite.query(
    `SELECT con.oid::text AS constraint_id, ref.relname AS ref_table,
            con.conkey::int[] AS src, con.confkey::int[] AS dst
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = rel.relnamespace
     JOIN pg_class ref ON ref.oid = con.confrelid
     WHERE con.contype = 'f' AND ns.nspname = 'public' AND rel.relname = $1`,
    [table]
  )
  const rows = constraints.rows as Array<{
    constraint_id: string
    ref_table: string
    src: number[]
    dst: number[]
  }>
  if (rows.length === 0) return []

  const names = [table, ...new Set(rows.map((row) => row.ref_table))]
  const attributes = await pglite.query(
    `SELECT c.relname AS table_name, a.attnum, a.attname
     FROM pg_attribute a
     JOIN pg_class c ON c.oid = a.attrelid
     JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE a.attnum > 0 AND ns.nspname = 'public'
       AND c.relname IN (${names.map((_, index) => `$${index + 1}`).join(', ')})`,
    names
  )
  const attributeName = new Map<string, string>()
  for (const row of attributes.rows as Array<{ table_name: string; attnum: number; attname: string }>) {
    attributeName.set(`${row.table_name}:${row.attnum}`, row.attname)
  }

  return rows.map((row) => ({
    refTable: row.ref_table,
    columns: row.src.map((attnum, index) => ({
      column: attributeName.get(`${table}:${attnum}`) ?? '',
      refColumn: attributeName.get(`${row.ref_table}:${row.dst[index]}`) ?? '',
    })),
  }))
}

/** The values a CHECK constraint of the form `col = ANY (ARRAY[...])` allows. */
async function allowedValuesOf(table: string): Promise<Record<string, string[]>> {
  const result = await pglite.query(
    `SELECT pg_get_constraintdef(con.oid) AS def
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace ns ON ns.oid = rel.relnamespace
     WHERE con.contype = 'c' AND ns.nspname = 'public' AND rel.relname = $1`,
    [table]
  )

  const allowed: Record<string, string[]> = {}
  for (const row of result.rows as Array<{ def: string }>) {
    const match = /([a-z0-9_]+)\)?(?:::[a-z0-9_]+)? = ANY \(ARRAY\[(.*?)\]\)/.exec(row.def)
    if (!match) continue
    const values = [...match[2].matchAll(/'([^']*)'/g)].map((literal) => literal[1])
    if (values.length === 0) continue
    allowed[match[1]] = [...(allowed[match[1]] ?? []), ...values]
  }
  return allowed
}

async function enumLabelsOf(udtName: string): Promise<string[]> {
  const result = await pglite.query(
    `SELECT e.enumlabel FROM pg_enum e
     JOIN pg_type t ON t.oid = e.enumtypid
     WHERE t.typname = $1
     ORDER BY e.enumsortorder`,
    [udtName]
  )
  return (result.rows as Array<{ enumlabel: string }>).map((row) => row.enumlabel)
}

/** The branch and the stock location a seeded row belongs to. */
type RowBranch = { branchId: string; warehouseId: string }

function knownParentId(table: string, branch: RowBranch, rowIndex: number): string | null {
  switch (table) {
    case 'tenants':
      return TENANT_ID
    case 'branches':
      return branch.branchId
    case 'warehouses':
      return branch.warehouseId
    case 'activities':
      return ACT_ID
    case 'users':
      // Two rows of a table that is one-to-one with a person need two persons.
      return rowIndex === 0 ? OWNER_ID : SCOPED_ID
    default:
      return null
  }
}

/** True when a column has no default and refuses NULL. */
function isRequiredColumn(column: ColumnInfo): boolean {
  return (
    column.is_nullable === 'NO' &&
    column.column_default === null &&
    column.is_identity !== 'YES' &&
    column.is_generated !== 'ALWAYS'
  )
}

/** True when the column says which branch or stock location the row belongs to. */
function placesRow(column: string): boolean {
  return column === 'branch_id' || column === 'warehouse_id'
}

const enumLabels = new Map<string, string[]>()

/** The labels of an enum type, read once. */
async function labelsOf(udtName: string): Promise<string[]> {
  const cached = enumLabels.get(udtName)
  if (cached) return cached
  const labels = await enumLabelsOf(udtName)
  enumLabels.set(udtName, labels)
  return labels
}

/** A row of a parent table, read back after it was written. */
type ParentRow = Record<string, unknown>

const parentRows = new Map<string, ParentRow>()

/** A row the table already holds in the branch, or null. */
async function existingRowOf(table: string, branch: RowBranch): Promise<ParentRow | null> {
  const columns = await columnsOf(table)
  const hasBranch = columns.some((column) => column.column_name === 'branch_id')
  const result = hasBranch
    ? await pglite.query(`SELECT * FROM "${table}" WHERE branch_id = $1 LIMIT 1`, [branch.branchId])
    : await pglite.query(`SELECT * FROM "${table}" LIMIT 1`)
  return (result.rows[0] as ParentRow | undefined) ?? null
}

/**
 * The row of `table` a foreign key points at, or null when the key is part
 * of a cycle: the caller writes NULL when the column accepts it.
 */
async function parentRowOf(
  table: string,
  branch: RowBranch,
  rowIndex: number,
  visiting: Set<string>
): Promise<ParentRow | null> {
  const known = knownParentId(table, branch, rowIndex)
  if (known) {
    const result = await pglite.query(`SELECT * FROM "${table}" WHERE id = $1`, [known])
    const row = result.rows[0]
    if (!row) throw new Error(`the known row of ${table} (${known}) is missing`)
    return row as ParentRow
  }

  const cacheKey = `${table}:${branch.branchId}:${rowIndex}`
  const cached = parentRows.get(cacheKey)
  if (cached) return cached

  const columns = await columnsOf(table)
  const hasId = columns.some((column) => column.column_name === 'id')

  // The parent row of a table the seeder writes itself is the row of the
  // oracle, so a table never holds two rows that fight over one unique key.
  const oracleId = SEEDED_TABLE_SET.has(table) && hasId
    ? rowIndex === 0
      ? ROW_IN_SCOPE
      : ROW_OTHER_BRANCH
    : null
  if (oracleId && (await rowExists(table, oracleId))) {
    const row = (await pglite.query(`SELECT * FROM "${table}" WHERE id = $1`, [oracleId]))
      .rows[0] as ParentRow
    parentRows.set(cacheKey, row)
    return row
  }

  if (visiting.has(table)) return null

  visiting.add(table)
  const id = oracleId ?? crypto.randomUUID()
  const values = await buildRow(table, id, branch, rowIndex, visiting)
  const written = await insertRow(table, values)
  visiting.delete(table)

  if (written) {
    const row = hasId
      ? ((await pglite.query(`SELECT * FROM "${table}" WHERE id = $1`, [id])).rows[0] as ParentRow)
      : (values as ParentRow)
    parentRows.set(cacheKey, row)
    return row
  }

  // A unique key of the table already holds a row: any row of the table
  // answers the foreign key.
  const existing = await existingRowOf(table, branch)
  if (!existing) throw new Error(`the parent row of ${table} was not written`)
  parentRows.set(cacheKey, existing)
  return existing
}

/** True when the table already holds a row with this id. */
async function rowExists(table: string, id: string): Promise<boolean> {
  const result = await pglite.query(`SELECT 1 FROM "${table}" WHERE id = $1 LIMIT 1`, [id])
  return (result.rows?.length ?? 0) > 0
}

/** True when the row was written; false when a conflict skipped it. */
async function insertRow(table: string, values: Record<string, unknown>): Promise<boolean> {
  const columns = Object.keys(values)
  if (columns.length === 0) throw new Error(`no column to insert into ${table}`)
  const result = await pglite.query(
    `INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(', ')})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')})
     ON CONFLICT DO NOTHING
     RETURNING 1`,
    columns.map((column) => values[column])
  )
  return (result.rows?.length ?? 0) > 0
}

/**
 * The values of a row of `table`: every column that has no default and is
 * NOT NULL, plus the branch and the stock location when the table has them.
 */
async function buildRow(
  table: string,
  rowId: string | null,
  branch: RowBranch,
  rowIndex: number,
  visiting: Set<string>
): Promise<Record<string, unknown>> {
  const columns = await columnsOf(table)
  const groups = await foreignKeysOf(table)
  const allowed = await allowedValuesOf(table)
  const overrides = COLUMN_VALUE_OVERRIDES[table] ?? {}
  const byName = new Map(columns.map((column) => [column.column_name, column]))
  const values: Record<string, unknown> = {}

  // The values a foreign key asks of the row it points at. A key whose
  // columns are all optional is left to its default.
  const foreign = new Map<string, unknown>()
  const cyclic = new Set<string>()
  for (const group of groups) {
    // A nullable target left at NULL makes a MATCH SIMPLE FK inactive even
    // when shared columns such as tenant_id, branch_id or id have values.
    if (group.columns.some(({ column }) =>
      byName.get(column)?.is_nullable === 'YES' &&
      byName.get(column)?.column_default === null && !placesRow(column) && overrides[column] === undefined
    )) {
      continue
    }
    const needed = group.columns.some(({ column }) => {
      const info = byName.get(column)
      return info !== undefined && (isRequiredColumn(info) || placesRow(column))
    })
    if (!needed) continue

    let parent = await parentRowOf(group.refTable, branch, rowIndex, visiting)
    // A key that points at the row being written reads the row the table
    // already holds, when it has one.
    if (parent === null) parent = await existingRowOf(group.refTable, branch)
    if (parent === null) {
      for (const { column } of group.columns) cyclic.add(column)
      continue
    }
    for (const { column, refColumn } of group.columns) {
      if (byName.get(column)?.is_generated === 'ALWAYS') continue
      if (!(refColumn in parent)) {
        throw new Error(
          `${table}.${column} points at ${group.refTable}.${refColumn}, which the parent row does not carry`
        )
      }
      foreign.set(column, parent[refColumn])
    }
  }

  for (const column of columns) {
    if (column.is_generated === 'ALWAYS') continue
    const name = column.column_name

    // The row the route looks up carries the id of the oracle.
    if (name === 'id' && rowId) {
      values[name] = rowId
      continue
    }

    if (overrides[name] !== undefined) {
      values[name] = overrides[name]
      continue
    }

    const required = isRequiredColumn(column)
    if (!required && !placesRow(name) && !foreign.has(name) && !cyclic.has(name)) continue

    if (cyclic.has(name)) {
      if (required) throw new Error(`a foreign key cycle reaches ${name} from ${table}`)
      values[name] = null
      continue
    }

    if (foreign.has(name)) {
      values[name] = foreign.get(name)
      continue
    }

    if (name === 'branch_id') {
      values[name] = branch.branchId
      continue
    }
    if (name === 'warehouse_id') {
      values[name] = branch.warehouseId
      continue
    }

    if (allowed[name] !== undefined) {
      const list = allowed[name]
      values[name] = list[rowIndex % list.length]
      continue
    }

    switch (column.data_type) {
      case 'uuid':
        values[name] = crypto.randomUUID()
        break
      case 'text':
      case 'character varying':
      case 'character': {
        const generated = `s-${name.slice(0, 6)}-${crypto.randomUUID().slice(0, 8)}`
        values[name] = column.character_maximum_length
          ? generated.slice(0, column.character_maximum_length)
          : generated
        break
      }
      case 'numeric':
      case 'real':
      case 'double precision':
        values[name] = '0'
        break
      case 'integer':
      case 'bigint':
      case 'smallint':
        values[name] = 0
        break
      case 'boolean':
        values[name] = false
        break
      case 'timestamp without time zone':
      case 'timestamp with time zone':
        values[name] = new Date().toISOString()
        break
      case 'date':
        values[name] = '2026-01-01'
        break
      case 'time without time zone':
      case 'time with time zone':
        values[name] = '00:00:00'
        break
      case 'json':
      case 'jsonb':
        values[name] = '{}'
        break
      case 'ARRAY':
        values[name] = '{}'
        break
      case 'USER-DEFINED': {
        const labels = await labelsOf(column.udt_name)
        if (labels.length === 0) {
          if (required) throw new Error(`no value for ${table}.${name} (${column.udt_name})`)
          continue
        }
        values[name] = labels[rowIndex % labels.length]
        break
      }
      default:
        if (required) throw new Error(`no value for ${table}.${name} (${column.data_type})`)
    }
  }

  // The values that depend on the row itself are applied last: they use the
  // id and the company of the row that the loop above has read.
  const computed = COMPUTED_VALUE_OVERRIDES[table]
  if (computed) Object.assign(values, computed(values, rowIndex))

  return values
}

function modulePathOf(key: string): string {
  // The module of a route is the `route` file of its directory.
  return '@/app/api/' + routePathOf(key) + '/route'
}

function paramsOf(routePath: string, id: string): Record<string, string> {
  const params: Record<string, string> = {}
  for (const match of routePath.matchAll(/\[([^\]]+)\]/g)) params[match[1]] = id
  return params
}

async function callHandler(
  mod: RouteModule,
  key: string,
  id: string
): Promise<Response> {
  const method = key.split('#')[1]
  const handler = mod[method]
  if (typeof handler !== 'function') {
    throw new Error(`${key}: the module exports no ${method} function`)
  }
  const routePath = routePathOf(key)
  const url = `http://localhost/api/${routePath.replace(/\[[^\]]+\]/g, id)}`
  const sendsBody = method === 'POST' || method === 'PUT' || method === 'PATCH'
  const request = new NextRequest(url, {
    method,
    headers: sendsBody ? { 'Content-Type': 'application/json' } : undefined,
    body: sendsBody ? JSON.stringify({}) : undefined,
  })
  const context = { params: Promise.resolve(paramsOf(routePath, id)) }
  const call = handler as (req: NextRequest, ctx: unknown) => Promise<Response | undefined>
  const response = await call(request, context)
  if (!response) throw new Error(`${key}: the handler answered nothing`)
  return response
}

function actAs(userId: string, role: 'owner' | 'manager') {
  const session = {
    user: {
      id: userId,
      accountId: null,
      email: `${userId}@company-only.test`,
      name: `User ${userId}`,
      role,
      tenantId: TENANT_ID,
      tenantSlug: 'company-only-generic',
      tenantName: 'Company Only Generic',
      businessType: 'auto_service',
      aiEnabled: true,
      isSuperAdmin: false,
      isOwner: role === 'owner',
      mode: 'company' as const,
    },
  }
  mockAuthWithCompany.mockImplementation(async () => session)
  mockAuth.mockImplementation(async () => session)
  mockResolveUserIdRequired.mockResolvedValue(userId)
}

describe('Station 1.9b, round 2b: every C handler refuses a branch-limited person with 403 COMPANY_SCOPE_REQUIRED (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    pglite = await createMigratedPglite()
    const basePool = pgliteAsPool(pglite)
    testPool = {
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
    __resetAppRoleCheckForTests()

    await withoutTenant(async (tx) => {
      await tx.insert(schema.tenants).values({
        id: TENANT_ID,
        name: 'CompanyOnly Generic Co',
        slug: 'company-only-generic',
        email: 'owner@company-only.test',
        businessType: 'auto_service',
        aiEnabled: true,
      })
      await tx.insert(schema.activities).values({
        id: ACT_ID,
        tenantId: TENANT_ID,
        name: 'Main',
        businessType: 'auto_service',
        isDefault: true,
        isActive: true,
      })
      await tx.insert(schema.branches).values([
        { id: BRANCH_A, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch A', code: 'BR-A', isDefault: true, isActive: true },
        { id: BRANCH_B, tenantId: TENANT_ID, activityId: ACT_ID, name: 'Branch B', code: 'BR-B', isDefault: false, isActive: true },
      ])
      await tx.insert(schema.warehouses).values([
        { id: WH_A, tenantId: TENANT_ID, name: 'Warehouse A', code: 'WH-A', branchId: BRANCH_A, isDefault: true, isActive: true },
        { id: WH_B, tenantId: TENANT_ID, name: 'Warehouse B', code: 'WH-B', branchId: BRANCH_B, isDefault: false, isActive: true },
      ])
      await tx.insert(schema.users).values([
        { id: OWNER_ID, tenantId: TENANT_ID, email: 'owner@company-only.test', passwordHash: 'h', fullName: 'Owner', role: 'owner', accessMode: 'company', isActive: true },
        { id: SCOPED_ID, tenantId: TENANT_ID, email: 'scoped@company-only.test', passwordHash: 'h', fullName: 'Scoped A', role: 'manager', accessMode: 'scoped', isActive: true },
      ])
      await tx.insert(schema.userScopes).values({
        tenantId: TENANT_ID,
        userId: SCOPED_ID,
        branchId: BRANCH_A,
        createdBy: OWNER_ID,
      })
      // The two rows of the existence oracle: one inside the scope of the
      // person, one in another branch.
      await tx.insert(schema.sales).values([
        { id: ROW_IN_SCOPE, tenantId: TENANT_ID, invoiceNo: 'INV-A', branchId: BRANCH_A, warehouseId: WH_A, subtotal: '10.000', total: '10.000', status: 'completed' },
        { id: ROW_OTHER_BRANCH, tenantId: TENANT_ID, invoiceNo: 'INV-B', branchId: BRANCH_B, warehouseId: WH_B, subtotal: '10.000', total: '10.000', status: 'completed' },
      ])
    })

    // Review round 3 (finding 4): the same two rows, in the table of every C
    // handler that carries a dynamic segment. The rows are written from the
    // catalog, so a table that gains a NOT NULL column keeps its row here.
    for (const table of SEEDED_TABLES) {
      try {
        for (const [index, rowId] of [ROW_IN_SCOPE, ROW_OTHER_BRANCH].entries()) {
          const branch =
            index === 0
              ? { branchId: BRANCH_A, warehouseId: WH_A }
              : { branchId: BRANCH_B, warehouseId: WH_B }
          // A row the base seed already wrote (the sales of the oracle) is
          // the row of the oracle already.
          if (await rowExists(table, rowId)) continue
          const values = await buildRow(table, rowId, branch, index, new Set([table]))
          const written = await insertRow(table, values)
          if (!written) throw new Error('the row was not written')
        }
        seededTables.set(table, [ROW_IN_SCOPE, ROW_OTHER_BRANCH])
      } catch (error) {
        seedFailures.push(`${table}: ${(error as Error).message}`)
      }
    }
  }, 240_000)

  afterAll(async () => {
    if (originalAppRole === undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE = originalAppRole
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    jest.clearAllMocks()
    actAs(SCOPED_ID, 'manager')
  })

  it('the manifest still carries C handlers', () => {
    expect(C_KEYS.length).toBeGreaterThan(0)
  })

  it('seeds a real row in the table of every C handler that carries a dynamic segment', () => {
    // Review round 3 (finding 4): the oracle of the three ids only bites when
    // the row of the handler's own table exists.
    expect(UNRESOLVED_TABLES).toEqual([])
    expect(seedFailures).toEqual([])
    expect([...seededTables.keys()].sort()).toEqual(SEEDED_TABLES)
  })

  it('the seeded rows of every table carry the two ids of the oracle', async () => {
    const missing: string[] = []
    for (const table of SEEDED_TABLES) {
      const result = await pglite.query(
        `SELECT count(*)::int AS n FROM "${table}" WHERE id IN ($1, $2)`,
        [ROW_IN_SCOPE, ROW_OTHER_BRANCH]
      )
      const count = (result.rows[0] as { n: number }).n
      if (count !== 2) missing.push(`${table}: ${count}`)
    }
    expect(missing).toEqual([])
  })

  it.each(C_KEYS)('%s answers 403 COMPANY_SCOPE_REQUIRED before any id lookup', async (key) => {
    let mod: RouteModule
    try {
      mod = (await import(modulePathOf(key))) as RouteModule
    } catch (error) {
      throw new Error(`${key}: the route module could not be imported: ${(error as Error).message}`)
    }

    const ids = hasDynamicSegment(key)
      ? [ROW_IN_SCOPE, ROW_OTHER_BRANCH, ROW_MISSING]
      : [ROW_MISSING]

    const bodies: unknown[] = []
    for (const id of ids) {
      let response: Response
      try {
        response = await callHandler(mod, key, id)
      } catch (error) {
        throw new Error(`${key}: the handler threw instead of refusing: ${(error as Error).message}`)
      }
      expect(response.status).toBe(403)
      const body = await response.json()
      expect(body).toMatchObject({ reason: 'COMPANY_SCOPE_REQUIRED' })
      bodies.push(body)
    }

    // The existence oracle: the guard runs before any lookup, so the answers
    // are the same body whatever the id names.
    for (const body of bodies.slice(1)) expect(body).toEqual(bodies[0])
  })
})
