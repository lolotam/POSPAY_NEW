/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { POST as executeImport } from '@/app/api/import/execute/route'
import { GET as getImportJob } from '@/app/api/import/jobs/[jobId]/route'
import { authWithCompany } from '@/lib/auth'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { runImportJob } from '@/lib/import-export/run-import-job'

let pg: PGlite
let pool: ReturnType<typeof makePool>
function makePool(database: PGlite) {
  const base = pgliteAsPool(database)
  return { ...base, async query(text: string, values?: unknown[]) {
    const client = await base.connect()
    try { return await client.query(text, values) } finally { client.release() }
  } }
}

jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => pool, getTenantPool: () => pool, closeSharedPool: jest.fn() }))
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastAccountChange: jest.fn(), logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/import-export/run-import-job', () => {
  const actual = jest.requireActual<typeof import('@/lib/import-export/run-import-job')>('@/lib/import-export/run-import-job')
  return { ...actual, runImportJob: jest.fn(actual.runImportJob) }
})

const A = { id: 'ed030400-0000-4000-8000-000000000001', slug: 'import-03-04-a', user: 'ed030400-0000-4000-8000-000000000011' }
const B = { id: 'ed030400-0000-4000-8000-000000000002', slug: 'import-03-04-b', user: 'ed030400-0000-4000-8000-000000000012' }
const oldRole = process.env.DATABASE_APP_ROLE

function asOwner(company: typeof A) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: {
    id: company.user, tenantId: company.id, tenantSlug: company.slug, businessType: 'salon', role: 'owner', isOwner: true,
  } })
}
function importCsv(csv: string, mode: 'insert' | 'update') {
  const body = new FormData()
  body.set('file', new File([csv], 'clients-03-04.csv', { type: 'text/csv' }))
  body.set('entity', 'customers')
  body.set('mode', mode)
  body.set('skipErrors', 'false')
  body.set('columnMapping', JSON.stringify({ Name: 'name', Phone: 'phone' }))
  return executeImport(new NextRequest('http://localhost/api/import/execute', { method: 'POST', body }))
}
async function finish(response: Response) {
  expect(response.status).toBe(200)
  const { jobId } = await response.json() as { jobId: string }
  const task = jest.mocked(runImportJob).mock.results.at(-1)
  expect(task?.type).toBe('return')
  await task?.value
  const result = await getImportJob(new NextRequest(`http://localhost/api/import/jobs/${jobId}`), { params: Promise.resolve({ jobId }) })
  expect(result.status).toBe(200)
  await expect(result.json()).resolves.toMatchObject({ status: 'done', imported: 2, skipped: 0, errors: [] })
}
const rows = async (tenantId: string) => (await pg.query<{ id: string; name: string; phone: string }>(
  'SELECT id, name, phone FROM customers WHERE tenant_id = $1 ORDER BY phone', [tenantId],
)).rows

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pg = await createMigratedPglite()
  pool = makePool(pg)
  for (const company of [A, B]) {
    await pg.query('INSERT INTO tenants (id,name,slug,email,business_type) VALUES ($1,$2,$2,$3,\'salon\')',
      [company.id, company.slug, `${company.slug}@example.invalid`])
    await pg.query(`INSERT INTO users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active)
      VALUES ($1,$2,$3,'synthetic','Owner','owner','company',true)`, [company.user, company.id, `owner-${company.slug}@example.invalid`])
  }
  await pg.query(`INSERT INTO customers (tenant_id,name,phone) VALUES ($1,'عميلة ضابطة','00003104')`, [B.id])
}, 240_000)

afterAll(async () => {
  invalidateAllStorageCache()
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  if (pg) await pg.close()
})

it('imports two customer rows and explicitly updates the same tenant IDs by zero-prefixed phone', async () => {
  asOwner(A)
  const control = await rows(B.id)
  await finish(await importCsv('Name,Phone\n  عينة أولى  ,  00003104  \nعينة ثانية,00003105', 'insert'))
  const initial = await rows(A.id)
  expect(initial.map(({ name, phone }) => ({ name, phone }))).toEqual([
    { name: 'عينة أولى', phone: '00003104' }, { name: 'عينة ثانية', phone: '00003105' },
  ])
  expect(new Set(initial.map(({ id }) => id)).size).toBe(2)

  await finish(await importCsv('Name,Phone\nالاسم الأول بعد التعديل,00003104\nالاسم الثاني بعد التعديل,00003105', 'update'))
  const updated = [
    { ...initial[0], name: 'الاسم الأول بعد التعديل' }, { ...initial[1], name: 'الاسم الثاني بعد التعديل' },
  ]
  expect(await rows(A.id)).toEqual(updated)
  expect(await rows(B.id)).toEqual(control)

  const jobCount = jest.mocked(runImportJob).mock.calls.length
  const invalid = await importCsv('Name,Phone\n,00003106', 'insert')
  expect(invalid.status).toBe(400)
  await expect(invalid.json()).resolves.toMatchObject({ errors: [expect.objectContaining({ column: 'Name' })] })
  expect(runImportJob).toHaveBeenCalledTimes(jobCount)
  expect(await rows(A.id)).toEqual(updated)
  expect(await rows(B.id)).toEqual(control)
})
