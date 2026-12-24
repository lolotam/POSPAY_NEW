/**
 * Ordered delivery quotation evaluator (spec FR-011–FR-018, FR-023; plan §8.4; T035).
 *
 * The evaluator is pure: policy mode, coverage, branch hours, cutoff, minimum,
 * tariff and the commercial fingerprint all come from the input. The paired
 * scenarios prove that the POS and Restaurant Orders surfaces obtain the same
 * quotation and the same fingerprint for the same authoritative evidence.
 */
import { DeliveryCalculationError } from '../delivery/calc'
import {
  deliveryQuoteFingerprint,
  evaluateDeliveryQuotation,
  type DeliveryDecisionArea,
  type DeliveryDecisionPolicy,
  type EvaluateDeliveryQuotationInput,
} from '../delivery/decision'
import type { DeliveryDayHours, WeeklyHours } from '../delivery/types'

const PERIOD_DAY: DeliveryDayHours = { mode: 'periods', periods: [{ open: '10:00', close: '23:00' }] }
const ALL_OPEN_WEEK: WeeklyHours = {
  sunday: PERIOD_DAY,
  monday: PERIOD_DAY,
  tuesday: PERIOD_DAY,
  wednesday: PERIOD_DAY,
  thursday: PERIOD_DAY,
  friday: PERIOD_DAY,
  saturday: PERIOD_DAY,
}
const CLOSED_DAY: DeliveryDayHours = { mode: 'closed' }
const ALL_CLOSED_WEEK: WeeklyHours = {
  sunday: CLOSED_DAY,
  monday: CLOSED_DAY,
  tuesday: CLOSED_DAY,
  wednesday: CLOSED_DAY,
  thursday: CLOSED_DAY,
  friday: CLOSED_DAY,
  saturday: CLOSED_DAY,
}
const ALL_DAY_WEEK: WeeklyHours = {
  sunday: { mode: 'all_day' },
  monday: { mode: 'all_day' },
  tuesday: { mode: 'all_day' },
  wednesday: { mode: 'all_day' },
  thursday: { mode: 'all_day' },
  friday: { mode: 'all_day' },
  saturday: { mode: 'all_day' },
}

const ACTIVE_POLICY: DeliveryDecisionPolicy = {
  revision: 3,
  isActive: true,
  weeklyHours: ALL_OPEN_WEEK,
}

const SALMIYA: DeliveryDecisionArea = {
  id: 'area-salmiya',
  nameAr: 'السالمية',
  nameEn: 'Salmiya',
  normalizedNameAr: 'السالمية',
  normalizedNameEn: 'salmiya',
  fee: '0.750',
  minimumOrder: '3.000',
  freeDeliveryFrom: '8.000',
  isActive: true,
}
const HAWALLI: DeliveryDecisionArea = {
  id: 'area-hawally',
  nameAr: 'حولي',
  nameEn: 'Hawally',
  normalizedNameAr: 'حولي',
  normalizedNameEn: 'hawally',
  fee: '1.250',
  minimumOrder: '4.000',
  freeDeliveryFrom: null,
  isActive: true,
}
const TINY_AREA: DeliveryDecisionArea = {
  id: 'area-tiny',
  nameAr: 'المنقف',
  nameEn: 'Mangaf',
  normalizedNameAr: 'المنقف',
  normalizedNameEn: 'mangaf',
  fee: '0.500',
  minimumOrder: null,
  freeDeliveryFrom: null,
  isActive: true,
}
const OLD_SALMIYA: DeliveryDecisionArea = {
  id: 'area-old',
  nameAr: 'السالمية القديمة',
  nameEn: 'Old Salmiya',
  normalizedNameAr: 'السالمية القديمة',
  normalizedNameEn: 'old salmiya',
  fee: '1.000',
  minimumOrder: '5.000',
  freeDeliveryFrom: null,
  isActive: false,
}
const DUPLICATE_SALMIYA: DeliveryDecisionArea = {
  id: 'area-salmiya-2',
  nameAr: 'السالمية ٢',
  nameEn: 'Salmiya',
  normalizedNameAr: 'السالمية ٢',
  normalizedNameEn: 'salmiya',
  fee: '0.900',
  minimumOrder: null,
  freeDeliveryFrom: null,
  isActive: true,
}
const BAD_THRESHOLD_AREA: DeliveryDecisionArea = {
  ...SALMIYA,
  id: 'area-bad-threshold',
  fee: '0.750',
  minimumOrder: '3.000',
  freeDeliveryFrom: '2.000',
}
const BAD_FEE_AREA: DeliveryDecisionArea = {
  ...SALMIYA,
  id: 'area-bad-fee',
  fee: 'not-a-fee',
}
const UNKNOWN_FEE_AREA: DeliveryDecisionArea = {
  ...SALMIYA,
  id: 'area-unknown-fee',
  fee: null as unknown as string,
}

