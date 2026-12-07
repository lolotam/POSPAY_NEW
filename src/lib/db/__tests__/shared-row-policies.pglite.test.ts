/** @jest-environment node */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { eq, isNull } from 'drizzle-orm'
import {
  aiErrorLogs,
  inspectionCategories,
  inspectionChecklistItems,
  inspectionTemplates,
  settings,
  vehicleTypeDiagramViews,
  vehicleTypes,
} from '../schema'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const params =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

    const res = await pglite.query(
      text,
      params,
      rowMode === 'array' ? { rowMode: 'array' } : undefined
    )

    return {
      rows: res.rows,
      rowCount: res.affectedRows ?? res.rows.length,
      fields: res.fields,
      command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
    }
  },
  release: () => {},
}

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

jest.mock('../pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import * as schema from '../schema'
import { withTenant, withoutTenant, type TenantDb } from '../tenant-context'
import { seedSystemVehicleDefaults } from '@/lib/setup/system-defaults'
import { systemTenant } from '@/lib/db/system-tenant'

const db = drizzle(fakePool as unknown as Pool, { schema })

const TENANT_A = '11111111-1111-4111-8111-111111111111'
const TENANT_B = '22222222-2222-4222-8222-222222222222'

const IDS = {
  vehicleTypes: {
    shared: '00000000-0000-4000-8000-000000000001',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000001',
  },
  inspectionTemplates: {
    shared: '00000000-0000-4000-8000-000000000002',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000002',
  },
  inspectionCategories: {
    shared: '00000000-0000-4000-8000-000000000003',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000003',
  },
  inspectionChecklistItems: {
    shared: '00000000-0000-4000-8000-000000000004',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000004',
  },
  vehicleTypeDiagramViews: {
    shared: '00000000-0000-4000-8000-000000000005',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000005',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000005',
  },
  settings: {
    shared: '00000000-0000-4000-8000-000000000006',
    a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000006',
    b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000006',
    probe: 'cccccccc-cccc-4ccc-8ccc-000000000006',
  },
} as const

const AI_ERROR_LOG_IDS = {
  system: '00000000-0000-4000-8000-000000000007',
  a: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000007',
  b: 'bbbbbbbb-bbbb-4bbb-8bbb-000000000007',
  probeNull: 'cccccccc-cccc-4ccc-8ccc-000000000007',
  probeB: 'cccccccc-cccc-4ccc-8ccc-000000000008',
  privileged: 'dddddddd-dddd-4ddd-8ddd-000000000007',
} as const

type TableSpec = {
  tableName: string
  sharedId: string
  tenantAId: string
  tenantBId: string
  probeId: string
  selectAll: (tdb: TenantDb) => Promise<Array<{ id: string; tenantId: string | null }>>
  insertNullTenant: (tdb: TenantDb, id: string) => Promise<void>
  updateSharedById: (tdb: TenantDb, id: string) => Promise<Array<{ id: string }>>
  deleteSharedById: (tdb: TenantDb, id: string) => Promise<Array<{ id: string }>>
  hijackTenantARowToNull: (tdb: TenantDb, id: string) => Promise<unknown>
  readSharedValueAsSuperuser: () => Promise<string | number>
  expectedSharedValue: string | number
}

const SHARED_TABLES: TableSpec[] = [
  {
    tableName: 'vehicle_types',
    sharedId: IDS.vehicleTypes.shared,
    tenantAId: IDS.vehicleTypes.a,
    tenantBId: IDS.vehicleTypes.b,
    probeId: IDS.vehicleTypes.probe,
    selectAll: (tdb) => tdb.select({ id: vehicleTypes.id, tenantId: vehicleTypes.tenantId }).from(vehicleTypes),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(vehicleTypes).values({
        id,
        tenantId: null,
        name: 'Rogue Shared Vehicle Type',
        bodyType: 'sedan',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(vehicleTypes)
        .set({ name: 'Hijacked Vehicle Type' })
        .where(eq(vehicleTypes.id, id))
        .returning({ id: vehicleTypes.id }),
    deleteSharedById: (tdb, id) =>
      tdb.delete(vehicleTypes).where(eq(vehicleTypes.id, id)).returning({ id: vehicleTypes.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb.update(vehicleTypes).set({ tenantId: null }).where(eq(vehicleTypes.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ name: string }>('SELECT name FROM vehicle_types WHERE id = $1', [
        IDS.vehicleTypes.shared,
      ])
      return res.rows[0]?.name
    },
    expectedSharedValue: 'Shared Sedan',
  },
  {
    tableName: 'inspection_templates',
    sharedId: IDS.inspectionTemplates.shared,
    tenantAId: IDS.inspectionTemplates.a,
    tenantBId: IDS.inspectionTemplates.b,
    probeId: IDS.inspectionTemplates.probe,
    selectAll: (tdb) =>
      tdb
        .select({ id: inspectionTemplates.id, tenantId: inspectionTemplates.tenantId })
        .from(inspectionTemplates),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(inspectionTemplates).values({
        id,
        tenantId: null,
        vehicleTypeId: IDS.vehicleTypes.shared,
        name: 'Rogue Shared Template',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(inspectionTemplates)
        .set({ name: 'Hijacked Template' })
        .where(eq(inspectionTemplates.id, id))
        .returning({ id: inspectionTemplates.id }),
    deleteSharedById: (tdb, id) =>
      tdb
        .delete(inspectionTemplates)
        .where(eq(inspectionTemplates.id, id))
        .returning({ id: inspectionTemplates.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb.update(inspectionTemplates).set({ tenantId: null }).where(eq(inspectionTemplates.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ name: string }>(
        'SELECT name FROM inspection_templates WHERE id = $1',
        [IDS.inspectionTemplates.shared]
      )
      return res.rows[0]?.name
    },
    expectedSharedValue: 'Shared Template',
  },
  {
    tableName: 'inspection_categories',
    sharedId: IDS.inspectionCategories.shared,
    tenantAId: IDS.inspectionCategories.a,
    tenantBId: IDS.inspectionCategories.b,
    probeId: IDS.inspectionCategories.probe,
    selectAll: (tdb) =>
      tdb
        .select({ id: inspectionCategories.id, tenantId: inspectionCategories.tenantId })
        .from(inspectionCategories),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(inspectionCategories).values({
        id,
        tenantId: null,
        templateId: IDS.inspectionTemplates.shared,
        name: 'Rogue Shared Category',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(inspectionCategories)
        .set({ name: 'Hijacked Category' })
        .where(eq(inspectionCategories.id, id))
        .returning({ id: inspectionCategories.id }),
    deleteSharedById: (tdb, id) =>
      tdb
        .delete(inspectionCategories)
        .where(eq(inspectionCategories.id, id))
        .returning({ id: inspectionCategories.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb.update(inspectionCategories).set({ tenantId: null }).where(eq(inspectionCategories.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ name: string }>(
        'SELECT name FROM inspection_categories WHERE id = $1',
        [IDS.inspectionCategories.shared]
      )
      return res.rows[0]?.name
    },
    expectedSharedValue: 'Shared Category',
  },
  {
    tableName: 'inspection_checklist_items',
    sharedId: IDS.inspectionChecklistItems.shared,
    tenantAId: IDS.inspectionChecklistItems.a,
    tenantBId: IDS.inspectionChecklistItems.b,
    probeId: IDS.inspectionChecklistItems.probe,
    selectAll: (tdb) =>
      tdb
        .select({ id: inspectionChecklistItems.id, tenantId: inspectionChecklistItems.tenantId })
        .from(inspectionChecklistItems),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(inspectionChecklistItems).values({
        id,
        tenantId: null,
        categoryId: IDS.inspectionCategories.shared,
        itemName: 'Rogue Shared Item',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(inspectionChecklistItems)
        .set({ itemName: 'Hijacked Item' })
        .where(eq(inspectionChecklistItems.id, id))
        .returning({ id: inspectionChecklistItems.id }),
    deleteSharedById: (tdb, id) =>
      tdb
        .delete(inspectionChecklistItems)
        .where(eq(inspectionChecklistItems.id, id))
        .returning({ id: inspectionChecklistItems.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb
        .update(inspectionChecklistItems)
        .set({ tenantId: null })
        .where(eq(inspectionChecklistItems.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ item_name: string }>(
        'SELECT item_name FROM inspection_checklist_items WHERE id = $1',
        [IDS.inspectionChecklistItems.shared]
      )
      return res.rows[0]?.item_name
    },
    expectedSharedValue: 'Shared Item',
  },
  {
    tableName: 'vehicle_type_diagram_views',
    sharedId: IDS.vehicleTypeDiagramViews.shared,
    tenantAId: IDS.vehicleTypeDiagramViews.a,
    tenantBId: IDS.vehicleTypeDiagramViews.b,
    probeId: IDS.vehicleTypeDiagramViews.probe,
    selectAll: (tdb) =>
      tdb
        .select({ id: vehicleTypeDiagramViews.id, tenantId: vehicleTypeDiagramViews.tenantId })
        .from(vehicleTypeDiagramViews),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(vehicleTypeDiagramViews).values({
        id,
        tenantId: null,
        vehicleTypeId: IDS.vehicleTypes.shared,
        viewName: 'rogue',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(vehicleTypeDiagramViews)
        .set({ sortOrder: 99 })
        .where(eq(vehicleTypeDiagramViews.id, id))
        .returning({ id: vehicleTypeDiagramViews.id }),
    deleteSharedById: (tdb, id) =>
      tdb
        .delete(vehicleTypeDiagramViews)
        .where(eq(vehicleTypeDiagramViews.id, id))
        .returning({ id: vehicleTypeDiagramViews.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb
        .update(vehicleTypeDiagramViews)
        .set({ tenantId: null })
        .where(eq(vehicleTypeDiagramViews.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ sort_order: number }>(
        'SELECT sort_order FROM vehicle_type_diagram_views WHERE id = $1',
        [IDS.vehicleTypeDiagramViews.shared]
      )
      return res.rows[0]?.sort_order
    },
    expectedSharedValue: 0,
  },
  {
    tableName: 'settings',
    sharedId: IDS.settings.shared,
    tenantAId: IDS.settings.a,
    tenantBId: IDS.settings.b,
    probeId: IDS.settings.probe,
    selectAll: (tdb) => tdb.select({ id: settings.id, tenantId: settings.tenantId }).from(settings),
    insertNullTenant: async (tdb, id) => {
      await tdb.insert(settings).values({
        id,
        tenantId: null,
        key: 'rogue_shared_key',
        value: 'rogue_val',
        type: 'string',
      })
    },
    updateSharedById: (tdb, id) =>
      tdb
        .update(settings)
        .set({ value: 'hijacked_val' })
        .where(eq(settings.id, id))
        .returning({ id: settings.id }),
    deleteSharedById: (tdb, id) =>
      tdb.delete(settings).where(eq(settings.id, id)).returning({ id: settings.id }),
    hijackTenantARowToNull: (tdb, id) =>
      tdb.update(settings).set({ tenantId: null }).where(eq(settings.id, id)),
    readSharedValueAsSuperuser: async () => {
      const res = await pglite.query<{ value: string }>('SELECT value FROM settings WHERE id = $1', [
        IDS.settings.shared,
      ])
      return res.rows[0]?.value
    },
    expectedSharedValue: 'shared_val',
  },
]

function expectRlsRejection(err: unknown): void {
  expect(err).toBeDefined()
  const pgErr = err as {
    code?: string
    message?: string
    cause?: { code?: string; message?: string }
  }
  const pgCode = pgErr.code ?? pgErr.cause?.code
  const pgMessage = pgErr.cause?.message ?? pgErr.message ?? ''
  expect(pgCode).toBe('42501')
  expect(pgMessage).toMatch(/row-level security/i)
}

async function deleteAllSharedRowsAsSuperuser(): Promise<void> {
  // Remove any tenant-owned child rows referencing shared parents before deleting shared parents
  await pglite.query(
    `DELETE FROM vehicle_type_diagram_views WHERE tenant_id IS NULL OR vehicle_type_id IN (SELECT id FROM vehicle_types WHERE tenant_id IS NULL)`
  )
  await pglite.query(`DELETE FROM inspection_checklist_items WHERE tenant_id IS NULL`)
  await pglite.query(`DELETE FROM inspection_categories WHERE tenant_id IS NULL`)
  await pglite.query(
    `DELETE FROM inspection_templates WHERE tenant_id IS NULL OR vehicle_type_id IN (SELECT id FROM vehicle_types WHERE tenant_id IS NULL)`
  )
  await pglite.query(`DELETE FROM vehicle_types WHERE tenant_id IS NULL`)
}

async function countSharedRows() {
  const res = await pglite.query<{
    types: string
    templates: string
    categories: string
    items: string
  }>(`SELECT
    (SELECT count(*) FROM vehicle_types WHERE tenant_id IS NULL) AS types,
    (SELECT count(*) FROM inspection_templates WHERE tenant_id IS NULL) AS templates,
    (SELECT count(*) FROM inspection_categories WHERE tenant_id IS NULL) AS categories,
    (SELECT count(*) FROM inspection_checklist_items WHERE tenant_id IS NULL) AS items`)
  return res.rows[0]
}

describe('Shared-row RLS policies (migrations 0123 and 0124) and privileged system seed (PGlite)', () => {
  const originalAppRole = process.env.DATABASE_APP_ROLE

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    const errors: Array<{ tag: string; statement: string; error: unknown }> = []

    await pglite.exec('BEGIN')
    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const stmt of statements) {
        try {
          await pglite.exec(stmt)
        } catch (error) {
          errors.push({
            tag: entry.tag,
            statement: stmt.slice(0, 160),
            error,
          })
          break
        }
      }
      if (errors.length > 0) {
        break
      }
    }

    if (errors.length > 0) {
      await pglite.exec('ROLLBACK')
      const details = errors
        .map(
          (e) =>
            `[${e.tag}] ${e.error instanceof Error ? e.error.message : String(e.error)}\n  SQL: ${e.statement}`
        )
        .join('\n')
      throw new Error(`Migration replay failed:\n${details}`)
    }
    await pglite.exec('COMMIT')

    // Seed two tenants as superuser
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)`,
      [
        TENANT_A,
        'Tenant Alpha',
        'tenant-alpha',
        'alpha@example.com',
        TENANT_B,
        'Tenant Beta',
        'tenant-beta',
        'beta@example.com',
      ]
    )

    // Seed 1 shared row, 1 Tenant A row, and 1 Tenant B row for each of the 6 tables as superuser
    await pglite.query(
      `INSERT INTO vehicle_types (id, tenant_id, name, body_type) VALUES
        ($1, NULL, 'Shared Sedan', 'sedan'),
        ($2, $3, 'Alpha Sedan', 'sedan'),
        ($4, $5, 'Beta Sedan', 'sedan')`,
      [
        IDS.vehicleTypes.shared,
        IDS.vehicleTypes.a,
        TENANT_A,
        IDS.vehicleTypes.b,
        TENANT_B,
      ]
    )

    await pglite.query(
      `INSERT INTO inspection_templates (id, tenant_id, vehicle_type_id, name) VALUES
        ($1, NULL, $2, 'Shared Template'),
        ($3, $4, $5, 'Alpha Template'),
        ($6, $7, $8, 'Beta Template')`,
      [
        IDS.inspectionTemplates.shared,
        IDS.vehicleTypes.shared,
        IDS.inspectionTemplates.a,
        TENANT_A,
        IDS.vehicleTypes.a,
        IDS.inspectionTemplates.b,
        TENANT_B,
        IDS.vehicleTypes.b,
      ]
    )

    await pglite.query(
      `INSERT INTO inspection_categories (id, tenant_id, template_id, name, sort_order) VALUES
        ($1, NULL, $2, 'Shared Category', 0),
        ($3, $4, $5, 'Alpha Category', 0),
        ($6, $7, $8, 'Beta Category', 0)`,
      [
        IDS.inspectionCategories.shared,
        IDS.inspectionTemplates.shared,
        IDS.inspectionCategories.a,
        TENANT_A,
        IDS.inspectionTemplates.a,
        IDS.inspectionCategories.b,
        TENANT_B,
        IDS.inspectionTemplates.b,
      ]
    )

    await pglite.query(
      `INSERT INTO inspection_checklist_items (id, tenant_id, category_id, item_name, sort_order) VALUES
        ($1, NULL, $2, 'Shared Item', 0),
        ($3, $4, $5, 'Alpha Item', 0),
        ($6, $7, $8, 'Beta Item', 0)`,
      [
        IDS.inspectionChecklistItems.shared,
        IDS.inspectionCategories.shared,
        IDS.inspectionChecklistItems.a,
        TENANT_A,
        IDS.inspectionCategories.a,
        IDS.inspectionChecklistItems.b,
        TENANT_B,
        IDS.inspectionCategories.b,
      ]
    )

    await pglite.query(
      `INSERT INTO vehicle_type_diagram_views (id, tenant_id, vehicle_type_id, view_name, sort_order) VALUES
        ($1, NULL, $2, 'top', 0),
        ($3, $4, $5, 'top', 0),
        ($6, $7, $8, 'top', 0)`,
      [
        IDS.vehicleTypeDiagramViews.shared,
        IDS.vehicleTypes.shared,
        IDS.vehicleTypeDiagramViews.a,
        TENANT_A,
        IDS.vehicleTypes.a,
        IDS.vehicleTypeDiagramViews.b,
        TENANT_B,
        IDS.vehicleTypes.b,
      ]
    )

    await pglite.query(
      `INSERT INTO settings (id, tenant_id, key, value, type) VALUES
        ($1, NULL, 'shared_test_key', 'shared_val', 'string'),
        ($2, $3, 'alpha_test_key', 'alpha_val', 'string'),
        ($4, $5, 'beta_test_key', 'beta_val', 'string')`,
      [
        IDS.settings.shared,
        IDS.settings.a,
        TENANT_A,
        IDS.settings.b,
        TENANT_B,
      ]
    )

    await pglite.query(
      `INSERT INTO ai_error_logs (id, tenant_id, level, source, message) VALUES
        ($1, NULL, 'error', 'system', 'System error log'),
        ($2, $3, 'error', 'api', 'Alpha error log'),
        ($4, $5, 'error', 'api', 'Beta error log')`,
      [
        AI_ERROR_LOG_IDS.system,
        AI_ERROR_LOG_IDS.a,
        TENANT_A,
        AI_ERROR_LOG_IDS.b,
        TENANT_B,
      ]
    )
  }, 120000)

  beforeEach(() => {
    process.env.DATABASE_APP_ROLE = 'app_user'
  })

  afterEach(() => {
    if (originalAppRole === undefined) {
      delete process.env.DATABASE_APP_ROLE
    } else {
      process.env.DATABASE_APP_ROLE = originalAppRole
    }
  })

  afterAll(async () => {
    await pglite.close()
  })

  describe('Shared-row RLS enforcement across the 6 tables', () => {
    test.each(SHARED_TABLES)(
      'Read ($tableName): withTenant(A) returns shared and A rows, never B row',
      async (spec) => {
        const rows = await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) => spec.selectAll(tdb))
        const ids = rows.map((r) => r.id).sort()
        expect(ids).toEqual([spec.sharedId, spec.tenantAId].sort())
        expect(ids).not.toContain(spec.tenantBId)
      }
    )

    test.each(SHARED_TABLES)(
      'Insert with NULL tenant ($tableName): withTenant(A) rejects and row does not exist afterwards',
      async (spec) => {
        let caughtError: unknown
        try {
          await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) => spec.insertNullTenant(tdb, spec.probeId))
        } catch (err) {
          caughtError = err
        }

        expectRlsRejection(caughtError)

        const check = await pglite.query<{ id: string }>(
          `SELECT id FROM ${spec.tableName} WHERE id = $1`,
          [spec.probeId]
        )
        expect(check.rows).toEqual([])
      }
    )

    test.each(SHARED_TABLES)(
      'Update shared row ($tableName): withTenant(A) affects 0 rows and superuser sees it unchanged',
      async (spec) => {
        const updated = await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) =>
          spec.updateSharedById(tdb, spec.sharedId)
        )
        expect(updated).toEqual([])

        const currentVal = await spec.readSharedValueAsSuperuser()
        expect(currentVal).toBe(spec.expectedSharedValue)
      }
    )

    test.each(SHARED_TABLES)(
      'Delete shared row ($tableName): withTenant(A) affects 0 rows and row still exists',
      async (spec) => {
        const deleted = await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) =>
          spec.deleteSharedById(tdb, spec.sharedId)
        )
        expect(deleted).toEqual([])

        const check = await pglite.query<{ id: string }>(
          `SELECT id FROM ${spec.tableName} WHERE id = $1`,
          [spec.sharedId]
        )
        expect(check.rows).toEqual([{ id: spec.sharedId }])
      }
    )

    test.each(SHARED_TABLES)(
      'Hijack to shared ($tableName): withTenant(A) UPDATE SET tenant_id = NULL throws and A row is unchanged',
      async (spec) => {
        let caughtError: unknown
        try {
          await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) => spec.hijackTenantARowToNull(tdb, spec.tenantAId))
        } catch (err) {
          caughtError = err
        }

        expectRlsRejection(caughtError)

        const check = await pglite.query<{ id: string; tenant_id: string | null }>(
          `SELECT id, tenant_id FROM ${spec.tableName} WHERE id = $1`,
          [spec.tenantAId]
        )
        expect(check.rows).toEqual([{ id: spec.tenantAId, tenant_id: TENANT_A }])
      }
    )

    it('Own child under a shared parent: withTenant(A) inserts diagram view and template referencing shared vehicle type', async () => {
      const childDiagramId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000091'
      const childTemplateId = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000092'

      await withTenant(systemTenant(TENANT_A, 'the test fixture'), async (tdb) => {
        await tdb.insert(vehicleTypeDiagramViews).values({
          id: childDiagramId,
          tenantId: TENANT_A,
          vehicleTypeId: IDS.vehicleTypes.shared,
          viewName: 'top',
          sortOrder: 1,
        })

        await tdb.insert(inspectionTemplates).values({
          id: childTemplateId,
          tenantId: TENANT_A,
          vehicleTypeId: IDS.vehicleTypes.shared,
          name: 'Alpha Template For Shared Type',
        })
      })

      const diagramCheck = await pglite.query<{
        id: string
        tenant_id: string
        vehicle_type_id: string
      }>('SELECT id, tenant_id, vehicle_type_id FROM vehicle_type_diagram_views WHERE id = $1', [
        childDiagramId,
      ])
      expect(diagramCheck.rows).toEqual([
        {
          id: childDiagramId,
          tenant_id: TENANT_A,
          vehicle_type_id: IDS.vehicleTypes.shared,
        },
      ])

      const templateCheck = await pglite.query<{
        id: string
        tenant_id: string
        vehicle_type_id: string
      }>('SELECT id, tenant_id, vehicle_type_id FROM inspection_templates WHERE id = $1', [
        childTemplateId,
      ])
      expect(templateCheck.rows).toEqual([
        {
          id: childTemplateId,
          tenant_id: TENANT_A,
          vehicle_type_id: IDS.vehicleTypes.shared,
        },
      ])
    })

    it('Policy catalogue: pg_policies has exactly tenant_isolation_policy and shared_rows_read_policy, FORCE RLS is enabled, and no write policy allows IS NULL', async () => {
      const res = await pglite.query<{
        tablename: string
        policyname: string
        cmd: string
        qual: string | null
        with_check: string | null
      }>(
        `SELECT tablename, policyname, cmd, qual, with_check
         FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename = ANY($1)
         ORDER BY tablename, policyname`,
        [SHARED_TABLES.map((t) => t.tableName)]
      )

      const rlsForceRes = await pglite.query<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>(
        `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relnamespace = 'public'::regnamespace
           AND relname = ANY($1)
         ORDER BY relname`,
        [SHARED_TABLES.map((t) => t.tableName)]
      )

      for (const { tableName } of SHARED_TABLES) {
        const tablePolicies = res.rows.filter((r) => r.tablename === tableName)
        expect(tablePolicies.map((p) => p.policyname).sort()).toEqual([
          'shared_rows_read_policy',
          'tenant_isolation_policy',
        ])

        const writePolicies = tablePolicies.filter((p) =>
          ['ALL', 'INSERT', 'UPDATE', 'DELETE'].includes(p.cmd)
        )
        for (const wp of writePolicies) {
          expect(wp.qual ?? '').not.toMatch(/IS NULL/i)
          expect(wp.with_check ?? '').not.toMatch(/IS NULL/i)
        }

        const cls = rlsForceRes.rows.find((r) => r.relname === tableName)
        expect(cls).toEqual({
          relname: tableName,
          relrowsecurity: true,
          relforcerowsecurity: true,
        })
      }
    })
  })

  describe('seedSystemVehicleDefaults', () => {
    it('Seed, privileged: seeds shared vehicle types, templates, categories and items with tenant_id NULL and is_system_default true', async () => {
      await deleteAllSharedRowsAsSuperuser()

      const result = await seedSystemVehicleDefaults(db)
      expect(result).toEqual({ seeded: true })

      const sharedTypes = await db
        .select()
        .from(vehicleTypes)
        .where(isNull(vehicleTypes.tenantId))
      const sharedTemplates = await db
        .select()
        .from(inspectionTemplates)
        .where(isNull(inspectionTemplates.tenantId))
      const sharedCategories = await db
        .select()
        .from(inspectionCategories)
        .where(isNull(inspectionCategories.tenantId))
      const sharedItems = await db
        .select()
        .from(inspectionChecklistItems)
        .where(isNull(inspectionChecklistItems.tenantId))

      expect(sharedTypes.length).toBeGreaterThan(0)
      expect(sharedTypes.every((t) => t.tenantId === null && t.isSystemDefault === true)).toBe(true)
      expect(sharedTemplates.length).toBeGreaterThan(0)
      expect(sharedCategories.length).toBeGreaterThan(0)
      expect(sharedItems.length).toBeGreaterThan(0)
    })

    it('Seed, idempotent: second call returns { seeded: false } and row counts do not change', async () => {
      await deleteAllSharedRowsAsSuperuser()
      await expect(seedSystemVehicleDefaults(db)).resolves.toEqual({ seeded: true })
      const countBefore = await countSharedRows()

      const result = await seedSystemVehicleDefaults(db)
      expect(result).toEqual({ seeded: false })

      expect(await countSharedRows()).toEqual(countBefore)
    })

    it('Seed, not skipped by tenant copies: still seeds when a tenant-A vehicle type has is_system_default true and no shared types exist', async () => {
      await deleteAllSharedRowsAsSuperuser()

      await pglite.query(
        `INSERT INTO vehicle_types (id, tenant_id, name, body_type, is_system_default)
         VALUES ($1, $2, 'Alpha System Copy', 'suv', true)`,
        ['aaaaaaaa-aaaa-4aaa-8aaa-000000000099', TENANT_A]
      )

      const result = await seedSystemVehicleDefaults(db)
      expect(result).toEqual({ seeded: true })

      const sharedTypes = await db
        .select()
        .from(vehicleTypes)
        .where(isNull(vehicleTypes.tenantId))
      expect(sharedTypes.length).toBeGreaterThan(0)
    })

    it('Seed, refused for tenants: inside withTenant(A) rejects with privileged-connection error and creates no new shared rows', async () => {
      await deleteAllSharedRowsAsSuperuser()
      const countBefore = await countSharedRows()

      await expect(
        withTenant(systemTenant(TENANT_A, 'the test fixture'), (tx) => seedSystemVehicleDefaults(tx))
      ).rejects.toThrow(/privileged connection/i)

      expect(await countSharedRows()).toEqual(countBefore)
    })
  })

  describe('ai_error_logs strict tenant isolation (migration 0125)', () => {
    it('tenant session reads only own rows and cannot read system or other tenant rows', async () => {
      const rows = await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) =>
        tdb.select({ id: aiErrorLogs.id, tenantId: aiErrorLogs.tenantId }).from(aiErrorLogs)
      )
      expect(rows).toEqual([{ id: AI_ERROR_LOG_IDS.a, tenantId: TENANT_A }])
    })

    test.each([
      { label: 'NULL tenant_id', targetTenantId: null, probeId: AI_ERROR_LOG_IDS.probeNull },
      { label: 'tenant B id', targetTenantId: TENANT_B, probeId: AI_ERROR_LOG_IDS.probeB },
    ])(
      'tenant session cannot insert row with $label',
      async ({ targetTenantId, probeId }) => {
        let caughtError: unknown
        try {
          await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) =>
            tdb.insert(aiErrorLogs).values({
              id: probeId,
              tenantId: targetTenantId,
              level: 'error',
              source: 'test',
              message: 'Rogue error log',
            })
          )
        } catch (err) {
          caughtError = err
        }

        expectRlsRejection(caughtError)

        const check = await pglite.query<{ id: string }>(
          'SELECT id FROM ai_error_logs WHERE id = $1',
          [probeId]
        )
        expect(check.rows).toEqual([])
      }
    )

    test.each(['UPDATE', 'DELETE'] as const)(
      'tenant session %s on NULL-tenant row affects 0 rows and leaves row unchanged',
      async (operation) => {
        const affected = await withTenant(systemTenant(TENANT_A, 'the test fixture'), (tdb) =>
          operation === 'UPDATE'
            ? tdb
                .update(aiErrorLogs)
                .set({ message: 'Hijacked system error' })
                .where(eq(aiErrorLogs.id, AI_ERROR_LOG_IDS.system))
                .returning({ id: aiErrorLogs.id })
            : tdb
                .delete(aiErrorLogs)
                .where(eq(aiErrorLogs.id, AI_ERROR_LOG_IDS.system))
                .returning({ id: aiErrorLogs.id })
        )
        expect(affected).toEqual([])

        const check = await pglite.query<{ id: string; message: string }>(
          'SELECT id, message FROM ai_error_logs WHERE id = $1',
          [AI_ERROR_LOG_IDS.system]
        )
        expect(check.rows).toEqual([
          { id: AI_ERROR_LOG_IDS.system, message: 'System error log' },
        ])
      }
    )

    it('RLS and FORCE RLS are enabled with only strict tenant_isolation_policy', async () => {
      const clsRes = await pglite.query<{
        relname: string
        relrowsecurity: boolean
        relforcerowsecurity: boolean
      }>(
        `SELECT relname, relrowsecurity, relforcerowsecurity
         FROM pg_class
         WHERE relnamespace = 'public'::regnamespace
           AND relname = 'ai_error_logs'`
      )
      expect(clsRes.rows).toEqual([
        {
          relname: 'ai_error_logs',
          relrowsecurity: true,
          relforcerowsecurity: true,
        },
      ])

      const policyRes = await pglite.query<{
        policyname: string
        qual: string | null
        with_check: string | null
      }>(
        `SELECT policyname, qual, with_check
         FROM pg_policies
         WHERE schemaname = 'public'
           AND tablename = 'ai_error_logs'`
      )
      expect(policyRes.rows.map((p) => p.policyname)).toEqual(['tenant_isolation_policy'])
      expect(policyRes.rows[0]?.qual ?? '').not.toMatch(/IS NULL/i)
      expect(policyRes.rows[0]?.with_check ?? '').not.toMatch(/IS NULL/i)
    })

    it('privileged withoutTenant path can insert and read a NULL-tenant row', async () => {
      // Relies on the login role (PGlite superuser) bypassing RLS.
      await withoutTenant(async (tdb) => {
        await tdb.insert(aiErrorLogs).values({
          id: AI_ERROR_LOG_IDS.privileged,
          tenantId: null,
          level: 'error',
          source: 'system-boot',
          message: 'Privileged system error',
        })
      })

      const readBack = await withoutTenant((tdb) =>
        tdb
          .select({ id: aiErrorLogs.id, tenantId: aiErrorLogs.tenantId, message: aiErrorLogs.message })
          .from(aiErrorLogs)
          .where(eq(aiErrorLogs.id, AI_ERROR_LOG_IDS.privileged))
      )
      expect(readBack).toEqual([
        {
          id: AI_ERROR_LOG_IDS.privileged,
          tenantId: null,
          message: 'Privileged system error',
        },
      ])
    })
  })
})
