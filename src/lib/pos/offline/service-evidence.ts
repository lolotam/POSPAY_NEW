import { compareMoneyExact, isSupportedCurrency, roundMoney } from '@/lib/money'
import {
  GCC_SERVICE_CURRENCIES,
  SERVICE_CHARGE_BPS_MAX,
  formatServicePercentage,
} from '../restaurant-service-charge'

/**
 * Versioned service-charge evidence shared by the prepared register and the
 * server replay (plan section 6.1). The policy is part of the signed snapshot
 * and price proof; the bill digest binds the items, the eligible base, the
 * accepted rate/revision and the currency of the bill the cashier saw.
 */
export const OFFLINE_SERVICE_EVIDENCE_VERSION = 1 as const

export interface OfflineServicePolicy {
  version: typeof OFFLINE_SERVICE_EVIDENCE_VERSION
  enabled: boolean
  percentage: string
  rateBps: number
  revision: number
  currency: string
  eligible: boolean
}

export interface OfflineServiceTenantFacts {
  businessType: string
  enabled: boolean
  rateBps: number | null
  revision: number
  currency: string
}

export function buildOfflineServicePolicy(input: OfflineServiceTenantFacts): OfflineServicePolicy | null {
  if (!GCC_SERVICE_CURRENCIES.some((currency) => currency === input.currency)) return null
  if (!Number.isSafeInteger(input.revision) || input.revision < 0) return null
  const rawRate = input.rateBps
  if (rawRate !== null && (!Number.isInteger(rawRate) || rawRate < 0 || rawRate > SERVICE_CHARGE_BPS_MAX)) return null
  const rateBps = input.enabled && rawRate !== null && rawRate > 0 ? rawRate : 0
  const active = rateBps > 0
  return {
    version: OFFLINE_SERVICE_EVIDENCE_VERSION,
    enabled: active,
    percentage: formatServicePercentage(rateBps),
    rateBps,
    revision: input.revision,
    currency: input.currency,
    eligible: input.businessType === 'restaurant',
  }
}

export function parseOfflineServicePolicy(value: unknown): OfflineServicePolicy | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const keys = ['version', 'enabled', 'percentage', 'rateBps', 'revision', 'currency', 'eligible']
  if (Object.keys(row).length !== keys.length || !keys.every((key) => Object.hasOwn(row, key))) return null
  if (row.version !== OFFLINE_SERVICE_EVIDENCE_VERSION) return null
  const enabled = row.enabled
  const eligible = row.eligible
  const rateBps = row.rateBps
  const revision = row.revision
  const currency = row.currency
  const percentage = row.percentage
  if (typeof enabled !== 'boolean' || typeof eligible !== 'boolean') return null
  if (typeof rateBps !== 'number' || !Number.isInteger(rateBps) || rateBps < 0 ||
      rateBps > SERVICE_CHARGE_BPS_MAX) return null
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return null
  if (typeof currency !== 'string' || !GCC_SERVICE_CURRENCIES.some((code) => code === currency)) return null
  if (typeof percentage !== 'string' || percentage !== formatServicePercentage(rateBps)) return null
  if (enabled !== (rateBps > 0)) return null
  return {
    version: OFFLINE_SERVICE_EVIDENCE_VERSION,
    enabled,
    percentage,
    rateBps,
    revision,
    currency,
    eligible,
  }
}

export interface OfflineBillEvidenceItem {
  id: string
  itemId: string | null
  quantity: number
  unitPrice: string
}

export interface OfflineBillEvidence {
  v: typeof OFFLINE_SERVICE_EVIDENCE_VERSION
  clientOrderId: string
  orderType: string
  items: OfflineBillEvidenceItem[]
  serviceBase: string
  serviceRateBps: number
  policyRevision: string
  currency: string
}

/**
 * Normalizes an evidence money string to the currency's own decimals, but only
 * when the value is already exact at that scale. A sub-minor value (a tampered
 * `10.004` in a 2-decimal currency) is kept verbatim, so the digest still
 * differs between the client and the server replay instead of silently
 * rounding the difference away.
 */
