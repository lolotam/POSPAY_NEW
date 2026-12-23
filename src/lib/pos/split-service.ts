/**
 * Service evidence of a split part.
 *
 * The accepted service of a bill is allocated once across its parts. Every
 * part keeps its share and the eligible merchandise base of its lines; a
 * tracked bill always carries that evidence, while a legacy split keeps the
 * old shape (null columns, no service headers).
 */
import { compareMoneyExact, fromMinor, toMinor } from '@/lib/money'
import { hasServiceSnapshot } from './restaurant-service-charge'

const ZERO = BigInt(0)

export interface SplitServiceOrder {
  orderType: string
  servicePolicyRevision: number | null
  serviceRateBps: number | null
  serviceBase: string | null
  serviceAmount: string | null
  serviceCurrency: string | null
  serviceRemovalId: string | null
}

export interface SplitServicePart {
  serviceAmount: string | null
}

export interface SplitServiceLine {
  serviceEligibleBase: string | null
}

export interface SplitPartServiceEvidence {
  servicePolicyRevision: number
  serviceRateBps: number
  serviceBase: string
  serviceAmount: string
  serviceRemovalId: string | null
}

export interface SplitPartServiceTerms {
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number
  servicePolicyRevision?: string
  serviceRemovalId?: string
}

export interface SplitServiceSubmission {
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number
  servicePolicyRevision?: string
  serviceRemovalId?: string
}

export interface SplitServiceRefusal {
  message: string
  status: number
  code: string
}

/** The sum of the stored eligible merchandise bases of the lines of a part. */
export function splitPartServiceBase(lines: readonly SplitServiceLine[], currency: string) {
  const units = lines.reduce((total, line) =>
    total + (line.serviceEligibleBase != null ? toMinor(line.serviceEligibleBase, currency) : ZERO), ZERO)
  return fromMinor(units, currency)
}

/** The accepted service evidence of a part; null for a legacy order without a policy snapshot. */
export function splitPartServiceEvidence(
  order: SplitServiceOrder,
  part: SplitServicePart,
  lines: readonly SplitServiceLine[],
  currency: string,
): SplitPartServiceEvidence | null {
  if (!hasServiceSnapshot(order)) return null
  return {
    servicePolicyRevision: order.servicePolicyRevision as number,
    serviceRateBps: order.serviceRateBps as number,
    serviceBase: splitPartServiceBase(lines, currency),
    serviceAmount: part.serviceAmount ?? fromMinor(ZERO, currency),
    serviceRemovalId: order.serviceRemovalId ?? null,
  }
}

/** The protected payment terms of a part: the sale body and attempt terms shape. */
export function splitPartServiceTerms(
  order: SplitServiceOrder,
  part: SplitServicePart,
  lines: readonly SplitServiceLine[],
  currency: string,
): SplitPartServiceTerms {
  const evidence = splitPartServiceEvidence(order, part, lines, currency)
  if (!evidence) return {}
  return {
    serviceAmount: evidence.serviceAmount,
    serviceBase: evidence.serviceBase,
    serviceRateBps: evidence.serviceRateBps,
    servicePolicyRevision: String(evidence.servicePolicyRevision),
    ...(evidence.serviceRemovalId ? { serviceRemovalId: evidence.serviceRemovalId } : {}),
  }
}

/** The service header fields of the invoice of a part. */
export function splitPartServiceSaleHeader(
  order: SplitServiceOrder,
  part: SplitServicePart,
  lines: readonly SplitServiceLine[],
  currency: string,
): Partial<SplitPartServiceEvidence> {
  const evidence = splitPartServiceEvidence(order, part, lines, currency)
  if (!evidence) return {}
  return {
    servicePolicyRevision: evidence.servicePolicyRevision,
    serviceRateBps: evidence.serviceRateBps,
    serviceBase: evidence.serviceBase,
    serviceAmount: evidence.serviceAmount,
    serviceRemovalId: evidence.serviceRemovalId,
  }
}

/**
 * Compares client supplied service evidence of a part with the stored evidence.
 *
 * A positive amount on an ineligible or legacy part is refused as not allowed;
 * every other divergence is a service charge mismatch.
 */
export function verifySplitPartService(
  expected: SplitPartServiceEvidence | null,
  eligible: boolean,
  submitted: SplitServiceSubmission,
): SplitServiceRefusal | null {
  const given = submitted.serviceAmount !== undefined || submitted.serviceBase !== undefined ||
    submitted.serviceRateBps !== undefined || submitted.servicePolicyRevision !== undefined ||
    submitted.serviceRemovalId !== undefined
  const positive = submitted.serviceAmount !== undefined && compareMoneyExact(submitted.serviceAmount, '0') > 0
  if (positive && (!expected || !eligible)) {
    return { message: 'Service charge not allowed', status: 400, code: 'SERVICE_CHARGE_INELIGIBLE' }
  }
  if (!expected) {
    return given ? { message: 'Service charge mismatch', status: 409, code: 'SERVICE_CHARGE_MISMATCH' } : null
  }
  const same = (value: string | undefined, expectedValue: string) =>
    value === undefined || compareMoneyExact(value, expectedValue) === 0
  if (!same(submitted.serviceAmount, expected.serviceAmount) ||
    !same(submitted.serviceBase, expected.serviceBase) ||
    (submitted.serviceRateBps !== undefined && submitted.serviceRateBps !== expected.serviceRateBps) ||
    (submitted.servicePolicyRevision !== undefined &&
      submitted.servicePolicyRevision !== String(expected.servicePolicyRevision)) ||
    (submitted.serviceRemovalId !== undefined &&
      submitted.serviceRemovalId !== (expected.serviceRemovalId ?? undefined))) {
    return { message: 'Service charge mismatch', status: 409, code: 'SERVICE_CHARGE_MISMATCH' }
  }
  return null
}
