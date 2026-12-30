// The posting of the earnings of the automatic salon commission (station 4.5,
// sections 1.1 to 1.5 of docs/pospay/specs/salon-4-5-plan.md).
//
// The writer takes the transaction of the caller: the sale route owns the
// transaction, and a failure here rolls the invoice back with everything else.
// It never opens a connection of its own and it never commits.
//
// The order below is the order of sections 1.2 and 1.5, and it is never broken:
//
//   1. the shared tenant rule lock, before reading mutable pricing or calendar
//      input;
//   2. the sale, its branch, its activity, the catalog kinds and the roster;
//   3. a completed replay stops here: the same source posted again writes
//      nothing, and contradictory immutable facts are an integrity error;
//   4. one sample of the clock, in a statement of its own, after the locks;
//   5. the business date of the earning branch and the month of the pool
//      calendar, both derived from that instant by the database;
//   6. the basis of the invoice (step 2), the live rules of every performer
//      (posting-rules.ts) and the pins of the selected rows;
//   7. the periods, inserted one key at a time and locked in canonical order;
//   8. the pricing, by increasing sequence, and the entries.
//
// Eligibility follows section 1.1: a posted, non-return sale line with a
// positive quantity, in a salon activity, on a catalog item that is not a gift
// card, with at least one performer. The scope of the selected version decides
// the merchandise an employee earns on, a standalone service override survives
// the absence of an assignment, and an assigned line without an eligible
// version raises NO_PLAN before a single row is written.

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  activities,
  branches,
  employeeProfiles,
  items,
  saleItemPerformers,
  saleItems,
  sales,
  salonCommissionActivations,
  salonCommissionEntries,
  salonCommissionPeriods,
  tenants,
} from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  allocateLineShares,
  computeCommissionBasis,
  computeLineCommission,
  parseMoney,
  resolveCommissionPlan,
} from '@/lib/commissions/engine'
import type {
  BasisTaxFacts,
  ClientTaxEvidence,
  CommissionPlan,
  ResolvedCommissionPlan,
  ServiceCommissionRule,
} from '@/lib/commissions/engine'
import type { CommissionableLines } from '@/lib/commissions/engine/plan-wire'
import {
  acquireSalonRuleLock,
  pinSelectedRules,
  sampleOperationClock,
  selectLivePlanVersion,
  selectLiveServiceOverride,
} from '@/lib/commissions/posting-rules'
import type {
  SelectedPlanVersion,
  SelectedServiceOverride,
} from '@/lib/commissions/posting-rules'

/** One finalized line of the invoice, as the caller priced it. */
export interface SalonPostingLine {
  readonly lineId: string
  /** The persisted checkout ordinal; it breaks the ties of the allocation. */
  readonly ordinal: number
  /** G(i): the line total after the line discount, before the invoice discount. */
  readonly gross: string
  /** True when the line issues a gift card: it carries no invoice discount weight. */
  readonly giftCard?: boolean
  /** Alias accepted for callers that mirror the catalogue column name. */
  readonly isGiftCard?: boolean
  /** The sold quantity of the line, as decimal text at scale three. */
  readonly quantity: string
  readonly baseQuantity?: string | null
  readonly taxFacts: BasisTaxFacts
  readonly clientTax?: ClientTaxEvidence | null
}

/** What the caller hands over: the sale it just inserted and the priced facts of its lines. */
export interface SalonPostingRequest {
  readonly tenantId: string
  readonly saleId: string
  readonly currency: string
  /** D: the accepted stored invoice discount. */
  readonly invoiceDiscount: string
  /** The separately recorded redeemed loyalty value (E1); it changes no base. */
  readonly loyaltyRedeemed?: string
  /**
   * The instant of the operation, sampled by the caller after it took the
   * shared rule lock and before it inserted the invoice (section 1.2, items 2
   * and 3: one T for every earn row and for the creation instant of the sale).
   * When it is absent the writer samples the clock itself, after its own locks.
   */
  readonly operationInstant?: string
  /** The pricing allocation origin of the sale; defaults to retail. */
  readonly discountPolicy?: 'retail' | 'restaurant'
  readonly lines: readonly SalonPostingLine[]
}

/** Why a posting was refused. Every one of them aborts the transaction of the caller. */
export type SalonPostingErrorCode =
  | 'NO_PLAN'
  | 'NO_SALARY'
  | 'REQUEST_MISMATCH'
  | 'SALE_NOT_POSTABLE'
  | 'ACTIVATION_MISSING'
  | 'INVALID_ZONE'
  | 'INTEGRITY'

/**
 * A refusal of the posting writer.
 *
 * NO_PLAN carries the submitted line and the performer, so the route of step 5
 * can answer 409 with the identifiers of decision D.
 */
export class SalonPostingError extends Error {
  readonly code: SalonPostingErrorCode
  readonly details: { readonly lineId?: string; readonly userId?: string }

  constructor(
    code: SalonPostingErrorCode,
    message: string,
    details: { readonly lineId?: string; readonly userId?: string } = {},
  ) {
    super(message)
    this.name = 'SalonPostingError'
    this.code = code
    this.details = details
  }
}

/** One earn the writer appended (or found again on a replay). */
export interface SalonPostedEntry {
  readonly id: string
  readonly userId: string
  readonly lineId: string
  readonly seq: number
  readonly commissionMinor: bigint
}

