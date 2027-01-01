/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import { GET as readSmsSettings } from '@/app/api/sms-settings/route'
import { GET as readEmailSettings } from '@/app/api/email-settings/route'
import { GET as readLogs } from '@/app/api/notification-logs/route'
import { GET as readSmsLog } from '@/app/api/sms-log/route'
import { POST as createTemplate } from '@/app/api/notification-templates/route'
import { GET as readTemplate } from '@/app/api/notification-templates/[id]/route'
import { auth, authWithCompany } from '@/lib/auth'
import { invalidateAllStorageCache } from '@/lib/db/storage-quota'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { renderTemplate } from '@/lib/notifications/templates/renderer'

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
jest.mock('@/lib/auth', () => ({ auth: jest.fn(), authWithCompany: jest.fn(), resolveUserIdRequired: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn(), broadcastChange: jest.fn() }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

const A = { id: 'ec030400-0000-4000-8000-000000000001', slug: 'notifications-03-04-a', user: 'ec030400-0000-4000-8000-000000000011' }
const B = { id: 'ec030400-0000-4000-8000-000000000002', slug: 'notifications-03-04-b', user: 'ec030400-0000-4000-8000-000000000012' }
const SCOPED = 'ec030400-0000-4000-8000-000000000013'
const oldRole = process.env.DATABASE_APP_ROLE

function asUser(company: typeof A, userId = company.user, role = 'owner') {
  const session = { user: { id: userId, tenantId: company.id, tenantSlug: company.slug, businessType: 'salon', role, isOwner: role === 'owner' } }
  ;(auth as jest.Mock).mockResolvedValue(session)
  ;(authWithCompany as jest.Mock).mockResolvedValue(session)
  return session
}
function request(path: string, method = 'GET', body?: object) {
  return new Request(`http://localhost/api/${path}`, { method, ...(body ? {
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) })
}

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
  await pg.query(`INSERT INTO users (id,tenant_id,email,password_hash,full_name,role,access_mode,is_active)
    VALUES ($1,$2,'scoped-notice@example.invalid','synthetic','Scoped','manager','scoped',true)`, [SCOPED, A.id])
}, 240_000)

afterAll(async () => {
  invalidateAllStorageCache()
  if (oldRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = oldRole
  __resetAppRoleCheckForTests()
  if (pg) await pg.close()
})

it('keeps disabled channel settings readable by the company but refuses both settings reads to a scoped role', async () => {
  asUser(A)
  const sms = await readSmsSettings()
  const email = await readEmailSettings()
  expect([sms.status, email.status]).toEqual([200, 200])
  await expect(sms.json()).resolves.toMatchObject({ isEnabled: false, genericApiUrl: '', genericStaticParams: [] })
  await expect(email.json()).resolves.toMatchObject({ isEnabled: false, provider: 'none', fromEmail: '' })
  asUser(A, SCOPED, 'manager')
  expect([(await readSmsSettings()).status, (await readEmailSettings()).status]).toEqual([403, 403])
})

it('re-reads a saved two-channel template, substitutes changed recipients without dispatch, and retains missing tokens', async () => {
  const tenantContext = asUser(A)
  const longText = 'وصف اصطناعي لبيانات الموعد. '.repeat(60)
  const smsContent = `{{customer_name}} | {{appointment_date}} | ${longText}`
  const emailBody = `<p>${smsContent}</p>`
  const payload = { name: 'رسالة 03-04', channel: 'both', isAutoTrigger: false, smsContent, emailSubject: 'QA 03-04', emailBody }
  const created = await createTemplate(request('notification-templates', 'POST', payload))
  expect(created.status).toBe(201)
  const { id } = await created.json() as { id: string }
  const route = () => readTemplate(request(`notification-templates/${id}`), { params: Promise.resolve({ id }) })
  const read = await route()
  expect(read.status).toBe(200)
  const stored = await read.json() as typeof payload
  expect(stored).toMatchObject(payload)

  const scope = { mode: 'company' } as const
  const now = new Date('2027-01-03T08:00:00Z')
  const first = await renderTemplate(scope, stored.smsContent, {
    tenantId: A.id, locale: 'ar', channel: 'sms', now, variables: { customer_name: 'مستلمة أولى' },
  }, tenantContext)
  const second = await renderTemplate(scope, stored.emailBody, {
    tenantId: A.id, locale: 'en', channel: 'email', now, escapeHtml: true, variables: { customer_name: 'Second & Co' },
  }, tenantContext)
  expect(first).toContain(`مستلمة أولى | {{appointment_date}} | ${longText}`)
  expect(second).toContain(`Second &amp; Co | {{appointment_date}} | ${longText}`)
  expect(second).not.toContain('مستلمة أولى')
  expect((await pg.query('SELECT id FROM notification_logs WHERE tenant_id = $1', [A.id])).rows).toEqual([])
  asUser(B)
  expect((await route()).status).toBe(404)
})

it('applies status, channel, date and tenant filters to notification logs, and SMS search excludes email', async () => {
  for (const [tenant, channel, status, marker, date] of [
    [A.id, 'sms', 'failed', 'TARGET', '2027-01-03'], [A.id, 'email', 'failed', 'OTHER-CHANNEL', '2027-01-03'],
    [A.id, 'sms', 'sent', 'OTHER-STATUS', '2027-01-03'], [A.id, 'sms', 'failed', 'OLDER', '2027-01-01'],
    [B.id, 'sms', 'failed', 'FOREIGN', '2027-01-03'],
  ]) {
    await pg.query(`INSERT INTO notification_logs (tenant_id,channel,status,recipient_contact,content,entity_reference,created_at)
      VALUES ($1,$2,$3,'00003104',$4,$5,$6::timestamp)`, [tenant, channel, status, marker, marker, date])
  }
  asUser(A)
  const filtered = await readLogs(request('notification-logs?status=failed&channel=sms&startDate=2027-01-02'))
  expect(filtered.status).toBe(200)
  const log = await filtered.json()
  expect(log.pagination.total).toBe(1)
  expect(log.data).toEqual([expect.objectContaining({ entityReference: 'TARGET', channel: 'sms', status: 'failed' })])
  const sms = await readSmsLog(request('sms-log?status=failed&search=00003104'))
  expect(sms.status).toBe(200)
  expect((await sms.json()).data.map((row: { content: string }) => row.content)).toEqual(['TARGET', 'OLDER'])
  const empty = await readSmsLog(request('sms-log?status=failed&search=no-match'))
  await expect(empty.json()).resolves.toMatchObject({ data: [], pagination: { total: 0 } })
  asUser(A, SCOPED, 'manager')
  expect((await readLogs(request('notification-logs'))).status).toBe(403)
  expect((await readSmsLog(request('sms-log'))).status).toBe(403)
})
