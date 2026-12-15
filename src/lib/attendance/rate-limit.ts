import { sql } from 'drizzle-orm'
import { withTenantTransaction, type TenantSessionContext } from '@/lib/db/tenant-context'
import { refuse, resolveActor, type Refusal } from './access'

const limits = {
  'attendance-issue': 20,
  'attendance-scan': 12,
  'attendance-settings': 10,
  'attendance-correction': 10,
}

// This transaction must finish before a reservation or attendance write starts.
// Returning a refusal (instead of throwing) commits rejected attempts too.
export async function admitAttendance(session: TenantSessionContext, category: keyof typeof limits): Promise<
  { ok: true; actorId: string } | Refusal
> {
  const { tenantId } = session.user
  try {
    return await withTenantTransaction(session, async tx => {
      const actor = await resolveActor(tx, session)
      if (!actor) {
        const code = category === 'attendance-correction' ? 'CORRECTION_FORBIDDEN'
          : category === 'attendance-scan' ? 'ATTENDANCE_INELIGIBLE' : 'DISPLAY_FORBIDDEN'
        return refuse(code, 403)
      }
      const result = await tx.execute<{ attempts: number; retry: number }>(sql`
        INSERT INTO attendance_rate_limits AS counter (tenant_id, user_id, category, window_started_at, attempts)
        VALUES (${tenantId}, ${actor.id}, ${category}, clock_timestamp(), 1)
        ON CONFLICT (tenant_id, user_id, category) DO UPDATE SET
          (window_started_at, attempts) = (
            SELECT CASE WHEN instant >= counter.window_started_at + interval '60 seconds'
                     THEN instant ELSE counter.window_started_at END,
                   CASE WHEN instant >= counter.window_started_at + interval '60 seconds'
                     THEN 1 ELSE least(counter.attempts, 2147483646) + 1 END
              FROM (SELECT clock_timestamp() AS instant) AS locked_clock
          )
        WHERE counter.tenant_id = ${tenantId}
        RETURNING attempts, greatest(1, ceil(extract(epoch from
          (window_started_at + interval '60 seconds' - clock_timestamp()))))::int AS retry
      `)
      const row = result.rows[0]
      if (!row || !Number.isInteger(row.attempts) || !Number.isInteger(row.retry)) return refuse('SERVICE_UNAVAILABLE', 503)
      if (row.attempts > limits[category]) {
        return { ...refuse('RATE_LIMITED', 429), headers: { 'Retry-After': String(row.retry) } }
      }
      return { ok: true as const, actorId: actor.id }
    })
  } catch {
    return refuse('SERVICE_UNAVAILABLE', 503)
  }
}
