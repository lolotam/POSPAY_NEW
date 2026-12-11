// The performers of a sale line (station 4.3).
//
// A line of a sale may be served by several people. Every performer has a share
// of the line, in basis points: the shares of a line add up to 10000 (100%).
// A line without performers is simply "not assigned".
//
// This module owns the two rules of the shares:
//   - the shape of the shares (the sum, the duplicates, the range), which is
//     checked before any write;
//   - the split of an amount over the shares, which the report of the staff
//     sales and the commission engine of station 4.4/4.5 both use.
//
// The branch rule (who may serve a line in the branch of the sale) lives in
// src/lib/branches/staff.ts, so the two checks stay separated.

/** The whole line: the shares of a line add up to this. */
export const PERFORMER_SHARE_TOTAL_BPS = 10000

/** The most performers one line may carry. */
export const MAX_PERFORMERS_PER_LINE = 10

/** One performer of a line, with the share of the line that belongs to them. */
export interface PerformerShare {
  userId: string
  shareBps: number
}

/**
 * The shape of the old commission engine (packages/commissions-engine).
 *
 * The engine calls the performer an employee; the thin mapper below turns a
 * performer of a line into that shape, so 4.4 and 4.5 feed the engine without
 * a second vocabulary.
 */
export interface LinePerformerShare {
  employeeId: string
  shareBps: number
}

/** One performer of a line, as the API answers it. */
export interface PublicPerformer {
  /** The person who served the line. */
  userId: string
  /** The share of the line that belongs to them. */
  shareBps: number
  /** The name of the person, from the join to the user. */
  user: { id: string; fullName: string } | null
}

/**
 * The performers of a line in the shape the API answers.
 *
 * A reader of a sale needs the person who served the line and their share.
 * The rows of the table (the tenant, the line and the moment) stay in the
 * database: they are the bookkeeping of the write, not the data of the sale.
 *
 * @param performers - The performers of the line, with the join to the user
 */
export function publicPerformers(
  performers: readonly {
    userId: string
    shareBps: number
    user?: { id: string; fullName: string } | null
  }[] | null | undefined,
): PublicPerformer[] {
  return (performers ?? []).map((performer) => ({
    userId: performer.userId,
    shareBps: performer.shareBps,
    user: performer.user ? { id: performer.user.id, fullName: performer.user.fullName } : null,
  }))
}

/** The reasons a line of performers is refused. */
export type PerformerRefusalReason = 'SUM' | 'DUPLICATE' | 'NOT_ALLOWED'

/** The answer of the check of the shares. */
export interface PerformerValidation {
  ok: boolean
  /** The reason of the refusal, when the line is refused. */
  reason?: PerformerRefusalReason
  /** The words of the refusal, for the log and the message of the route. */
  message?: string
}

/**
 * The check of the shares of a line.
 *
 * The rules are the ones of station 4.3:
 *   - no performer is the same person twice (DUPLICATE);
 *   - every share is between 1 and 10000 basis points, there are at most 10
 *     performers, and the shares add up to 10000 (SUM).
 *
 * The check is pure: it never touches the database, so it can run before any
 * write. The rule of the branch (who may serve a line) is a separate check,
 * in src/lib/branches/staff.ts.
 *
 * @param performers - The performers of the line, or nothing for "not assigned"
 */
export function validatePerformerShares(
  performers: readonly PerformerShare[] | null | undefined,
): PerformerValidation {
  if (!performers || performers.length === 0) return { ok: true }

  if (performers.length > MAX_PERFORMERS_PER_LINE) {
    return {
      ok: false,
      reason: 'SUM',
      message: `A line may carry at most ${MAX_PERFORMERS_PER_LINE} performers.`,
    }
  }

  const seen = new Set<string>()
  let total = 0

  for (const performer of performers) {
    if (!Number.isInteger(performer.shareBps) || performer.shareBps < 1 || performer.shareBps > PERFORMER_SHARE_TOTAL_BPS) {
      return {
        ok: false,
        reason: 'SUM',
        message: `The share of a performer must be between 1 and ${PERFORMER_SHARE_TOTAL_BPS} basis points.`,
      }
    }

    if (seen.has(performer.userId)) {
      return {
        ok: false,
        reason: 'DUPLICATE',
        message: `The same performer is twice on this line: ${performer.userId}.`,
      }
    }

    seen.add(performer.userId)
    total += performer.shareBps
  }

  if (total !== PERFORMER_SHARE_TOTAL_BPS) {
    return {
      ok: false,
      reason: 'SUM',
      message: `The shares of the line add up to ${total}, not to ${PERFORMER_SHARE_TOTAL_BPS}.`,
    }
  }

  return { ok: true }
}

/**
 * The performers of a line in their canonical form: sorted by user id, and
 * nothing at all for a line that is not assigned.
 *
 * The order is stable, so the fingerprint of a request and the merge of two
 * cart lines see the same set of performers whatever order they arrived in.
 */
export function normalizePerformers(
  performers: readonly PerformerShare[] | null | undefined,
): PerformerShare[] {
  if (!performers || performers.length === 0) return []

  return [...performers]
    .map((performer) => ({ userId: performer.userId, shareBps: performer.shareBps }))
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))
}

/**
 * The signature of a set of performers: the same set in a different order has
 * the same signature.
 *
 * The POS uses it to know whether two cart lines may be merged, and the sale
 * route uses it to build the fingerprint of the request.
 */
export function performersSignature(
  performers: readonly PerformerShare[] | null | undefined,
): string {
  return normalizePerformers(performers)
    .map((performer) => `${performer.userId}:${performer.shareBps}`)
    .join('|')
}