const OPEN_NOW = '2026-12-20T12:00:00.000Z' // 15:00 Asia/Kuwait
const CUTOFF_NOW = '2026-12-20T19:30:00.000Z' // 22:30 Asia/Kuwait
const CLOSED_NOW = '2026-12-20T20:00:00.000Z' // 23:00 Asia/Kuwait

const BASE_INPUT: EvaluateDeliveryQuotationInput = {
  tenantId: 'tenant-a',
  branchId: 'branch-a1',
  currency: 'KWD',
  eligibleAmount: '6.000',
  policy: ACTIVE_POLICY,
  areas: [SALMIYA, HAWALLI, TINY_AREA, OLD_SALMIYA],
  exceptions: [],
  destination: {
    areaId: SALMIYA.id,
    areaName: null,
    address: 'Block 2, Street 4',
    phone: '00123456',
    notes: null,
  },
  timeZone: 'Asia/Kuwait',
  now: OPEN_NOW,
}

function input(overrides: Partial<EvaluateDeliveryQuotationInput> = {}): EvaluateDeliveryQuotationInput {
  return { ...BASE_INPUT, ...overrides }
}

function quote(overrides: Partial<EvaluateDeliveryQuotationInput> = {}) {
  return evaluateDeliveryQuotation(input(overrides))
}

const destination = {
  areaId: SALMIYA.id,
  address: 'Block 2, Street 4',
  phone: '00123456',
}