function canonicalEvidenceMoney(value: string, currency: string): string {
  if (!isSupportedCurrency(currency)) return value
  try {
    const rounded = roundMoney(value, currency)
    return compareMoneyExact(value, rounded) === 0 ? rounded : value
  } catch {
    return value
  }
}

export function canonicalBillEvidence(input: OfflineBillEvidence): string {
  const items = [...input.items]
    .filter((item) => item.quantity > 0)
    .map((item) => [
      item.id,
      item.itemId ?? null,
      item.quantity,
      canonicalEvidenceMoney(item.unitPrice, input.currency),
    ] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
  return JSON.stringify({
    v: input.v,
    clientOrderId: input.clientOrderId,
    orderType: input.orderType,
    items,
    serviceBase: canonicalEvidenceMoney(input.serviceBase, input.currency),
    serviceRateBps: input.serviceRateBps,
    policyRevision: input.policyRevision,
    currency: input.currency,
  })
}

export async function digestText(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function billEvidenceDigest(input: OfflineBillEvidence): Promise<string> {
  return digestText(canonicalBillEvidence(input))
}

export function billEvidenceFromBill(
  bill: {
    clientOrderId: string
    orderType: string
    items: readonly { id: string; itemId: string; quantity: number; unitPrice: string }[]
  },
  service: { base: string; rateBps: number; policyRevision: string; currency: string },
): OfflineBillEvidence {
  return {
    v: OFFLINE_SERVICE_EVIDENCE_VERSION,
    clientOrderId: bill.clientOrderId,
    orderType: bill.orderType,
    items: bill.items.map((item) => ({
      id: item.id,
      itemId: item.itemId ?? null,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
    })),
    serviceBase: service.base,
    serviceRateBps: service.rateBps,
    policyRevision: service.policyRevision,
    currency: service.currency,
  }
}


export interface OfflineRemovalAttempt {
  removedAmount?: string
  currency?: string
  serviceBase?: string
  serviceRateBps?: number
  policyRevision?: string
  beforeTotal?: string
  afterTotal?: string
  reason?: string
}

export interface OfflineRemovalCurrent {
  serviceAmount?: string
  serviceBase?: string
  serviceRateBps?: number | null
  percentage?: string | null
  policyRevision?: string | null
  removed?: boolean
  removalId?: string | null
  total?: string
  currency?: string
  updatedAt?: string
  orderType?: string
  status?: string
  splitMode?: string | null
  protectedPayment?: boolean
}

export interface OfflineRemovalEvidence {
  reasonCode?: string | null
  confirmed?: boolean
  removalId?: string
  removedAmount?: string
  currency?: string
  beforeTotal?: string
  afterTotal?: string
  policyRevision?: string | null
  updatedAt?: string
  total?: string
  attempted?: OfflineRemovalAttempt
  current?: OfflineRemovalCurrent
  restricted?: boolean
}

/** The canonical bill evidence of the locked server order and its accepted pricing. */
export function billEvidenceFromOrder(
  order: {
    clientOrderId: string | null
    id: string
    orderType: string
    servicePolicyRevision: number | null
  },
  priced: {
    lines: readonly { id: string; itemId: string | null; quantity: number; unitPrice: string }[]
    service: { base: string; rateBps: number | null; policyRevision: number | null; currency: string }
  },
): OfflineBillEvidence {
  const revision = priced.service.policyRevision ?? order.servicePolicyRevision
  return {
    v: OFFLINE_SERVICE_EVIDENCE_VERSION,
    clientOrderId: order.clientOrderId ?? order.id,
    orderType: order.orderType,
    items: priced.lines.map((line) => ({
      id: line.id,
      itemId: line.itemId ?? null,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    })),
    serviceBase: priced.service.base,
    serviceRateBps: priced.service.rateBps ?? 0,
    policyRevision: revision === null ? '' : String(revision),
    currency: priced.service.currency,
  }
}
