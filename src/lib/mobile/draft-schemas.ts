import { z } from 'zod'
import { mobileUuid } from './account-schemas'

// Request bodies of the mobile draft endpoints (037-C, FR-007/FR-008). The
// draft itself lives on the device only: the server never receives cart
// contents beyond the quoted lines and their content digest. Quantities are
// positive integers; every amount is a KWD decimal string with exactly three
// fractional digits; a digest is a lowercase hex SHA-256 string; bindings and
// grants are opaque server tokens of the `drt:v1:` family.

const kwdAmount = z.string().regex(/^\d{1,9}\.\d{3}$/)
const draftToken = z.string().regex(/^drt:v1:[A-Za-z0-9_-]{110,180}$/)
const draftRevision = z.number().int().min(1).max(2147483647)
const draftDigest = z.string().regex(/^[0-9a-f]{64}$/)

export const mobileDraftBindSchema = z.strictObject({
  installationId: mobileUuid.optional(),
})

export const mobileDraftQuoteSchema = z.strictObject({
  installationId: mobileUuid,
  binding: draftToken,
  revision: draftRevision,
  digest: draftDigest,
  shiftId: mobileUuid,
  customerId: mobileUuid.optional(),
  lines: z.array(z.strictObject({
    itemId: mobileUuid,
    quantity: z.number().int().min(1).max(1000),
    price: kwdAmount,
  })).min(1).max(100),
})

export const mobileDraftReviewSchema = z.strictObject({
  installationId: mobileUuid,
  binding: draftToken,
  revision: draftRevision,
  digest: draftDigest,
  action: z.enum(['open', 'check', 'discard', 'expire']),
  grant: draftToken.optional(),
})

export type MobileDraftBindInput = z.output<typeof mobileDraftBindSchema>
export type MobileDraftQuoteInput = z.output<typeof mobileDraftQuoteSchema>
export type MobileDraftReviewInput = z.output<typeof mobileDraftReviewSchema>

/** The request body ceiling of the draft endpoints; a cart of 100 lines stays far below it. */
export const MOBILE_DRAFT_MAX_BODY_BYTES = 16384

/** A draft handle in the path: lowercase UUIDs only, per the mobile contract. */
export const MOBILE_DRAFT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
