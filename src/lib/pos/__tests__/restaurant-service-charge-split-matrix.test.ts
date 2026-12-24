/** @jest-environment node */

// SC-002 independent pure KWD split matrix: 40 genuinely distinct valid
// allocations (20 item + 20 equal) plus 4 multi-stage residual redistribution
// scenarios, exercising the real branch quote, split allocation, residual and
// split-service verification modules with exact BigInt fils arithmetic only.

import { fromMinor, toMinor } from '@/lib/money'
import {
  allocateBill,
  residualSources,
  type Allocation,
  type SplitSource,
} from '../restaurant-bill-split'
import {
  calculateServiceCharge,
  type ServiceLineContribution,
} from '../restaurant-service-charge'
import {
  splitPartServiceBase,
  splitPartServiceEvidence,
  verifySplitPartService,
} from '../split-service'

const CURRENCY = 'KWD'
const ZERO = BigInt(0)
const ONE = BigInt(1)
const THOUSAND = BigInt(1000)
const HALF_BPS = BigInt(5000)
const BPS_SCALE = BigInt(10000)
const KWD_SCALE_3 = /^\d+\.\d{3}$/

type AllocatedPart = ReturnType<typeof allocateBill>[number]

interface MatrixSourceSpec {
  id: string
  quantity: number
  unitPrice: string
  discount?: string
  taxes?: Array<{ id: string; included: boolean; amount: string }>
  cost?: string | null
  trackStock?: boolean
  trackSerialNumbers?: boolean
  isGiftCard?: boolean
}

interface MatrixScenario {
  id: string
  mode: 'item' | 'equal'
  rateBps: number
  policyRevision: number
  removed?: boolean
  tip: string
  sources: MatrixSourceSpec[]
  partCount?: number
  itemParts?: Array<Array<{ restaurantOrderItemId: string; quantity: string }>>
}

interface IndependentLineExpectation {
  id: string
  quantity: number
  grossMinor: bigint
  discountMinor: bigint
  includedTaxMinor: bigint
  excludedTaxMinor: bigint
  eligibleMinor: bigint
  costMinor: bigint | null
  isGiftCard: boolean
  trackSerialNumbers: boolean
}

interface IndependentBillExpectation {
  lines: IndependentLineExpectation[]
  grossMinor: bigint
  discountMinor: bigint
  includedTaxMinor: bigint
  excludedTaxMinor: bigint
  eligibleMinor: bigint
  serviceMinor: bigint
  tipMinor: bigint
  payableMinor: bigint
}

function sumBigInt(values: readonly bigint[]): bigint {
  return values.reduce((total, value) => total + value, ZERO)
}

function sumMinor(values: readonly string[]): bigint {
  return values.reduce((total, value) => total + toMinor(value, CURRENCY), ZERO)
}

function formatMinor(units: bigint): string {
  return fromMinor(units, CURRENCY)
}

function gcd(left: bigint, right: bigint): bigint {
  let a = left < ZERO ? -left : left
  let b = right < ZERO ? -right : right
  while (b !== ZERO) {
    const next = a % b
    a = b
    b = next
  }
  return a
}

function addRational(
  left: { n: bigint; d: bigint },
  right: { n: bigint; d: bigint },
): { n: bigint; d: bigint } {
  const numerator = left.n * right.d + right.n * left.d
  const denominator = left.d * right.d
  const divisor = gcd(numerator, denominator)
  return { n: numerator / divisor, d: denominator / divisor }
}

function independentBillExpectation(scenario: MatrixScenario): IndependentBillExpectation {
  const lines = scenario.sources.map((spec): IndependentLineExpectation => {
    const grossMinor = toMinor(spec.unitPrice, CURRENCY) * BigInt(spec.quantity)
    const discountMinor = toMinor(spec.discount ?? '0.000', CURRENCY)
    const taxes = spec.taxes ?? []
    const includedTaxMinor = sumMinor(
      taxes.filter((tax) => tax.included).map((tax) => tax.amount),
    )
    const excludedTaxMinor = sumMinor(
      taxes.filter((tax) => !tax.included).map((tax) => tax.amount),
    )
    const netMinor = grossMinor - discountMinor - includedTaxMinor
    if (netMinor < ZERO) {
      throw new Error(`Scenario ${scenario.id} line ${spec.id} has negative net minor units`)
    }
    const eligibleMinor = spec.isGiftCard ? ZERO : netMinor
    const costMinor = spec.cost === undefined || spec.cost === null
      ? null
      : toMinor(spec.cost, CURRENCY)
    return {
      id: spec.id,
      quantity: spec.quantity,
      grossMinor,
      discountMinor,
      includedTaxMinor,
      excludedTaxMinor,
      eligibleMinor,
      costMinor,
      isGiftCard: Boolean(spec.isGiftCard),
      trackSerialNumbers: Boolean(spec.trackSerialNumbers),
    }
  })

  const grossMinor = sumBigInt(lines.map((line) => line.grossMinor))
  const discountMinor = sumBigInt(lines.map((line) => line.discountMinor))
  const includedTaxMinor = sumBigInt(lines.map((line) => line.includedTaxMinor))
  const excludedTaxMinor = sumBigInt(lines.map((line) => line.excludedTaxMinor))
  const eligibleMinor = sumBigInt(lines.map((line) => line.eligibleMinor))
  const tipMinor = toMinor(scenario.tip, CURRENCY)
  const serviceMinor = scenario.removed || scenario.rateBps === 0 || eligibleMinor <= ZERO
    ? ZERO
    : (eligibleMinor * BigInt(scenario.rateBps) + HALF_BPS) / BPS_SCALE
  const payableMinor = grossMinor - discountMinor + excludedTaxMinor + serviceMinor + tipMinor

  return {
    lines,
    grossMinor,
    discountMinor,
    includedTaxMinor,
    excludedTaxMinor,
    eligibleMinor,
    serviceMinor,
    tipMinor,
    payableMinor,
  }
}

