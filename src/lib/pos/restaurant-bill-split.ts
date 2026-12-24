import { compareMoneyExact, fromMinor, mulMoney, toDbAmount, toMinor } from '@/lib/money'

const zero = BigInt(0)
const one = BigInt(1)
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, zero)

export class SplitError extends Error {}

function requireSplit(valid: boolean, code = 'INVALID_SPLIT'): asserts valid {
  if (!valid) throw new SplitError(code)
}

export function fraction(n: bigint, d: bigint) {
  requireSplit(n > zero && d > zero)
  let a = n
  let b = d
  while (b) [a, b] = [b, a % b]
  const numerator = String(n / a)
  const denominator = String(d / a)
  requireSplit(numerator.length <= 128 && denominator.length <= 128, 'SPLIT_QUANTITY_OVERFLOW')
  return { numerator, denominator }
}

// Inputs are ordered by stable part number. Saturated shares leave the
// active set before any fractional remainders are compared.
export function distribute(amount: bigint, weights: bigint[], capacities = weights.map(() => amount)) {
  requireSplit(amount >= zero && capacities.length === weights.length &&
    weights.every((w, i) => w >= zero && capacities[i] >= zero))
  const result = weights.map(() => zero)
  let active = weights.map((_, i) => i).filter(i => weights[i] > zero)
  let left = amount
  while (left > zero) {
    const total = sum(active.map(i => weights[i]))
    requireSplit(total > zero, 'SPLIT_CAPACITY')
    const full = active.filter(i => left * weights[i] >= capacities[i] * total)
    if (full.length) {
      for (const i of full) {
        result[i] = capacities[i]
        left -= capacities[i]
      }
      active = active.filter(i => !full.includes(i))
      continue
    }
    const remainders = active.map(i => {
      result[i] = left * weights[i] / total
      return { i, r: left * weights[i] % total }
    }).sort((a, b) => a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1)
    const extras = Number(amount - sum(result))
    for (const { i } of remainders.slice(0, extras)) result[i] += one
    break
  }
  requireSplit(sum(result) === amount)
  return result
}

export interface SplitSource {
  id: string
  quantity: number
  residual?:{numerator:string;denominator:string;gross:string;mills:bigint}
  unitPrice: string
  discount: string
  taxes: { id: string; included: boolean; amount: string; [key: string]: unknown }[]
  cost: string | null
  trackStock: boolean
  trackSerialNumbers: boolean
  isGiftCard?: boolean
  serviceEligibleBase?: string
  notes?: string | null
  modifiers?: unknown
  performers?: unknown
}

export type Allocation =
  | { mode: 'equal'; partCount: number }
  | { mode: 'item'; parts: { partNo?: number; lines: { restaurantOrderItemId: string; quantity: string }[] }[] }