/**
 * The performers of a line in the shape of the old commission engine.
 *
 * The engine calls the performer an employee; the id of the tenant user is the
 * id of the employee.
 */
export function toLinePerformerShares(
  performers: readonly PerformerShare[] | null | undefined,
): LinePerformerShare[] {
  return normalizePerformers(performers).map((performer) => ({
    employeeId: performer.userId,
    shareBps: performer.shareBps,
  }))
}

/**
 * The even split of a line over its performers.
 *
 * Every performer gets the floor of an equal share, and the basis points that
 * are left are given to the first one, so the shares always add up to 10000.
 * The POS uses it when a performer is added to a line: the line is split
 * evenly between the people who serve it.
 *
 * The order of the list is the order of the cashier: the people are not
 * reordered, so the first one of the screen is the one who gets the rest.
 */
export function splitPerformersEvenly(
  performers: readonly PerformerShare[] | null | undefined,
): PerformerShare[] {
  const list = (performers ?? []).map((performer) => ({
    userId: performer.userId,
    shareBps: performer.shareBps,
  }))
  if (list.length === 0) return []

  const base = Math.floor(PERFORMER_SHARE_TOTAL_BPS / list.length)
  const remainder = PERFORMER_SHARE_TOTAL_BPS - base * list.length

  return list.map((performer, index) => ({
    ...performer,
    // The rest of the division goes to the first performer of the list.
    shareBps: index === 0 ? base + remainder : base,
  }))
}

/** The share of one performer of a line. */
export interface PerformerAllocation {
  userId: string
  /** The id of the employee of the old commission engine. */
  employeeId: string
  shareBps: number
  /** The part of the line that belongs to this performer, in minor units. */
  amountMinor: bigint
}

/**
 * The split of an amount over the shares of a line.
 *
 * The rule is the rule of the old commission engine: every performer gets the
 * floor of its share, and the fils that are left are given one by one, in the
 * order of the ids of the performers. The parts always add up to the amount,
 * so the report of the staff sales and the commission base of 4.5 are the
 * same number.
 *
 * The amount is in minor units (fils for a three-decimal currency), so the
 * split never loses a decimal.
 *
 * A negative amount (a return) is split on its absolute value, and the sign is
 * applied afterwards: the parts of a return are the parts of the sale, negated.
 *
 * @param netMinor - The net of the line, in minor units
 * @param performers - The performers of the line, with their shares
 */
export function allocatePerformerShares(
  netMinor: bigint,
  performers: readonly PerformerShare[] | null | undefined,
): PerformerAllocation[] {
  const sorted = normalizePerformers(performers)
  if (sorted.length === 0) return []

  const zero = BigInt(0)
  const one = BigInt(1)
  const sign = netMinor < zero ? BigInt(-1) : one
  const absolute = netMinor < zero ? -netMinor : netMinor

  const amounts = sorted.map((performer) =>
    (absolute * BigInt(performer.shareBps)) / BigInt(PERFORMER_SHARE_TOTAL_BPS),
  )

  let remainder = absolute - amounts.reduce((sum, amount) => sum + amount, zero)
  for (let index = 0; index < sorted.length && remainder > zero; index++) {
    amounts[index] += one
    remainder -= one
  }

  return sorted.map((performer, index) => ({
    userId: performer.userId,
    employeeId: performer.userId,
    shareBps: performer.shareBps,
    amountMinor: amounts[index] * sign,
  }))
}

/**
 * One performer of a line, in the shape the screens show.
 *
 * The screens know the name of the person in two ways: the name they carry
 * themselves (the cart of the POS) or the name of the join of the answer of
 * the API (the receipt and the invoice).
 */
export interface DisplayPerformer {
  userId: string
  /** The share of the line that belongs to them, in basis points. */
  shareBps: number
  /** The name of the person, when the screen knows it. */
  fullName?: string | null
  /** The person of the answer of the API. */
  user?: { id?: string; fullName?: string | null } | null
}

/**
 * The name a screen shows for a performer.
 *
 * A performer whose name the screen does not know (a person who left the
 * branch) is shown with their id, so the line never shows an empty name.
 *
 * @param performer - The performer of the line
 */
export function performerDisplayName(performer: DisplayPerformer): string {
  return performer.fullName ?? performer.user?.fullName ?? performer.userId
}

/**
 * The performers of a line in the order the screens show them.
 *
 * The biggest share comes first, and two people with the same share are shown
 * by their name.
 *
 * This is the order of the screen only: the order the performers are stored
 * in, and the split of the amount of the line, are not touched.
 *
 * @param performers - The performers of the line
 */
export function sortPerformersForDisplay<T extends DisplayPerformer>(performers: readonly T[]): T[] {
  return [...performers].sort((left, right) => {
    if (right.shareBps !== left.shareBps) return right.shareBps - left.shareBps
    const byName = compareNames(performerDisplayName(left), performerDisplayName(right))
    if (byName !== 0) return byName
    return left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0
  })
}

/**
 * The order of two names.
 *
 * The names are compared without their case, so "amina" and "Amina" are the
 * same name for the order of the screen.
 */
function compareNames(left: string, right: string): number {
  const lowerLeft = left.toLocaleLowerCase()
  const lowerRight = right.toLocaleLowerCase()
  if (lowerLeft !== lowerRight) return lowerLeft < lowerRight ? -1 : 1
  if (left === right) return 0
  return left < right ? -1 : 1
}