function buildQuoteAndSources(
  scenario: MatrixScenario,
  expected: IndependentBillExpectation,
): { sources: SplitSource[]; serviceAmount: string; serviceBase: string } {
  const quoteLines: ServiceLineContribution[] = scenario.sources.map((spec, index) => ({
    gross: formatMinor(expected.lines[index].grossMinor),
    discountShare: spec.discount ?? '0.000',
    taxBreakdown: (spec.taxes ?? []).map((tax) => ({
      amount: tax.amount,
      includedInPrice: tax.included,
    })),
    giftCard: Boolean(spec.isGiftCard),
  }))

  const quote = calculateServiceCharge({
    lines: quoteLines,
    rateBps: scenario.rateBps,
    eligible: true,
    removed: Boolean(scenario.removed),
    currency: CURRENCY,
  })

  expect(quote.baseMinor).toBe(expected.eligibleMinor)
  expect(quote.amountMinor).toBe(expected.serviceMinor)
  expect(quote.base).toBe(formatMinor(expected.eligibleMinor))
  expect(quote.amount).toBe(formatMinor(expected.serviceMinor))
  expect(quote.lineBases).toEqual(
    expected.lines.map((line) => formatMinor(line.eligibleMinor)),
  )

  const sources: SplitSource[] = scenario.sources.map((spec, index) => ({
    id: spec.id,
    quantity: spec.quantity,
    unitPrice: spec.unitPrice,
    discount: spec.discount ?? '0.000',
    taxes: (spec.taxes ?? []).map((tax) => ({
      id: tax.id,
      included: tax.included,
      amount: tax.amount,
    })),
    cost: spec.cost ?? null,
    trackStock: Boolean(spec.trackStock),
    trackSerialNumbers: Boolean(spec.trackSerialNumbers),
    serviceEligibleBase: quote.lineBases[index],
    ...(spec.isGiftCard ? { isGiftCard: true } : {}),
  }))

  return { sources, serviceAmount: quote.amount, serviceBase: quote.base }
}

function buildAllocationRequest(scenario: MatrixScenario): Allocation {
  if (scenario.mode === 'equal') {
    if (scenario.partCount === undefined) {
      throw new Error(`Equal scenario ${scenario.id} missing partCount`)
    }
    return { mode: 'equal', partCount: scenario.partCount }
  }
  if (!scenario.itemParts) {
    throw new Error(`Item scenario ${scenario.id} missing itemParts`)
  }
  return {
    mode: 'item',
    parts: scenario.itemParts.map((lines, index) => ({ partNo: index + 1, lines })),
  }
}

function assertPartsConserveBill(
  scenario: MatrixScenario,
  expected: IndependentBillExpectation,
  parts: AllocatedPart[],
  expectedPartCount: number,
  expectedPartNos?: number[],
): void {
  expect(parts).toHaveLength(expectedPartCount)
  expect(parts.map((part) => part.partNo)).toEqual(
    expectedPartNos ?? Array.from({ length: expectedPartCount }, (_, index) => index + 1),
  )

  const removalId = scenario.removed ? `removal-${scenario.id}` : null
  const orderEvidence = {
    orderType: 'dine_in',
    servicePolicyRevision: scenario.policyRevision,
    serviceRateBps: scenario.rateBps,
    serviceBase: formatMinor(expected.eligibleMinor),
    serviceAmount: formatMinor(expected.serviceMinor),
    serviceCurrency: CURRENCY,
    serviceRemovalId: removalId,
  }

  let includedTaxSum = ZERO
  let excludedTaxSum = ZERO
  let eligibleSum = ZERO
  let lineTotalSum = ZERO

  const lineQuantityBySource = new Map<string, { n: bigint; d: bigint }>()
  const postingBySource = new Map<string, bigint>()
  const costBySource = new Map<string, bigint>()

  for (const part of parts) {
    expect('serviceAmount' in part).toBe(true)
    expect(part.serviceAmount).toMatch(KWD_SCALE_3)
    expect(part.total).toMatch(KWD_SCALE_3)
    expect(part.subtotal).toMatch(KWD_SCALE_3)
    expect(part.discountAmount).toMatch(KWD_SCALE_3)
    expect(part.taxAmount).toMatch(KWD_SCALE_3)
    expect(part.tipAmount).toMatch(KWD_SCALE_3)
    expect(part.lines.length).toBeGreaterThan(0)

    const partSubtotalMinor = toMinor(part.subtotal, CURRENCY)
    const partDiscountMinor = toMinor(part.discountAmount, CURRENCY)
    const partTaxMinor = toMinor(part.taxAmount, CURRENCY)
    const partServiceMinor = toMinor(part.serviceAmount ?? '0.000', CURRENCY)
    const partTipMinor = toMinor(part.tipAmount, CURRENCY)
    const partTotalMinor = toMinor(part.total, CURRENCY)

    expect(partServiceMinor >= ZERO).toBe(true)
    if (scenario.removed || scenario.rateBps === 0) {
      expect(partServiceMinor).toBe(ZERO)
    }
    if (scenario.mode === 'equal') {
      expect(partTotalMinor > ZERO).toBe(true)
    } else {
      expect(partTotalMinor >= ZERO).toBe(true)
    }

    let partGrossLines = ZERO
    let partDiscountLines = ZERO
    let partTaxLines = ZERO
    let partTotalLines = ZERO
    let partEligibleLines = ZERO

    for (const line of part.lines) {
      expect('serviceEligibleBase' in line).toBe(true)
      expect(line.serviceEligibleBase).toMatch(KWD_SCALE_3)

      const grossLine = toMinor(line.grossAmount, CURRENCY)
      const discountLine = toMinor(line.discountAmount, CURRENCY)
      const taxLine = toMinor(line.taxAmount, CURRENCY)
      const totalLine = toMinor(line.total, CURRENCY)
      const eligibleLine = toMinor(line.serviceEligibleBase ?? '0.000', CURRENCY)
      const breakdownIncluded = sumMinor(
        line.taxBreakdown.filter((tax) => tax.included).map((tax) => tax.amount),
      )
      const breakdownExcluded = sumMinor(
        line.taxBreakdown.filter((tax) => !tax.included).map((tax) => tax.amount),
      )

      expect(taxLine).toBe(breakdownIncluded + breakdownExcluded)
      expect(totalLine).toBe(grossLine - discountLine + breakdownExcluded)
      expect(eligibleLine >= ZERO).toBe(true)

      const sourceExpected = expected.lines.find((row) => row.id === line.restaurantOrderItemId)
      expect(sourceExpected).toBeDefined()
      if (sourceExpected!.isGiftCard || sourceExpected!.eligibleMinor === ZERO) {
        expect(eligibleLine).toBe(ZERO)
      }

      const postingMinor = toMinor(line.postingQuantity, CURRENCY)
      if (sourceExpected!.trackSerialNumbers) {
        expect(postingMinor % THOUSAND).toBe(ZERO)
      }

      const prevRational = lineQuantityBySource.get(line.restaurantOrderItemId) ?? { n: ZERO, d: ONE }
      lineQuantityBySource.set(
        line.restaurantOrderItemId,
        addRational(prevRational, {
          n: BigInt(line.quantityNumerator),
          d: BigInt(line.quantityDenominator),
        }),
      )
      postingBySource.set(
        line.restaurantOrderItemId,
        (postingBySource.get(line.restaurantOrderItemId) ?? ZERO) + postingMinor,
      )
      if (sourceExpected!.costMinor !== null) {
        expect(line.allocatedCost).not.toBeNull()
        costBySource.set(
          line.restaurantOrderItemId,
          (costBySource.get(line.restaurantOrderItemId) ?? ZERO) +
            toMinor(line.allocatedCost!, CURRENCY),
        )
      }

      partGrossLines += grossLine
      partDiscountLines += discountLine
      partTaxLines += taxLine
      partTotalLines += totalLine
      partEligibleLines += eligibleLine
      includedTaxSum += breakdownIncluded
      excludedTaxSum += breakdownExcluded
    }

    expect(partSubtotalMinor).toBe(partGrossLines)
    expect(partDiscountMinor).toBe(partDiscountLines)
    expect(partTaxMinor).toBe(partTaxLines)
    expect(partTotalMinor).toBe(partTotalLines + partServiceMinor + partTipMinor)

    if (scenario.mode === 'item' && partEligibleLines === ZERO) {
      expect(partServiceMinor).toBe(ZERO)
    }

    const partLinesForEvidence = part.lines.map((line) => ({
      serviceEligibleBase: line.serviceEligibleBase ?? null,
    }))
    expect(splitPartServiceBase(partLinesForEvidence, CURRENCY)).toBe(
      formatMinor(partEligibleLines),
    )
    const evidence = splitPartServiceEvidence(
      orderEvidence,
      { serviceAmount: part.serviceAmount ?? null },
      partLinesForEvidence,
      CURRENCY,
    )
    expect(evidence).toEqual({
      servicePolicyRevision: scenario.policyRevision,
      serviceRateBps: scenario.rateBps,
      serviceBase: formatMinor(partEligibleLines),
      serviceAmount: part.serviceAmount,
      serviceRemovalId: removalId,
    })
    expect(
      verifySplitPartService(evidence, true, {
        serviceAmount: part.serviceAmount,
        serviceBase: evidence!.serviceBase,
        serviceRateBps: scenario.rateBps,
        servicePolicyRevision: String(scenario.policyRevision),
        ...(removalId ? { serviceRemovalId: removalId } : {}),
      }),
    ).toBeNull()

    eligibleSum += partEligibleLines
    lineTotalSum += partTotalLines
  }

  const combinedSubtotal = sumMinor(parts.map((part) => part.subtotal))
  const combinedDiscount = sumMinor(parts.map((part) => part.discountAmount))
  const combinedTax = sumMinor(parts.map((part) => part.taxAmount))
  const combinedService = sumMinor(parts.map((part) => part.serviceAmount ?? '0.000'))
  const combinedTip = sumMinor(parts.map((part) => part.tipAmount))
  const combinedPayable = sumMinor(parts.map((part) => part.total))

  // Zero-fils conservation against the independently calculated accepted KWD bill.
  expect(combinedSubtotal - expected.grossMinor).toBe(ZERO)
  expect(combinedDiscount - expected.discountMinor).toBe(ZERO)
  expect(includedTaxSum - expected.includedTaxMinor).toBe(ZERO)
  expect(excludedTaxSum - expected.excludedTaxMinor).toBe(ZERO)
  expect(combinedTax - (expected.includedTaxMinor + expected.excludedTaxMinor)).toBe(ZERO)
  expect(eligibleSum - expected.eligibleMinor).toBe(ZERO)
  expect(combinedService - expected.serviceMinor).toBe(ZERO)
  expect(combinedTip - expected.tipMinor).toBe(ZERO)
  expect(combinedPayable - expected.payableMinor).toBe(ZERO)
  expect(lineTotalSum + combinedService + combinedTip - expected.payableMinor).toBe(ZERO)

  if (scenario.mode === 'equal') {
    const serviceShares = parts.map((part) => toMinor(part.serviceAmount ?? '0.000', CURRENCY))
    const totalShares = parts.map((part) => toMinor(part.total, CURRENCY))
    const minService = serviceShares.reduce((min, value) => (value < min ? value : min))
    const maxService = serviceShares.reduce((max, value) => (value > max ? value : max))
    const minTotal = totalShares.reduce((min, value) => (value < min ? value : min))
    const maxTotal = totalShares.reduce((max, value) => (value > max ? value : max))
    expect(maxService - minService <= ONE).toBe(true)
    expect(maxTotal - minTotal <= ONE).toBe(true)
  }

  for (const sourceExpected of expected.lines) {
    expect(lineQuantityBySource.get(sourceExpected.id)).toEqual({
      n: BigInt(sourceExpected.quantity),
      d: ONE,
    })
    expect(postingBySource.get(sourceExpected.id)).toBe(
      BigInt(sourceExpected.quantity) * THOUSAND,
    )
    if (sourceExpected.costMinor !== null) {
      expect(costBySource.get(sourceExpected.id)).toBe(sourceExpected.costMinor)
    }
  }
}

