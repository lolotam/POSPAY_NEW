import { registerOrigin } from '@/lib/http/tenant-host'
import { NextResponse } from 'next/server'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { settings, tenants, users } from '@/lib/db/schema'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { logActivityTx } from '@/lib/utils/activity-log'
import { validateBody } from '@/lib/validation/helpers'
import { idleSettings } from '@/lib/validation/schemas/offline-pos'

import { capKeys, creditDefaults, validCap } from '@/lib/pos/offline/credit'

const key = 'pos_offline_idle_minutes'
const operation = 'PUT /api/pos/offline/settings'
const refuse = (status: number) => NextResponse.json({ error: 'OFFLINE_SETTINGS_REFUSED' }, { status })

async function handle(incoming: Request) {
  const request = incoming.method === 'GET' ? undefined : incoming
  try {
    return await withAuthTenantTransaction(async (session, db) => {
      const scope = scopeOf(session)
      requireCompanyScreen(scope)
      const canIdle = !requirePermission(session, 'manageSettings')
      const canCredit = !requirePermission(session, 'manageCustomerCredit')
      if (!canIdle && !canCredit) return refuse(403)
      const { tenantId, accountId } = session.user
      const [owner] = await db.select({slug:tenants.slug}).from(tenants).where(eq(tenants.id,tenantId))
      if (!owner || !registerOrigin(incoming,owner.slug)) return refuse(403)
      const membership = await resolveMembership(db, accountId, tenantId)
      if (accountId && !membership?.isActive) return refuse(403)
      const [actor] = await db.select({ id: users.id }).from(users).where(and(
        eq(users.tenantId, tenantId), eq(users.isActive, true),
        accountId ? eq(users.accountId, accountId) : eq(users.id, session.user.id),
      ))
      if (!actor) return refuse(403)
      const [company] = await db.select({
        currency: tenants.currency, revision: sql<string>`${tenants.posOfflineSettingsRevision}::text`,
      }).from(tenants).where(eq(tenants.id, tenantId)).for(request ? 'no key update' : 'share')
      if (!company) return refuse(403)
      const defaults = creditDefaults(company.currency)
      if (!defaults) return refuse(409)
      const keys = [...(canIdle ? [key] : []), ...(canCredit ? Object.values(capKeys) : [])]
      const rows = await db.select({ key: settings.key, value: settings.value }).from(settings)
        .where(and(eq(settings.tenantId, tenantId), inArray(settings.key, keys)))
      const values = new Map(rows.map(row => [row.key, row.value]))
      const previous = values.has(key) ? Number(values.get(key)) : 5
      if (!Number.isSafeInteger(previous) || previous < 1) return refuse(409)
      const configured = Object.values(capKeys).some(name => values.has(name))
      const oldCredit = {
        customerCap: values.get(capKeys.customerCap) ?? defaults.customerCap,
        deviceCap: values.get(capKeys.deviceCap) ?? defaults.deviceCap,
      }
      if (!request) {
        if (configured && !Object.values(capKeys).every(name => validCap(company.currency, values.get(name) ?? ''))) return refuse(409)
        return NextResponse.json({
          ...company,
          ...(canIdle && { idleMinutes: previous }),
          ...(canCredit && { credit: { ...oldCredit, source: configured ? 'configured' : 'currency_default' } }),
        })
      }
      const header = parseIdempotencyKey(request)
      if ('error' in header || !header.key) return refuse(400)
      const parsed = await validateBody(request, idleSettings)
      if (!parsed.success) return parsed.response
      const { currency, expectedRevision, idleMinutes, credit, reason } = parsed.data
      if ((credit && !canCredit) || (idleMinutes !== undefined && !canIdle)) return refuse(403)
      if (credit && !Object.values(credit).every(value => validCap(currency, value))) return refuse(422)
      return runIdempotentWrite(db, {
        tenantId, scope: operation, key: header.key, userId: actor.id,
        membershipId: membership?.id ?? null, membershipActive: membership?.isActive ?? true,
        routeResources: {}, requestHash: hashRequest(operation, {}, parsed.data),
      }, async () => {
        if (expectedRevision !== company.revision || currency !== company.currency) return refuse(409)
        async function save(name: string, value: string) {
          if (values.has(name)) {
            await db.update(settings).set({ value, updatedAt: new Date() })
              .where(and(eq(settings.tenantId, tenantId), eq(settings.key, name)))
          } else await db.insert(settings).values({ tenantId, key: name, value })
        }
        if (idleMinutes !== undefined) await save(key, String(idleMinutes))
        if (credit) {
          await save(capKeys.customerCap, credit.customerCap)
          await save(capKeys.deviceCap, credit.deviceCap)
        }
        const [updated] = await db.update(tenants).set({
          posOfflineSettingsRevision: sql`${tenants.posOfflineSettingsRevision} + 1`,
        }).where(eq(tenants.id, tenantId)).returning({ revision: sql<string>`${tenants.posOfflineSettingsRevision}::text` })
        await logActivityTx(db, {
          tenantId, userId: actor.id, action: 'update', entityType: 'pos_offline_settings', entityId: tenantId,
          metadata: {
            previous: credit ? (idleMinutes === undefined ? oldCredit : { credit: oldCredit, idleMinutes: previous }) : previous,
            next: credit ? (idleMinutes === undefined ? credit : { credit, idleMinutes }) : idleMinutes,
            currency, reason, revision: updated.revision,
          },
        })
        return NextResponse.json({ currency, idleMinutes, credit, revision: updated.revision })
      }, { scope })
    }) ?? refuse(401)
  } catch (error) {
    if (error instanceof AbortWrite) return error.response
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}

async function respond(request: Request) {
  const response = await handle(request)
  response.headers.set('Cache-Control', 'private, no-store')
  return response
}

export async function GET(request: Request) { return respond(request) }
export async function PUT(request: Request) { return respond(request) }
