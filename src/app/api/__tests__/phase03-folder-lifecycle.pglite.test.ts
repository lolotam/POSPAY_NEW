/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { GET as listFiles } from '@/app/api/files/route'
import { POST as createFolder } from '@/app/api/files/folder/route'
import { GET as readFile } from '@/app/api/files/[id]/route'
import { POST as moveFiles } from '@/app/api/files/bulk/route'
import { authWithCompany } from '@/lib/auth'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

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
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/files', () => ({
  ...jest.requireActual('@/lib/files'),
  logFileAudit: jest.fn(async () => {}),
  storeFile: jest.fn(async () => { throw new Error('No upload expected in this folder test') }),
  readFile: jest.fn(async () => { throw new Error('No object read expected in this folder test') }),
}))

const A = { id: 'ea030400-0000-4000-8000-000000000001', slug: 'folders-03-04-a', user: 'ea030400-0000-4000-8000-000000000011' }
const B = { id: 'ea030400-0000-4000-8000-000000000002', slug: 'folders-03-04-b', user: 'ea030400-0000-4000-8000-000000000012' }
const FILE = 'ea030400-0000-4000-8000-000000000021'
const oldRole = process.env.DATABASE_APP_ROLE

function asOwner(company: typeof A) {
  ;(authWithCompany as jest.Mock).mockResolvedValue({ user: {
    id: company.user, tenantId: company.id, tenantSlug: company.slug, businessType: 'salon', role: 'owner', isOwner: true,
  } })
}
function request(path: string, method = 'GET', body?: object) {
  return new NextRequest(`http://localhost/api/${path}`, { method, ...(body ? {
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) })
}
const routeParams = { params: Promise.resolve({ id: FILE }) }
const pasteFile = (targetFolderId: string | null) => moveFiles(request('files/bulk', 'POST', {
  action: 'move', fileIds: [FILE], targetFolderId,
}))

beforeAll(async () => {
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  pg = await createMigratedPglite()
  pool = makePool(pg)
  for (const company of [A, B]) {
    await pg.query('INSERT INTO tenants (id,name,slug,email,business_type) VALUES ($1,$2,$2,$3,\'salon\')',
      [company.id, company.slug, `${company.slug}@example.invalid`])
    await pg.query(`INSERT INTO users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active)
      VALUES ($1,$2,$3,'synthetic','Folder Owner','owner','company',true)`, [company.user, company.id, `owner-${company.slug}@example.invalid`])
  }
  await pg.query(`INSERT INTO files (id,tenant_id,file_name,file_url,file_size,file_type,is_private,uploaded_by)
    VALUES ($1,$2,'test-03-04.pdf','/storage/private/folders-03-04-a/test.pdf',40,'application/pdf',true,$3)`, [FILE, A.id, A.user])
}, 240_000)

afterAll(async () => {
  invalidateAllStorageCache()
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  if (pg) await pg.close()
})

it('moves one existing file into a saved folder and back to the root without duplicating it or exposing it to another company', async () => {
  asOwner(A)
  const folder = await createFolder(request('files/folder', 'POST', { name: 'مجلد 03-04' }))
  expect(folder.status).toBe(200)
  const { id } = await folder.json() as { id: string }
  expect((await createFolder(request('files/folder', 'POST', { name: 'مجلد 03-04' }))).status).toBe(409)
  expect((await pasteFile(id)).status).toBe(200)
  const list = async (path: string) => {
    const response = await listFiles(request(path))
    expect(response.status).toBe(200)
    return (await response.json()).data as { id: string }[]
  }
  expect(await list(`files?folderId=${id}`)).toEqual([expect.objectContaining({ id: FILE, folderId: id })])
  expect((await list('files')).map(row => row.id)).not.toContain(FILE)
  const detail = await readFile(request(`files/${FILE}`), routeParams)
  expect(detail.status).toBe(200)
  await expect(detail.json()).resolves.toMatchObject({ id: FILE, folderId: id, fileSize: 40, uploadedBy: A.user })

  asOwner(B)
  expect(await list(`files?folderId=${id}`)).toEqual([])
  expect((await readFile(request(`files/${FILE}`), routeParams)).status).toBe(404)
  expect((await createFolder(request('files/folder', 'POST', { name: 'Foreign child', folderId: id }))).status).toBe(404)
  const foreignFolder = await createFolder(request('files/folder', 'POST', { name: 'Control folder' }))
  expect(foreignFolder.status).toBe(200)
  const { id: foreignFolderId } = await foreignFolder.json() as { id: string }
  await expect((await pasteFile(null)).json()).resolves.toMatchObject({ affected: 0 })

  asOwner(A)
  const missingTarget = await moveFiles(request('files/bulk', 'POST', { action: 'move', fileIds: [FILE] }))
  expect(missingTarget.status).toBe(400)
  expect((await pasteFile('invalid-folder-id')).status).toBe(400)
  expect((await pasteFile(FILE)).status).toBe(404)
  expect((await pasteFile(foreignFolderId)).status).toBe(404)
  expect(await list(`files?folderId=${id}`)).toEqual([expect.objectContaining({ id: FILE, folderId: id })])
  const movedToRoot = await pasteFile(null)
  const rootResult = await movedToRoot.json()
  expect({ status: movedToRoot.status, error: rootResult.error }).toEqual({ status: 200, error: undefined })
  expect(rootResult.affected).toBe(1)
  expect(await list(`files?folderId=${id}`)).toEqual([])
  const rootIds = (await list('files')).map(row => row.id)
  expect(rootIds.sort()).toEqual([FILE, id].sort())
  const rootDetail = await readFile(request(`files/${FILE}`), routeParams)
  expect(rootDetail.status).toBe(200)
  await expect(rootDetail.json()).resolves.toMatchObject({ id: FILE, folderId: null, fileSize: 40, uploadedBy: A.user })
  expect((await pg.query('SELECT id, folder_id FROM files WHERE tenant_id = $1', [B.id])).rows)
    .toEqual([{ id: foreignFolderId, folder_id: null }])
})