function inputSignature(scenario: MatrixScenario): string {
  const canonicalSources = [...scenario.sources]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .map((source) => ({
      id: source.id,
      q: source.quantity,
      p: source.unitPrice,
      d: source.discount ?? '0.000',
      t: (source.taxes ?? []).map((tax) => `${tax.id}:${tax.included ? 'i' : 'e'}:${tax.amount}`),
      c: source.cost ?? null,
      s: Boolean(source.trackSerialNumbers),
      g: Boolean(source.isGiftCard),
    }))
  return JSON.stringify({
    mode: scenario.mode,
    rateBps: scenario.rateBps,
    removed: Boolean(scenario.removed),
    tip: scenario.tip,
    partCount: scenario.partCount ?? null,
    itemParts: scenario.itemParts ?? null,
    sources: canonicalSources,
  })
}

function outputSignature(
  scenario: MatrixScenario,
  expected: IndependentBillExpectation,
  parts: AllocatedPart[],
): string {
  return JSON.stringify({
    mode: scenario.mode,
    base: formatMinor(expected.eligibleMinor),
    service: formatMinor(expected.serviceMinor),
    payable: formatMinor(expected.payableMinor),
    parts: parts.map((part) => [
      part.subtotal,
      part.discountAmount,
      part.taxAmount,
      part.serviceAmount,
      part.tipAmount,
      part.total,
    ]),
  })
}

