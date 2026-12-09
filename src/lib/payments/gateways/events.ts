import { sql } from 'drizzle-orm'
import { gatewayTransactions } from '@/lib/db/schema'

/**
 * The events the audit trail keeps for one transaction.
 *
 * The oldest event falls off the end: the trail is a memory of what happened
 * recently, not a ledger of every event of the provider. The newest events are
 * the ones that are kept: the confirmation of a payment that came after sixty
 * pending answers is the event a person has to see.
 */
export const MAX_RECORDED_EVENTS = 50

/**
 * The event code of a checkout that was closed to make room for a new one.
 *
 * A pending checkout can be closed for two reasons: the company it paid for is
 * gone, or a newer checkout replaced it. The trail of the order tells which
 * one it was, so a payment that arrives after the close is parked for a person
 * with the reason it was closed.
 */
export const SUPERSEDE_EVENT_CODE = 'CHECKOUT_SUPERSEDED'

/** The reason a pending checkout was closed to make room for a new one. */
export const SUPERSEDE_REASON = 'superseded by a new checkout'

/**
 * The SQL that appends one event to the audit trail of a row.
 *
 * The events are appended in the database and never written back from a copy
 * of the row: a copy is stale as soon as another writer touched the row, and
 * writing it back would erase the events of that other writer. A success that
 * was signed by the provider has to survive every later answer.
 */
export function appendedEvents(entry: Record<string, unknown>) {
  return sql`(SELECT COALESCE(jsonb_agg(kept.value ORDER BY kept.ord), '[]'::jsonb)
    FROM (
      SELECT value, ord
      FROM jsonb_array_elements(${gatewayTransactions.events} || ${JSON.stringify([entry])}::jsonb)
        WITH ORDINALITY AS el(value, ord)
      ORDER BY ord DESC
      LIMIT ${MAX_RECORDED_EVENTS}
    ) AS kept)`
}

/**
 * The SQL that writes the last event of a row.
 *
 * A writer that carries no event (the return of the customer) never clears
 * the last event: the signed event of the provider stays the last one.
 */
export function lastEventValue(raw: unknown) {
  return sql`COALESCE(${raw ?? null}::jsonb, ${gatewayTransactions.lastEvent})`
}