/**
 * The answer of the writer.
 *
 * 'posted' is a fresh posting, including the posting of a sale that earns
 * nothing (an empty list); 'replayed' is the same source posted again, which
 * writes nothing.
 */
export type SalonPostingResult = {
  readonly kind: 'posted' | 'replayed'
  readonly entries: readonly SalonPostedEntry[]
}

/** One performer of a line, as the roster holds it. */
interface RosterPerformer {
  readonly userId: string
  readonly shareBps: number
}

/** One line of the sale, as the database holds it. */
interface SaleLine {
  readonly lineId: string
  readonly itemId: string | null
  readonly kind: 'product' | 'service' | null
  readonly isGiftCard: boolean
  readonly quantity: string
  readonly baseQuantity: string | null
  readonly total: string
  readonly performers: readonly RosterPerformer[]
}

function effectiveQuantity(line: { readonly quantity: string; readonly baseQuantity?: string | null }): string {
  return line.baseQuantity !== null && line.baseQuantity !== undefined ? line.baseQuantity : line.quantity
}

/** One earn that is about to be priced and appended. */
interface PendingEarn {
  readonly userId: string
  readonly lineId: string
  readonly itemId: string
  readonly ordinal: number
  readonly shareBps: number
  readonly netShare: bigint
  readonly quantity: string
  readonly preTaxLineNet: bigint
  readonly allocatedDiscount: bigint
  readonly grossMinor: bigint
  readonly baseMinor: bigint
  readonly rule: ServiceCommissionRule
  readonly ruleKind: 'FOLLOW_PLAN' | 'ZERO' | 'PCT' | 'FIXED'
  readonly version: SelectedPlanVersion | null
  readonly override: SelectedServiceOverride | null
  readonly scope: CommissionableLines | null
}

/** The balance of one period, as the writer advances it in memory. */
interface PeriodBalance {
  qualifying: bigint
  sessions: bigint
  lastSeq: number
  salaryBasis: bigint | null
  salaryProfileId: string | null
  salarySampledAt: string | null
}

const THOUSAND = BigInt(1000)
const NO_SALARY_MESSAGE =
  'The selected version prices its tiers on a salary multiple and no salary is available'

/** True when the tiers of a plan are priced on a multiple of the basic salary. */
function planUsesSalaryMultiple(plan: CommissionPlan): boolean {
  return (
    plan.tiers.enabled &&
    plan.tiers.steps.length > 0 &&
    plan.tiers.steps[0]?.from.kind === 'SALARY_MULTIPLE'
  )
}

/** The decimal text of an amount in thousandths, for the numeric(14,3) columns. */
function toDecimalText(minor: bigint): string {
  const negative = minor < BigInt(0)
  const absolute = negative ? -minor : minor
  const whole = absolute / THOUSAND
  const fraction = (absolute % THOUSAND).toString().padStart(3, '0')
  return (negative ? '-' : '') + whole.toString() + '.' + fraction
}

/** True when the scope of a version pays a commission on the kind of the item. */
function scopePays(scope: CommissionableLines, kind: 'product' | 'service'): boolean {
  if (scope === 'both') return true
  return scope === 'services' ? kind === 'service' : kind === 'product'
}