const ITEM_SCENARIOS: readonly MatrixScenario[] = [
  {
    id: 'item-01-two-part-uneven-1250bps',
    mode: 'item',
    rateBps: 1250,
    policyRevision: 1,
    tip: '0.000',
    sources: [
      { id: 'dish-a', quantity: 1, unitPrice: '3.335' },
      { id: 'dish-b', quantity: 1, unitPrice: '2.665' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'dish-a', quantity: '1' }],
      [{ restaurantOrderItemId: 'dish-b', quantity: '1' }],
    ],
  },
  {
    id: 'item-02-three-way-equal-remainder-tie',
    mode: 'item',
    rateBps: 1000,
    policyRevision: 1,
    tip: '0.000',
    sources: [{ id: 'plate', quantity: 3, unitPrice: '1.005' }],
    itemParts: [
      [{ restaurantOrderItemId: 'plate', quantity: '1' }],
      [{ restaurantOrderItemId: 'plate', quantity: '1' }],
      [{ restaurantOrderItemId: 'plate', quantity: '1' }],
    ],
  },
  {
    id: 'item-03-three-way-asymmetric-halfup-service',
    mode: 'item',
    rateBps: 1250,
    policyRevision: 2,
    tip: '0.000',
    sources: [
      { id: 'small', quantity: 1, unitPrice: '1.111' },
      { id: 'medium', quantity: 1, unitPrice: '2.222' },
      { id: 'large', quantity: 1, unitPrice: '4.444' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'small', quantity: '1' }],
      [{ restaurantOrderItemId: 'medium', quantity: '1' }],
      [{ restaurantOrderItemId: 'large', quantity: '1' }],
    ],
  },
  {
    id: 'item-04-four-part-multi-qty-split',
    mode: 'item',
    rateBps: 750,
    policyRevision: 1,
    tip: '0.000',
    sources: [{ id: 'skewer', quantity: 10, unitPrice: '1.375' }],
    itemParts: [
      [{ restaurantOrderItemId: 'skewer', quantity: '1' }],
      [{ restaurantOrderItemId: 'skewer', quantity: '2' }],
      [{ restaurantOrderItemId: 'skewer', quantity: '3' }],
      [{ restaurantOrderItemId: 'skewer', quantity: '4' }],
    ],
  },
  {
    id: 'item-05-five-part-prime-service-residual',
    mode: 'item',
    rateBps: 1500,
    policyRevision: 3,
    tip: '0.000',
    sources: [
      { id: 'soup', quantity: 1, unitPrice: '0.755' },
      { id: 'salad', quantity: 2, unitPrice: '1.125' },
      { id: 'rice', quantity: 1, unitPrice: '2.333' },
      { id: 'grill', quantity: 1, unitPrice: '3.007' },
      { id: 'platter', quantity: 1, unitPrice: '4.999' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'soup', quantity: '1' }],
      [{ restaurantOrderItemId: 'salad', quantity: '2' }],
      [{ restaurantOrderItemId: 'rice', quantity: '1' }],
      [{ restaurantOrderItemId: 'grill', quantity: '1' }],
      [{ restaurantOrderItemId: 'platter', quantity: '1' }],
    ],
  },
  {
    id: 'item-06-multi-item-shared-line-plus-discount',
    mode: 'item',
    rateBps: 1225,
    policyRevision: 2,
    tip: '0.500',
    sources: [
      { id: 'meze', quantity: 5, unitPrice: '2.350', discount: '1.175' },
      { id: 'tea', quantity: 2, unitPrice: '4.125', discount: '0.825' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'meze', quantity: '2' }],
      [
        { restaurantOrderItemId: 'meze', quantity: '2' },
        { restaurantOrderItemId: 'tea', quantity: '1' },
      ],
      [
        { restaurantOrderItemId: 'meze', quantity: '1' },
        { restaurantOrderItemId: 'tea', quantity: '1' },
      ],
    ],
  },
  {
    id: 'item-07-included-vat-5pct-plus-service',
    mode: 'item',
    rateBps: 1000,
    policyRevision: 1,
    tip: '0.350',
    sources: [
      {
        id: 'main',
        quantity: 1,
        unitPrice: '10.500',
        taxes: [{ id: 'vat-inc', included: true, amount: '0.500' }],
      },
      {
        id: 'side',
        quantity: 1,
        unitPrice: '5.250',
        taxes: [{ id: 'vat-inc', included: true, amount: '0.250' }],
      },
      {
        id: 'juice',
        quantity: 1,
        unitPrice: '3.150',
        taxes: [{ id: 'vat-inc', included: true, amount: '0.150' }],
      },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'main', quantity: '1' }],
      [{ restaurantOrderItemId: 'side', quantity: '1' }],
      [{ restaurantOrderItemId: 'juice', quantity: '1' }],
    ],
  },
  {
    id: 'item-08-exclusive-and-included-mixed-taxes',
    mode: 'item',
    rateBps: 1375,
    policyRevision: 4,
    tip: '0.400',
    sources: [
      {
        id: 'inc-only',
        quantity: 1,
        unitPrice: '7.350',
        taxes: [{ id: 'vat-i', included: true, amount: '0.350' }],
      },
      {
        id: 'exc-only',
        quantity: 1,
        unitPrice: '4.200',
        taxes: [{ id: 'vat-e', included: false, amount: '0.210' }],
      },
      {
        id: 'both-tax',
        quantity: 1,
        unitPrice: '6.300',
        taxes: [
          { id: 'vat-i', included: true, amount: '0.300' },
          { id: 'levy-e', included: false, amount: '0.180' },
        ],
      },
      { id: 'exempt', quantity: 1, unitPrice: '2.150' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'inc-only', quantity: '1' }],
      [{ restaurantOrderItemId: 'exc-only', quantity: '1' }],
      [{ restaurantOrderItemId: 'both-tax', quantity: '1' }],
      [{ restaurantOrderItemId: 'exempt', quantity: '1' }],
    ],
  },
  {
    id: 'item-09-tiny-fils-three-way-single-fil-service',
    mode: 'item',
    rateBps: 1000,
    policyRevision: 1,
    tip: '0.000',
    sources: [
      { id: 'tiny-a', quantity: 1, unitPrice: '0.003' },
      { id: 'tiny-b', quantity: 1, unitPrice: '0.003' },
      { id: 'tiny-c', quantity: 1, unitPrice: '0.003' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'tiny-a', quantity: '1' }],
      [{ restaurantOrderItemId: 'tiny-b', quantity: '1' }],
      [{ restaurantOrderItemId: 'tiny-c', quantity: '1' }],
    ],
  },
  {
    id: 'item-10-tiny-halfup-threshold-0005',
    mode: 'item',
    rateBps: 500,
    policyRevision: 1,
    tip: '0.000',
    sources: [{ id: 'mint', quantity: 2, unitPrice: '0.005' }],
    itemParts: [
      [{ restaurantOrderItemId: 'mint', quantity: '1' }],
      [{ restaurantOrderItemId: 'mint', quantity: '1' }],
    ],
  },
  {
    id: 'item-11-mixed-giftcard-and-taxed-goods',
    mode: 'item',
    rateBps: 1000,
    policyRevision: 2,
    tip: '1.000',
    sources: [
      { id: 'card-1', quantity: 1, unitPrice: '25.000', isGiftCard: true },
      {
        id: 'entree',
        quantity: 1,
        unitPrice: '12.600',
        discount: '0.600',
        taxes: [{ id: 'vat-i', included: true, amount: '0.600' }],
      },
      {
        id: 'drink',
        quantity: 1,
        unitPrice: '8.400',
        taxes: [{ id: 'vat-e', included: false, amount: '0.420' }],
      },
      { id: 'card-2', quantity: 1, unitPrice: '10.000', isGiftCard: true },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'card-1', quantity: '1' }],
      [{ restaurantOrderItemId: 'entree', quantity: '1' }],
      [
        { restaurantOrderItemId: 'drink', quantity: '1' },
        { restaurantOrderItemId: 'card-2', quantity: '1' },
      ],
    ],
  },
  {
    id: 'item-12-fully-discounted-line-with-paid-lines',
    mode: 'item',
    rateBps: 1250,
    policyRevision: 1,
    tip: '0.250',
    sources: [
      { id: 'comped', quantity: 1, unitPrice: '4.500', discount: '4.500' },
      { id: 'paid-a', quantity: 1, unitPrice: '7.250' },
      { id: 'paid-b', quantity: 1, unitPrice: '5.750' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'comped', quantity: '1' }],
      [{ restaurantOrderItemId: 'paid-a', quantity: '1' }],
      [{ restaurantOrderItemId: 'paid-b', quantity: '1' }],
    ],
  },
  {
    id: 'item-13-free-item-with-odd-discount-on-others',
    mode: 'item',
    rateBps: 1833,
    policyRevision: 5,
    tip: '0.007',
    sources: [
      { id: 'water', quantity: 1, unitPrice: '0.000' },
      { id: 'fish', quantity: 1, unitPrice: '9.999', discount: '1.111' },
      { id: 'dessert', quantity: 1, unitPrice: '5.555', discount: '0.556' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'water', quantity: '1' }],
      [{ restaurantOrderItemId: 'fish', quantity: '1' }],
      [{ restaurantOrderItemId: 'dessert', quantity: '1' }],
    ],
  },
  {
    id: 'item-14-large-banquet-with-cost-tracking',
    mode: 'item',
    rateBps: 1500,
    policyRevision: 6,
    tip: '12.345',
    sources: [
      {
        id: 'b-1',
        quantity: 2,
        unitPrice: '45.500',
        discount: '5.000',
        cost: '31.111',
        trackStock: true,
        taxes: [{ id: 'vat-e', included: false, amount: '4.300' }],
      },
      {
        id: 'b-2',
        quantity: 3,
        unitPrice: '60.250',
        cost: '72.005',
        trackStock: true,
        taxes: [{ id: 'vat-i', included: true, amount: '8.607' }],
      },
      { id: 'b-3', quantity: 4, unitPrice: '18.125', discount: '2.500', cost: '29.999', trackStock: true },
      { id: 'b-4', quantity: 5, unitPrice: '12.050', cost: '22.223', trackStock: true },
      { id: 'b-5', quantity: 6, unitPrice: '9.750', cost: '19.447', trackStock: true },
      { id: 'b-6', quantity: 7, unitPrice: '120.750', discount: '45.250', cost: '300.001', trackStock: true },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'b-1', quantity: '2' }],
      [{ restaurantOrderItemId: 'b-2', quantity: '3' }],
      [{ restaurantOrderItemId: 'b-3', quantity: '4' }],
      [{ restaurantOrderItemId: 'b-4', quantity: '5' }],
      [{ restaurantOrderItemId: 'b-5', quantity: '6' }],
      [{ restaurantOrderItemId: 'b-6', quantity: '7' }],
    ],
  },
  {
    id: 'item-15-min-rate-001bps-high-value',
    mode: 'item',
    rateBps: 1,
    policyRevision: 1,
    tip: '0.000',
    sources: [
      { id: 'vip-a', quantity: 1, unitPrice: '500.000' },
      { id: 'vip-b', quantity: 1, unitPrice: '499.995' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'vip-a', quantity: '1' }],
      [{ restaurantOrderItemId: 'vip-b', quantity: '1' }],
    ],
  },
  {
    id: 'item-16-max-rate-10000bps-uneven-parts',
    mode: 'item',
    rateBps: 10000,
    policyRevision: 7,
    tip: '0.000',
    sources: [
      { id: 'c-1', quantity: 1, unitPrice: '1.234' },
      { id: 'c-2', quantity: 1, unitPrice: '2.345' },
      { id: 'c-3', quantity: 1, unitPrice: '3.456' },
      { id: 'c-4', quantity: 1, unitPrice: '4.567' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'c-1', quantity: '1' }],
      [{ restaurantOrderItemId: 'c-2', quantity: '1' }],
      [{ restaurantOrderItemId: 'c-3', quantity: '1' }],
      [{ restaurantOrderItemId: 'c-4', quantity: '1' }],
    ],
  },
  {
    id: 'item-17-seven-part-remainder-cascade',
    mode: 'item',
    rateBps: 1111,
    policyRevision: 2,
    tip: '0.777',
    sources: [
      {
        id: 'tasting',
        quantity: 17,
        unitPrice: '0.589',
        discount: '0.333',
        taxes: [{ id: 'vat-i', included: true, amount: '0.417' }],
      },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'tasting', quantity: '1' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '1' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '2' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '2' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '3' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '3' }],
      [{ restaurantOrderItemId: 'tasting', quantity: '5' }],
    ],
  },
  {
    id: 'item-18-multi-component-tax-and-serial-flags',
    mode: 'item',
    rateBps: 875,
    policyRevision: 3,
    tip: '0.625',
    sources: [
      {
        id: 'bottle',
        quantity: 2,
        unitPrice: '19.750',
        cost: '12.001',
        trackStock: true,
        trackSerialNumbers: true,
      },
      {
        id: 'course',
        quantity: 3,
        unitPrice: '6.125',
        taxes: [
          { id: 'exc-1', included: false, amount: '0.306' },
          { id: 'exc-2', included: false, amount: '0.153' },
          { id: 'inc-1', included: true, amount: '0.250' },
        ],
      },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'bottle', quantity: '1' }],
      [
        { restaurantOrderItemId: 'bottle', quantity: '1' },
        { restaurantOrderItemId: 'course', quantity: '1' },
      ],
      [{ restaurantOrderItemId: 'course', quantity: '2' }],
    ],
  },
  {
    id: 'item-19-accepted-removal-preserves-zero-service',
    mode: 'item',
    rateBps: 1250,
    policyRevision: 4,
    removed: true,
    tip: '0.500',
    sources: [
      { id: 'r-1', quantity: 1, unitPrice: '8.750' },
      { id: 'r-2', quantity: 1, unitPrice: '4.125', discount: '0.500' },
      { id: 'r-3', quantity: 1, unitPrice: '2.625' },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'r-1', quantity: '1' }],
      [{ restaurantOrderItemId: 'r-2', quantity: '1' }],
      [{ restaurantOrderItemId: 'r-3', quantity: '1' }],
    ],
  },
  {
    id: 'item-20-disabled-policy-zero-rate-with-discount-tax',
    mode: 'item',
    rateBps: 0,
    policyRevision: 0,
    tip: '0.300',
    sources: [
      {
        id: 'd-1',
        quantity: 1,
        unitPrice: '11.400',
        discount: '1.140',
        taxes: [{ id: 'vat-e', included: false, amount: '0.513' }],
      },
      {
        id: 'd-2',
        quantity: 1,
        unitPrice: '6.600',
        taxes: [{ id: 'vat-i', included: true, amount: '0.300' }],
      },
    ],
    itemParts: [
      [{ restaurantOrderItemId: 'd-1', quantity: '1' }],
      [{ restaurantOrderItemId: 'd-2', quantity: '1' }],
    ],
  },
]

