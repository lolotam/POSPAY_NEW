/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { POST as uploadFile } from '@/app/api/files/route'
import { authWithCompany } from '@/lib/auth'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { storeFile } from '@/lib/files'
import { pngBytes } from '@/test-utils/file-fixtures'

function makePool(database: PGlite) {
  const base = pgliteAsPool(database)
  return {
    ...base,
    async query(text: string, values?: unknown[]) {
      const client = await base.connect()
      try {
        return await client.query(text, values)
      } finally {
        client.release()
      }
    },
  }
}

let pool: ReturnType<typeof makePool>
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  storeFile: jest.fn(async (bytes: Buffer) => ({ fileUrl: 'https://storage.example.invalid/quota-03-04.png', fileSize: bytes.length })),
  generateThumbnail: jest.fn(async () => null),
  logFileAudit: jest.fn(async () => {}),
}))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const companies = [
  { id: 'ee030400-0000-4000-8000-000000000001', slug: 'quota-03-04-limited', user: 'ee030400-0000-4000-8000-000000000011' },
  { id: 'ee030400-0000-4000-8000-000000000002', slug: 'quota-03-04-control', user: 'ee030400-0000-4000-8000-000000000012' },
] as const
const png = Uint8Array.from(pngBytes())
const originalRole = process.env.DATABASE_APP_ROLE
let pglite: PGlite

function postAs(company: (typeof companies)[number]) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({
    user: { id: company.user, tenantId: company.id, tenantSlug: company.slug, businessType: 'salon', role: 'owner', isOwner: true },
  })
  const body = new FormData()
  body.append('file', new File([png], 'quota-03-04.png', { type: 'image/png' }))
  return uploadFile(new NextRequest('http://localhost/api/files', { method: 'POST', body }))
}

const fileRows = async () => (await pglite.query(
  `SELECT tenant_id, file_name, file_size FROM files WHERE tenant_id IN ($1, $2) ORDER BY tenant_id`,
  companies.map(({ id }) => id),
)).rows
const usages = async () => (await pglite.query(
  `SELECT tenant_id, file_storage_bytes FROM tenant_usage WHERE tenant_id IN ($1, $2) ORDER BY tenant_id`,
  companies.map(({ id }) => id),
)).rows

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  invalidateAllStorageCache()
  pglite = await createMigratedPglite()
  pool = makePool(pglite)
  for (const [index, company] of companies.entries()) {
    const cap = 4096
    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type, file_storage_cap_override_bytes)
       VALUES ($1, $2, $2, $3, 'salon', $4)`, [company.id, company.slug, `${company.slug}@example.invalid`, cap],
    )
    await pglite.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ($1, $2, $3, 'synthetic', $4, 'owner', 'company', true)`,
      [company.user, company.id, `owner-${company.slug}@example.invalid`, company.slug],
    )
    await pglite.query('UPDATE tenant_usage SET file_storage_bytes = $1 WHERE tenant_id = $2', [cap - png.length + (index === 0 ? 1 : 0), company.id])
  }
}, 240_000)

afterAll(async () => {
  invalidateAllStorageCache()
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  __resetAppRoleCheckForTests()
  if (pglite) await pglite.close()
})

it('refuses a valid file one byte over the remaining quota before storing, but allows a company with exactly enough space', async () => {
  const before = await fileRows()
  const previousUsage = await usages()
  const refused = await postAs(companies[0])
  expect(refused.status).toBe(402)
  await expect(refused.json()).resolves.toMatchObject({ code: 'STORAGE_LIMIT', quotaType: 'file' })
  expect(storeFile).not.toHaveBeenCalled()
  expect(await fileRows()).toEqual(before)
  expect(await usages()).toEqual(previousUsage)

  const allowed = await postAs(companies[1])
  expect(allowed.status).toBe(200)
  expect(storeFile).toHaveBeenCalledTimes(1)
  expect(await fileRows()).toEqual([{ tenant_id: companies[1].id, file_name: 'quota-03-04.png', file_size: png.length }])
})
