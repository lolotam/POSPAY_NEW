import { createHash } from 'node:crypto'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { historicalBatch, legacyQuantity, netSubmitted, onKitchenScreen } from '@/lib/pos/restaurant-preparation'
import { publicOrderNumber } from './contracts'

type Scope = { tenantId: string, branchId: string, orderTypes: readonly RestaurantOrderType[] }
export type Portion = {
  id: string, restaurantOrderItemId: string, status: 'pending' | 'preparing' | 'ready' | 'cancelled' | 'served',
  submittedQuantity: number | null, legacyBaselineQuantity: number | null, voidedQuantity: number,
  remainingQuantity?: number, collected?: boolean, portionLeftScreenAt?: Date | null,
}
type Batch = {
  id: string, createdAt: Date, batchNo: number | null, leftScreenAt: Date | null,
  offlineHandoff: string | null, items: Portion[],
}
export type Coverage = {
  kitchenOrderId: string, kitchenOrderItemId: string, restaurantOrderItemId: string, coveredQuantity: number
}
export type UnsentLine = { restaurantOrderItemId: string, quantity: number }
export type ReadinessEvidence = {
  preparationRevision: number, readyCycle: number, readySince: Date | null, readySinceMicros?: string | null
}
export type Evaluation = {
  orderId: string, orderNo: string, state: 'preparing' | 'ready', coverage: Coverage[], submittedAt: Date,
  readyCycle: number, readySince: Date | null, preparationRevision: number, readySinceMicros: string | null
}
export type OrderReadinessEvaluation = {
  state: 'preparing' | 'ready' | 'inactive', coverage: Coverage[], unsent: UnsentLine[], coverageDigest: string,
  submittedAt: Date | null,
}
export type PreparationOrder = {
  tenantId: string, branchId: string, id: string, orderType: RestaurantOrderType, orderNo: string | null,
  status: string, commercial: 'unbilled' | 'live' | 'blocked', underReview: boolean,
  items: { id: string, quantity: number, returnedQuantity?: number, returnAmbiguous?: boolean }[],
  kitchenOrders: Batch[], returnAmbiguous?: boolean,
  readiness?: ReadinessEvidence | null,
}

const quantity = (value: number) => Number.isSafeInteger(value) && value >= 0
const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export function computeCoverageDigest(
  state: 'preparing' | 'ready' | 'inactive', coverage: readonly Coverage[], unsent: readonly UnsentLine[],
): string {
  const sortedCoverage = [...coverage].sort((a, b) =>
    compareText(a.kitchenOrderId, b.kitchenOrderId)
    || compareText(a.kitchenOrderItemId, b.kitchenOrderItemId)
    || compareText(a.restaurantOrderItemId, b.restaurantOrderItemId))
  const unsentRows = unsent
    .filter(line => line.quantity > 0)
    .sort((a, b) => compareText(a.restaurantOrderItemId, b.restaurantOrderItemId))
    .map(line => [line.restaurantOrderItemId, line.quantity])
  if (state === 'inactive') {
    return sha256('cd-coverage:v1:inactive\n' + JSON.stringify(unsentRows))
  }
  const coverageRows = sortedCoverage.map(entry => [
    entry.kitchenOrderId, entry.kitchenOrderItemId, entry.restaurantOrderItemId, entry.coveredQuantity,
  ])
  if (unsentRows.length === 0) {
    return sha256('cd-coverage:v1\n' + JSON.stringify(coverageRows))
  }
  return sha256('cd-coverage:v1\n' + JSON.stringify({ coverage: coverageRows, unsent: unsentRows }))
}

type EvaluationResult = { evaluation: Evaluation, unsent: UnsentLine[] }
type ActiveAllocation = {
  kitchenOrderId: string, kitchenOrderItemId: string, restaurantOrderItemId: string,
  net: number, submittedAt: Date,
}