describe('US2 policy mode selection and ordered common rules', () => {
  it('quotes an absent policy as manual with a confirmed zero when no manual fee is supplied', () => {
    const result = quote({ policy: null, destination: null })
    expect(result).toMatchObject({
      outcome: 'ELIGIBLE',
      code: null,
      policyMode: 'manual',
      policyRevision: null,
      eligibleAmount: '6.000',
      deliveryFee: '0.000',
      amountDue: '6.000',
      minimum: null,
      baseFee: null,
      ordinaryFee: null,
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
    })
  })

  it('uses the explicit manual fee of an inactive policy and normalizes its precision', () => {
    const result = quote({
      policy: { revision: 5, isActive: false, weeklyHours: ALL_CLOSED_WEEK },
      manualFee: '0.5',
      destination: null,
      now: CLOSED_NOW,
    })
    expect(result).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      policyRevision: null,
      deliveryFee: '0.500',
      amountDue: '6.500',
      timeZone: 'Asia/Kuwait',
    })
  })

  it('keeps an inactive policy exempt from hours, coverage and destination requirements', () => {
    const result = quote({
      policy: { revision: 2, isActive: false, weeklyHours: ALL_CLOSED_WEEK },
      manualFee: '0.250',
      destination: null,
      timeZone: null,
      now: CLOSED_NOW,
    })
    expect(result).toMatchObject({
      outcome: 'ELIGIBLE',
      code: null,
      policyMode: 'manual',
      timeZone: null,
      deliveryFee: '0.250',
      amountDue: '6.250',
    })
  })

  const MANUAL_TOTAL_CASES: Array<[string, DeliveryDecisionPolicy | null]> = [
    ['absent policy', null],
    ['inactive policy', { revision: 5, isActive: false, weeklyHours: ALL_CLOSED_WEEK }],
  ]
  it.each(MANUAL_TOTAL_CASES)(
    'uses totalBeforeDelivery for the manual amount due with an %s and falls back to eligibleAmount',
    (_name, policy) => {
      expect(quote({
        policy,
        eligibleAmount: '6.000',
        totalBeforeDelivery: '7.250',
        manualFee: '0.5',
        destination: null,
      })).toMatchObject({
        policyMode: 'manual',
        eligibleAmount: '6.000',
        deliveryFee: '0.500',
        amountDue: '7.750',
      })
      expect(quote({
        policy,
        eligibleAmount: '6.000',
        totalBeforeDelivery: '7.250',
        manualFee: null,
        destination: null,
      })).toMatchObject({
        policyMode: 'manual',
        deliveryFee: '0.000',
        amountDue: '7.250',
      })
      expect(quote({
        policy,
        eligibleAmount: '6.000',
        manualFee: '0.5',
        destination: null,
      })).toMatchObject({
        policyMode: 'manual',
        deliveryFee: '0.500',
        amountDue: '6.500',
      })
      expect(quote({
        policy,
        eligibleAmount: '6.000',
        manualFee: null,
        destination: null,
      })).toMatchObject({
        policyMode: 'manual',
        deliveryFee: '0.000',
        amountDue: '6.000',
      })
    },
  )

  it('keeps a confirmed zero manual fee as a zero charge distinct from an unknown fee', () => {
    const result = quote({ policy: null, manualFee: '0.000', destination: null })
    expect(result).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      deliveryFee: '0.000',
      amountDue: '6.000',
    })
  })

  it('normalizes an eligible amount written with fewer decimals for KWD', () => {
    const result = quote({ eligibleAmount: '6.00', manualFee: '0.000', policy: null })
    expect(result.eligibleAmount).toBe('6.000')
  })

  it('accepts a two-decimal currency with a zero third digit and normalizes it', () => {
    const result = quote({
      currency: 'SAR',
      eligibleAmount: '10.000',
      manualFee: '2.500',
      policy: null,
      destination: null,
    })
    expect(result).toMatchObject({
      outcome: 'ELIGIBLE',
      policyMode: 'manual',
      currency: 'SAR',
      eligibleAmount: '10.00',
      deliveryFee: '2.50',
      amountDue: '12.50',
    })
  })

  const INVALID_MONEY_CASES: Array<[string, Partial<EvaluateDeliveryQuotationInput>]> = [
    ['excessive precision fee', { policy: null, manualFee: '0.7500' }],
    ['negative fee', { policy: null, manualFee: '-0.500' }],
    ['grouped fee', { policy: null, manualFee: '1,000.000' }],
    ['exponent fee', { policy: null, manualFee: '1e3' }],
    ['blank fee', { policy: null, manualFee: '' }],
    ['excessive precision eligible amount', { manualFee: '0.500', eligibleAmount: '6.0000' }],
    ['negative eligible amount', { manualFee: '0.500', eligibleAmount: '-1.000' }],
    ['leading zero eligible amount', { manualFee: '0.500', eligibleAmount: '06.000' }],
    ['non-numeric eligible amount', { manualFee: '0.500', eligibleAmount: 'six' }],
    ['unsupported currency', { manualFee: '0.500', currency: 'XYZ' }],
  ]
  it.each(INVALID_MONEY_CASES)('refuses an invalid money input: %s', (_name, overrides) => {
    expect(() => quote(overrides)).toThrow(DeliveryCalculationError)
  })

  it('refuses a non-zero third decimal for a two-decimal currency', () => {
    expect(() => quote({
      currency: 'SAR',
      eligibleAmount: '6.000',
      manualFee: '1.255',
      policy: null,
      destination: null,
    })).toThrow(DeliveryCalculationError)
  })

  it('returns the complete governed quotation for an eligible open delivery', () => {
    expect(quote()).toMatchObject({
      outcome: 'ELIGIBLE',
      code: null,
      policyMode: 'governed',
      policyRevision: 3,
      currency: 'KWD',
      timeZone: 'Asia/Kuwait',
      eligibleAmount: '6.000',
      minimum: '3.000',
      shortfall: null,
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '6.750',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      areaId: SALMIYA.id,
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      exceptions: [],
      interval: {
        localDate: '2026-12-20',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      },
    })
  })

  it('qualifies free delivery at the exact threshold and above it', () => {
    const exact = quote({ eligibleAmount: '8.000' })
    expect(exact).toMatchObject({
      outcome: 'ELIGIBLE',
      ordinaryFee: '0.000',
      deliveryFee: '0.000',
      amountDue: '8.000',
      minimum: '3.000',
    })
    const above = quote({ eligibleAmount: '10.500' })
    expect(above).toMatchObject({
      outcome: 'ELIGIBLE',
      ordinaryFee: '0.000',
      deliveryFee: '0.000',
      amountDue: '10.500',
    })
  })

  it('charges the base fee one fils below the free-delivery threshold', () => {
    expect(quote({ eligibleAmount: '7.999' })).toMatchObject({
      outcome: 'ELIGIBLE',
      ordinaryFee: '0.750',
      deliveryFee: '0.750',
      amountDue: '8.749',
    })
  })

  it('accepts an eligible amount exactly at the minimum order', () => {
    expect(quote({ eligibleAmount: '3.000' })).toMatchObject({
      outcome: 'ELIGIBLE',
      minimum: '3.000',
      shortfall: null,
      deliveryFee: '0.750',
      amountDue: '3.750',
    })
  })

  it('rejects an eligible amount below the minimum order with the exact shortfall', () => {
    expect(quote({ eligibleAmount: '2.500' })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      eligibleAmount: '2.500',
      minimum: '3.000',
      shortfall: '0.500',
      baseFee: '0.750',
      freeDeliveryFrom: '8.000',
      ordinaryFee: '0.750',
      deliveryFee: null,
      amountDue: null,
      areaId: SALMIYA.id,
      areaNameEn: 'Salmiya',
    })
  })

  it('rejects the minimum before a free-delivery threshold could apply', () => {
    const result = quote({ eligibleAmount: '2.500' })
    expect(result.outcome).toBe('REJECTED')
    expect(result.code).toBe('DELIVERY_MINIMUM_NOT_MET')
  })

  it('uses the tariff of the second covered area without a free-delivery threshold', () => {
    expect(quote({
      destination: { areaId: HAWALLI.id, address: 'Street 1', phone: '555' },
      eligibleAmount: '100.000',
    })).toMatchObject({
      outcome: 'ELIGIBLE',
      areaId: HAWALLI.id,
      minimum: '4.000',
      baseFee: '1.250',
      freeDeliveryFrom: null,
      ordinaryFee: '1.250',
      deliveryFee: '1.250',
      amountDue: '101.250',
    })
  })

  it('rejects a second-area basket below its own minimum', () => {
    expect(quote({
      destination: { areaId: HAWALLI.id, address: 'Street 1', phone: '555' },
      eligibleAmount: '3.500',
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      minimum: '4.000',
      shortfall: '0.500',
      deliveryFee: null,
    })
  })

  it('accepts any nonnegative eligible amount in an area with no minimum order', () => {
    expect(quote({
      destination: { areaId: TINY_AREA.id, address: 'Street 1', phone: '555' },
      eligibleAmount: '0.100',
    })).toMatchObject({
      outcome: 'ELIGIBLE',
      minimum: null,
      shortfall: null,
      baseFee: '0.500',
      freeDeliveryFrom: null,
      deliveryFee: '0.500',
      amountDue: '0.600',
    })
  })

  const AREA_LABEL_CASES: Array<[string, string]> = [
    ['English label', 'Salmiya'],
    ['Arabic label', 'السالمية'],
    ['lower and padded label', '  salmiya  '],
    ['NFKC full-width label', 'Ｓａｌｍｉｙａ'],
  ]
  it.each(AREA_LABEL_CASES)('selects the active covered area by its %s', (_name, areaName) => {
    expect(quote({ destination: { areaName, address: 'Block 2', phone: '00123456' } })).toMatchObject({
      outcome: 'ELIGIBLE',
      areaId: SALMIYA.id,
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      deliveryFee: '0.750',
      amountDue: '6.750',
    })
  })

  it('rejects an unknown area label as out of zone', () => {
    expect(quote({ destination: { areaName: 'Farwaniya', address: 'Block 2', phone: '00123456' } })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      areaId: null,
      areaNameAr: null,
      areaNameEn: null,
      deliveryFee: null,
      amountDue: null,
    })
  })

  it('rejects an inactive area chosen by id as out of zone', () => {
    expect(quote({ destination: { ...destination, areaId: OLD_SALMIYA.id } })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
      areaId: null,
    })
  })

  it('rejects an area id of another branch as out of zone', () => {
    expect(quote({ destination: { ...destination, areaId: 'area-of-another-branch' } })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
    })
  })

  it('rejects a destination that names both an area id and an area label', () => {
    expect(quote({ destination: { ...destination, areaName: 'Salmiya' } })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_ZONE_AMBIGUOUS',
    })
  })

  it('rejects a label that matches two active areas as ambiguous', () => {
    expect(quote({
      areas: [SALMIYA, DUPLICATE_SALMIYA],
      destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_ZONE_AMBIGUOUS',
    })
  })

  it('allows a label that matches one active area while an inactive duplicate exists', () => {
    expect(quote({
      areas: [SALMIYA, HAWALLI, { ...HAWALLI, id: 'inactive-hawally', isActive: false }],
      destination: { areaName: 'Hawally', address: 'Block 2', phone: '00123456' },
    })).toMatchObject({
      outcome: 'ELIGIBLE',
      areaId: HAWALLI.id,
    })
  })

  const DESTINATION_CASES: Array<[
    string,
    EvaluateDeliveryQuotationInput['destination'],
    string,
  ]> = [
    ['no destination', null, 'DELIVERY_AREA_REQUIRED'],
    ['destination without area', { address: 'Block 2', phone: '00123456' }, 'DELIVERY_AREA_REQUIRED'],
    ['blank area name', { areaName: '   ', address: 'Block 2', phone: '00123456' }, 'DELIVERY_AREA_REQUIRED'],
    ['missing address', { areaId: SALMIYA.id, phone: '00123456' }, 'DELIVERY_ADDRESS_REQUIRED'],
    ['blank address', { areaId: SALMIYA.id, address: '   ', phone: '00123456' }, 'DELIVERY_ADDRESS_REQUIRED'],
    ['missing phone', { areaId: SALMIYA.id, address: 'Block 2' }, 'DELIVERY_PHONE_REQUIRED'],
    ['blank phone', { areaId: SALMIYA.id, address: 'Block 2', phone: '  ' }, 'DELIVERY_PHONE_REQUIRED'],
  ]
  it.each(DESTINATION_CASES)('applies the ordered common destination requirement: %s', (_name, dest, code) => {
    const result = quote({ destination: dest })
    expect(result).toMatchObject({ outcome: 'REJECTED', code, deliveryFee: null, amountDue: null })
  })

  it('checks the address before the phone when both are missing', () => {
    expect(quote({ destination: { areaId: SALMIYA.id } })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_ADDRESS_REQUIRED',
    })
  })

  it('checks the address before an ambiguous area choice', () => {
    expect(quote({
      destination: { areaId: SALMIYA.id, areaName: 'Salmiya', phone: '00123456' },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_ADDRESS_REQUIRED',
    })
  })

  it('returns the refused quotation with the area evidence already resolved', () => {
    const result = quote({ eligibleAmount: '2.000' })
    expect(result).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_MINIMUM_NOT_MET',
      areaId: SALMIYA.id,
      areaNameAr: 'السالمية',
      areaNameEn: 'Salmiya',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
    })
  })
})

