import { registerOrigin } from '@/lib/http/tenant-host'
import { NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { settings, tenants, users } from '@/lib/db/schema'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite } from '@/lib/idempotency'
import { logActivityTx } from '@/lib/utils/activity-log'
import { validateBody } from '@/lib/validation/helpers'
import { idleSettings } from '@/lib/validation/schemas/offline-pos'

const key = 'pos_offline_idle_minutes'
const operation = 'PUT /api/pos/offline/settings'
const refuse = (status: number) => NextResponse.json({ error: 'OFFLINE_SETTINGS_REFUSED' }, { status })

async function handle(incoming: Request) {
  const request = incoming.method === 'GET' ? undefined : incoming
  try {
    return await withAuthTenantTransaction(async (session, db) => {
      const scope = scopeOf(session)
      requireCompanyScreen(scope)
      if (requirePermission(session, 'manageSettings')) return refuse(403)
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
      }).from(tenants).where(eq(tenants.id, tenantId)).for(request ? 'update' : 'share')
      if (!company) return refuse(403)
      const where = and(eq(settings.tenantId, tenantId), eq(settings.key, key))
      const [row] = await db.select({ value: settings.value }).from(settings).where(where)
      const previous = row ? Number(row.value) : 5
      if (!Number.isSafeInteger(previous) || previous < 1) return refuse(409)
      if (!request) return NextResponse.json({ ...company, idleMinutes: previous })
      const header = parseIdempotencyKey(request)
      if ('error' in header || !header.key) return refuse(400)
      const parsed = await validateBody(request, idleSettings)
      if (!parsed.success) return parsed.response
      const { currency, expectedRevision, idleMinutes, reason } = parsed.data
      return runIdempotentWrite(db, {
        tenantId, scope: operation, key: header.key, userId: actor.id,
        membershipId: membership?.id ?? null, membershipActive: membership?.isActive ?? true,
        routeResources: {}, requestHash: hashRequest(operation, {}, parsed.data),
      }, async () => {
        if (expectedRevision !== company.revision || currency !== company.currency) return refuse(409)
        const value = String(idleMinutes)
        if (row) await db.update(settings).set({ value, updatedAt: new Date() }).where(where)
        else await db.insert(settings).values({ tenantId, key, value })
        const [updated] = await db.update(tenants).set({
          posOfflineSettingsRevision: sql`${tenants.posOfflineSettingsRevision} + 1`,
        }).where(eq(tenants.id, tenantId)).returning({ revision: sql<string>`${tenants.posOfflineSettingsRevision}::text` })
        await logActivityTx(db, {
          tenantId, userId: actor.id, action: 'update', entityType: 'pos_offline_settings', entityId: tenantId,
          metadata: { previous, next: idleMinutes, reason, revision: updated.revision },
        })
        return NextResponse.json({ currency, idleMinutes, revision: updated.revision })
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
