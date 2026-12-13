/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { eq } from 'drizzle-orm'
import { accounts, notificationLogs, notificationTemplates, smsSettings } from '@/lib/db/schema'
import { __resetAppRoleCheckForTests } from '@/lib/db/tenant-context'
import { sendWithResend } from '../email/providers/resend'
import { sendSms } from '../sms'
import { triggerNotification } from '../auto-trigger'
import { notificationPool, seedNotificationTenant } from '../test-fixtures/notification-fixtures'

let database: PGlite
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
const mockPool = () => notificationPool(database)
jest.mock('@/lib/db/pool', () => ({ getSharedPool: () => mockPool(), getTenantPool: () => mockPool() }))
jest.mock('../email/providers/resend', () => ({ sendWithResend: jest.fn(async () => ({ success: true })) }))
jest.mock('../sms', () => ({ sendSms: jest.fn(async () => ({ success: true })) }))

const originalResendKey = process.env.RESEND_API_KEY
const originalRole = process.env.DATABASE_APP_ROLE
let a: Awaited<ReturnType<typeof seedNotificationTenant>>
let b: typeof a

beforeAll(async () => {
  database = await createMigratedPglite()
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.RESEND_API_KEY = 'fixture'
  __resetAppRoleCheckForTests()
  a = await seedNotificationTenant(database, 'a')
  b = await seedNotificationTenant(database, 'b')
  await a.db.insert(accounts).values({
    email: 'customer-b@example.com', fullName: 'Unlinked account', passwordHash: 'fixture', language: 'en',
  })
  await a.db.insert(smsSettings).values({ tenantId: a.tenantId, isEnabled: true, provider: 'generic_http' })
  await a.db.update(notificationTemplates).set({ channel: 'both', smsContent: 'SMS a {{customer_name}}' })
    .where(eq(notificationTemplates.id, a.templateId))
}, 240_000)

afterAll(async () => {
  if (originalRole === undefined) delete process.env.DATABASE_APP_ROLE
  else process.env.DATABASE_APP_ROLE = originalRole
  if (originalResendKey === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = originalResendKey
  await database?.close()
})

it('uses tenant-local templates, contacts and recipient settings, and deduplicates the actual delivery logs', async () => {
  const now = new Date('2024-12-31T21:15:00Z')
  const context = { tenantId: a.tenantId, customerId: a.customerId, now }
  await a.db.insert(notificationLogs).values({
    tenantId: b.tenantId, templateId: a.templateId, channel: 'email',
    recipientType: 'manual', recipientContact: 'customer-a@example.com',
    status: 'sent', sentAt: new Date(), content: 'Historical {{customer_name}}',
  })

  await triggerNotification(a.tenantId, 'sale_completed', {
    ...context, customerId: b.customerId, recipientEmail: b.email,
  })
  expect(sendWithResend).toHaveBeenCalledTimes(0)
  expect(sendSms).toHaveBeenCalledTimes(0)

  await triggerNotification(a.tenantId, 'sale_completed', context)
  await triggerNotification(a.tenantId, 'sale_completed', context)
  await triggerNotification(b.tenantId, 'sale_completed', { tenantId: b.tenantId, customerId: b.customerId, now })
  expect(sendWithResend).toHaveBeenCalledTimes(2)
  expect(sendWithResend).toHaveBeenNthCalledWith(1, expect.objectContaining({ fromName: 'Company a' }), 'customer-a@example.com', 'a: 01/01/2025 01:15', '<p>Company a Customer a</p>', undefined)
  expect(sendWithResend).toHaveBeenNthCalledWith(2, expect.objectContaining({ fromName: 'Company b' }), 'customer-b@example.com', expect.stringMatching(/^b: 2024-12-31 4:15\s*م$/), '<p>Company b Customer b</p>', undefined)
  expect(sendSms).toHaveBeenCalledTimes(1)
  expect(sendSms).toHaveBeenCalledWith(expect.objectContaining({ tenantId: a.tenantId }), '55123456', 'SMS a Customer a', 'KW')
  const logs = await a.db.select().from(notificationLogs)
  expect(logs).toHaveLength(4)
  expect(logs).toEqual(expect.arrayContaining([
    expect.objectContaining({ tenantId: a.tenantId, templateId: a.templateId, content: '<p>Company a Customer a</p>' }),
    expect.objectContaining({ tenantId: a.tenantId, templateId: a.templateId, channel: 'sms', content: 'SMS a Customer a' }),
    expect.objectContaining({ tenantId: b.tenantId, templateId: b.templateId, content: '<p>Company b Customer b</p>' }),
    expect.objectContaining({ tenantId: b.tenantId, content: 'Historical {{customer_name}}' }),
  ]))
})
