import { z } from 'zod'
import { mobileUuid } from './account-schemas'

// Request and path shapes of the mobile operation endpoints (037-D, FR-009).
// An operation freezes one reviewed sale intent of the bound draft binding:
// the proposed id and the work reference are client UUIDs, the revision is
// the reviewed draft revision and the terms fingerprint is the reviewed
// content digest the Android DraftStore computes. The server recomputes that
// digest from the submitted lines, shift and customer with the same recipe
// and only trusts the presented value when it matches; the recomputed
// digest is what matching and freezing use. Amounts are KWD decimal strings
// with exactly three fractional digits.

const kwdAmount = z.string().regex(/^\d{1,9}\.\d{3}$/)
const operationToken = z.string().regex(/^drt:v1:[A-Za-z0-9_-]{110,180}$/)
const operationRevision = z.number().int().min(1).max(2147483647)
const operationFingerprint = z.string().regex(/^[0-9a-f]{64}$/)

export const mobileOperationReserveSchema = z.strictObject({
  installationId: mobileUuid,
  binding: operationToken,
  kind: z.literal('sale'),
  proposedOperationId: mobileUuid.optional(),
  workRef: mobileUuid,
  revision: operationRevision,
  termsFingerprint: operationFingerprint,
  shiftId: mobileUuid,
  customerId: mobileUuid.optional(),
  lines: z.array(z.strictObject({
    itemId: mobileUuid,
    quantity: z.number().int().min(1).max(1000),
    price: kwdAmount,
  })).min(1).max(100),
})

export type MobileOperationReserveInput = z.output<typeof mobileOperationReserveSchema>

/** The request body ceiling of the operation endpoints; a cart of 100 lines stays far below it. */
export const MOBILE_OPERATION_MAX_BODY_BYTES = 16384

/** An operation id in the path: lowercase UUIDs only, per the mobile contract. */
export const MOBILE_OPERATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