const EQUAL_SCENARIOS: readonly MatrixScenario[] = [
  {
    id: 'equal-01-two-way-odd-fil-service',
    mode: 'equal',
    partCount: 2,
    rateBps: 1000,
    policyRevision: 1,
    tip: '0.000',
    sources: [{ id: 'meal', quantity: 1, unitPrice: '10.005' }],
  },
  {
    id: 'equal-02-three-way-discount-cursor',
    mode: 'equal',
    partCount: 3,
    rateBps: 1250,
    policyRevision: 1,
    tip: '0.002',
    sources: [{ id: 'combo', quantity: 1, unitPrice: '14.500', discount: '2.000' }],
  },
  {
    id: 'equal-03-four-way-multi-source-odd-fils',
    mode: 'equal',
    partCount: 4,
    rateBps: 1000,
    policyRevision: 2,
    tip: '0.005',
    sources: [
      { id: 's-1', quantity: 2, unitPrice: '5.111' },
      { id: 's-2', quantity: 1, unitPrice: '3.223' },
      { id: 's-3', quantity: 1, unitPrice: '1.337' },
    ],
  },
  {
    id: 'equal-04-five-way-halfup-plus-tip',
    mode: 'equal',
    partCount: 5,
    rateBps: 1225,
    policyRevision: 2,
    tip: '0.557',
    sources: [{ id: 'feast', quantity: 1, unitPrice: '23.457', discount: '1.234' }],
  },
  {
    id: 'equal-05-six-way-repeating-third-service',
    mode: 'equal',
    partCount: 6,
    rateBps: 1500,
    policyRevision: 3,
    tip: '0.125',
    sources: [{ id: 'tray', quantity: 1, unitPrice: '17.500' }],
  },
  {
    id: 'equal-06-seven-way-prime-divisor',
    mode: 'equal',
    partCount: 7,
    rateBps: 1000,
    policyRevision: 1,
    tip: '1.000',
    sources: [{ id: 'table', quantity: 1, unitPrice: '100.000' }],
  },
  {
    id: 'equal-07-eight-way-included-tax-cursor',
    mode: 'equal',
    partCount: 8,
    rateBps: 1250,
    policyRevision: 1,
    tip: '0.007',
    sources: [
      {
        id: 'buffet',
        quantity: 1,
        unitPrice: '31.500',
        taxes: [{ id: 'vat-i', included: true, amount: '1.500' }],
      },
    ],
  },
  {
    id: 'equal-08-nine-way-mixed-taxes-discount',
    mode: 'equal',
    partCount: 9,
    rateBps: 1333,
    policyRevision: 4,
    tip: '0.400',
    sources: [
      {
        id: 'hot',
        quantity: 1,
        unitPrice: '18.900',
        discount: '1.000',
        taxes: [{ id: 'vat-i', included: true, amount: '0.900' }],
      },
      {
        id: 'cold',
        quantity: 1,
        unitPrice: '11.100',
        discount: '0.500',
        taxes: [{ id: 'vat-e', included: false, amount: '0.555' }],
      },
    ],
  },
  {
    id: 'equal-09-ten-way-multi-tax-components',
    mode: 'equal',
    partCount: 10,
    rateBps: 750,
    policyRevision: 2,
    tip: '0.011',
    sources: [
      {
        id: 'set',
        quantity: 1,
        unitPrice: '55.555',
        taxes: [
          { id: 'inc-a', included: true, amount: '1.111' },
          { id: 'inc-b', included: true, amount: '0.556' },
          { id: 'exc-a', included: false, amount: '2.222' },
        ],
      },
    ],
  },
  {
    id: 'equal-10-eleven-way-prime-high-rate',
    mode: 'equal',
    partCount: 11,
    rateBps: 1875,
    policyRevision: 5,
    tip: '0.333',
    sources: [{ id: 'dinner', quantity: 1, unitPrice: '42.317' }],
  },
  {
    id: 'equal-11-twelve-way-qty-and-cost',
    mode: 'equal',
    partCount: 12,
    rateBps: 1000,
    policyRevision: 1,
    tip: '0.250',
    sources: [
      { id: 'kabsa', quantity: 3, unitPrice: '7.450', cost: '6.001', trackStock: true },
      { id: 'bread', quantity: 5, unitPrice: '2.199', cost: '3.337', trackStock: true },
    ],
  },
  {
    id: 'equal-12-thirteen-way-tiny-uneven-base',
    mode: 'equal',
    partCount: 13,
    rateBps: 10000,
    policyRevision: 3,
    tip: '0.001',
    sources: [{ id: 'dates', quantity: 1, unitPrice: '0.014' }],
  },
  {
    id: 'equal-13-seventeen-way-prime-catering',
    mode: 'equal',
    partCount: 17,
    rateBps: 1625,
    policyRevision: 6,
    tip: '3.211',
    sources: [{ id: 'event', quantity: 1, unitPrice: '213.457', discount: '13.457' }],
  },
  {
    id: 'equal-14-nineteen-way-prime-with-taxes',
    mode: 'equal',
    partCount: 19,
    rateBps: 999,
    policyRevision: 2,
    tip: '0.199',
    sources: [
      {
        id: 'group',
        quantity: 1,
        unitPrice: '89.999',
        taxes: [
          { id: 'inc-v', included: true, amount: '4.286' },
          { id: 'exc-v', included: false, amount: '2.143' },
        ],
      },
    ],
  },
  {
    id: 'equal-15-twentythree-way-large-group',
    mode: 'equal',
    partCount: 23,
    rateBps: 1250,
    policyRevision: 4,
    tip: '5.003',
    sources: [
      { id: 'hall-a', quantity: 2, unitPrice: '150.250', discount: '25.000' },
      { id: 'hall-b', quantity: 1, unitPrice: '75.125' },
    ],
  },
  {
    id: 'equal-16-fifty-way-max-participants',
    mode: 'equal',
    partCount: 50,
    rateBps: 1000,
    policyRevision: 8,
    tip: '7.654',
    sources: [
      { id: 'gala-a', quantity: 3, unitPrice: '123.456', discount: '12.345' },
      {
        id: 'gala-b',
        quantity: 2,
        unitPrice: '78.910',
        taxes: [{ id: 'exc-g', included: false, amount: '3.946' }],
      },
    ],
  },
  {
    id: 'equal-17-tiny-four-way-cursor-wrap',
    mode: 'equal',
    partCount: 4,
    rateBps: 3333,
    policyRevision: 1,
    tip: '0.000',
    sources: [{ id: 'olive', quantity: 1, unitPrice: '0.003' }],
  },
  {
    id: 'equal-18-min-rate-001bps-three-way',
    mode: 'equal',
    partCount: 3,
    rateBps: 1,
    policyRevision: 1,
    tip: '0.002',
    sources: [{ id: 'voucher-free-tax', quantity: 1, unitPrice: '50.000' }],
  },
  {
    id: 'equal-19-accepted-removal-four-way',
    mode: 'equal',
    partCount: 4,
    rateBps: 1000,
    policyRevision: 5,
    removed: true,
    tip: '0.750',
    sources: [
      {
        id: 'rem-meal',
        quantity: 1,
        unitPrice: '33.335',
        discount: '3.335',
        taxes: [{ id: 'vat-e', included: false, amount: '1.500' }],
      },
    ],
  },
  {
    id: 'equal-20-disabled-policy-seven-way',
    mode: 'equal',
    partCount: 7,
    rateBps: 0,
    policyRevision: 0,
    tip: '0.100',
    sources: [
      {
        id: 'dis-meal',
        quantity: 1,
        unitPrice: '29.999',
        taxes: [{ id: 'vat-i', included: true, amount: '1.429' }],
      },
    ],
  },
]