/** The id of a tax component as the writer keys it: text, or null on a legacy row. */
function componentId(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * The tax facts of a line as the writer hands them to the basis.
 *
 * Every component is keyed by the stable id of its row in tax_template_items:
 * two components may share a taxName and still be two different components. A
 * line whose facts carry one id twice is impossible in the database and is
 * refused here, before the basis reads it.
 */
function keyedTaxFacts(facts: BasisTaxFacts): BasisTaxFacts {
  if (facts.kind !== 'resolved') return facts

  const components = facts.components.map((component) => ({
    taxComponentId: componentId(component.taxComponentId),
    taxName: component.taxName,
    rate: component.rate,
    accountId: component.accountId,
    includedInPrice: component.includedInPrice,
  }))

  const ids = components
    .map((component) => component.taxComponentId)
    .filter((id): id is string => id !== null)
  if (new Set(ids).size !== ids.length) {
    throw new SalonPostingError(
      'REQUEST_MISMATCH',
      'Two tax components of a line carry the same component id',
    )
  }

  return { ...facts, components }
}

/** The tax evidence of a client as the writer hands it to the basis. */
function keyedClientTax(evidence: ClientTaxEvidence | null | undefined): ClientTaxEvidence | null {
  if (!evidence) return null
  const breakdown = evidence.breakdown
  if (!breakdown) return evidence
  return {
    ...evidence,
    breakdown: breakdown.map((component) => ({
      ...component,
      taxComponentId: componentId(component.taxComponentId),
    })),
  }
}

/** Prices the posting basis and checks the checkout's tax evidence. */
export function computeSalonPostingBasis(
  request: Omit<Parameters<typeof computeCommissionBasis>[0], 'lines'> & {
    readonly lines: readonly Omit<SalonPostingLine, 'itemId' | 'quantity'>[]
  },
) {
  return computeCommissionBasis({
    ...request,
    lines: request.lines.map((line) => ({
      lineId: line.lineId,
      ordinal: line.ordinal,
      gross: line.gross,
      giftCard: line.giftCard === true || line.isGiftCard === true,
      taxFacts: keyedTaxFacts(line.taxFacts),
      clientTax: keyedClientTax(line.clientTax),
    })),
  })
}

/** The key of a period inside the writer. */
function periodKey(userId: string, currency: string, tierMonth: string): string {
  return userId + '|' + currency + '|' + tierMonth
}

/**
 * Posts the earnings of one sale inside the transaction of the caller.
 *
 * @param tx The transaction of the caller, already scoped to the company
 * @param request The sale and the priced facts of its finalized lines
 * @returns What was appended, or what a replay found again
 * @throws {SalonPostingError} When the sale cannot be posted, when the request
 *   does not match the sale, when an assigned line has no eligible version, when
 *   the activation record or a zone is missing, or when the ledger contradicts
 *   the source
 */
export async function postSalonCommission(
  tx: TenantDb,
  request: SalonPostingRequest,
): Promise<SalonPostingResult> {
  const { tenantId, saleId } = request

  // 1. The rule lock comes before every mutable pricing or calendar input. A
  //    replay takes it too: the decision it protects is the one that wrote the
  //    rows the replay reads.
  await acquireSalonRuleLock(tx, tenantId, 'shared')

  // 2. The sale, its branch and its activity. A sale that is not a posted,
  //    non-return invoice is refused; a sale outside a salon activity earns
  //    nothing and is not an error.
  const [sale] = await tx
    .select({
      id: sales.id,
      branchId: sales.branchId,
      status: sales.status,
      isReturn: sales.isReturn,
    })
    .from(sales)
    .where(and(eq(sales.tenantId, tenantId), eq(sales.id, saleId)))
    .limit(1)

  if (sale === undefined) {
    throw new SalonPostingError('SALE_NOT_POSTABLE', 'The sale does not exist in this company')
  }
  if (sale.isReturn) {
    throw new SalonPostingError('SALE_NOT_POSTABLE', 'A return creates no earning')
  }
  // A posted invoice earns whatever its payment status is: a completed sale, a
  // partially paid one and a credit invoice nothing was paid on yet (section
  // 1.1: credit and partially paid invoices earn on posting, and a later
  // collection creates no earning event of its own). A voided invoice earns
  // nothing, and a held cart is not an invoice: it lives in held_sales.
  if (sale.status !== 'completed' && sale.status !== 'partial' && sale.status !== 'pending') {
    throw new SalonPostingError(
      'SALE_NOT_POSTABLE',
      'The sale is not posted: only a completed, a partially paid or a credit invoice earns',
    )
  }

  const [branch] = await tx
    .select({
      id: branches.id,
      timezone: branches.timezone,
      businessType: activities.businessType,
    })
    .from(branches)
    .innerJoin(
      activities,
      and(eq(activities.tenantId, branches.tenantId), eq(activities.id, branches.activityId)),
    )
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, sale.branchId)))
    .limit(1)

  if (branch === undefined) {
    throw new SalonPostingError(
      'SALE_NOT_POSTABLE',
      'The branch of the sale does not exist in this company',
    )
  }
  if (branch.businessType !== 'salon') {
    return { kind: 'posted', entries: [] }
  }

  // The activation record fixes the pool calendar; a company without one cannot
  // post an invoice (section 2.4, item 5).
  const [activation] = await tx
    .select({ poolZone: salonCommissionActivations.poolZone })
    .from(salonCommissionActivations)
    .where(eq(salonCommissionActivations.tenantId, tenantId))
    .limit(1)

  if (activation === undefined) {
    throw new SalonPostingError(
      'ACTIVATION_MISSING',
      'The company has no salon commission activation record and cannot post an invoice',
    )
  }

  const [company] = await tx
    .select({ timezone: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1)

  if (company === undefined) {
    throw new SalonPostingError('SALE_NOT_POSTABLE', 'The company does not exist')
  }

  const postingZone =
    branch.timezone !== null && branch.timezone !== '' ? branch.timezone : company.timezone
  const poolZone = activation.poolZone

  const saleLines = await readSaleLines(tx, tenantId, saleId)

  // The request has to name exactly the finalized lines of the sale, with the
  // facts the database holds: a mismatch aborts before anything is read further.
  verifyRequest(request, saleLines)

  const saleLineById = new Map(saleLines.map((line) => [line.lineId, line]))

  // The basis is pure arithmetic over every finalized line of the invoice, the
  // excluded and the unassigned merchandise included (section 1.4). The
  // catalogue rows of the sale decide which lines are gift cards, so neither
  // gross nor net discount weights can include a gift line, while every line
  // (gift cards included) still has its tax evidence verified.
  const basis = computeSalonPostingBasis({
    currency: request.currency,
    invoiceDiscount: request.invoiceDiscount,
    loyaltyRedeemed: request.loyaltyRedeemed ?? '0',
    discountPolicy: request.discountPolicy ?? 'retail',
    lines: request.lines.map((line) => ({
      lineId: line.lineId,
      ordinal: line.ordinal,
      gross: line.gross,
      giftCard: saleLineById.get(line.lineId)?.isGiftCard === true,
      taxFacts: line.taxFacts,
      clientTax: line.clientTax,
    })),
  })

  const basisByLine = new Map(basis.lines.map((line) => [line.lineId, line]))
  const requestByLine = new Map(request.lines.map((line) => [line.lineId, line]))

  // 3. A completed replay stops here.
  const existing = await tx
    .select({
      id: salonCommissionEntries.id,
      userId: salonCommissionEntries.userId,
      currency: salonCommissionEntries.currency,
      sourceLineId: salonCommissionEntries.sourceLineId,
      lineOrdinal: salonCommissionEntries.lineOrdinal,
      shareBps: salonCommissionEntries.shareBps,
      quantityDelta: salonCommissionEntries.quantityDelta,
      baseDelta: salonCommissionEntries.baseDelta,
      commissionAmount: salonCommissionEntries.commissionAmount,
      seq: salonCommissionEntries.seq,
    })
    .from(salonCommissionEntries)
    .where(
      and(
        eq(salonCommissionEntries.tenantId, tenantId),
        eq(salonCommissionEntries.sourceSaleId, saleId),
        eq(salonCommissionEntries.kind, 'earn'),
      ),
    )
    .orderBy(salonCommissionEntries.userId, salonCommissionEntries.seq)

  if (existing.length > 0) {
    for (const row of existing) {
      const line = saleLineById.get(row.sourceLineId)
      const given = requestByLine.get(row.sourceLineId)
      const basisLine = basisByLine.get(row.sourceLineId)
      if (line === undefined || given === undefined || basisLine === undefined) {
        throw new SalonPostingError(
          'INTEGRITY',
          'An earning of this sale names a line the sale does not carry',
        )
      }
      const performer = line.performers.find((entry) => entry.userId === row.userId)
      if (performer === undefined || performer.shareBps !== row.shareBps) {
        throw new SalonPostingError(
          'INTEGRITY',
          'An earning of this sale contradicts the roster of its line',
        )
      }
      if (row.currency !== request.currency || row.lineOrdinal !== given.ordinal) {
        throw new SalonPostingError(
          'INTEGRITY',
          'An earning of this sale contradicts the currency or the ordinal of its line',
        )
      }
      if (parseMoney(row.quantityDelta) !== parseMoney(effectiveQuantity(line))) {
        throw new SalonPostingError(
          'INTEGRITY',
          'An earning of this sale contradicts the quantity of its line',
        )
      }
      const shares = allocateLineShares(
        basisLine.baseMinor,
        line.performers.map((entry) => ({
          employeeId: entry.userId,
          shareBps: BigInt(entry.shareBps),
        })),
      )
      if ((shares.get(row.userId) ?? BigInt(0)) !== parseMoney(row.baseDelta)) {
        throw new SalonPostingError(
          'INTEGRITY',
          'An earning of this sale contradicts the base of its line',
        )
      }
    }

    return {
      kind: 'replayed',
      entries: existing.map((row) => ({
        id: row.id,
        userId: row.userId,
        lineId: row.sourceLineId,
        seq: row.seq,
        commissionMinor: parseMoney(row.commissionAmount),
      })),
    }
  }

  // 4. One sample of the clock, in a statement of its own, after the locks. The
  //    caller that already holds the shared rule lock and already inserted the
  //    invoice hands over the instant it sampled there: the sale and its
  //    earnings carry the same T.
  const instant = request.operationInstant ?? (await sampleOperationClock(tx))

  // 5. The two calendars, derived from that instant by the database.
  const dates = await deriveDates(tx, instant, postingZone, poolZone)

  // 6. The live rules of every performer of every line that could earn.
  const versions = new Map<string, SelectedPlanVersion | null>()
  const overrides = new Map<string, SelectedServiceOverride | null>()
  const pending: PendingEarn[] = []

  for (const line of basis.lines) {
    const saleLine = saleLineById.get(line.lineId)
    if (saleLine === undefined) continue
    if (saleLine.itemId === null || saleLine.kind === null) continue
    if (saleLine.isGiftCard) continue
    const quantity = effectiveQuantity(saleLine)
    if (parseMoney(saleLine.quantity) <= BigInt(0) || parseMoney(quantity) <= BigInt(0)) continue
    if (saleLine.performers.length === 0) continue

    const shares = allocateLineShares(
      line.baseMinor,
      saleLine.performers.map((entry) => ({
        employeeId: entry.userId,
        shareBps: BigInt(entry.shareBps),
      })),
    )

    for (const performer of saleLine.performers) {
      const version = await selectVersion(
        tx,
        versions,
        tenantId,
        performer.userId,
        dates.businessDate,
      )
      // The override of station 4.4 prices a SERVICE. An item whose kind
      // turned from service into product after the override was written must
      // not earn through it (section 1.1, item 3): an override is never
      // selectable for a product line, whatever the scope of the plan of the
      // employee, so a product line always follows the plan.
      const override =
        saleLine.kind === 'service'
          ? await selectOverride(
              tx,
              overrides,
              tenantId,
              performer.userId,
              saleLine.itemId,
              dates.businessDate,
            )
          : null

      // The scope of the selected version decides the merchandise. A pricing
      // override cannot widen it (section 1.1, item 2).
      if (version !== null && !scopePays(version.scope, saleLine.kind)) continue

      // The standalone override survives the absence of an assignment.
      const standalone =
        saleLine.kind === 'service' && override !== null && override.rule.kind !== 'FOLLOW_PLAN'
      if (version === null && !standalone) {
        throw new SalonPostingError(
          'NO_PLAN',
          'An assigned line has no eligible commission version and no standalone service price',
          { lineId: line.lineId, userId: performer.userId },
        )
      }

      const rule: ServiceCommissionRule = override !== null ? override.rule : { kind: 'FOLLOW_PLAN' }

      pending.push({
        userId: performer.userId,
        lineId: line.lineId,
        itemId: saleLine.itemId,
        ordinal: line.ordinal,
        shareBps: performer.shareBps,
        netShare: shares.get(performer.userId) ?? BigInt(0),
        quantity,
        preTaxLineNet: line.netMinor,
        allocatedDiscount: line.allocatedNetDiscountMinor,
        grossMinor: line.grossMinor,
        baseMinor: line.baseMinor,
        rule,
        ruleKind: rule.kind,
        version,
        override,
        scope: version === null ? null : version.scope,
      })
    }
  }

  if (pending.length === 0) {
    return { kind: 'posted', entries: [] }
  }

  // The pins come before the first period lock (section 1.2, item 5).
  await pinSelectedRules(tx, {
    tenantId,
    versionIds: pending
      .map((earn) => earn.version?.id)
      .filter((id): id is string => id !== undefined),
    overrideIds: pending
      .map((earn) => earn.override?.id)
      .filter((id): id is string => id !== undefined),
  })

  // 7. The periods, one key at a time, in canonical (tenant, user, currency,
  //    month) order, then locked in the same order and reread.
  const keys = Array.from(
    new Set(
      pending.map((earn) =>
        periodKey(earn.userId, request.currency, dates.tierMonth),
      ),
    ),
  ).sort()

  for (const key of keys) {
    const [userId, currency, tierMonth] = key.split('|')
    await tx
      .insert(salonCommissionPeriods)
      .values({ tenantId, userId: userId ?? '', currency: currency ?? '', tierMonth: tierMonth ?? '' })
      .onConflictDoNothing()
  }

  const balances = new Map<string, PeriodBalance>()
  for (const key of keys) {
    const [userId, currency, tierMonth] = key.split('|')
    const [row] = await tx
      .select({
        qualifyingAmount: salonCommissionPeriods.qualifyingAmount,
        sessions: salonCommissionPeriods.sessions,
        lastSeq: salonCommissionPeriods.lastSeq,
        salaryBasis: salonCommissionPeriods.salaryBasis,
        salaryProfileId: salonCommissionPeriods.salaryProfileId,
        salarySampledAt: sql<string | null>`${salonCommissionPeriods.salarySampledAt}::text`,
      })
      .from(salonCommissionPeriods)
      .where(
        and(
          eq(salonCommissionPeriods.tenantId, tenantId),
          eq(salonCommissionPeriods.userId, userId ?? ''),
          eq(salonCommissionPeriods.currency, currency ?? ''),
          eq(salonCommissionPeriods.tierMonth, tierMonth ?? ''),
        ),
      )
      .for('no key update')

    if (row === undefined) {
      throw new SalonPostingError(
        'INTEGRITY',
        'The period of an earning could not be established',
      )
    }

    const salaryTriplet = [
      row.salaryBasis,
      row.salaryProfileId,
      row.salarySampledAt,
    ].filter((value) => value !== null && value !== undefined).length
    if (salaryTriplet === 1 || salaryTriplet === 2) {
      throw new SalonPostingError(
        'INTEGRITY',
        'The salary basis triplet of a commission period is incomplete',
      )
    }

    let salaryBasis: bigint | null = null
    if (salaryTriplet === 3) {
      try {
        salaryBasis = parseMoney(row.salaryBasis ?? '')
      } catch {
        throw new SalonPostingError(
          'INTEGRITY',
          'The salary basis of a commission period is not a valid amount',
        )
      }
      if (salaryBasis < BigInt(0)) {
        throw new SalonPostingError(
          'INTEGRITY',
          'The salary basis of a commission period is not a valid amount',
        )
      }
    }

    balances.set(key, {
      qualifying: parseMoney(row.qualifyingAmount),
      sessions: BigInt(row.sessions),
      lastSeq: row.lastSeq,
      salaryBasis,
      salaryProfileId: salaryBasis === null ? null : row.salaryProfileId,
      salarySampledAt: salaryBasis === null ? null : row.salarySampledAt,
    })
  }

  // 7.5. The salary basis of every period whose selected version prices its
  //      tiers on a multiple of the salary. A period that already carries its
  //      basis reuses it without reading or locking the salary rows again; a
  //      period without one freezes the single salary row of its employee once,
  //      after the period is locked and before the pricing reads the bound.
  const salaryFirstEarn = new Map<string, { readonly lineId: string; readonly userId: string }>()
  for (const earn of pending) {
    if (
      earn.rule.kind !== 'FOLLOW_PLAN' ||
      earn.version === null ||
      !planUsesSalaryMultiple(earn.version.engineVersion as CommissionPlan)
    ) {
      continue
    }
    const key = periodKey(earn.userId, request.currency, dates.tierMonth)
    if (!salaryFirstEarn.has(key)) {
      salaryFirstEarn.set(key, { lineId: earn.lineId, userId: earn.userId })
    }
  }

  const salaryKeys = Array.from(salaryFirstEarn.keys()).sort()
  const usersToSampleSet = new Set<string>()
  for (const key of salaryKeys) {
    const balance = balances.get(key)
    const firstEarn = salaryFirstEarn.get(key)
    if (balance !== undefined && balance.salaryBasis === null && firstEarn !== undefined) {
      usersToSampleSet.add(firstEarn.userId)
    }
  }
  const usersToSample = Array.from(usersToSampleSet).sort()

  if (usersToSample.length > 0) {
    const profileRows = await tx
      .select({
        id: employeeProfiles.id,
        userId: employeeProfiles.userId,
        baseSalary: employeeProfiles.baseSalary,
        salaryFrequency: employeeProfiles.salaryFrequency,
      })
      .from(employeeProfiles)
      .where(
        and(
          eq(employeeProfiles.tenantId, tenantId),
          inArray(employeeProfiles.userId, usersToSample),
        ),
      )
      .orderBy(asc(employeeProfiles.id))
      .for('share')

    const profilesByUser = new Map<string, (typeof profileRows)[number][]>()
    for (const profile of profileRows) {
      const existing = profilesByUser.get(profile.userId)
      if (existing === undefined) {
        profilesByUser.set(profile.userId, [profile])
      } else {
        existing.push(profile)
      }
    }

    // The instant of the freeze is sampled after the salary rows are locked.
    const sampledAt = await sampleOperationClock(tx)

    for (const key of salaryKeys) {
      const balance = balances.get(key)
      const firstEarn = salaryFirstEarn.get(key)
      if (balance === undefined || firstEarn === undefined) {
        throw new SalonPostingError(
          'INTEGRITY',
          'The salary basis of a commission period is missing',
        )
      }
      if (balance.salaryBasis !== null) continue

      const [userId = '', currency = '', tierMonth = ''] = key.split('|')
      const rows = profilesByUser.get(userId) ?? []
      const profile = rows.length === 1 ? rows[0] : undefined
      if (profile === undefined || profile.salaryFrequency !== 'monthly') {
        throw new SalonPostingError('NO_SALARY', NO_SALARY_MESSAGE, {
          lineId: firstEarn.lineId,
          userId,
        })
      }

      let basisMinor: bigint
      try {
        basisMinor = parseMoney(profile.baseSalary)
      } catch {
        throw new SalonPostingError('NO_SALARY', NO_SALARY_MESSAGE, {
          lineId: firstEarn.lineId,
          userId,
        })
      }
      if (basisMinor < BigInt(0)) {
        throw new SalonPostingError('NO_SALARY', NO_SALARY_MESSAGE, {
          lineId: firstEarn.lineId,
          userId,
        })
      }

      const frozen = await tx
        .update(salonCommissionPeriods)
        .set({
          salaryBasis: toDecimalText(basisMinor),
          salaryProfileId: profile.id,
          salarySampledAt: sql`${sampledAt}::timestamptz`,
        })
        .where(
          and(
            eq(salonCommissionPeriods.tenantId, tenantId),
            eq(salonCommissionPeriods.userId, userId),
            eq(salonCommissionPeriods.currency, currency),
            eq(salonCommissionPeriods.tierMonth, tierMonth),
            isNull(salonCommissionPeriods.salaryBasis),
          ),
        )
        .returning({ userId: salonCommissionPeriods.userId })

      if (frozen.length !== 1) {
        throw new SalonPostingError(
          'INTEGRITY',
          'The salary basis of a commission period could not be frozen',
        )
      }

      balance.salaryBasis = basisMinor
      balance.salaryProfileId = profile.id
      balance.salarySampledAt = sampledAt
    }
  }

  // 8. The pricing, by increasing sequence inside a period. Inside one invoice
  //    every timestamp is identical, so the lines of an employee are ordered by
  //    their persisted identity.
  const ordered = [...pending].sort((left, right) => {
    const leftKey = periodKey(left.userId, request.currency, dates.tierMonth)
    const rightKey = periodKey(right.userId, request.currency, dates.tierMonth)
    if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1
    return left.lineId < right.lineId ? -1 : left.lineId > right.lineId ? 1 : 0
  })

  const entries: SalonPostedEntry[] = []
  const resolvedPlans = new Map<string, ResolvedCommissionPlan>()

  for (const earn of ordered) {
    const key = periodKey(earn.userId, request.currency, dates.tierMonth)
    const balance = balances.get(key)
    if (balance === undefined) {
      throw new SalonPostingError('INTEGRITY', 'The period of an earning is missing')
    }

    let plan: ResolvedCommissionPlan | null = null
    if (earn.rule.kind === 'FOLLOW_PLAN') {
      if (earn.version === null) {
        throw new SalonPostingError(
          'NO_PLAN',
          'An assigned line has no eligible commission version',
          { lineId: earn.lineId, userId: earn.userId },
        )
      }
      const cacheKey = earn.version.id + '|' + key
      const cached = resolvedPlans.get(cacheKey)
      if (cached !== undefined) {
        plan = cached
      } else {
        const resolved = resolveCommissionPlan(
          earn.version.engineVersion as CommissionPlan,
          balance.salaryBasis,
        )
        if (!resolved.ok) {
          throw new SalonPostingError('NO_SALARY', NO_SALARY_MESSAGE, {
            lineId: earn.lineId,
            userId: earn.userId,
          })
        }
        resolvedPlans.set(cacheKey, resolved.plan)
        plan = resolved.plan
      }
    }

    const accumulator =
      plan !== null && plan.tiers.enabled ? plan.tiers.accumulator : 'AMOUNT'
    const before = accumulator === 'SESSIONS' ? balance.sessions : balance.qualifying
    const startingQualifying = balance.qualifying
    const startingSessions = balance.sessions

    const priced = computeLineCommission(
      { netShare: earn.netShare, shareBps: BigInt(earn.shareBps), counts: true },
      earn.rule,
      plan,
      before,
      before,
    )
    if (!priced.ok) {
      throw new SalonPostingError(
        'NO_PLAN',
        'An assigned line has no eligible commission version',
        { lineId: earn.lineId, userId: earn.userId },
      )
    }

    const seq = balance.lastSeq + 1

    const [inserted] = await tx
      .insert(salonCommissionEntries)
      .values({
        tenantId,
        kind: 'earn',
        userId: earn.userId,
        currency: request.currency,
        sourceTierMonth: dates.tierMonth,
        progressMonth: dates.tierMonth,
        statementMonth: dates.statementMonth,
        seq,
        eventSaleId: saleId,
        eventLineId: earn.lineId,
        branchId: sale.branchId,
        sourceSaleId: saleId,
        sourceLineId: earn.lineId,
        earningBranchId: sale.branchId,
        itemId: earn.itemId,
        parentId: null,
        postedAt: sql`${instant}::timestamptz`,
        postingZone,
        poolZone,
        businessDate: dates.businessDate,
        lineOrdinal: earn.ordinal,
        shareBps: earn.shareBps,
        quantityDelta: earn.quantity,
        baseDelta: toDecimalText(earn.netShare),
        sessionDelta: 1,
        commissionAmount: toDecimalText(priced.amount),
        ruleKind: earn.ruleKind,
        versionId: earn.version === null ? null : earn.version.id,
        overrideId: earn.override === null ? null : earn.override.id,
        preTaxLineNet: toDecimalText(earn.preTaxLineNet),
        allocatedDiscount: toDecimalText(earn.allocatedDiscount),
        pricingSnapshot: {
          algorithm: 'salon-4-5/1',
          currency: request.currency,
          instant,
          invoiceDiscountMinor: basis.invoiceDiscountMinor.toString(),
          loyaltyRedeemedMinor: basis.loyaltyRedeemedMinor.toString(),
          dnetMinor: basis.dnetMinor.toString(),
          grossMinor: earn.grossMinor.toString(),
          preTaxLineNetMinor: earn.preTaxLineNet.toString(),
          allocatedDiscountMinor: earn.allocatedDiscount.toString(),
          lineBaseMinor: earn.baseMinor.toString(),
          netShareMinor: earn.netShare.toString(),
          shareBps: earn.shareBps,
          scope: earn.scope,
          ruleKind: earn.ruleKind,
          versionId: earn.version === null ? null : earn.version.id,
          overrideId: earn.override === null ? null : earn.override.id,
          startingQualifyingMinor: startingQualifying.toString(),
          startingSessions: startingSessions.toString(),
          seq,
          ...(earn.rule.kind === 'FOLLOW_PLAN' &&
          earn.version !== null &&
          planUsesSalaryMultiple(earn.version.engineVersion as CommissionPlan)
            ? {
                salaryBasisPool: {
                  userId: earn.userId,
                  currency: request.currency,
                  tierMonth: dates.tierMonth,
                },
              }
            : {}),
        },
      })
      .returning({ id: salonCommissionEntries.id })

    if (inserted === undefined) {
      throw new SalonPostingError('INTEGRITY', 'An earning could not be appended')
    }

    balance.qualifying += earn.netShare
    balance.sessions += BigInt(1)
    balance.lastSeq = seq

    await tx
      .update(salonCommissionPeriods)
      .set({
        qualifyingAmount: toDecimalText(balance.qualifying),
        sessions: Number(balance.sessions),
        lastSeq: seq,
      })
      .where(
        and(
          eq(salonCommissionPeriods.tenantId, tenantId),
          eq(salonCommissionPeriods.userId, earn.userId),
          eq(salonCommissionPeriods.currency, request.currency),
          eq(salonCommissionPeriods.tierMonth, dates.tierMonth),
        ),
      )

    entries.push({
      id: inserted.id,
      userId: earn.userId,
      lineId: earn.lineId,
      seq,
      commissionMinor: priced.amount,
    })
  }

  return { kind: 'posted', entries }
}