export function allocateBill(currency: string, sources: SplitSource[], tip: string, request: Allocation, merge=false, service?: string) {
  const count = request.mode === 'equal' ? request.partCount : request.parts.length
  requireSplit(Number.isInteger(count) && (count >= 2 || (merge && count===1)) && count <= 50 && sources.length > 0 && sources.length <= 200)
  const indices = Array.from({ length: count }, (_, i) => i)
  const byId = new Map(sources.map(source => [source.id, source]))
  requireSplit(byId.size === sources.length)
  const serviceTracked = service !== undefined || sources.some(source => source.serviceEligibleBase !== undefined)
  const serviceUnits = service === undefined ? zero : exactSplitMinor(service, currency)
  const assignments = indices.map(i => {
    const quantities = new Map<string, bigint>()
    if (request.mode === 'item') {
      const part = request.parts[i]
      requireSplit((part.partNo ?? i + 1) === i + 1 && part.lines.length > 0 && part.lines.length <= 200)
      for (const { restaurantOrderItemId: id, quantity } of part.lines) {
        requireSplit(byId.has(id) && !quantities.has(id) && typeof quantity === 'string')
        requireSplit(/^[1-9]\d{0,9}$/.test(quantity), byId.get(id)?.isGiftCard ? 'SPLIT_GIFT_CARD' : 'INVALID_SPLIT')
        quantities.set(id, BigInt(quantity))
      }
    }
    return quantities
  })
  requireSplit(request.mode === 'equal' ? count * sources.length <= 2000 :
    assignments.reduce((n, a) => n + a.size, 0) <= 2000, 'SPLIT_LINE_LIMIT')

  const db = (value: bigint, digits = 11) => toDbAmount(fromMinor(value, currency), currency, digits)
  const money = (value: string) => exactSplitMinor(value, currency)
  let cursor = 0
  function equal(value: bigint) {
    const n = BigInt(count)
    const extra = Number(value % n)
    const shares = indices.map(i => value / n + BigInt((i + count - cursor) % count < extra ? 1 : 0))
    cursor = (cursor + extra) % count
    return shares
  }

  const rows = [...sources].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(source => {
    requireSplit(Number.isSafeInteger(source.quantity) && source.quantity > 0 && source.quantity <= 999999999)
    requireSplit(/^\d{1,11}(\.\d{1,3})?$/.test(source.unitPrice))
    const q = BigInt(source.residual?.numerator??source.quantity)
    const denominator=BigInt(source.residual?.denominator??1)
    requireSplit(!source.isGiftCard || ((request.mode !== 'equal' || count === 1) &&
      q % denominator === zero && (source.residual?.mills ?? zero) % BigInt(1000) === zero), 'SPLIT_GIFT_CARD')
    const weights = assignments.map(a => request.mode === 'equal' ? one : (a.get(source.id)??zero)*denominator)
    const weight = sum(weights)
    requireSplit(request.mode === 'equal' || weight === q, 'SPLIT_COVERAGE')
    const gross = money(source.residual?.gross??mulMoney(source.unitPrice, String(q), currency))
    db(gross)
    const discount = money(source.discount)
    const taxes = source.taxes.map(t => money(t.amount))
    const net = gross - discount - sum(taxes.filter((_, k) => source.taxes[k].included))
    requireSplit(net >= zero)
    const sourceEligible = source.serviceEligibleBase === undefined ? null : money(source.serviceEligibleBase)
    const grossShares = distribute(gross, weights)
    const discounts = distribute(discount, weights, request.mode === 'item' ? grossShares : undefined)
    const bases = request.mode === 'equal' ? equal(net) : grossShares.map((g, i) => g - discounts[i])
    const capacity = [...bases]
    const components = taxes.map((amount, k) => {
      if (request.mode === 'equal') return equal(amount)
      const included = source.taxes[k].included
      const shares = distribute(amount, sum(bases) ? bases : weights, included ? capacity : undefined)
      if (included) indices.forEach(i => { capacity[i] -= shares[i] })
      return shares
    })
    requireSplit(source.cost === null || /^\d{1,13}(\.\d{1,12})?$/.test(source.cost))
    const costs = source.cost === null ? null : distribute(toMinor(source.cost, currency), weights)
    const indivisible = source.trackSerialNumbers
    const ticks = source.residual ? source.residual.mills/BigInt(indivisible?1000:1) : q * BigInt(indivisible ? 1 : 1000)
    // For item splits, capacity already excludes the allocated discount
    // and included tax. Keep the equal-split cursor and explicit exceptions.
    const netShares = request.mode === 'item' ? capacity : bases
    const eligibleShares = source.isGiftCard ? weights.map(() => zero)
      : sourceEligible === null || sourceEligible === net ? netShares
      : distribute(sourceEligible, request.mode === 'item' && net > zero ? netShares : weights)
    const eligibility = indices.map(() => zero)
    let cumulative = zero
    const shares = indices.map(i => {
      if (!weights[i]) return null
      const before = ticks * cumulative / weight
      cumulative += weights[i]
      const posted = (ticks * cumulative / weight - before) * BigInt(indivisible ? 1000 : 1)
      const tax = sum(components.map(c => c[i]))
      const included = sum(components.map((c, k) => source.taxes[k].included ? c[i] : zero))
      const base = bases[i] + (request.mode === 'equal' ? included : zero)
      const exact = fraction(q * weights[i], weight*denominator)
      const eligible = eligibleShares[i]
      eligibility[i] = eligible
      return {
        restaurantOrderItemId: source.id, quantityNumerator: exact.numerator, quantityDenominator: exact.denominator,
        postingQuantity: `${posted / BigInt(1000)}.${String(posted % BigInt(1000)).padStart(3, '0')}`,
        grossAmount: db(base + discounts[i]),
        discountAmount: db(discounts[i]), taxAmount: db(tax, 13), total: db(base + tax - included),
        taxBreakdown: source.taxes.map((t, k) => ({ ...t, amount: db(components[k][i], 13) })),
        allocatedCost: costs ? db(costs[i], 13) : null,
        ...(serviceTracked ? { serviceEligibleBase: db(eligible) } : {}),
        notes: source.notes, modifiers: source.modifiers, performers: source.performers,
      }
    })
    return { shares, eligibility }
  })
  const groups = indices.map(i => rows.map(r => r.shares[i]).filter(line => line !== null))
  const gross = groups.map(lines => sum(lines.map(l => money(l.grossAmount))))
  const discount = groups.map(lines => sum(lines.map(l => money(l.discountAmount))))
  const bases = gross.map((g, i) => g - discount[i])
  // Station 5.1: accepted service is allocated after the merchandise and tax
  // contributions, with the same cursor, and before the voluntary tip.
  const serviceWeights = indices.map(i => sum(rows.map(row => row.eligibility[i])))
  const services = serviceTracked
    ? (request.mode === 'equal'
      ? equal(serviceUnits)
      : distribute(serviceUnits, sum(serviceWeights) > zero ? serviceWeights : indices.map(() => one)))
    : indices.map(() => zero)
  const tips = request.mode === 'equal' ? equal(money(tip)) :
    distribute(money(tip), sum(bases) ? bases : sum(gross) ? gross : indices.map(() => one))
  return groups.map((lines, i) => {
    const total = sum(lines.map(l => money(l.total))) + services[i] + tips[i]
    requireSplit(merge || request.mode !== 'equal' || total > zero, 'SPLIT_TOO_SMALL')
    return {
      partNo: i + 1, mode: request.mode, subtotal: db(gross[i]), discountAmount: db(discount[i]),
      taxAmount: db(sum(lines.map(l => money(l.taxAmount)))), tipAmount: db(tips[i]),
      ...(serviceTracked ? { serviceAmount: db(services[i]) } : {}), total: db(total), lines,
    }
  })
}