const ALL_SCENARIOS: readonly MatrixScenario[] = [...ITEM_SCENARIOS, ...EQUAL_SCENARIOS]

describe('SC-002 KWD service-charge split matrix (40 distinct item and equal allocations)', () => {
  it('guards matrix size, both modes, non-empty inputs and uniqueness of inputs and allocations', () => {
    expect(ITEM_SCENARIOS.length).toBeGreaterThanOrEqual(15)
    expect(EQUAL_SCENARIOS.length).toBeGreaterThanOrEqual(15)
    expect(ALL_SCENARIOS.length).toBeGreaterThanOrEqual(30)

    const ids = new Set<string>()
    const inputSigs = new Set<string>()
    const outputSigs = new Set<string>()

    for (const scenario of ALL_SCENARIOS) {
      expect(scenario.id.trim().length).toBeGreaterThan(0)
      expect(scenario.sources.length).toBeGreaterThan(0)
      expect(ids.has(scenario.id)).toBe(false)
      ids.add(scenario.id)

      const inputSig = inputSignature(scenario)
      expect(inputSigs.has(inputSig)).toBe(false)
      inputSigs.add(inputSig)

      const expected = independentBillExpectation(scenario)
      expect(expected.payableMinor > ZERO).toBe(true)

      const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
      const request = buildAllocationRequest(scenario)
      const parts = allocateBill(CURRENCY, sources, scenario.tip, request, false, serviceAmount)

      const outputSig = outputSignature(scenario, expected, parts)
      expect(outputSigs.has(outputSig)).toBe(false)
      outputSigs.add(outputSig)
    }

    expect(ids.size).toBe(ALL_SCENARIOS.length)
    expect(inputSigs.size).toBe(ALL_SCENARIOS.length)
    expect(outputSigs.size).toBe(ALL_SCENARIOS.length)
  })

  it.each(ALL_SCENARIOS.map((scenario) => [scenario.id, scenario] as const))(
    '%s conserves accepted KWD service, eligible base, taxes, tip and payable to 0.000',
    (_id, scenario) => {
      const expected = independentBillExpectation(scenario)
      const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
      const request = buildAllocationRequest(scenario)
      const parts = allocateBill(CURRENCY, sources, scenario.tip, request, false, serviceAmount)
      const expectedCount = scenario.mode === 'equal'
        ? scenario.partCount!
        : scenario.itemParts!.length

      assertPartsConserveBill(scenario, expected, parts, expectedCount)
    },
  )

  it('spot-checks exact remainder rotation and half-up boundaries without losing a fil', () => {
    const scenariosById = new Map(ALL_SCENARIOS.map((scenario) => [scenario.id, scenario]))

    const run = (id: string) => {
      const scenario = scenariosById.get(id)!
      const expected = independentBillExpectation(scenario)
      const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
      return allocateBill(CURRENCY, sources, scenario.tip, buildAllocationRequest(scenario), false, serviceAmount)
    }

    const tie = run('item-02-three-way-equal-remainder-tie')
    expect(tie.map((part) => part.serviceAmount)).toEqual(['0.101', '0.101', '0.100'])
    expect(tie.map((part) => part.total)).toEqual(['1.106', '1.106', '1.105'])

    const singleFil = run('item-09-tiny-fils-three-way-single-fil-service')
    expect(singleFil.map((part) => part.serviceAmount)).toEqual(['0.001', '0.000', '0.000'])
    expect(singleFil.map((part) => part.total)).toEqual(['0.004', '0.003', '0.003'])

    const cursorWrap = run('equal-17-tiny-four-way-cursor-wrap')
    expect(cursorWrap.map((part) => part.subtotal)).toEqual(['0.001', '0.001', '0.001', '0.000'])
    expect(cursorWrap.map((part) => part.serviceAmount)).toEqual(['0.000', '0.000', '0.000', '0.001'])
    expect(cursorWrap.map((part) => part.total)).toEqual(['0.001', '0.001', '0.001', '0.001'])

    const giftCard = run('item-11-mixed-giftcard-and-taxed-goods')
    expect(giftCard[0].serviceAmount).toBe('0.000')
    expect(giftCard[0].tipAmount).toBe('0.451')
    expect(giftCard[0].total).toBe('25.451')
    expect(sumMinor(giftCard.map((part) => part.serviceAmount ?? '0.000'))).toBe(toMinor('1.980', CURRENCY))

    const comped = run('item-12-fully-discounted-line-with-paid-lines')
    expect(comped[0].serviceAmount).toBe('0.000')
    expect(comped[0].total).toBe('0.000')
    expect(sumMinor(comped.map((part) => part.serviceAmount ?? '0.000'))).toBe(toMinor('1.625', CURRENCY))
  })
})