/** The lines of the sale with their catalog kind and their roster. */
async function readSaleLines(
  tx: TenantDb,
  tenantId: string,
  saleId: string,
): Promise<readonly SaleLine[]> {
  const lineRows = await tx
    .select({
      id: saleItems.id,
      itemId: saleItems.itemId,
      quantity: saleItems.quantity,
      baseQuantity: saleItems.baseQuantity,
      total: saleItems.total,
    })
    .from(saleItems)
    .where(and(eq(saleItems.tenantId, tenantId), eq(saleItems.saleId, saleId)))
    .orderBy(saleItems.id)

  if (lineRows.length === 0) return []

  const itemIds = Array.from(
    new Set(
      lineRows
        .map((line) => line.itemId)
        .filter((id): id is string => id !== null),
    ),
  )

  const itemRows =
    itemIds.length > 0
      ? await tx
          .select({ id: items.id, kind: items.kind, isGiftCard: items.isGiftCard })
          .from(items)
          .where(and(eq(items.tenantId, tenantId), inArray(items.id, itemIds)))
      : []
  const itemById = new Map(itemRows.map((item) => [item.id, item]))

  const lineIds = lineRows.map((line) => line.id)
  const performerRows = await tx
    .select({
      saleItemId: saleItemPerformers.saleItemId,
      userId: saleItemPerformers.userId,
      shareBps: saleItemPerformers.shareBps,
    })
    .from(saleItemPerformers)
    .where(
      and(
        eq(saleItemPerformers.tenantId, tenantId),
        inArray(saleItemPerformers.saleItemId, lineIds),
      ),
    )
    .orderBy(saleItemPerformers.saleItemId, saleItemPerformers.userId)

  return lineRows.map((line) => {
    const item = line.itemId === null ? undefined : itemById.get(line.itemId)
    return {
      lineId: line.id,
      itemId: line.itemId,
      kind: item === undefined ? null : item.kind,
      isGiftCard: item !== undefined && item.isGiftCard,
      quantity: line.quantity,
      baseQuantity: line.baseQuantity,
      total: line.total,
      performers: performerRows
        .filter((performer) => performer.saleItemId === line.id)
        .map((performer) => ({ userId: performer.userId, shareBps: performer.shareBps })),
    }
  })
}

