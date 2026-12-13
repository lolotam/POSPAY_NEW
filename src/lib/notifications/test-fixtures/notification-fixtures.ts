import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

export function notificationPool(database: PGlite) {
  const pool = pgliteAsPool(database)
  return {
    ...pool,
    async query(...args: Parameters<Awaited<ReturnType<typeof pool.connect>>['query']>) {
      return (await pool.connect()).query(...args)
    },
  }
}

export async function seedNotificationTenant(database: PGlite, suffix: 'a' | 'b') {
  const db = drizzle(notificationPool(database) as never, { schema })
  const tenantId = randomUUID()
  const userId = randomUUID()
  const activityId = randomUUID()
  const branchId = randomUUID()
  const customerId = randomUUID()
  const templateId = randomUUID()
  const accountId = randomUUID()
  const email = `staff-${suffix}@example.com`
  const accountLanguage = suffix === 'a' ? 'en' : 'ar'
  await db.insert(schema.tenants).values({
    id: tenantId, name: `Company ${suffix}`, slug: `company-${suffix}`, email: `company-${suffix}@example.com`,
    dateFormat: suffix === 'a' ? 'DD/MM/YYYY' : 'YYYY-MM-DD',
    timeFormat: suffix === 'a' ? '24h' : '12h',
    timezone: suffix === 'a' ? 'Asia/Dubai' : 'America/New_York',
    currency: suffix === 'a' ? 'KWD' : 'AED',
  })
  await db.insert(schema.accounts).values({ id: accountId, email, fullName: `Staff ${suffix}`, passwordHash: 'fixture', language: accountLanguage })
  await db.insert(schema.users).values({
    id: userId, tenantId, email, fullName: `Staff ${suffix}`, role: 'owner', passwordHash: 'fixture', accountId,
  })
  await db.insert(schema.activities).values({ id: activityId, tenantId, name: 'Retail', businessType: 'retail' })
  await db.insert(schema.branches).values({ id: branchId, tenantId, activityId, name: 'Main', code: 'MAIN' })
  await db.insert(schema.customers).values({
    id: customerId, tenantId, name: `Customer ${suffix}`, email: `customer-${suffix}@example.com`, phone: suffix === 'a' ? '55123456' : '55987654',
  })
  await db.insert(schema.notificationTemplates).values({
    id: templateId, tenantId, name: suffix, channel: 'email', isAutoTrigger: true, triggerEvent: 'sale_completed',
    emailSubject: `${suffix}: {{current_date}} {{current_time}}`,
    emailBody: '<p>{{business_name}} {{customer_name}}</p>',
  })
  return { db, tenantId, userId, activityId, branchId, customerId, templateId, email }
}
