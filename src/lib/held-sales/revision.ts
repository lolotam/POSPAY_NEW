/**
 * The revision of a held sale: the moment it expires (station 1.10, R2).
 *
 * A hold that is held again is renewed: the expiry of the hold moves forward. The expiry
 * is therefore the revision of the hold. Two copies of the same hold carry the same
 * revision, and a hold that another cashier re-held in the meantime carries a newer one.
 * The revision needs no column of its own.
 */

/** The expiry of a hold, as the server reads it. */
export type HoldExpiry = Date | string | null | undefined

/**
 * True when the revision the client sent is the revision the server has.
 *
 * A request without a revision never matches: the caller has to say which revision it
 * pays, otherwise a stale copy of a hold could delete the newer one.
 */
export function sameHoldRevision(
  storedExpiresAt: HoldExpiry,
  revision: string | null | undefined,
): boolean {
  if (!revision) return false
  if (!storedExpiresAt) return false

  const stored = new Date(storedExpiresAt).getTime()
  const sent = new Date(revision).getTime()
  if (!Number.isFinite(stored) || !Number.isFinite(sent)) return false

  return stored === sent
}
