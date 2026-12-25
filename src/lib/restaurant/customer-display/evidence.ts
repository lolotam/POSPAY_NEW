import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm'
import type { Column } from 'drizzle-orm'
import { customerDisplayElevationClient, type TenantDb } from '@/lib/db/tenant-context'
import type { RestaurantOrderType } from '@/lib/pos/restaurant-order-type-policy'
import { legacyQuantity, netSubmitted } from '@/lib/pos/restaurant-preparation'
import { replacementPartId } from '@/lib/pos/restaurant-bill-split-id'
import { withScopeElevated } from '@/lib/branches/scope'
import {
  kitchenOrderItems, kitchenOrders, kitchenStationPortions, posOfflineActions, posOfflineReviews,
  restaurantBillParts, restaurantCustomerCollectionItems, restaurantCustomerDisplayReadiness,
  restaurantOrderItemVoids, restaurantOrderItems, restaurantOrders, saleItems, sales,
} from '@/lib/db/schema'
import type { Portion, PreparationOrder } from './projection'

// One array parameter per read, like the kitchen board (src/lib/pos/restaurant-kitchen.ts).
function matchesIds(column: Column, ids: readonly string[]) {
  return sql`${column} = ANY(${sql.param(ids)}::uuid[])`
}

const BIGINT_ZERO = BigInt(0)
const BIGINT_ONE = BigInt(1)
const BIGINT_NEG_ONE = BigInt(-1)

type Rational = { n: bigint; d: bigint }

function absBig(value: bigint): bigint {
  return value < BIGINT_ZERO ? -value : value
}

function gcd(left: bigint, right: bigint): bigint {
  let a = absBig(left), b = absBig(right)
  while (b !== BIGINT_ZERO) {
    const next = a % b
    a = b
    b = next
  }
  return a
}

function normalizeRational(value: Rational): Rational {
  if (value.n === BIGINT_ZERO) return { n: BIGINT_ZERO, d: BIGINT_ONE }
  const sign = value.d < BIGINT_ZERO ? BIGINT_NEG_ONE : BIGINT_ONE
  const divisor = gcd(value.n, value.d)
  return { n: (value.n / divisor) * sign, d: (value.d / divisor) * sign }
}

function addRational(left: Rational, right: Rational): Rational {
  return normalizeRational({ n: left.n * right.d + right.n * left.d, d: left.d * right.d })
}

function cmpRational(left: Rational, right: Rational): number {
  const difference = left.n * right.d - right.n * left.d
  return difference < BIGINT_ZERO ? -1 : difference > BIGINT_ZERO ? 1 : 0
}

function isWholeRational(value: Rational): boolean {
  return value.d === BIGINT_ONE
}

function parseDecimalRational(raw: string | null | undefined): Rational | null {
  if (raw === null || raw === undefined) return null
  const match = /^-?(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) return null
  const whole = match[1]!
  const fraction = match[2] ?? ''
  const numerator = BigInt(whole + fraction)
  const denominator = BigInt('1' + '0'.repeat(fraction.length))
  return normalizeRational({ n: absBig(numerator), d: denominator })
}

function parseIntegerText(raw: string | null | undefined): bigint | null {
  if (raw === null || raw === undefined) return null
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) return null
  if (match[2] !== undefined && !/^0+$/.test(match[2])) return null
  return BigInt(match[1]!)
}

function parseFractionRational(num: string | null | undefined, den: string | null | undefined): Rational | null {
  const numerator = parseIntegerText(num)
  const denominator = parseIntegerText(den)
  if (numerator === null || denominator === null || denominator <= BIGINT_ZERO || numerator < BIGINT_ZERO) return null
  return normalizeRational({ n: numerator, d: denominator })
}

const PREPARATION_OPERATIONS = new Set([
  'order.create', 'order.update', 'line.add', 'line.update', 'line.remove', 'kitchen.send', 'kitchen.handoff',
])

// The statuses the display evaluator accepts; cancelled work is excluded at the candidates.
const ELIGIBLE_PARENT_STATUSES = ['open', 'closed', 'completed']
// Uploaded offline commands that never reached a confirmed outcome. Unresolved reviews are
// read separately; both withhold their order until the offline integration of T080 refines it.
const UNCERTAIN_ACTION_STATES = ['unknown', 'blocked', 'conflict', 'quarantined', 'prepared_uncertain']