function evaluate(order: PreparationOrder): EvaluationResult | null {
  const number = publicOrderNumber.safeParse(order.orderNo)
  if (!number.success || order.underReview !== false || !['open', 'closed', 'completed'].includes(order.status)
    || !(order.commercial === 'live' || (order.commercial === 'unbilled' && order.status !== 'completed'))) return null
  if (order.returnAmbiguous === true) return null
  for (const line of order.items) {
    if (line.returnAmbiguous === true) return null
    if (line.returnedQuantity !== undefined && (!quantity(line.returnedQuantity) || line.returnedQuantity > line.quantity)) return null
  }
  const sources = new Map(order.items.map(line => [line.id, line.quantity]))
  if (sources.size !== order.items.length || order.items.some(line => !quantity(line.quantity))) return null
  const returned = new Map<string, number>()
  for (const line of order.items) {
    if (line.returnedQuantity !== undefined && line.returnedQuantity > 0) returned.set(line.id, line.returnedQuantity)
  }
  const unsent = new Map(sources)
  const carriers = new Set<string>(), seen = new Set<string>(), batches = new Set<string>()
  const activeReady = new Map<string, ActiveAllocation[]>()
  const activePreparing = new Map<string, ActiveAllocation[]>()
  const completed = new Map<string, number>()
  const work = order.kitchenOrders.flatMap(batch => {
    const historical = historicalBatch(order.status, order.orderType, batch.batchNo,
      batch.items.some(i => i.submittedQuantity === null && i.legacyBaselineQuantity === null))
    const batchActive = onKitchenScreen({ ...batch, historical })
    return batch.items.map(item => ({ batch, item, active: batchActive && (item.portionLeftScreenAt ?? null) === null }))
  })
  for (const batch of order.kitchenOrders) {
    if (batches.has(batch.id) || !Number.isFinite(batch.createdAt.getTime())) return null
    batches.add(batch.id)
    if (batch.offlineHandoff !== null && !['not_handed', 'handed', 'resolved'].includes(batch.offlineHandoff)) return null
  }
  work.sort((a, b) => a.batch.createdAt.getTime() - b.batch.createdAt.getTime()
    || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0))
  for (const { batch, item, active } of work) {
    const { id, restaurantOrderItemId: line, submittedQuantity: sent, legacyBaselineQuantity: frozen } = item
    const source = sources.get(line)
    if (seen.has(id) || source === undefined || !quantity(item.voidedQuantity)) return null
    seen.add(id)
    if (sent !== null && (!quantity(sent) || !sent || frozen !== null)) return null
    const baseline = sent === null ? legacyQuantity(carriers, line, source, frozen) : null
    const net = netSubmitted(sent, baseline, item.voidedQuantity)
    if (!quantity(net) || (item.remainingQuantity !== undefined && item.remainingQuantity !== net)) return null
    const currentUnsent = unsent.get(line)
    if (currentUnsent === undefined) return null
    const left = currentUnsent - net
    if (left < 0) return null
    unsent.set(line, left)
    if (!active || !net || item.collected || item.status === 'served' || item.status === 'cancelled') {
      if (item.status !== 'cancelled') completed.set(line, (completed.get(line) ?? 0) + net)
      continue
    }
    if (!['pending', 'preparing', 'ready'].includes(item.status)) return null
    const entry: ActiveAllocation = {
      kitchenOrderId: batch.id, kitchenOrderItemId: id, restaurantOrderItemId: line,
      net, submittedAt: batch.createdAt,
    }
    const bucket = item.status === 'ready' ? activeReady : activePreparing
    const existing = bucket.get(line)
    if (existing) existing.push(entry)
    else bucket.set(line, [entry])
  }
  for (const [line, returnedQty] of returned) {
    const sourceQty = sources.get(line)
    if (sourceQty === undefined) return null
    if (returnedQty >= sourceQty) {
      activeReady.delete(line)
      activePreparing.delete(line)
      unsent.set(line, 0)
      continue
    }
    const ready = activeReady.get(line) ?? []
    const preparing = activePreparing.get(line) ?? []
    const readySum = ready.reduce((sum, entry) => sum + entry.net, 0)
    const preparingSum = preparing.reduce((sum, entry) => sum + entry.net, 0)
    const unsentQty = unsent.get(line) ?? 0
    const completedSum = completed.get(line) ?? 0
    const nonEmpty = [readySum > 0, preparingSum > 0, unsentQty > 0, completedSum > 0].filter(Boolean).length
    if (nonEmpty > 1) return null
    const deduct = (entries: ActiveAllocation[], amount: number) => {
      let remaining = amount
      for (let index = entries.length - 1; index >= 0 && remaining > 0; index -= 1) {
        const entry = entries[index]
        if (!entry) continue
        const take = Math.min(entry.net, remaining)
        entry.net -= take
        remaining -= take
      }
      return entries.filter(entry => entry.net > 0)
    }
    if (readySum > 0) {
      if (readySum < returnedQty) return null
      const surviving = deduct(ready, returnedQty)
      if (surviving.length > 0) activeReady.set(line, surviving)
      else activeReady.delete(line)
    } else if (preparingSum > 0) {
      if (preparingSum < returnedQty) return null
      const surviving = deduct(preparing, returnedQty)
      if (surviving.length > 0) activePreparing.set(line, surviving)
      else activePreparing.delete(line)
    } else if (unsentQty > 0) {
      if (unsentQty < returnedQty) return null
      unsent.set(line, unsentQty - returnedQty)
    } else if (completedSum > 0) {
      if (completedSum < returnedQty) return null
    } else {
      return null
    }
  }
  const surviving = [
    ...Array.from(activeReady.values()).flat(),
    ...Array.from(activePreparing.values()).flat(),
  ]
  surviving.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime()
    || compareText(a.kitchenOrderItemId, b.kitchenOrderItemId))
  if (surviving.length === 0) return null
  const submittedAt = surviving[0]?.submittedAt
  if (!submittedAt) return null
  const coverage: Coverage[] = surviving.map(entry => ({
    kitchenOrderId: entry.kitchenOrderId, kitchenOrderItemId: entry.kitchenOrderItemId,
    restaurantOrderItemId: entry.restaurantOrderItemId, coveredQuantity: entry.net,
  }))
  const allReady = activePreparing.size === 0
  const ready = allReady && !Array.from(unsent.values()).some(q => q > 0)
  const state = ready ? 'ready' : 'preparing'
  const unsentLines = Array.from(unsent.entries())
    .filter(([, value]) => value > 0)
    .map(([restaurantOrderItemId, value]) => ({ restaurantOrderItemId, quantity: value }))
    .sort((a, b) => compareText(a.restaurantOrderItemId, b.restaurantOrderItemId))
  return {
    evaluation: {
      orderId: order.id, orderNo: number.data, submittedAt, coverage, state,
      readyCycle: order.readiness?.readyCycle ?? 0,
      readySince: state === 'ready' ? (order.readiness?.readySince ?? null) : null,
      preparationRevision: order.readiness?.preparationRevision ?? 0,
      readySinceMicros: state === 'ready' ? (order.readiness?.readySinceMicros ?? null) : null,
    },
    unsent: unsentLines,
  }
}

