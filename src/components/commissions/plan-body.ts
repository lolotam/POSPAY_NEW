/**
 * The body of a commission plan, in the shape the screens edit it (station 4.4).
 *
 * The API stores the body in the shape the engine validates: the percentages
 * are basis points and the amounts are decimal texts of three decimals. The
 * person who writes the rules never sees a basis point: the builder reads a
 * percentage and writes the basis points of the API.
 *
 * The four rule types of the model (spec 4.4):
 * - PER_ITEM_PCT: a percentage of every line the person served (the base part).
 * - REVENUE_PCT: a percentage of the revenue of the period (the tiers part, in
 *   the whole mode, with one band at zero).
 * - FIXED: a fixed amount for every line (the base part).
 * - TIERED: the bands of the period, marginal (the tiers part).
 *
 * The packages of stage P4 stay disabled. The salary multiplier of Q3 is
 * offered on the amount accumulator of a tiered rule only, with at most two
 * decimals and a positive value; the API validates the same bounds.
 */

export type CommissionRuleKind = 'PER_ITEM_PCT' | 'REVENUE_PCT' | 'FIXED' | 'TIERED'
export type TierAccumulator = 'AMOUNT' | 'SESSIONS'
export type TierThresholdKind = 'AMOUNT' | 'SALARY_MULTIPLE'
export type BandCalcKind = 'PCT' | 'FIXED'

export interface WireCalc {
  kind: 'PCT' | 'FIXED'
  bps?: number
  amount?: string
}

export interface WireComponent {
  enabled: boolean
  calc?: WireCalc
}

export interface WireThreshold {
  kind: 'AMOUNT' | 'SESSIONS' | 'SALARY_MULTIPLE'
  value: string | number
}

export interface WireStep {
  from: WireThreshold
  calc: WireCalc
}

export interface WireTiers {
  enabled: boolean
  mode?: 'MARGINAL' | 'WHOLE'
  accumulator?: 'AMOUNT' | 'SESSIONS'
  steps?: WireStep[]
}

/** The lines a plan pays a commission on (station 4.5, decision A). */
export type CommissionableLines = 'services' | 'products' | 'both'

const COMMISSIONABLE_LINES: readonly CommissionableLines[] = ['services', 'products', 'both']

/**
 * The scope of a stored body.
 *
 * A body of 4.4 carries no scope at all and means services. A value that is
 * not one of the three scopes is read as services as well: the API refuses
 * such a body, so the editor never has to show one.
 *
 * @param value The scope the stored body carries, when it carries one
 * @returns The scope of the editor
 */
function linesOf(value: unknown): CommissionableLines {
  return COMMISSIONABLE_LINES.includes(value as CommissionableLines)
    ? (value as CommissionableLines)
    : 'services'
}

export interface WirePlanBody {
  base: WireComponent
  tiers: WireTiers
  package_sale: WireComponent
  /** The lines the plan pays a commission on; a body of 4.4 carries none and means services. */
  commissionableLines?: CommissionableLines
}

/** One band of the draft, as the person typed it. */
export interface BandDraft {
  /** The bound of the band. */
  from: string
  /** The kind of the rate of the band. */
  calcKind: BandCalcKind
  /** The rate of the band, as the person typed it. */
  value: string
}

/**
 * A base rule kept as it was.
 *
 * The kind of the rule the base belongs to travels with it: a base rule never
 * survives a change of the kind of the rule, so the base of a percentage is
 * not added to the tiered rule the person asked for.
 */
export interface KeptBase {
  /** The kind of the rule the base rule belongs to. */
  kind: CommissionRuleKind
  /** The base rule as it was stored. */
  component: WireComponent
}

/** The whole plan, as the person typed it. */
export interface PlanBodyDraft {
  kind: CommissionRuleKind
  /** The percentage of the base rule. */
  percent: string
  /** The fixed amount of the base rule. */
  amount: string
  /** The measure the bands are counted by. */
  accumulator: TierAccumulator
  /** The basis of the band bounds of an amount tiered rule; absent means amount. */
  thresholdKind?: TierThresholdKind
  /** The bands of a tiered rule. */
  bands: BandDraft[]
  /** The lines the plan pays a commission on. */
  commissionableLines: CommissionableLines
  /**
   * A base rule kept as it was, for a stored body that carries a base rule and
   * bands together: the builder keeps it, so an edit never drops it.
   */
  keptBase?: KeptBase
}

