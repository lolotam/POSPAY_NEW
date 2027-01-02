/** @jest-environment node */

import ExcelJS from 'exceljs'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { POST as executeImport } from '@/app/api/import/execute/route'
import { POST as parseHeaders } from '@/app/api/import/parse-headers/route'
import { POST as previewImport } from '@/app/api/import/preview/route'
import { ENTITY_CONFIGS } from '@/lib/import-export/entity-config'
import { generateCsv, generateTemplate } from '@/lib/import-export/export-utils'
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
function csvRequest(route: string, csv: string, mode: 'insert' | 'update', mapping?: Record<string, string>) {
  const body = new FormData()
  body.set('file', new File([csv], 'clients-03-04.csv', { type: 'text/csv' }))
  body.set('entity', 'customers')
  body.set('mode', mode)
  body.set('skipErrors', 'false')
  if (mapping) body.set('columnMapping', JSON.stringify(mapping))
  return new NextRequest(`http://localhost/api/import/${route}`, { method: 'POST', body })
}
function importCsv(csv: string, mode: 'insert' | 'update') {
  return executeImport(csvRequest('execute', csv, mode, { Name: 'name', Phone: 'phone' }))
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

it('keeps customer data identical between headers, preview and execution for CSV exports and templates', async () => {
  asOwner(A)
  const control = await rows(B.id)
  const fields = ENTITY_CONFIGS.customers.fields.filter(({ key }) => ['name', 'phone', 'notes'].includes(key))
  const imported = [
    { name: 'عميلة "Privacy", Building Number 5', phone: '00003201', notes: 'North\nFloor "3"' },
    { name: 'عينة ثانية', phone: '00003202', notes: 'Current customer' },
  ]
  const csv = generateCsv(imported, fields)
  const checkPreview = async (input: string, expected: typeof imported, mode: 'insert' | 'update') => {
    const headers = await parseHeaders(csvRequest('parse-headers', input, mode))
    expect(headers.status).toBe(200)
    await expect(headers.json()).resolves.toMatchObject({ rowCount: 2,
      sampleData: { Phone: expected.map(row => row.phone), Notes: expected.map(row => row.notes) } })
    const preview = await previewImport(csvRequest('preview', input, mode))
    expect(preview.status).toBe(200)
    await expect(preview.json()).resolves.toMatchObject({ totalRows: 2, validRows: 2, errorRows: 0,
      preview: expected.map(data => ({ status: 'valid', data })) })
  }
  await checkPreview(csv, imported, 'insert')
  await finish(await executeImport(csvRequest('execute', csv, 'insert')))
  const saved = () => pg.query<{ id: string; name: string; phone: string; notes: string }>(
    'SELECT id, name, phone, notes FROM customers WHERE tenant_id=$1 AND phone IN ($2,$3) ORDER BY phone',
    [A.id, imported[0].phone, imported[1].phone]).then(result => result.rows)
  const initial = await saved()
  expect(initial.map(({ name, phone, notes }) => ({ name, phone, notes }))).toEqual(imported)

  const revised = imported.map(row => ({ ...row, name: `${row.name} required` }))
  const template = await generateTemplate(fields, 'csv', 'Customers', false)
  const templateCsv = `${template}\n${generateCsv(revised, fields).split('\n').slice(1).join('\n')}`
  await checkPreview(templateCsv, revised, 'update')
  await finish(await executeImport(csvRequest('execute', templateCsv, 'update')))
  expect(await saved()).toEqual(revised.map((row, i) => ({ ...row, id: initial[i].id })))
  expect(await rows(B.id)).toEqual(control)
})

it('keeps the first XLSX customer in headers, preview and execution', async () => {
  asOwner(A)
  const control = await rows(B.id)
  const before = await rows(A.id)
  const incoming = [
    { name: 'Number One Studio', phone: '00003301' },
    { name: 'Second Studio', phone: '00003302' },
  ]
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('Customers')
  sheet.addRow(['Name', 'Phone'])
  sheet.addRows(incoming.map(({ name, phone }) => [name, phone]))
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer())
  const request = (route: string) => {
    const body = new FormData()
    body.set('file', new File([bytes], 'customers.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }))
    body.set('entity', 'customers')
    body.set('mode', 'insert')
    body.set('skipErrors', 'false')
    return new NextRequest(`http://localhost/api/import/${route}`, { method: 'POST', body })
  }

  const headers = await parseHeaders(request('parse-headers'))
  expect(headers.status).toBe(200)
  await expect(headers.json()).resolves.toMatchObject({
    rowCount: 2,
    sampleData: { Name: incoming.map(row => row.name), Phone: incoming.map(row => row.phone) },
  })
  const preview = await previewImport(request('preview'))
  expect(preview.status).toBe(200)
  await expect(preview.json()).resolves.toMatchObject({
    totalRows: 2,
    validRows: 2,
    errorRows: 0,
    preview: incoming.map(data => ({ status: 'valid', data })),
  })
  expect(await rows(A.id)).toEqual(before)

  await finish(await executeImport(request('execute')))
  const after = await rows(A.id)
  expect(after).toHaveLength(before.length + 2)
  expect(after.filter(row => incoming.some(input => input.phone === row.phone))
    .map(({ name, phone }) => ({ name, phone }))).toEqual(incoming)
  expect(await rows(B.id)).toEqual(control)
})