/**
 * Checks the request against the finalized lines of the sale.
 *
 * The writer refuses to post a request that does not name exactly the lines the
 * database holds, with the same gross and the same quantity: the priced inputs
 * of the caller and the persisted facts have to agree before anything is read
 * further.
 */
function verifyRequest(request: SalonPostingRequest, saleLines: readonly SaleLine[]): void {
  const given = new Map<string, SalonPostingLine>()
  for (const line of request.lines) {
    if (given.has(line.lineId)) {
      throw new SalonPostingError('REQUEST_MISMATCH', 'A line appears twice in the request')
    }
    given.set(line.lineId, line)
  }

  if (given.size !== saleLines.length) {
    throw new SalonPostingError(
      'REQUEST_MISMATCH',
      'The request does not carry exactly the finalized lines of the sale',
    )
  }

  for (const line of saleLines) {
    const requestLine = given.get(line.lineId)
    if (requestLine === undefined) {
      throw new SalonPostingError(
        'REQUEST_MISMATCH',
        'A finalized line of the sale is missing from the request',
      )
    }
    let matches: boolean
    try {
      const gross = parseMoney(requestLine.gross)
      const quantity = parseMoney(requestLine.quantity)
      const storedTotal = parseMoney(line.total)
      const storedQuantity = parseMoney(line.quantity)
      const matchesQuantity = quantity === storedQuantity || (
        line.baseQuantity !== null && requestLine.baseQuantity === undefined &&
        quantity === parseMoney(line.baseQuantity)
      )
      const matchesBaseQuantity = requestLine.baseQuantity == null ||
        parseMoney(requestLine.baseQuantity) === parseMoney(effectiveQuantity(line))
      matches = gross === storedTotal && matchesQuantity && matchesBaseQuantity
    } catch {
      throw new SalonPostingError(
        'REQUEST_MISMATCH',
        'A line of the request carries an amount or a quantity that is not a decimal at scale three',
      )
    }
    if (!matches) {
      throw new SalonPostingError(
        'REQUEST_MISMATCH',
        'A line of the request contradicts the total or the quantity of the sale',
      )
    }
  }
}

