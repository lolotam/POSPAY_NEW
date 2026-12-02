/** @jest-environment node */
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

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
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(getTestDb())),
  }
})

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { getEntityConfig } from '@/lib/import-export/entity-config'
import { createJob, getJob } from '@/lib/import-export/import-job-store'
import type { ParsedRow } from '@/lib/import-export/import-utils'
import { runImportJob } from '@/lib/import-export/run-import-job'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '33333333-3333-4333-8333-333333333331'
const TOYOTA_MAKE_ID = '44444444-4444-4444-8444-444444444441'
const COROLLA_MODEL_ID = '55555555-5555-4555-8555-555555555551'

interface CompatScenario {
  label: string
  jobId: string
  rowData: Record<string, unknown>
  expectedYearFrom: number | null
  expectedYearTo: number | null
  expectedWarningSubstrings: string[]
}

const SCENARIOS: CompatScenario[] = [
  {
    label: 'combined compatibleModels column',
    jobId: 'job-compat-combined-1',
    rowData: {
      name: 'Brake Pad Set',
      sellingPrice: '45.00',
      compatibleModels: 'Toyota Corolla 2010-2015; Nissan Sunny; Toyota Camry',
    },
    expectedYearFrom: 2010,
    expectedYearTo: 2015,
    expectedWarningSubstrings: ['Make "Nissan"', 'Model "Camry"'],
  },
  {
    label: 'separate compatibleMake and compatibleModel columns',
    jobId: 'job-compat-separate-1',
    rowData: {
      name: 'Oil Filter',
      sellingPrice: '15.00',
      compatibleMake: 'Toyota;Nissan',
      compatibleModel: 'Corolla;Sunny',
    },
    expectedYearFrom: null,
    expectedYearTo: null,
    expectedWarningSubstrings: ['Make "Nissan"'],
  },
]

describe('runImportJob vehicle catalog protection (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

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

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Auto Parts Test Store',
      slug: 'auto-parts-test-store',
      email: 'autoparts@example.com',
      businessType: 'auto_service',
    })

    await testDb.insert(schema.vehicleMakes).values({
      id: TOYOTA_MAKE_ID,
      name: 'Toyota',
      isActive: true,
    })

    await testDb.insert(schema.vehicleModels).values({
      id: COROLLA_MODEL_ID,
      makeId: TOYOTA_MAKE_ID,
      name: 'Corolla',
      isActive: true,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.partCompatibility)
    await testDb.delete(schema.items)
  })

  test.each(SCENARIOS)(
    'unknown make and model are skipped with warnings and the shared catalog is unchanged ($label)',
    async ({ jobId, rowData, expectedYearFrom, expectedYearTo, expectedWarningSubstrings }) => {
      const entityConfig = getEntityConfig('items')
      expect(entityConfig).toBeDefined()

      const makesBefore = await testDb.select().from(schema.vehicleMakes)
      const modelsBefore = await testDb.select().from(schema.vehicleModels)

      const validRows: ParsedRow[] = [
        {
          rowIndex: 2,
          data: rowData,
          errors: [],
          warnings: [],
        },
      ]

      createJob({
        jobId,
        tenantId: TENANT_ID,
        userId: USER_ID,
        entityName: 'items',
        status: 'processing',
        total: validRows.length,
        processed: 0,
        imported: 0,
        skipped: 0,
        autoCreated: 0,
        errors: [],
        warnings: [],
        startedAt: Date.now(),
      })

      await runImportJob({
        jobId,
        tenantId: TENANT_ID,
        userId: USER_ID,
        entityName: 'items',
        entityConfig: entityConfig!,
        businessType: 'auto_service',
        validRows,
        mode: 'insert',
        skipErrors: true,
      })

      const job = getJob(jobId)
      expect(job).toBeDefined()
      expect(job!.status).toBe('done')
      expect(job!.imported).toBe(1)
      expect(job!.errors).toEqual([])
      expect(job!.autoCreated).toBe(0)

      const tenantItems = await testDb
        .select()
        .from(schema.items)
        .where(eq(schema.items.tenantId, TENANT_ID))
      expect(tenantItems).toHaveLength(1)

      const compatRows = await testDb
        .select()
        .from(schema.partCompatibility)
        .where(eq(schema.partCompatibility.itemId, tenantItems[0].id))
      expect(compatRows).toHaveLength(1)
      expect(compatRows[0]).toMatchObject({
        tenantId: TENANT_ID,
        itemId: tenantItems[0].id,
        makeId: TOYOTA_MAKE_ID,
        modelId: COROLLA_MODEL_ID,
        yearFrom: expectedYearFrom,
        yearTo: expectedYearTo,
      })

      const makesAfter = await testDb.select().from(schema.vehicleMakes)
      const modelsAfter = await testDb.select().from(schema.vehicleModels)
      expect(makesAfter).toHaveLength(makesBefore.length)
      expect(modelsAfter).toHaveLength(modelsBefore.length)

      expect(job!.warnings).toHaveLength(expectedWarningSubstrings.length)
      for (const expectedSubstring of expectedWarningSubstrings) {
        const matchingWarning = job!.warnings.find(
          (w) =>
            w.row === 2 &&
            w.message.includes(expectedSubstring) &&
            w.message.includes('not in the vehicle catalog')
        )
        expect(matchingWarning).toBeDefined()
      }
    }
  )
})