function exactSplitMinor(value: string, currency: string) {
  requireSplit(/^\d{1,13}(\.\d{1,3})?$/.test(value))
  const units = toMinor(value, currency)
  requireSplit(compareMoneyExact(value, fromMinor(units, currency)) === 0, 'SPLIT_PRECISION')
  return units
}

export function splitDeliveryFee(
  order: Pick<import('./restaurant-bill').Bill, 'orderType' | 'deliveryPolicyState' | 'deliveryFee'>,
): string {
  if (order.orderType !== 'delivery') return '0'
  requireSplit(order.deliveryPolicyState !== 'draft' && order.deliveryPolicyState !== 'unclassified',
    'SPLIT_DELIVERY_FEE')
  return order.deliveryFee ?? '0'
}

export function allocateDeliveryFee(
  currency: string,
  fee: string,
  issued: { deliveryFee: string }[],
  unpaid: { total: string; tipAmount: string; deliveryFee?: string }[],
  equal: boolean,
) {
  const money = (value: string) => exactSplitMinor(value, currency)
  const remaining = money(fee) - sum(issued.map(part => money(part.deliveryFee)))
  requireSplit(remaining >= zero && unpaid.length > 0, 'SPLIT_DELIVERY_FEE')

  // Parts arrive in part-number order, which breaks ties in distribute.
  const excludingFee = unpaid.map(part => money(part.total) - money(part.deliveryFee ?? '0'))
  const merchandise = excludingFee.map((total, i) => total - money(unpaid[i].tipAmount))
  const weights = equal || !sum(merchandise) ? unpaid.map(() => one) : merchandise
  const db = (units: bigint) => toDbAmount(fromMinor(units, currency), currency, 11)
  return distribute(remaining, weights).map((share, i) => ({
    deliveryFee: db(share),
    total: db(excludingFee[i] + share),
  }))
}

export type ResidualLine={
  restaurantOrderItemId:string;quantityNumerator:string;quantityDenominator:string;postingQuantity:string
  grossAmount:string;discountAmount:string;taxBreakdown:unknown;allocatedCost:string|null;serviceEligibleBase?:string|null
}

export function residualSources(currency:string,sources:SplitSource[],lines:ResidualLine[]):SplitSource[]{
  const total=(values:string[])=>fromMinor(sum(values.map(v=>toMinor(v,currency))),currency)
  return sources.flatMap(source=>{
    const rows=lines.filter(l=>l.restaurantOrderItemId===source.id)
    if(!rows.length)return []
    let n=zero,d=one
    const taxes=new Map<string,SplitSource['taxes'][number]>()
    for(const row of rows){
      const a=BigInt(row.quantityNumerator),b=BigInt(row.quantityDenominator)
      const reduced=fraction(n*b+a*d,d*b)
      n=BigInt(reduced.numerator)
      d=BigInt(reduced.denominator)
      for(const tax of row.taxBreakdown as SplitSource['taxes']){
        taxes.set(tax.id,{...tax,amount:total([taxes.get(tax.id)?.amount??'0',tax.amount])})
      }
    }
    const eligible=rows.filter(r=>r.serviceEligibleBase!=null)
    const {serviceEligibleBase:_dropped,...base}=source
    void _dropped
    return [{...base,...(eligible.length?{serviceEligibleBase:total(eligible.map(r=>r.serviceEligibleBase as string))}:{}),
      discount:total(rows.map(r=>r.discountAmount)),taxes:[...taxes.values()],
      cost:rows.every(r=>r.allocatedCost===null)?null:total(rows.map(r=>r.allocatedCost??'0')),
      residual:{...fraction(n,d),gross:total(rows.map(r=>r.grossAmount)),
        mills:sum(rows.map(r=>toMinor(r.postingQuantity,'KWD')))}}]
  })
}