/** The business date of the earning branch, the pool month and the statement month. */
async function deriveDates(
  tx: TenantDb,
  instant: string,
  postingZone: string,
  poolZone: string,
): Promise<{ businessDate: string; tierMonth: string; statementMonth: string }> {
  try {
    const result = await tx.execute(sql`
      SELECT ((${instant}::timestamptz) AT TIME ZONE (${postingZone}::text))::date::text AS business_date,
             date_trunc('month', (${instant}::timestamptz) AT TIME ZONE (${poolZone}::text))::date::text AS tier_month,
             date_trunc('month', ((${instant}::timestamptz) AT TIME ZONE (${postingZone}::text))::date::timestamp)::date::text AS statement_month
    `)
    const row = result.rows[0] as {
      business_date: string
      tier_month: string
      statement_month: string
    }
    return {
      businessDate: row.business_date,
      tierMonth: row.tier_month,
      statementMonth: row.statement_month,
    }
  } catch (error) {
    throw new SalonPostingError(
      'INVALID_ZONE',
      'The zone of the earning branch or the pool zone of the activation record is not a time zone: ' +
        (error instanceof Error ? error.message : String(error)),
    )
  }
}

/** The live version of an employee, read once per employee. */
async function selectVersion(
  tx: TenantDb,
  cache: Map<string, SelectedPlanVersion | null>,
  tenantId: string,
  userId: string,
  businessDate: string,
): Promise<SelectedPlanVersion | null> {
  const cached = cache.get(userId)
  if (cached !== undefined) return cached
  const selected = await selectLivePlanVersion(tx, { tenantId, userId, businessDate })
  cache.set(userId, selected)
  return selected
}

/** The live override of a service for an employee, read once per pair. */
async function selectOverride(
  tx: TenantDb,
  cache: Map<string, SelectedServiceOverride | null>,
  tenantId: string,
  userId: string,
  serviceId: string,
  businessDate: string,
): Promise<SelectedServiceOverride | null> {
  const key = userId + '|' + serviceId
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const selected = await selectLiveServiceOverride(tx, { tenantId, userId, serviceId, businessDate })
  cache.set(key, selected)
  return selected
}
