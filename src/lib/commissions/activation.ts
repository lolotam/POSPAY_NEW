// The activation record of a company (station 4.5, section 2.4, items 4 and 5).
//
// One record per company fixes the calendar of the pooled month: the epoch of
// the fence, the instant the company went live, the version of the writer and
// the IANA zone of the pool. It is written once, inside the transaction that
// creates the company or under the cutover, and it never changes afterwards: a
// later change of the timezone of the company cannot move the month of a
// balance that was already opened.
//
// The record is read by the ordinary checkout and written by the trusted
// provisioning operation only. A company that carries no record cannot post an
// invoice on the live side; the writer never creates the missing record and
// never falls back to epoch 0.

import { eq, sql } from 'drizzle-orm'
import { salonCommissionActivations, tenants } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The version of the writer that provisions the records of this deployment. */
export const SALON_WRITER_VERSION = 'salon-4-5/1'

/**
 * The first key of the deployment-wide barrier of the cutover (section 2.4,
 * item 3).
 *
 * The barrier is the transaction scoped advisory lock of this namespace with
 * the constant second key 0, so it is one lock for the whole deployment and
 * not one per company. The cutover takes its exclusive side; the trusted
 * provisioning operation of a new company takes the shared side before it
 * writes its record, so a creation that is in flight lands wholly on one side
 * of the fence.
 */
export const SALON_CUTOVER_BARRIER_NAMESPACE = 46

/** Takes the deployment-wide barrier of the cutover for the rest of the transaction. */
export async function acquireSalonCutoverBarrier(
  tx: TenantDb,
  mode: 'shared' | 'exclusive',
): Promise<void> {
  if (mode === 'shared') {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock_shared(${SALON_CUTOVER_BARRIER_NAMESPACE}::int, 0)`,
    )
    return
  }
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${SALON_CUTOVER_BARRIER_NAMESPACE}::int, 0)`)
}

/** Why an activation could not be read or written. */
export type SalonActivationErrorCode =
  | 'SALON_ACTIVATION_TENANT_MISSING'
  | 'SALON_ACTIVATION_INVALID_ZONE'
  | 'SALON_ACTIVATION_MISSING'

/**
 * A refusal of the activation operations.
 *
 * Every one of them aborts the transaction of the caller: a company is never
 * created without its record, and an invoice is never written without one.
 */
export class SalonActivationError extends Error {
  readonly code: SalonActivationErrorCode

  constructor(code: SalonActivationErrorCode, message: string) {
    super(message)
    this.name = 'SalonActivationError'
    this.code = code
  }
}

/** The record of a company, or null when the company has none. */
export async function readSalonActivation(tx: TenantDb, tenantId: string) {
  const [record] = await tx
    .select({
      tenantId: salonCommissionActivations.tenantId,
      epoch: salonCommissionActivations.epoch,
      activatedAt: salonCommissionActivations.activatedAt,
      writerVersion: salonCommissionActivations.writerVersion,
      poolZone: salonCommissionActivations.poolZone,
    })
    .from(salonCommissionActivations)
    .where(eq(salonCommissionActivations.tenantId, tenantId))
    .limit(1)

  return record ?? null
}

/**
 * The record of a company, or a named integrity error.
 *
 * The checkout of a salon invoice calls this before it writes anything: a
 * company that has no record cannot post, and the missing record is never
 * created on the fly.
 *
 * @param tx The transaction of the caller
 * @param tenantId The company
 * @returns The record of the company
 * @throws {SalonActivationError} When the company has no activation record
 */
export async function requireSalonActivation(tx: TenantDb, tenantId: string) {
  const record = await readSalonActivation(tx, tenantId)
  if (record === null) {
    throw new SalonActivationError(
      'SALON_ACTIVATION_MISSING',
      'The company has no salon commission activation record and cannot post an invoice',
    )
  }
  return record
}

/**
 * Provisions the activation record of a company, inside the transaction of the
 * caller.
 *
 * The zone is copied from the persisted timezone of the company and validated
 * as an IANA zone by the database; a company whose timezone is not a zone is
 * refused and its creation rolls back. A record that already exists is left
 * exactly as it is: a retry recognizes the initialization that was committed
 * and never replaces the fixed calendar.
 *
 * @param tx The transaction that creates the company, or the cutover transaction
 * @param tenantId The company
 * @throws {SalonActivationError} When the company does not exist or its timezone is not a zone
 */
export async function initializeSalonActivation(tx: TenantDb, tenantId: string): Promise<void> {
  // The provisioning operation participates on the shared side of the barrier
  // of the cutover, before it reads or writes anything.
  await acquireSalonCutoverBarrier(tx, 'shared')

  const [company] = await tx
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  if (company === undefined) {
    throw new SalonActivationError(
      'SALON_ACTIVATION_TENANT_MISSING',
      'The company of an activation record does not exist',
    )
  }

  const zone = company.timezone
  const known = await tx.execute(
    sql`SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = ${zone}) AS known`,
  )
  if (!(known.rows[0] as { known: boolean }).known) {
    throw new SalonActivationError(
      'SALON_ACTIVATION_INVALID_ZONE',
      'The persisted timezone of the company is not an IANA zone: ' + zone,
    )
  }

  await tx
    .insert(salonCommissionActivations)
    .values({
      tenantId,
      epoch: 1,
      activatedAt: sql`clock_timestamp()`,
      writerVersion: SALON_WRITER_VERSION,
      poolZone: zone,
    })
    .onConflictDoNothing()
}