type ParentRow = {
  id: string
  orderNo: string
  orderType: RestaurantOrderType
  status: string
  saleId: string | null
  splitMode: string | null
  clientOrderId: string | null
}

// Read-only bulk evidence for the guest projection (plan §9.1). Runs inside the caller's
// transaction: every read is one set-based statement with explicit tenant and branch
// predicates, and the loader writes nothing and takes no writer locks (plan §12.2).
//
// Station 021 Phase 4 (T070–T080): live, unbilled and blocked commercial classes,
// per-part replacement lineage, exact merchandise-return attribution including
// cross-branch effective returns, offline evidence and stored readiness evidence.
async function hydrateOrders(
  db: Pick<TenantDb, 'select'>, tenantId: string, branchId: string, parents: readonly ParentRow[],
): Promise<PreparationOrder[]> {
  if (!parents.length) return []
  const orderIds = parents.map(parent => parent.id)
  const directSaleIds = parents.flatMap(parent => parent.saleId ? [parent.saleId] : [])

  const lines = await db.select({
    id: restaurantOrderItems.id, orderId: restaurantOrderItems.orderId, quantity: restaurantOrderItems.quantity,
  }).from(restaurantOrderItems).where(and(
    eq(restaurantOrderItems.tenantId, tenantId), matchesIds(restaurantOrderItems.orderId, orderIds),
  )).orderBy(asc(restaurantOrderItems.id))

  const work = await db.select({
    id: kitchenOrderItems.id, kitchenOrderId: kitchenOrderItems.kitchenOrderId,
    restaurantOrderItemId: kitchenOrderItems.restaurantOrderItemId,
    orderId: kitchenOrders.restaurantOrderId, status: kitchenOrderItems.status,
    submittedQuantity: kitchenOrderItems.submittedQuantity,
    legacyBaselineQuantity: kitchenOrderItems.legacyBaselineQuantity,
    batchNo: kitchenOrders.batchNo, leftScreenAt: kitchenOrders.leftScreenAt,
    offlineHandoff: kitchenOrders.offlineHandoff, createdAt: kitchenOrders.createdAt,
    portionLeftScreenAt: kitchenStationPortions.leftScreenAt,
  }).from(kitchenOrders).innerJoin(kitchenOrderItems, and(
    eq(kitchenOrderItems.tenantId, tenantId), eq(kitchenOrderItems.kitchenOrderId, kitchenOrders.id),
  )).leftJoin(kitchenStationPortions, and(
    eq(kitchenStationPortions.tenantId, tenantId),
    eq(kitchenStationPortions.branchId, branchId),
    eq(kitchenStationPortions.kitchenOrderId, kitchenOrders.id),
    eq(kitchenStationPortions.id, kitchenOrderItems.stationPortionId),
  )).where(and(
    eq(kitchenOrders.tenantId, tenantId), matchesIds(kitchenOrders.restaurantOrderId, orderIds),
  )).orderBy(asc(kitchenOrders.createdAt), asc(kitchenOrderItems.id))

  const withdrawals = await db.select({
    kitchenOrderItemId: restaurantOrderItemVoids.kitchenOrderItemId, quantity: restaurantOrderItemVoids.quantity,
  }).from(restaurantOrderItemVoids).where(and(
    eq(restaurantOrderItemVoids.tenantId, tenantId), eq(restaurantOrderItemVoids.branchId, branchId),
    matchesIds(restaurantOrderItemVoids.restaurantOrderId, orderIds),
  ))

  const originals = await db.select({
    id: sales.id, orderId: sales.restaurantOrderId, branchId: sales.branchId,
    status: sales.status, restaurantBillPartId: sales.restaurantBillPartId,
  }).from(sales).where(and(
    eq(sales.tenantId, tenantId),
    eq(sales.isReturn, false),
    directSaleIds.length > 0
      ? or(matchesIds(sales.restaurantOrderId, orderIds), matchesIds(sales.id, directSaleIds))
      : matchesIds(sales.restaurantOrderId, orderIds),
  ))

  const parts = await db.select({
    id: restaurantBillParts.id, orderId: restaurantBillParts.orderId, partNo: restaurantBillParts.partNo,
  }).from(restaurantBillParts).where(and(
    eq(restaurantBillParts.tenantId, tenantId),
    eq(restaurantBillParts.branchId, branchId),
    matchesIds(restaurantBillParts.orderId, orderIds),
  ))

  const collected = await db.select({
    kitchenOrderItemId: restaurantCustomerCollectionItems.kitchenOrderItemId,
  }).from(restaurantCustomerCollectionItems).where(and(
    eq(restaurantCustomerCollectionItems.tenantId, tenantId),
    eq(restaurantCustomerCollectionItems.branchId, branchId),
    matchesIds(restaurantCustomerCollectionItems.orderId, orderIds),
  ))

  const clientOrderIds = [...new Set(parents.map(parent => parent.clientOrderId ?? parent.id))]
  const orderIdsByClientId = new Map<string, string[]>()
  for (const parent of parents) {
    const key = parent.clientOrderId ?? parent.id
    const mapped = orderIdsByClientId.get(key)
    if (mapped) mapped.push(parent.id)
    else orderIdsByClientId.set(key, [parent.id])
  }
  const reviews = await db.select({
    orderId: posOfflineActions.restaurantOrderId,
    clientOrderId: posOfflineActions.clientOrderId,
    operation: posOfflineActions.operation,
    category: posOfflineReviews.category,
    hasAutomaticBatch: sql<boolean>`jsonb_typeof(${posOfflineActions.requestBody} -> 'body' -> 'automatic') = 'object'`,
  }).from(posOfflineReviews).innerJoin(posOfflineActions, and(
    eq(posOfflineActions.tenantId, tenantId), eq(posOfflineActions.branchId, posOfflineReviews.branchId),
    eq(posOfflineActions.id, posOfflineReviews.actionId),
  )).where(and(
    eq(posOfflineReviews.tenantId, tenantId), eq(posOfflineReviews.branchId, branchId),
    isNull(posOfflineReviews.resolvedAt),
    or(
      matchesIds(posOfflineActions.restaurantOrderId, orderIds),
      matchesIds(posOfflineActions.clientOrderId, clientOrderIds),
    ),
  ))
  const uncertain = await db.select({
    orderId: posOfflineActions.restaurantOrderId,
    clientOrderId: posOfflineActions.clientOrderId,
    operation: posOfflineActions.operation,
    hasAutomaticBatch: sql<boolean>`jsonb_typeof(${posOfflineActions.requestBody} -> 'body' -> 'automatic') = 'object'`,
  }).from(posOfflineActions).where(and(
    eq(posOfflineActions.tenantId, tenantId), eq(posOfflineActions.branchId, branchId),
    or(
      matchesIds(posOfflineActions.restaurantOrderId, orderIds),
      matchesIds(posOfflineActions.clientOrderId, clientOrderIds),
    ),
    inArray(posOfflineActions.state, UNCERTAIN_ACTION_STATES),
  ))

  const readiness = await db.select({
    orderId: restaurantCustomerDisplayReadiness.orderId,
    preparationRevision: restaurantCustomerDisplayReadiness.preparationRevision,
    readyCycle: restaurantCustomerDisplayReadiness.readyCycle,
    readySince: restaurantCustomerDisplayReadiness.readySince,
    readySinceMicros: sql<string | null>`to_char(${restaurantCustomerDisplayReadiness.readySince} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(restaurantCustomerDisplayReadiness).where(and(
    eq(restaurantCustomerDisplayReadiness.tenantId, tenantId),
    eq(restaurantCustomerDisplayReadiness.branchId, branchId),
    matchesIds(restaurantCustomerDisplayReadiness.orderId, orderIds),
  ))

  const quantityByLine = new Map(lines.map(line => [line.id, line.quantity]))
  const withdrawnByAllocation = new Map<string, number>()
  for (const row of withdrawals) {
    withdrawnByAllocation.set(row.kitchenOrderItemId,
      (withdrawnByAllocation.get(row.kitchenOrderItemId) ?? 0) + row.quantity)
  }
  // projectOrders' legacy carrier walk in the same (batch createdAt, allocation id) order as
  // the SQL read above, so the stored legacy baseline is established exactly once and the
  // remaining quantities handed to the evaluator agree with its own arithmetic.
  const carriers = new Set<string>()
  const remainingByAllocation = new Map<string, number>()
  for (const row of work) {
    const source = quantityByLine.get(row.restaurantOrderItemId)
    if (source === undefined) continue
    const baseline = row.submittedQuantity === null
      ? legacyQuantity(carriers, row.restaurantOrderItemId, source, row.legacyBaselineQuantity)
      : null
    remainingByAllocation.set(row.id,
      netSubmitted(row.submittedQuantity, baseline, withdrawnByAllocation.get(row.id) ?? 0))
  }

  type OriginalInvoice = (typeof originals)[number]
  type EffectiveReturnRow = { id: string; returnAgainst: string | null }
  type SaleItemEvidence = {
    id: string
    saleId: string
    quantity: string
    originalSaleItemId: string | null
    lineKind: string | null
    restaurantOrderItemId: string | null
    restaurantBillPartId: string | null
    restaurantBillPartLineId: string | null
    restaurantReturnQuantityNumerator: string | null
    restaurantReturnQuantityDenominator: string | null
  }
  type CommercialLineage = { commercial: 'unbilled' | 'live' | 'blocked'; liveSaleIds: string[] }

  const originalsById = new Map(originals.map(row => [row.id, row]))
  const originalsByOrderId = new Map<string, Map<string, OriginalInvoice>>()
  for (const parent of parents) originalsByOrderId.set(parent.id, new Map())
  for (const invoice of originals) {
    if (invoice.orderId) originalsByOrderId.get(invoice.orderId)?.set(invoice.id, invoice)
  }
  for (const parent of parents) {
    if (!parent.saleId) continue
    const direct = originalsById.get(parent.saleId)
    if (direct) originalsByOrderId.get(parent.id)?.set(direct.id, direct)
  }
  const partsByOrderId = new Map<string, Array<(typeof parts)[number]>>()
  for (const part of parts) {
    const group = partsByOrderId.get(part.orderId)
    if (group) group.push(part)
    else partsByOrderId.set(part.orderId, [part])
  }
  const resolveLineage = (parent: ParentRow): CommercialLineage => {
    const orderParts = partsByOrderId.get(parent.id) ?? []
    const orderOriginals = [...(originalsByOrderId.get(parent.id)?.values() ?? [])]
    const liveOriginals = orderOriginals.filter(invoice => invoice.status !== 'void')
    if (parent.saleId && !orderOriginals.some(invoice => invoice.id === parent.saleId)) {
      return { commercial: 'blocked', liveSaleIds: [] }
    }
    if (orderOriginals.some(invoice => invoice.branchId !== branchId
      || (invoice.orderId !== null && invoice.orderId !== parent.id))) {
      return { commercial: 'blocked', liveSaleIds: [] }
    }
    const isSplit = orderParts.length > 0 || parent.splitMode !== null
      || orderOriginals.some(invoice => invoice.restaurantBillPartId !== null)
    if (isSplit) {
      const partIds = new Set(orderParts.map(part => part.id))
      const originalByPartId = new Map<string, OriginalInvoice>()
      for (const invoice of orderOriginals) {
        const partId = invoice.restaurantBillPartId
        if (partId === null) continue
        if (!partIds.has(partId) || originalByPartId.has(partId)) {
          return { commercial: 'blocked', liveSaleIds: [] }
        }
        originalByPartId.set(partId, invoice)
      }
      for (const invoice of orderOriginals) {
        if (invoice.status !== 'void' || invoice.restaurantBillPartId === null) continue
        let current = invoice.id
        const visited = new Set<string>([current])
        while (true) {
          const nextPartId = replacementPartId(tenantId, current)
          if (!partIds.has(nextPartId)) return { commercial: 'blocked', liveSaleIds: [] }
          const nextSale = originalByPartId.get(nextPartId)
          if (!nextSale) return { commercial: 'blocked', liveSaleIds: [] }
          if (nextSale.status !== 'void') break
          if (visited.has(nextSale.id)) return { commercial: 'blocked', liveSaleIds: [] }
          visited.add(nextSale.id)
          current = nextSale.id
        }
      }
      const hasVoidNonSplit = orderOriginals.some(invoice =>
        invoice.status === 'void' && invoice.restaurantBillPartId === null)
      const hasLiveNonSplit = liveOriginals.some(invoice => invoice.restaurantBillPartId === null)
      if (hasVoidNonSplit && !hasLiveNonSplit) {
        if (orderParts.length === 0) return { commercial: 'blocked', liveSaleIds: [] }
        for (const part of orderParts) {
          const original = originalByPartId.get(part.id)
          if (original && original.status === 'void') continue
          if (!original) return { commercial: 'blocked', liveSaleIds: [] }
        }
      }
      if (liveOriginals.length > 0) {
        return { commercial: 'live', liveSaleIds: liveOriginals.map(invoice => invoice.id) }
      }
      return { commercial: 'unbilled', liveSaleIds: [] }
    }
    if (orderOriginals.length === 0) return { commercial: 'unbilled', liveSaleIds: [] }
    const [onlyLive] = liveOriginals
    if (liveOriginals.length === 1 && onlyLive && (parent.saleId === null || parent.saleId === onlyLive.id)) {
      return { commercial: 'live', liveSaleIds: [onlyLive.id] }
    }
    return { commercial: 'blocked', liveSaleIds: [] }
  }
  const lineageByOrderId = new Map<string, CommercialLineage>()
  const liveOriginalSaleIds = new Set<string>()
  const originalSaleToOrderId = new Map<string, string>()
  for (const parent of parents) {
    const lineage = resolveLineage(parent)
    lineageByOrderId.set(parent.id, lineage)
    if (lineage.commercial === 'live') {
      for (const saleId of lineage.liveSaleIds) {
        liveOriginalSaleIds.add(saleId)
        originalSaleToOrderId.set(saleId, parent.id)
      }
    }
  }

  let effectiveReturns: EffectiveReturnRow[] = []
  let saleItemRows: SaleItemEvidence[] = []
  const ambiguousReturnOrders = new Set<string>()
  const returnedByOrderLine = new Map<string, Map<string, Rational>>()
  if (liveOriginalSaleIds.size > 0) {
    const elevationClient = customerDisplayElevationClient(db)
    if (!elevationClient) {
      for (const [orderId, lineage] of lineageByOrderId) {
        if (lineage.commercial === 'live') {
          lineageByOrderId.set(orderId, { commercial: 'blocked', liveSaleIds: [] })
        }
      }
    } else {
      const saleIdsForReturns = [...liveOriginalSaleIds]
      const elevated = await withScopeElevated(elevationClient,
        async (): Promise<{ returns: EffectiveReturnRow[]; items: SaleItemEvidence[] }> => {
          const returns = await db.select({
            id: sales.id,
            returnAgainst: sales.returnAgainst,
          }).from(sales).where(and(
            eq(sales.tenantId, tenantId),
            eq(sales.isReturn, true),
            ne(sales.status, 'void'),
            matchesIds(sales.returnAgainst, saleIdsForReturns),
          ))
          if (returns.length === 0) return { returns, items: [] }
          const returnedOriginalIds = [...new Set(
            returns.flatMap(row => row.returnAgainst ? [row.returnAgainst] : []),
          )]
          const saleIds = [...new Set([...returnedOriginalIds, ...returns.map(row => row.id)])]
          const items = await db.select({
            id: saleItems.id,
            saleId: saleItems.saleId,
            quantity: saleItems.quantity,
            originalSaleItemId: saleItems.originalSaleItemId,
            lineKind: saleItems.lineKind,
            restaurantOrderItemId: saleItems.restaurantOrderItemId,
            restaurantBillPartId: saleItems.restaurantBillPartId,
            restaurantBillPartLineId: saleItems.restaurantBillPartLineId,
            restaurantReturnQuantityNumerator: saleItems.restaurantReturnQuantityNumerator,
            restaurantReturnQuantityDenominator: saleItems.restaurantReturnQuantityDenominator,
          }).from(saleItems).where(and(
            eq(saleItems.tenantId, tenantId),
            matchesIds(saleItems.saleId, saleIds),
          ))
          return { returns, items }
        })
      effectiveReturns = elevated.returns
      saleItemRows = elevated.items
    }
  }

  const origItemById = new Map<string, SaleItemEvidence>()
  const itemsBySaleId = new Map<string, SaleItemEvidence[]>()
  const returnedOriginalSaleIds = new Set<string>()
  for (const row of effectiveReturns) if (row.returnAgainst) returnedOriginalSaleIds.add(row.returnAgainst)
  for (const item of saleItemRows) {
    const group = itemsBySaleId.get(item.saleId)
    if (group) group.push(item)
    else itemsBySaleId.set(item.saleId, [item])
    if (returnedOriginalSaleIds.has(item.saleId)) origItemById.set(item.id, item)
  }
  const orderLineSetByOrderId = new Map<string, Set<string>>()
  for (const line of lines) {
    let group = orderLineSetByOrderId.get(line.orderId)
    if (!group) {
      group = new Set()
      orderLineSetByOrderId.set(line.orderId, group)
    }
    group.add(line.id)
  }
  for (const returnSale of effectiveReturns) {
    const against = returnSale.returnAgainst
    if (!against) continue
    const targetOrderId = originalSaleToOrderId.get(against)
    if (!targetOrderId) continue
    const returnItems = itemsBySaleId.get(returnSale.id) ?? []
    for (const retItem of returnItems) {
      if (retItem.lineKind !== null && retItem.lineKind !== 'goods') continue
      const origLine = retItem.originalSaleItemId ? origItemById.get(retItem.originalSaleItemId) : undefined
      if (origLine && origLine.saleId !== against) {
        ambiguousReturnOrders.add(targetOrderId)
        continue
      }
      if (origLine && origLine.lineKind !== null && origLine.lineKind !== 'goods') continue
      const lineId = origLine?.restaurantOrderItemId ?? retItem.restaurantOrderItemId
      if (!lineId || !orderLineSetByOrderId.get(targetOrderId)?.has(lineId)) {
        ambiguousReturnOrders.add(targetOrderId)
        continue
      }
      const isSplit = retItem.restaurantBillPartId != null || origLine?.restaurantBillPartId != null
      const returnedQty = isSplit
        ? parseFractionRational(
            retItem.restaurantReturnQuantityNumerator,
            retItem.restaurantReturnQuantityDenominator,
          )
        : parseDecimalRational(retItem.quantity)
      if (!returnedQty) {
        ambiguousReturnOrders.add(targetOrderId)
        continue
      }
      if (returnedQty.n === BIGINT_ZERO) continue
      let perLine = returnedByOrderLine.get(targetOrderId)
      if (!perLine) {
        perLine = new Map()
        returnedByOrderLine.set(targetOrderId, perLine)
      }
      perLine.set(lineId, addRational(perLine.get(lineId) ?? { n: BIGINT_ZERO, d: BIGINT_ONE }, returnedQty))
    }
  }

  const reviewed = new Set<string>()
  const orderIdSet = new Set(orderIds)
  const reviewedRows: Array<{
    orderId: string | null
    clientOrderId: string | null
    operation: string
    hasAutomaticBatch: boolean
    category?: string
  }> = [...reviews, ...uncertain]
  for (const row of reviewedRows) {
    if (row.operation === 'service.remove') continue
    const affectsPreparation = PREPARATION_OPERATIONS.has(row.operation)
      || ('category' in row && row.category === 'delivery')
      || ((row.operation === 'sale.create' || row.operation === 'payment.verify') && row.hasAutomaticBatch === true)
    if (!affectsPreparation) continue
    if (row.orderId && orderIdSet.has(row.orderId)) reviewed.add(row.orderId)
    if (row.clientOrderId) {
      for (const orderId of orderIdsByClientId.get(row.clientOrderId) ?? []) reviewed.add(orderId)
    }
  }
  const collectedAllocations = new Set(collected.map(row => row.kitchenOrderItemId))
  const readinessByOrder = new Map(readiness.map(row => [row.orderId, row]))

  const orders = new Map<string, PreparationOrder>()
  for (const parent of parents) {
    const evidence = readinessByOrder.get(parent.id)
    const lineage = lineageByOrderId.get(parent.id) ?? { commercial: 'blocked', liveSaleIds: [] }
    orders.set(parent.id, {
      tenantId, branchId, id: parent.id, orderNo: parent.orderNo, orderType: parent.orderType,
      status: parent.status, commercial: lineage.commercial, underReview: reviewed.has(parent.id),
      items: [], kitchenOrders: [],
      ...(ambiguousReturnOrders.has(parent.id) ? { returnAmbiguous: true } : {}),
      readiness: evidence ? {
        preparationRevision: evidence.preparationRevision,
        readyCycle: evidence.readyCycle,
        readySince: evidence.readySince,
        readySinceMicros: evidence.readySinceMicros,
      } : null,
    })
  }
  for (const line of lines) {
    const order = orders.get(line.orderId)
    if (!order) continue
    const returnedQty = returnedByOrderLine.get(line.orderId)?.get(line.id)
    if (!returnedQty || returnedQty.n === BIGINT_ZERO) {
      order.items.push({ id: line.id, quantity: line.quantity })
    } else if (cmpRational(returnedQty, { n: BigInt(line.quantity), d: BIGINT_ONE }) >= 0) {
      order.items.push({ id: line.id, quantity: line.quantity, returnedQuantity: line.quantity })
    } else if (!isWholeRational(returnedQty)) {
      order.items.push({ id: line.id, quantity: line.quantity, returnAmbiguous: true })
    } else {
      order.items.push({
        id: line.id, quantity: line.quantity, returnedQuantity: Number(returnedQty.n / returnedQty.d),
      })
    }
  }

  type Batch = PreparationOrder['kitchenOrders'][number]
  const batches = new Map<string, Batch>()
  for (const row of work) {
    const parent = orders.get(row.orderId)
    if (!parent) continue
    let batch = batches.get(row.kitchenOrderId)
    if (!batch) {
      batch = {
        id: row.kitchenOrderId, createdAt: row.createdAt, batchNo: row.batchNo,
        leftScreenAt: row.leftScreenAt, offlineHandoff: row.offlineHandoff, items: [],
      }
      batches.set(batch.id, batch)
      parent.kitchenOrders.push(batch)
    }
    const portion: Portion = {
      id: row.id, restaurantOrderItemId: row.restaurantOrderItemId, status: row.status,
      submittedQuantity: row.submittedQuantity, legacyBaselineQuantity: row.legacyBaselineQuantity,
      voidedQuantity: withdrawnByAllocation.get(row.id) ?? 0,
    }
    if (row.portionLeftScreenAt) portion.portionLeftScreenAt = row.portionLeftScreenAt
    const remaining = remainingByAllocation.get(row.id)
    if (remaining !== undefined) portion.remainingQuantity = remaining
    // Collected portions stay in the evidence with their quantities; the evaluator stops
    // counting them as active preparation while they still consume the unsent line budget.
    if (collectedAllocations.has(row.id)) portion.collected = true
    batch.items.push(portion)
  }
  return Array.from(orders.values())
}

export async function loadCustomerDisplayEvidence(
  db: Pick<TenantDb, 'select'>, tenantId: string, branchId: string, orderTypes: readonly RestaurantOrderType[],
): Promise<PreparationOrder[]> {
  if (!orderTypes.length) return []

  const parents = await db.select({
    id: restaurantOrders.id, orderNo: restaurantOrders.orderNo, orderType: restaurantOrders.orderType,
    status: restaurantOrders.status, saleId: restaurantOrders.saleId,
    splitMode: restaurantOrders.splitMode, clientOrderId: restaurantOrders.clientOrderId,
  }).from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, branchId),
    inArray(restaurantOrders.orderType, [...orderTypes]),
    inArray(restaurantOrders.status, ELIGIBLE_PARENT_STATUSES),
  )).orderBy(asc(restaurantOrders.id))
  if (!parents.length) return []
  return hydrateOrders(db, tenantId, branchId, parents)
}

// Single-order evidence for readiness maintenance (T048): reads the parent regardless of
// accepted status or configured order types so cancellations, completion and policy changes
// still transition readiness to inactive. Read-only, set-based and lock-free.
export async function loadSingleOrderEvidence(
  db: Pick<TenantDb, 'select'>, tenantId: string, branchId: string, orderId: string,
): Promise<{ order: PreparationOrder; hasKitchenBatches: boolean } | null> {
  const [parent] = await db.select({
    id: restaurantOrders.id, orderNo: restaurantOrders.orderNo, orderType: restaurantOrders.orderType,
    status: restaurantOrders.status, saleId: restaurantOrders.saleId,
    splitMode: restaurantOrders.splitMode, clientOrderId: restaurantOrders.clientOrderId,
  }).from(restaurantOrders).where(and(
    eq(restaurantOrders.tenantId, tenantId),
    eq(restaurantOrders.branchId, branchId),
    eq(restaurantOrders.id, orderId),
  )).limit(1)
  if (!parent) return null
  const [order] = await hydrateOrders(db, tenantId, branchId, [parent])
  if (!order) return null
  return { order, hasKitchenBatches: order.kitchenOrders.length > 0 }
}
