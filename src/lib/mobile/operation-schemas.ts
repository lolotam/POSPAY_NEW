import { z } from 'zod'
import { mobileUuid } from './account-schemas'
import { recordEvidence } from '@/lib/pos/terminal-attempt-core'

// Request and path shapes of the mobile operation endpoints (037-D, FR-009).
// An operation freezes one reviewed sale intent of the bound draft binding:
// the proposed id and the work reference are client UUIDs, the revision is
// the reviewed draft revision and the terms fingerprint is the reviewed
// content digest the Android DraftStore computes. The server recomputes that
// digest from the submitted lines, shift and customer with the same recipe
// and only trusts the presented value when it matches; the recomputed
// digest is what matching and freezing use. Amounts are KWD decimal strings
// with exactly three fractional digits.

// Shared by the operation and return request schemas (037-D): amounts are
// KWD decimal strings with exactly three fractional digits, the binding is
// the sealed draft token and revisions are positive 32-bit integers.
export const kwdAmount = z.string().regex(/^\d{1,9}\.\d{3}$/)
export const operationToken = z.string().regex(/^drt:v1:[A-Za-z0-9_-]{110,180}$/)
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

/**
 * The body of POST /api/mobile/operations/[id]/external (037-D T024, FR-010).
 * `start` records the possibility of an external collection on the server
 * before the staff is instructed to collect: one scoped `pos_payment_attempts`
 * row (state `pending`) is linked to the operation, so exposure becomes
 * durable before any terminal is touched. The app never initiates a gateway
 * charge — the terminal result is reported by people, and only afterwards.
 * The recorded result reuses the shared `record_terminal_evidence` command of
 * the existing terminal-attempt path unchanged, so the web and mobile flows
 * share one evidence vocabulary and one revision/dedup discipline.
 */
export const mobileOperationExternalSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    attemptKey: mobileUuid,
    method: z.enum(['knet', 'card']),
    amount: kwdAmount,
    terminalId: z.string().trim().min(1).max(64),
    businessDate: z.iso.date(),
  }),
  recordEvidence,
])

export type MobileOperationExternalInput = z.output<typeof mobileOperationExternalSchema>

/**
 * The body of POST /api/mobile/operations/[id]/confirm (037-D T025, FR-008/
 * FR-009/FR-012). The request re-presents exactly the frozen terms of the
 * reservation — the bound draft binding, the shift, the optional customer and
 * the reviewed lines with their reviewed prices — together with the accepted
 * revision, the active confirmation generation and the fingerprint of the
 * reviewed terms; the server recomputes that fingerprint with the same
 * DraftStore recipe and refuses any changed cart. `tenders` are the
 * simulated tenders that collect the frozen total: cash carries the optional
 * change that goes back to the customer, `knet`/`card` are simulated
 * terminal tenders and `credit` is the on-account tender of a named
 * customer. The tender list is required for a reserved generation and the
 * NET amounts of the legs (cash keeps tendered less change; the other legs
 * their amount) must balance the server-computed total exactly; it stays
 * optional for the settlement of an approved external collection, whose
 * tender comes from the linked attempt, and is refused when it contradicts
 * that attempt.
 */
export const mobileOperationConfirmSchema = z.strictObject({
  installationId: mobileUuid,
  binding: operationToken,
  revision: operationRevision,
  generation: z.number().int().min(1).max(2147483647),
  termsFingerprint: operationFingerprint,
  shiftId: mobileUuid,
  customerId: mobileUuid.optional(),
  lines: z.array(z.strictObject({
    itemId: mobileUuid,
    quantity: z.number().int().min(1).max(1000),
    price: kwdAmount,
  })).min(1).max(100),
  tenders: z.array(z.strictObject({
    method: z.enum(['cash', 'knet', 'card', 'credit']),
    amount: kwdAmount,
    change: kwdAmount.optional(),
  })).min(1).max(20).optional(),
})

export type MobileOperationConfirmInput = z.output<typeof mobileOperationConfirmSchema>

/** The request body ceiling of the operation endpoints; a cart of 100 lines stays far below it. */
export const MOBILE_OPERATION_MAX_BODY_BYTES = 16384

/** An operation id in the path: lowercase UUIDs only, per the mobile contract. */
export const MOBILE_OPERATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
