/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { notificationLogs, tenants, users } from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { sendEmail } from '@/lib/notifications/email'
import { notificationPool, seedNotificationTenant } from '@/lib/notifications/test-fixtures/notification-fixtures'
import { POST } from '../route'

let database: PGlite
const mockPool = () => notificationPool(database)
const mockAuth = jest.fn()
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool(), getTenantPool: () => mockPool() }))
jest.mock('@/lib/auth', () => ({ auth: () => mockAuth(), authWithCompany: () => mockAuth() }))
jest.mock('@/lib/notifications/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
}))

const originalRole = process.env.DATABASE_APP_ROLE
let a: Awaited<ReturnType<typeof seedNotificationTenant>>
let b: typeof a

beforeAll(async () => {
  database = await createMigratedPglite()
  process.env.DATABASE_APP_ROLE = 'app_user'
  __resetAppRoleCheckForTests()
  a = await seedNotificationTenant(database, 'a')
  b = await seedNotificationTenant(database, 'b')
  await a.db.update(tenants).set({ timeFormat: '12h' }).where(eq(tenants.id, a.tenantId))
}, 240_000)

afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  await database?.close()
})

const request = (body: object) => new Request('http://localhost/api/send-notification', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Cookie: 'NEXT_LOCALE=ar' },
  body: JSON.stringify({ channel: 'email', ...body }),
})

it('refuses foreign templates and scoped operators, and fails a foreign recipient without losing valid recipients', async () => {
  const company = { user: { id: a.userId, tenantId: a.tenantId, role: 'owner', language: 'ar' } }
  mockAuth.mockResolvedValue(company)
  const manual = { type: 'manual', contact: 'manual@example.com' }
  const staff = { type: 'staff', contact: a.email, id: a.userId }
  const foreign = { type: 'staff', contact: b.email, id: b.userId }
  expect((await POST(request({ templateId: b.templateId, recipients: [manual] }))).status).toBe(404)
  const restrictedId = randomUUID()
  await a.db.insert(users).values({
    id: restrictedId, tenantId: a.tenantId, email: 'restricted@example.com', fullName: 'Restricted',
    passwordHash: 'fixture', role: 'system_manager', accessMode: 'scoped',
  })
  mockAuth.mockResolvedValueOnce({ user: { ...company.user, id: restrictedId, role: 'system_manager' } })
  expect((await POST(request({ templateId: a.templateId, recipients: [manual] }))).status).toBe(403)
  const foreignEntity = await POST(request({
    templateId: a.templateId, recipients: [manual], entityType: 'customer', entityId: b.customerId,
  }))
  expect(foreignEntity.status).toBe(404)
  expect(sendEmail).toHaveBeenCalledTimes(0)

  const response = await POST(request({ templateId: a.templateId, recipients: [staff, foreign, manual] }))
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({
    totalSent: 2, totalFailed: 1, results: [
      { recipient: a.email, success: true },
      { recipient: b.email, success: false },
      { recipient: manual.contact, success: true },
    ],
  })
  expect(sendEmail).toHaveBeenCalledTimes(2)
  expect(sendEmail).toHaveBeenNthCalledWith(1, company, a.email, expect.stringMatching(/(?:AM|PM)$/), expect.any(String), undefined)
  expect(sendEmail).toHaveBeenNthCalledWith(2, company, manual.contact, expect.stringMatching(/[صم]$/), expect.any(String), undefined)
  const secondCompany = { user: { id: b.userId, tenantId: b.tenantId, role: 'owner', language: 'en' } }
  mockAuth.mockResolvedValue(secondCompany)
  const second = await POST(request({ templateId: b.templateId, recipients: [manual] }))
  expect(second.status).toBe(200)
  expect(await second.json()).toMatchObject({ totalSent: 1, totalFailed: 0 })
  expect(sendEmail).toHaveBeenNthCalledWith(3, secondCompany, manual.contact, expect.stringMatching(/^b: \d{4}-\d{2}-\d{2}.*[صم]$/), '<p>Company b {{customer_name}}</p>', undefined)

  const logs = await a.db.select().from(notificationLogs)
  expect(logs).toHaveLength(3)
  const companyLogs = logs.filter(log => log.tenantId === a.tenantId)
  for (const log of companyLogs) {
    expect(log).toMatchObject({ tenantId: a.tenantId, templateId: a.templateId, content: '<p>Company a {{customer_name}}</p>' })
  }
  expect(logs.find(log => log.tenantId === b.tenantId)).toMatchObject({ templateId: b.templateId, recipientContact: manual.contact })
  expect(companyLogs.map(log => log.recipientContact).sort()).toEqual([manual.contact, a.email].sort())
})