describe('SC-002 multi-stage residual KWD conservation with fixed issued shares', () => {
  it('residual-01: item split -> issue part 1 -> resplit remaining equally into 3 parts', () => {
    const scenario: MatrixScenario = {
      id: 'residual-01-item-to-equal-3',
      mode: 'item',
      rateBps: 1250,
      policyRevision: 1,
      tip: '0.100',
      sources: [
        {
          id: 'platter',
          quantity: 5,
          unitPrice: '2.335',
          discount: '0.675',
          taxes: [{ id: 'vat-i', included: true, amount: '0.500' }],
        },
      ],
      itemParts: [
        [{ restaurantOrderItemId: 'platter', quantity: '2' }],
        [{ restaurantOrderItemId: 'platter', quantity: '3' }],
      ],
    }
    const expected = independentBillExpectation(scenario)
    const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
    const initial = allocateBill(CURRENCY, sources, scenario.tip, buildAllocationRequest(scenario), false, serviceAmount)
    assertPartsConserveBill(scenario, expected, initial, 2)

    const issued = initial[0]
    const unpaid = initial.slice(1)
    const residual = residualSources(CURRENCY, sources, unpaid.flatMap((part) => part.lines))
    const remainingService = formatMinor(sumMinor(unpaid.map((part) => part.serviceAmount ?? '0.000')))
    const remainingTip = formatMinor(sumMinor(unpaid.map((part) => part.tipAmount)))
    const resplit = allocateBill(
      CURRENCY,
      residual,
      remainingTip,
      { mode: 'equal', partCount: 3 },
      false,
      remainingService,
    )
    expect(resplit).toHaveLength(3)
    const combined = [issued, ...resplit.map((part, index) => ({ ...part, partNo: index + 2 }))]
    assertPartsConserveBill({ ...scenario, mode: 'item' }, expected, combined, 4, [1, 2, 3, 4])
    expect(combined[0].serviceAmount).toBe(issued.serviceAmount)
    expect(combined[0].total).toBe(issued.total)
  })

  it('residual-02: equal 5-way -> issue 2 -> merge 3 unpaid parts into 1 remaining share', () => {
    const scenario: MatrixScenario = {
      id: 'residual-02-equal-5-merge-3',
      mode: 'equal',
      partCount: 5,
      rateBps: 1500,
      policyRevision: 2,
      tip: '0.500',
      sources: [
        {
          id: 'banquet',
          quantity: 1,
          unitPrice: '37.777',
          discount: '1.111',
          taxes: [{ id: 'vat-e', included: false, amount: '1.833' }],
        },
      ],
    }
    const expected = independentBillExpectation(scenario)
    const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
    const initial = allocateBill(CURRENCY, sources, scenario.tip, buildAllocationRequest(scenario), false, serviceAmount)
    assertPartsConserveBill(scenario, expected, initial, 5)

    const issued = initial.slice(0, 2)
    const unpaid = initial.slice(2)
    const residual = residualSources(CURRENCY, sources, unpaid.flatMap((part) => part.lines))
    const remainingService = formatMinor(sumMinor(unpaid.map((part) => part.serviceAmount ?? '0.000')))
    const remainingTip = formatMinor(sumMinor(unpaid.map((part) => part.tipAmount)))
    const merged = allocateBill(
      CURRENCY,
      residual,
      remainingTip,
      { mode: 'equal', partCount: 1 },
      true,
      remainingService,
    )
    expect(merged).toHaveLength(1)
    expect(merged[0].serviceAmount).toBe(remainingService)
    const combined = [...issued, { ...merged[0], partNo: 3 }]
    assertPartsConserveBill({ ...scenario, mode: 'item' }, expected, combined, 3, [1, 2, 3])
    expect(combined.slice(0, 2).map((part) => part.serviceAmount)).toEqual(
      issued.map((part) => part.serviceAmount),
    )
  })

  it('residual-03: three-stage cascade (equal 4 -> issue 1 -> resplit 2 -> issue 1 -> resplit 3)', () => {
    const scenario: MatrixScenario = {
      id: 'residual-03-cascade',
      mode: 'equal',
      partCount: 4,
      rateBps: 1225,
      policyRevision: 3,
      tip: '0.005',
      sources: [{ id: 'shared', quantity: 1, unitPrice: '19.999' }],
    }
    const expected = independentBillExpectation(scenario)
    const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)

    const stage1 = allocateBill(CURRENCY, sources, scenario.tip, buildAllocationRequest(scenario), false, serviceAmount)
    assertPartsConserveBill(scenario, expected, stage1, 4)

    const issued1 = stage1[0]
    const unpaid1 = stage1.slice(1)
    const res1 = residualSources(CURRENCY, sources, unpaid1.flatMap((part) => part.lines))
    const stage2 = allocateBill(
      CURRENCY,
      res1,
      formatMinor(sumMinor(unpaid1.map((part) => part.tipAmount))),
      { mode: 'equal', partCount: 2 },
      false,
      formatMinor(sumMinor(unpaid1.map((part) => part.serviceAmount ?? '0.000'))),
    )
    assertPartsConserveBill(
      { ...scenario, mode: 'item' },
      expected,
      [issued1, ...stage2.map((part, index) => ({ ...part, partNo: index + 2 }))],
      3,
      [1, 2, 3],
    )

    const issued2 = { ...stage2[0], partNo: 2 }
    const unpaid2 = stage2.slice(1)
    const res2 = residualSources(CURRENCY, sources, unpaid2.flatMap((part) => part.lines))
    const stage3 = allocateBill(
      CURRENCY,
      res2,
      formatMinor(sumMinor(unpaid2.map((part) => part.tipAmount))),
      { mode: 'equal', partCount: 3 },
      false,
      formatMinor(sumMinor(unpaid2.map((part) => part.serviceAmount ?? '0.000'))),
    )
    const finalParts = [
      issued1,
      issued2,
      ...stage3.map((part, index) => ({ ...part, partNo: index + 3 })),
    ]
    assertPartsConserveBill({ ...scenario, mode: 'item' }, expected, finalParts, 5, [1, 2, 3, 4, 5])
    expect(finalParts[0].serviceAmount).toBe(issued1.serviceAmount)
    expect(finalParts[1].serviceAmount).toBe(issued2.serviceAmount)
  })

  it('residual-04: removed bill keeps zero service across issue and 4-way residual split', () => {
    const scenario: MatrixScenario = {
      id: 'residual-04-removed-zero',
      mode: 'item',
      rateBps: 1000,
      policyRevision: 4,
      removed: true,
      tip: '0.000',
      sources: [{ id: 'dish', quantity: 3, unitPrice: '3.500' }],
      itemParts: [
        [{ restaurantOrderItemId: 'dish', quantity: '1' }],
        [{ restaurantOrderItemId: 'dish', quantity: '2' }],
      ],
    }
    const expected = independentBillExpectation(scenario)
    const { sources, serviceAmount } = buildQuoteAndSources(scenario, expected)
    expect(serviceAmount).toBe('0.000')

    const initial = allocateBill(CURRENCY, sources, scenario.tip, buildAllocationRequest(scenario), false, serviceAmount)
    assertPartsConserveBill(scenario, expected, initial, 2)

    const issued = initial[0]
    const unpaid = initial.slice(1)
    const residual = residualSources(CURRENCY, sources, unpaid.flatMap((part) => part.lines))
    const resplit = allocateBill(
      CURRENCY,
      residual,
      '0.000',
      { mode: 'equal', partCount: 4 },
      false,
      '0.000',
    )
    const finalParts = [issued, ...resplit.map((part, index) => ({ ...part, partNo: index + 2 }))]
    assertPartsConserveBill({ ...scenario, mode: 'item' }, expected, finalParts, 5, [1, 2, 3, 4, 5])
    expect(finalParts.every((part) => part.serviceAmount === '0.000')).toBe(true)
  })
})