describe('US2 governed branch hours and availability ordering', () => {
  it('rejects an unavailable time zone before destination checks', () => {
    expect(quote({ timeZone: null, destination: null })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      timeZone: null,
    })
  })

  it('rejects an invalid time zone string as unavailable', () => {
    expect(quote({ timeZone: 'Not/AZone' })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      timeZone: null,
    })
  })

  it('rejects a delivery at the preparation cutoff with its local evidence', () => {
    expect(quote({ now: CUTOFF_NOW })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      deliveryFee: null,
      amountDue: null,
      areaId: SALMIYA.id,
    })
  })

  it('accepts a delivery one second before the preparation cutoff', () => {
    expect(quote({ now: '2026-12-20T19:29:59.000Z' })).toMatchObject({
      outcome: 'ELIGIBLE',
      deliveryFee: '0.750',
      cutoffLocal: '22:30',
    })
  })

  it('rejects a delivery at the closing instant as closed', () => {
    expect(quote({ now: CLOSED_NOW })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
    })
  })

  it('rejects a delivery after closing with the closing, cutoff and next opening evidence', () => {
    expect(quote({ now: '2026-12-20T20:30:00.000Z' })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      cutoffLocal: '22:30',
      closingLocal: '23:00',
      interval: null,
      deliveryFee: null,
      amountDue: null,
      nextOpening: {
        localDate: '2026-12-21',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
        openAt: '2026-12-21T07:00:00.000Z',
        closeAt: '2026-12-21T20:00:00.000Z',
        cutoffAt: '2026-12-21T19:30:00.000Z',
      },
    })
  })

  it('rejects a delivery one second before the opening instant as closed', () => {
    expect(quote({ now: '2026-12-20T06:59:59.000Z' })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      cutoffLocal: null,
      closingLocal: null,
      interval: null,
    })
  })

  it('accepts a delivery at the opening instant', () => {
    expect(quote({ now: '2026-12-20T07:00:00.000Z' })).toMatchObject({
      outcome: 'ELIGIBLE',
      interval: {
        localDate: '2026-12-20',
        openLocal: '10:00',
        closeLocal: '23:00',
        cutoffLocal: '22:30',
      },
    })
  })

  it('checks coverage before the closed status', () => {
    expect(quote({
      now: CLOSED_NOW,
      destination: { areaName: 'Farwaniya', address: 'Block 2', phone: '00123456' },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_OUT_OF_ZONE',
    })
  })

  it('checks destination requirements before the closed status', () => {
    expect(quote({ now: CLOSED_NOW, destination: null })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AREA_REQUIRED',
    })
  })

  it('rejects a closed dated replacement event', () => {
    expect(quote({
      now: '2026-12-31T12:00:00.000Z',
      exceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }],
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
    })
  })

  it('accepts an all-day dated replacement event on a closed weekly day', () => {
    expect(quote({
      policy: { revision: 4, isActive: true, weeklyHours: ALL_CLOSED_WEEK },
      exceptions: [{ localDate: '2026-12-31', hours: { mode: 'all_day' } }],
      now: '2026-12-31T12:00:00.000Z',
    })).toMatchObject({
      outcome: 'ELIGIBLE',
      code: null,
      cutoffLocal: '23:30',
      closingLocal: '00:00',
      interval: {
        localDate: '2026-12-31',
        openLocal: '00:00',
        closeLocal: '00:00',
        cutoffLocal: '23:30',
      },
      deliveryFee: '0.750',
      amountDue: '6.750',
      nextOpening: null,
    })
  })

  it('rejects a delivery at the 23:30 cutoff of a single all-day dated replacement', () => {
    expect(quote({
      policy: { revision: 4, isActive: true, weeklyHours: ALL_CLOSED_WEEK },
      exceptions: [{ localDate: '2026-12-31', hours: { mode: 'all_day' } }],
      now: '2026-12-31T20:30:00.000Z', // 23:30 Asia/Kuwait
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_PREP_CUTOFF',
      cutoffLocal: '23:30',
      closingLocal: '00:00',
      interval: {
        localDate: '2026-12-31',
        openLocal: '00:00',
        closeLocal: '00:00',
        cutoffLocal: '23:30',
      },
      deliveryFee: null,
      amountDue: null,
      nextOpening: null,
    })
  })

  it('rejects a delivery at the next midnight close of a single all-day dated replacement', () => {
    expect(quote({
      policy: { revision: 4, isActive: true, weeklyHours: ALL_CLOSED_WEEK },
      exceptions: [{ localDate: '2026-12-31', hours: { mode: 'all_day' } }],
      now: '2026-12-31T21:00:00.000Z', // 2027-01-01 00:00 Asia/Kuwait
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_BRANCH_CLOSED',
      interval: null,
      deliveryFee: null,
      amountDue: null,
      nextOpening: null,
    })
  })

  it('accepts a continuous all-day weekly calendar without a closing boundary', () => {
    expect(quote({
      policy: { revision: 1, isActive: true, weeklyHours: ALL_DAY_WEEK },
      now: '2026-12-20T20:00:00.000Z',
    })).toMatchObject({
      outcome: 'ELIGIBLE',
      cutoffLocal: null,
      closingLocal: null,
      interval: null,
    })
  })

  it('rejects a governed tariff whose free-delivery threshold is below its minimum', () => {
    expect(quote({
      areas: [BAD_THRESHOLD_AREA],
      destination: { ...destination, areaId: BAD_THRESHOLD_AREA.id },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      deliveryFee: null,
      amountDue: null,
    })
  })

  it('rejects a governed tariff whose fee is not a valid amount', () => {
    expect(quote({
      areas: [BAD_FEE_AREA],
      destination: { ...destination, areaId: BAD_FEE_AREA.id },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
    })
  })

  it('rejects a governed area whose fee is unknown instead of granting free delivery', () => {
    expect(quote({
      areas: [UNKNOWN_FEE_AREA],
      destination: { ...destination, areaId: UNKNOWN_FEE_AREA.id },
    })).toMatchObject({
      outcome: 'REJECTED',
      code: 'DELIVERY_AVAILABILITY_UNAVAILABLE',
      deliveryFee: null,
    })
  })
})

describe('US2 commercial fingerprint', () => {
  it('hashes canonical JSON with a stable 64-character digest', () => {
    const first = deliveryQuoteFingerprint({ b: { d: 3, c: 2 }, a: 1 })
    const second = deliveryQuoteFingerprint({ a: 1, b: { c: 2, d: 3 } })
    expect(first).toBe(second)
    expect(first).toMatch(/^[a-f0-9]{64}$/)
  })

  it('changes the digest when a value or the order of a list changes', () => {
    expect(deliveryQuoteFingerprint({ a: 1 })).not.toBe(deliveryQuoteFingerprint({ a: 2 }))
    expect(deliveryQuoteFingerprint({ a: [1, 2] })).not.toBe(deliveryQuoteFingerprint({ a: [2, 1] }))
    expect(deliveryQuoteFingerprint({ a: null })).not.toBe(deliveryQuoteFingerprint({ a: 0 }))
  })

  it('is deterministic for equal quotation evidence', () => {
    expect(quote().quoteFingerprint).toBe(quote().quoteFingerprint)
    expect(quote().quoteFingerprint).toMatch(/^[a-f0-9]{64}$/)
  })

  it('ignores the quotation surface in the commercial fingerprint', () => {
    const pos = evaluateDeliveryQuotation({ ...input(), surface: 'pos' })
    const restaurantOrders = evaluateDeliveryQuotation({ ...input(), surface: 'restaurant_orders' })
    expect(pos.quoteFingerprint).toBe(restaurantOrders.quoteFingerprint)
  })

  it('normalizes destination whitespace and area label case in the fingerprint', () => {
    const clean = quote()
    const padded = quote({
      destination: {
        areaId: SALMIYA.id,
        address: '  Block 2, Street 4  ',
        phone: ' 00123456 ',
        notes: '  ',
      },
    })
    expect(padded.quoteFingerprint).toBe(clean.quoteFingerprint)
    const byLabelUpper = quote({
      destination: { areaName: 'SALMIYA', address: 'Block 2, Street 4', phone: '00123456' },
    })
    const byLabelClean = quote({
      destination: { areaName: 'Salmiya', address: 'Block 2, Street 4', phone: '00123456' },
    })
    expect(byLabelUpper.quoteFingerprint).toBe(byLabelClean.quoteFingerprint)
    expect(byLabelUpper.quoteFingerprint).not.toBe(clean.quoteFingerprint)
  })

  it('includes order identity, draft identity and basket digest in the fingerprint', () => {
    const base = quote().quoteFingerprint
    expect(quote({ orderId: 'order-1' }).quoteFingerprint).not.toBe(base)
    expect(quote({ draftId: 'draft-1' }).quoteFingerprint).not.toBe(base)
    expect(quote({ basketDigest: 'a'.repeat(64) }).quoteFingerprint).not.toBe(base)
    expect(quote({ basketDigest: 'b'.repeat(64) }).quoteFingerprint)
      .not.toBe(quote({ basketDigest: 'a'.repeat(64) }).quoteFingerprint)
  })

  it('includes the policy revision, tariff evidence and destination notes', () => {
    const base = quote().quoteFingerprint
    expect(quote({ policy: { ...ACTIVE_POLICY, revision: 4 } }).quoteFingerprint).not.toBe(base)
    expect(quote({ destination: { ...destination, notes: 'Ring twice' } }).quoteFingerprint).not.toBe(base)
    expect(quote({ eligibleAmount: '6.500' }).quoteFingerprint).not.toBe(base)
    expect(quote({ policy: null }).quoteFingerprint).not.toBe(base)
  })

  it('changes the fingerprint across local dates but not within one open window', () => {
    const morning = quote({ now: '2026-12-20T08:00:00.000Z' })
    const afternoon = quote({ now: '2026-12-20T15:00:00.000Z' })
    expect(afternoon.quoteFingerprint).toBe(morning.quoteFingerprint)
    const nextDay = quote({ now: '2026-12-21T12:00:00.000Z' })
    expect(nextDay.quoteFingerprint).not.toBe(morning.quoteFingerprint)
    expect(nextDay.deliveryFee).toBe(morning.deliveryFee)
  })

  it('fingerprints two different refusals differently', () => {
    expect(quote({ destination: null }).quoteFingerprint)
      .not.toBe(quote({ destination: { areaName: 'Farwaniya', address: 'Block 2', phone: '00123456' } }).quoteFingerprint)
    expect(quote({ now: CUTOFF_NOW }).quoteFingerprint)
      .not.toBe(quote({ now: CLOSED_NOW }).quoteFingerprint)
  })
})

const PAIRED_SCENARIOS: Array<[string, Partial<EvaluateDeliveryQuotationInput>]> = [
  ['open eligible active area', {}],
  ['free delivery exactly at threshold', { eligibleAmount: '8.000' }],
  ['free delivery above threshold', { eligibleAmount: '10.000' }],
  ['one fils below free threshold', { eligibleAmount: '7.999' }],
  ['eligible amount exactly at minimum', { eligibleAmount: '3.000' }],
  ['below minimum with shortfall', { eligibleAmount: '2.500' }],
  ['area by English label', { destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' } }],
  ['area by Arabic label', { destination: { areaName: 'السالمية', address: 'Block 2', phone: '00123456' } }],
  ['area by padded mixed-case label', { destination: { areaName: '  sAlMiYa ', address: 'Block 2', phone: '00123456' } }],
  ['unknown area label', { destination: { areaName: 'Farwaniya', address: 'Block 2', phone: '00123456' } }],
  ['inactive area id', { destination: { ...destination, areaId: OLD_SALMIYA.id } }],
  ['area id and label together', { destination: { ...destination, areaName: 'Salmiya' } }],
  ['destination missing', { destination: null }],
  ['address missing', { destination: { areaId: SALMIYA.id, phone: '00123456' } }],
  ['phone missing', { destination: { areaId: SALMIYA.id, address: 'Block 2' } }],
  ['preparation cutoff', { now: CUTOFF_NOW }],
  ['closed after hours', { now: CLOSED_NOW }],
  ['closed before opening', { now: '2026-12-20T06:59:00.000Z' }],
  ['opening boundary', { now: '2026-12-20T07:00:00.000Z' }],
  ['unavailable time zone', { timeZone: null }],
  ['inactive policy explicit manual fee', { policy: { revision: 5, isActive: false, weeklyHours: ALL_CLOSED_WEEK }, manualFee: '0.400', destination: null }],
  ['absent policy manual zero', { policy: null, destination: null }],
  ['manual explicit zero fee', { policy: null, manualFee: '0.000', destination: null }],
  ['dated closure replacement', { now: '2026-12-31T12:00:00.000Z', exceptions: [{ localDate: '2026-12-31', hours: { mode: 'closed' } }] }],
  ['dated all-day override', { policy: { revision: 4, isActive: true, weeklyHours: ALL_CLOSED_WEEK }, exceptions: [{ localDate: '2026-12-31', hours: { mode: 'all_day' } }], now: '2026-12-31T12:00:00.000Z' }],
  ['all-day weekly calendar', { policy: { revision: 1, isActive: true, weeklyHours: ALL_DAY_WEEK }, now: '2026-12-20T20:00:00.000Z' }],
  ['second area above minimum', { destination: { areaId: HAWALLI.id, address: 'Street 1', phone: '555' }, eligibleAmount: '4.000' }],
  ['second area below minimum', { destination: { areaId: HAWALLI.id, address: 'Street 1', phone: '555' }, eligibleAmount: '3.500' }],
  ['area without minimum small basket', { destination: { areaId: TINY_AREA.id, address: 'Street 1', phone: '555' }, eligibleAmount: '0.100' }],
  ['ambiguous active area label', { areas: [SALMIYA, DUPLICATE_SALMIYA], destination: { areaName: 'Salmiya', address: 'Block 2', phone: '00123456' } }],
  ['tariff below minimum threshold', { areas: [BAD_THRESHOLD_AREA], destination: { ...destination, areaId: BAD_THRESHOLD_AREA.id } }],
  ['malformed tariff fee', { areas: [BAD_FEE_AREA], destination: { ...destination, areaId: BAD_FEE_AREA.id } }],
]

describe('US2 paired POS and Restaurant Orders quotation scenarios', () => {
  it.each(PAIRED_SCENARIOS)('obtains the same quotation on both surfaces: %s', (_name, overrides) => {
    const base = input(overrides)
    const pos = evaluateDeliveryQuotation({ ...base, surface: 'pos' })
    const restaurantOrders = evaluateDeliveryQuotation({ ...base, surface: 'restaurant_orders' })
    expect(pos).toEqual(restaurantOrders)
    expect(pos.quoteFingerprint).toBe(restaurantOrders.quoteFingerprint)
  })
})
