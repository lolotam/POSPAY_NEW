/** @jest-environment node */

/**
 * The logo of the setup wizard comes from the request body, so it is proven
 * before the seed stores it (round-1 review of fix/body-url-lock): a body URL
 * that no trusted row of the company names is refused, and the seed stores the
 * canonical form of a proven one.
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = { text: string; values?: unknown[]; rowMode?: 'array' }

jest.mock('@/lib/files/r2', () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com'
  const actual = jest.requireActual('@/lib/files/r2')
  return {
    ...actual,
    uploadToR2: jest.fn(async (key: string) => actual.cdnUrl(key)),
    deleteFromR2: jest.fn(async () => true),
  }
})

import { createSeedData, type SetupWizardData } from '@/lib/setup/create-seed-data'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '22222222-2222-4222-8222-2222222222c9'
const OWN_URL = 'https://cdn.example.com/logo-seed/ab/logo.png'
const FOREIGN_URL = 'https://cdn.example.com/other-co/ab/logo.png'
const UNNAMED_URL = 'https://cdn.example.com/logo-seed/zz/nobody.png'

/** The seed writes the whole company, so every case gets a company of its own. */
let companySeq = 0
async function newCompany(): Promise<string> {
  companySeq += 1
  const tenantId = '22222222-2222-4222-8222-2222222222' + 'c' + companySeq
  const slug = 'logo-seed-' + companySeq
  await testDb.insert(schema.tenants).values({
    id: tenantId, name: 'Logo Seed ' + companySeq, slug, email: slug + '@example.com', primaryOwnerId: ACCOUNT_ID,
  })
  await seedDefaultHierarchy(tenantId, 'Logo Seed ' + companySeq)
  return tenantId
}

const WIZARD: SetupWizardData = {
  coaTemplate: 'numbered',
  selectedCategories: [],
  paymentMethods: ['cash'],
  posProfileName: 'Default POS',
  receiptFormat: '80mm',
}

async function seedDefaultHierarchy(tenantId: string, tenantName: string) {
  const [activity] = await testDb
    .insert(schema.activities)
    .values({ tenantId, name: 'retail', businessType: 'retail', isDefault: true, isActive: true })
    .returning()
  await testDb.insert(schema.branches).values({
    tenantId, activityId: activity.id, name: tenantName, code: 'MAIN', isDefault: true, isActive: true,
  })
}

async function logoOf(tenantId: string) {
  const [row] = await testDb.select({ logoUrl: schema.tenants.logoUrl }).from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId))
  return row.logoUrl
}

describe('the logo of the setup seed (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const res = await pglite.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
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
    const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8')) as {
      entries: Array<{ tag: string }>
    }
    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, entry.tag + '.sql'), 'utf8')
      for (const piece of rawSql.split('--> statement-breakpoint').map((s) => s.trim()).filter((s) => s.length > 0)) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.accounts).values({
      id: ACCOUNT_ID, email: 'owner@example.com', passwordHash: '$2b$10$placeholderhashforseedonly0000000000000000000000',
      fullName: 'Seed Owner', phone: '+94770000001',
    })
    await testDb.insert(schema.tenants).values({
      id: OTHER_TENANT_ID, name: 'Other Co', slug: 'other-co', email: 'other@example.com', primaryOwnerId: ACCOUNT_ID,
    })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('refuses a logo url that no trusted row of the company names', async () => {
    const tenantId = await newCompany()

    await expect(testDb.transaction((tx) =>
      createSeedData(tx, tenantId, 'retail', { ...WIZARD, logoUrl: UNNAMED_URL }, DEFAULT_CURRENCY_CODE),
    )).rejects.toThrow('INVALID_LOGO_URL')

    expect(await logoOf(tenantId)).toBeNull()
  })

  it('refuses a logo url that names the object of another company', async () => {
    const tenantId = await newCompany()
    await testDb.insert(schema.files).values({
      tenantId: OTHER_TENANT_ID, fileName: 'logo.png', fileType: 'image/png',
      fileSize: 10, isPrivate: false, isFolder: false, fileUrl: FOREIGN_URL, contentHash: 'foreign-hash',
    })

    await expect(testDb.transaction((tx) =>
      createSeedData(tx, tenantId, 'retail', { ...WIZARD, logoUrl: FOREIGN_URL }, DEFAULT_CURRENCY_CODE),
    )).rejects.toThrow('INVALID_LOGO_URL')

    expect(await logoOf(tenantId)).toBeNull()
  })

  it('stores the canonical form of a logo url a trusted row names', async () => {
    const tenantId = await newCompany()
    await testDb.insert(schema.files).values({
      tenantId, fileName: 'logo.png', fileType: 'image/png', fileSize: 10,
      isPrivate: false, isFolder: false, fileUrl: OWN_URL, contentHash: 'own-hash',
    })

    await testDb.transaction((tx) =>
      createSeedData(tx, tenantId, 'retail', { ...WIZARD, logoUrl: OWN_URL + '?v=2' }, DEFAULT_CURRENCY_CODE),
    )

    expect(await logoOf(tenantId)).toBe(OWN_URL)
  })
})