const PERCENT_SHAPE = /^\d+(\.\d+)?$/
const AMOUNT_SHAPE = /^\d+(\.\d+)?$/
const SESSIONS_SHAPE = /^\d+$/
const MULTIPLIER_SHAPE = /^\d{1,9}(\.\d{1,2})?$/

/**
 * The basis points of a percentage.
 *
 * The person writes a percentage with at most two decimals, so the basis
 * points are always a whole number and the conversion never rounds a value the
 * person did not write. A percentage with more decimals is not a percentage of
 * this editor, so it is refused instead of rounded.
 *
 * @param percent The percentage as the person typed it
 * @returns The basis points, or null when the text is not a percentage
 */
export function percentToBps(percent: string): number | null {
  const text = percent.trim()
  if (!PERCENT_SHAPE.test(text)) return null
  const fraction = text.split('.')[1] ?? ''
  if (fraction.length > 2) return null
  const value = Number(text)
  if (!Number.isFinite(value) || value > 100) return null
  return Math.round(value * 100)
}

/**
 * The percentage of a number of basis points, without a trailing zero.
 *
 * @param bps The basis points of the API
 * @returns The percentage the person reads
 */
export function bpsToPercent(bps: number): string {
  return (bps / 100)
    .toFixed(2)
    .replace(/\.?0+$/, '')
}

/**
 * A money amount as the API reads it: a decimal text of three decimals, the
 * scale of the money columns of the engine.
 *
 * @param value The amount as the person typed it
 * @returns The text of the API, or null when the text is not an amount
 */
