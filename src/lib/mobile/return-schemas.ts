import { z } from 'zod'
import { mobileUuid } from './account-schemas'
import { kwdAmount, operationToken } from './operation-schemas'

// Request shapes of the mobile linked-return endpoints (037-D T029, FR-013/
// FR-014). A return answers one original invoice of the bound branch: the
// preview reads the remaining quantities of its lines and the remaining
// refundable balances of its tenders, the confirm re-presents the return
// intent it chose — the returned line quantities and the refund legs that
// name the original tenders — under one proposed operation id and the open
// demo shift that pays the money out of its drawer. Amounts are KWD decimal
// strings with exactly three fractional digits; every identifier is a
// lowercase UUID.

/** The body of POST /api/mobile/returns/preview. */
export const mobileReturnPreviewSchema = z.strictObject({
  installationId: mobileUuid,
  binding: operationToken,
  invoiceId: mobileUuid,
})

export type MobileReturnPreviewInput = z.output<typeof mobileReturnPreviewSchema>

/**
 * The body of POST /api/mobile/returns/confirm. `operationId` is the
 * proposed operation UUID the device persisted before the first request; the
 * server freezes the recomputed intent fingerprint (return intent plus
 * original invoice) on it, so a repeat of the same confirmation replays the
 * committed answer, a changed intent under the same id is refused and a
 * fresh partial return after a committed one is a new operation. `refunds`
 * name the original tenders the money goes back over; their sum must equal
 * the server-computed value of the returned lines exactly.
 */
export const mobileReturnConfirmSchema = z.strictObject({
  installationId: mobileUuid,
  binding: operationToken,
  invoiceId: mobileUuid,
  operationId: mobileUuid,
  shiftId: mobileUuid,
  lines: z.array(z.strictObject({
    lineId: mobileUuid,
    quantity: z.number().int().min(1).max(1000),
  })).min(1).max(100),
  refunds: z.array(z.strictObject({
    tenderId: mobileUuid,
    amount: kwdAmount,
  })).min(1).max(20),
})

export type MobileReturnConfirmInput = z.output<typeof mobileReturnConfirmSchema>

/** The request body ceiling of the return endpoints; a return of 100 lines stays far below it. */
export const MOBILE_RETURN_MAX_BODY_BYTES = 16384

/** An operation id in the path: lowercase UUIDs only, per the mobile contract. */
export const MOBILE_RETURN_OPERATION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