const compareCoverage = (a: Coverage, b: Coverage) =>
  compareText(a.kitchenOrderId, b.kitchenOrderId)
  || compareText(a.kitchenOrderItemId, b.kitchenOrderItemId)
  || compareText(a.restaurantOrderItemId, b.restaurantOrderItemId)

export function evaluateOrderReadiness(order: PreparationOrder): OrderReadinessEvaluation {
  const evaluated = evaluate(order)
  if (!evaluated) {
    return {
      state: 'inactive', coverage: [], unsent: [],
      coverageDigest: computeCoverageDigest('inactive', [], []),
      submittedAt: null,
    }
  }
  const sortedCoverage = [...evaluated.evaluation.coverage].sort(compareCoverage)
  const sortedUnsent = [...evaluated.unsent].sort((a, b) =>
    compareText(a.restaurantOrderItemId, b.restaurantOrderItemId))
  return {
    state: evaluated.evaluation.state, coverage: sortedCoverage, unsent: sortedUnsent,
    coverageDigest: computeCoverageDigest(evaluated.evaluation.state, sortedCoverage, sortedUnsent),
    submittedAt: evaluated.evaluation.submittedAt,
  }
}

// Internal preparation evidence only. Financial allocation and public mapping remain separate.
export function projectPreparation(scope: Scope, orders: readonly PreparationOrder[]) {
  const byNumber = new Map<string, Evaluation | null>()
  const seen = new Set<string>(), duplicates = new Set<string>()
  for (const order of orders) {
    if (order.tenantId !== scope.tenantId || order.branchId !== scope.branchId || !scope.orderTypes.includes(order.orderType)) continue
    if (seen.has(order.id)) duplicates.add(order.id)
    seen.add(order.id)
    const row = evaluate(order)?.evaluation
    if (row) byNumber.set(row.orderNo, byNumber.has(row.orderNo) ? null : row)
  }
  return Array.from(byNumber.values()).filter((row): row is Evaluation => !!row && !duplicates.has(row.orderId))
}