export function amountText(value: string): string | null {
  const text = value.trim()
  if (!AMOUNT_SHAPE.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  if (whole.length > 11 || fraction.length > 3) return null
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(3, '0')}`
}

/**
 * A number of sessions as the API reads it.
 *
 * @param value The count as the person typed it
 * @returns The count, or null when the text is not a whole number
 */
export function sessionsText(value: string): number | null {
  const text = value.trim()
  if (!SESSIONS_SHAPE.test(text)) return null
  const count = Number(text)
  return Number.isSafeInteger(count) ? count : null
}

/**
 * A money amount in exact thousandths, for comparing band bounds without a
 * floating point number.
 *
 * @param value The amount as the person typed it
 * @returns The amount in thousandths, or null when the text is not an amount
 */
export function amountThousandths(value: string): bigint | null {
  const text = value.trim()
  if (!AMOUNT_SHAPE.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  if (whole.length > 11 || fraction.length > 3) return null
  return BigInt(whole) * BigInt(1000) + BigInt(fraction.padEnd(3, '0'))
}

/**
 * A salary multiple in exact hundredths, read without rounding.
 *
 * @param value The multiple as the person typed it
 * @returns The hundredths of the multiple, or null when the shape is not one
 */
export function multiplierHundredths(value: string): bigint | null {
  const text = value.trim()
  if (!MULTIPLIER_SHAPE.test(text)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'))
}

/**
 * A salary multiple as the API reads it: a positively bounded decimal text
 * with at most two decimals.
 *
 * @param value The multiple as the person typed it
 * @returns The canonical text with two decimals, or null when it is invalid
 */
export function multiplierText(value: string): string | null {
  const text = value.trim()
  const hundredths = multiplierHundredths(text)
  if (hundredths === null || hundredths <= BigInt(0)) return null
  const [whole = '0', fraction = ''] = text.split('.')
  return `${whole.replace(/^0+(?=\d)/, '')}.${fraction.padEnd(2, '0')}`
}

/**
 * A draft of a rule of a percentage, the rule the screens start from.
 *
 * The percentage starts empty: a plan that pays nothing is not a plan, so the
 * rule asks for its rate instead of carrying a silent zero.
 */
export function emptyDraft(): PlanBodyDraft {
  return {
    kind: 'PER_ITEM_PCT',
    percent: '',
    amount: '0',
    accumulator: 'AMOUNT',
    thresholdKind: 'AMOUNT',
    bands: [{ from: '0', calcKind: 'PCT', value: '0' }],
    commissionableLines: 'services',
  }
}

/**
 * The draft of a stored body, so the editor opens on what is written.
 *
 * A body that carries a base rule and bands together is opened as a tiered
 * rule, and its base rule is kept: the builder writes it back untouched.
 *
 * @param body The body the API answered
 * @returns The draft of the editor
 */
export function draftFromBody(body: unknown): PlanBodyDraft {
  const wire = (body ?? {}) as Partial<WirePlanBody>
  const base = wire.base ?? { enabled: false }
  const tiers = wire.tiers ?? { enabled: false }
  const commissionableLines = linesOf(wire.commissionableLines)

  if (tiers.enabled) {
    const steps = tiers.steps ?? []
    if (tiers.mode === 'WHOLE') {
      const first = steps[0]
      return {
        kind: 'REVENUE_PCT',
        percent: first?.calc?.kind === 'PCT' ? bpsToPercent(first.calc.bps ?? 0) : '0',
        amount: '0',
        accumulator: 'AMOUNT',
        thresholdKind: 'AMOUNT',
        bands: [],
        keptBase: keptBaseOf(base, 'REVENUE_PCT'),
        commissionableLines,
      }
    }
    const accumulator: TierAccumulator = tiers.accumulator === 'SESSIONS' ? 'SESSIONS' : 'AMOUNT'
    const thresholdKind: TierThresholdKind =
      accumulator !== 'SESSIONS' && steps[0]?.from?.kind === 'SALARY_MULTIPLE'
        ? 'SALARY_MULTIPLE'
        : 'AMOUNT'
    return {
      kind: 'TIERED',
      percent: '0',
      amount: '0',
      accumulator,
      thresholdKind,
      bands: steps.map((step) => ({
        from:
          step.from.kind === 'SESSIONS'
            ? String(step.from.value)
            : String(step.from.value ?? '0'),
        calcKind: step.calc?.kind === 'FIXED' ? 'FIXED' : 'PCT',
        value:
          step.calc?.kind === 'FIXED'
            ? (step.calc.amount ?? '0')
            : bpsToPercent(step.calc?.bps ?? 0),
      })),
      keptBase: keptBaseOf(base, 'TIERED'),
      commissionableLines,
    }
  }

  if (base.enabled && base.calc?.kind === 'FIXED') {
    return {
      kind: 'FIXED',
      percent: '0',
      amount: base.calc.amount ?? '0',
      accumulator: 'AMOUNT',
      thresholdKind: 'AMOUNT',
      bands: [],
      commissionableLines,
    }
  }

  return {
    kind: 'PER_ITEM_PCT',
    percent: base.calc?.kind === 'PCT' ? bpsToPercent(base.calc.bps ?? 0) : '0',
    amount: '0',
    accumulator: 'AMOUNT',
    thresholdKind: 'AMOUNT',
    bands: [],
    commissionableLines,
  }
}

/**
 * The base rule of a stored body that carries a base rule and bands together.
 *
 * A body with a base rule alone is not a composite body: the base rule is the
 * rule itself, and the editor writes it from the percentage or the amount the
 * person typed. A composite body keeps its base rule as it was, and the kind
 * of the rule it belongs to travels with it.
 *
 * @param base The base rule of the stored body
 * @param kind The kind of the rule the base rule belongs to
 * @returns The kept base rule, or nothing when the body carries none
 */
function keptBaseOf(base: WireComponent, kind: CommissionRuleKind): KeptBase | undefined {
  if (!base.enabled) return undefined
  return { kind, component: { enabled: true, calc: base.calc } }
}

/** The bands of the draft, in the shape of the API. */
function buildBands(draft: PlanBodyDraft): WireStep[] {
  return draft.bands.map((band) => ({
    from:
      draft.accumulator === 'SESSIONS'
        ? { kind: 'SESSIONS' as const, value: sessionsText(band.from) ?? 0 }
        : (draft.thresholdKind ?? 'AMOUNT') === 'SALARY_MULTIPLE'
          ? {
              kind: 'SALARY_MULTIPLE' as const,
              value: multiplierText(band.from) ?? band.from.trim(),
            }
          : { kind: 'AMOUNT' as const, value: amountText(band.from) ?? '0.000' },
    calc:
      band.calcKind === 'FIXED'
        ? { kind: 'FIXED' as const, amount: amountText(band.value) ?? '0.000' }
        : percentCalc(band.value),
  }))
}

/**
 * The calculation of a percentage, as the API reads it.
 *
 * A percentage that is not a percentage is not written as a zero: the
 * calculation carries no basis points at all, and the API refuses the body
 * instead of storing a rule that pays nothing.
 *
 * @param percent The percentage as the person typed it
 * @returns The calculation of the API
 */
function percentCalc(percent: string): WireCalc {
  const bps = percentToBps(percent)
  return bps === null ? { kind: 'PCT' } : { kind: 'PCT', bps }
}

/**
 * The base rule of the body for the draft.
 *
 * The kept base rule belongs to the kind of the rule it was read for: a change
 * of the kind of the rule drops it, so the base of one rule is never added to
 * another rule.
 *
 * @param draft The draft of the editor
 * @returns The base rule of the body
 */
function keptBaseFor(draft: PlanBodyDraft): WireComponent {
  const kept = draft.keptBase
  if (!kept || kept.kind !== draft.kind) return { enabled: false }
  return kept.component
}

/**
 * The body of the API for a draft.
 *
 * @param draft The draft of the editor
 * @returns The body the API reads
 */
export function buildPlanBody(draft: PlanBodyDraft): WirePlanBody {
  const packageSale: WireComponent = { enabled: false }

  switch (draft.kind) {
    case 'REVENUE_PCT':
      return {
        base: keptBaseFor(draft),
        tiers: {
          enabled: true,
          mode: 'WHOLE',
          accumulator: 'AMOUNT',
          steps: [
            {
              from: { kind: 'AMOUNT', value: '0.000' },
              calc: percentCalc(draft.percent),
            },
          ],
        },
        package_sale: packageSale,
        commissionableLines: draft.commissionableLines,
      }
    case 'FIXED':
      return {
        base: {
          enabled: true,
          calc: { kind: 'FIXED', amount: amountText(draft.amount) ?? '0.000' },
        },
        tiers: { enabled: false },
        package_sale: packageSale,
        commissionableLines: draft.commissionableLines,
      }
    case 'TIERED':
      return {
        base: keptBaseFor(draft),
        tiers: {
          enabled: true,
          mode: 'MARGINAL',
          accumulator: draft.accumulator,
          steps: buildBands(draft),
        },
        package_sale: packageSale,
        commissionableLines: draft.commissionableLines,
      }
    case 'PER_ITEM_PCT':
    default:
      return {
        base: {
          enabled: true,
          calc: percentCalc(draft.percent),
        },
        tiers: { enabled: false },
        package_sale: packageSale,
        commissionableLines: draft.commissionableLines,
      }
  }
}

/**
 * Are the two drafts of a rule the same rule?
 *
 * The dialog of a plan compares the draft the editor holds with the draft it
 * opened with: when the two are the same, the rule was not edited, and the
 * body of the plan is sent as it was stored. The edit of a name or of a
 * description never rebuilds the rules of a plan.
 *
 * @param left The first draft
 * @param right The second draft
 * @returns True when the two drafts carry the same rule
 */
export function planDraftEquals(left: PlanBodyDraft, right: PlanBodyDraft): boolean {
  if (left.kind !== right.kind) return false
  if (left.percent !== right.percent) return false
  if (left.amount !== right.amount) return false
  if (left.accumulator !== right.accumulator) return false
  if ((left.thresholdKind ?? 'AMOUNT') !== (right.thresholdKind ?? 'AMOUNT')) return false
  if (left.commissionableLines !== right.commissionableLines) return false
  if (left.bands.length !== right.bands.length) return false

  for (let index = 0; index < left.bands.length; index += 1) {
    const one = left.bands[index]
    const other = right.bands[index]
    if (
      one.from !== other.from ||
      one.calcKind !== other.calcKind ||
      one.value !== other.value
    ) {
      return false
    }
  }

  return keptBaseEquals(left.keptBase, right.keptBase)
}

/**
 * Are the two kept base rules the same base rule? The kind of the rule they
 * belong to is part of the answer: the base of one rule is not the base of
 * another rule.
 */
function keptBaseEquals(left?: KeptBase, right?: KeptBase): boolean {
  if (!left || !right) return left === right
  if (left.kind !== right.kind) return false
  return componentEquals(left.component, right.component)
}

/**
 * Are the two base rules the same rule? A base rule that is kept is compared
 * by its calculation, and a missing calculation is not the same as a
 * calculation that is there.
 */
function componentEquals(left: WireComponent, right: WireComponent): boolean {
  if (left.enabled !== right.enabled) return false
  if (!left.calc || !right.calc) return left.calc === right.calc
  if (left.calc.kind !== right.calc.kind) return false
  if (left.calc.bps !== right.calc.bps) return false
  return left.calc.amount === right.calc.amount
}

/** The reasons a draft can be refused, named after the keys of the namespace. */
export type PlanDraftError =
  | 'percentRequired'
  | 'percentInvalid'
  | 'percentPrecision'
  | 'percentRange'
  | 'amountRequired'
  | 'amountInvalid'
  | 'amountPrecision'
  | 'bandsRequired'
  | 'bandBoundRequired'
  | 'bandBoundPrecision'
  | 'bandBoundMultiplePositive'
  | 'bandBoundMultiplePrecision'
  | 'bandBoundSessions'
  | 'bandsAscending'

/** The error of every field of the draft. */
export interface PlanDraftErrors {
  percent?: PlanDraftError
  amount?: PlanDraftError
  bands?: PlanDraftError
}

/** The reason a percentage is refused, or null when it is a percentage. */
function percentError(value: string): PlanDraftError | null {
  const text = value.trim()
  if (!text) return 'percentRequired'
  if (!PERCENT_SHAPE.test(text)) return 'percentInvalid'
  const fraction = text.split('.')[1] ?? ''
  if (fraction.length > 2) return 'percentPrecision'
  if (Number(text) > 100) return 'percentRange'
  return null
}

/** The reason an amount is refused, or null when it is an amount. */
function amountError(value: string): PlanDraftError | null {
  const text = value.trim()
  if (!text) return 'amountRequired'
  if (!AMOUNT_SHAPE.test(text)) return 'amountInvalid'
  const [whole = '', fraction = ''] = text.split('.')
  if (whole.length > 11 || fraction.length > 3) return 'amountPrecision'
  return null
}

/** The reason a bound of a band is refused, or null when it is a bound. */
function boundError(
  value: string,
  accumulator: TierAccumulator,
  thresholdKind: TierThresholdKind,
): PlanDraftError | null {
  const text = value.trim()
  if (!text) return 'bandBoundRequired'
  if (accumulator === 'SESSIONS') {
    return SESSIONS_SHAPE.test(text) ? null : 'bandBoundSessions'
  }
  if (thresholdKind === 'SALARY_MULTIPLE') {
    if (/^-\d{1,9}(\.\d{1,2})?$/.test(text)) return 'bandBoundMultiplePositive'
    if (!MULTIPLIER_SHAPE.test(text)) return 'bandBoundMultiplePrecision'
    const hundredths = multiplierHundredths(text)
    if (hundredths === null || hundredths <= BigInt(0)) return 'bandBoundMultiplePositive'
    return null
  }
  if (!AMOUNT_SHAPE.test(text)) return 'bandBoundPrecision'
  const [whole = '', fraction = ''] = text.split('.')
  if (whole.length > 11 || fraction.length > 3) return 'bandBoundPrecision'
  return null
}

/** The number a bound of a band is compared by, to keep the bands ascending. */
function boundValue(
  value: string,
  accumulator: TierAccumulator,
  thresholdKind: TierThresholdKind,
): bigint {
  if (accumulator === 'SESSIONS') return BigInt(sessionsText(value) ?? 0)
  if (thresholdKind === 'SALARY_MULTIPLE') return multiplierHundredths(value) ?? BigInt(0)
  return amountThousandths(value) ?? BigInt(0)
}

/**
 * The reasons the draft is refused, one per field.
 *
 * The engine refuses the same combinations on the server; this check only
 * saves the reader a round trip.
 *
 * @param draft The draft of the editor
 * @returns The error of every field that is refused
 */
export function validatePlanDraft(draft: PlanBodyDraft): PlanDraftErrors {
  const errors: PlanDraftErrors = {}

  if (draft.kind === 'PER_ITEM_PCT' || draft.kind === 'REVENUE_PCT') {
    const reason = percentError(draft.percent)
    if (reason) errors.percent = reason
  }

  if (draft.kind === 'FIXED') {
    const reason = amountError(draft.amount)
    if (reason) errors.amount = reason
  }

  if (draft.kind === 'TIERED') {
    if (draft.bands.length === 0) {
      errors.bands = 'bandsRequired'
    } else {
      const thresholdKind: TierThresholdKind =
        draft.accumulator === 'SESSIONS' ? 'AMOUNT' : (draft.thresholdKind ?? 'AMOUNT')
      let previous: bigint | null = null
      for (const band of draft.bands) {
        const bound = boundError(band.from, draft.accumulator, thresholdKind)
        if (bound) {
          errors.bands = bound
          break
        }
        const value = boundValue(band.from, draft.accumulator, thresholdKind)
        if (previous !== null && value <= previous) {
          errors.bands = 'bandsAscending'
          break
        }
        previous = value
        const rate =
          band.calcKind === 'FIXED' ? amountError(band.value) : percentError(band.value)
        if (rate) {
          errors.bands = rate
          break
        }
      }
    }
  }

  return errors
}

/** The first error of the draft, or null when the draft is ready. */
export function firstDraftError(errors: PlanDraftErrors): PlanDraftError | null {
  return errors.percent ?? errors.amount ?? errors.bands ?? null
}
