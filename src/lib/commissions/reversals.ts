import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { withScopeElevated } from '@/lib/branches/scope'
import { MINOR_PER_UNIT, parseMoney, roundMills } from '@/lib/commissions/engine'
import { saleItems, sales, salonCommissionEntries as entries, salonCommissionPeriods as periods } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'

type SourceSale = Pick<typeof sales.$inferSelect, 'id' | 'tenantId' | 'branchId' | 'salonCommissionOwner' | 'salonPostingEpoch'>
type SourceLine = Pick<typeof saleItems.$inferSelect,
  'id' | 'itemId' | 'quantity' | 'salonCommissionExpectedCount' | 'salonCommissionExpectedStaff'> & {
  readonly baseQuantity?: string | null
}

function lineEffectiveQuantity(line: { readonly quantity: string; readonly baseQuantity?: string | null }): bigint {
  return parseMoney(line.baseQuantity != null ? line.baseQuantity : line.quantity)
}

type ReversalCode =
  | 'SALON_SOURCE_LINK_REQUIRED'
  | 'SALON_SOURCE_LINK_INVALID'
  | 'SALON_RETURN_EXCEEDS_SOLD'
  | 'SALON_HISTORY_INCONSISTENT'
  | 'SALON_INTEGRITY'

export class SalonReversalError extends Error {
  constructor(readonly code: ReversalCode, message: string) {
    super(message)
    this.name = 'SalonReversalError'
  }
}

export function isSalonReversalSource(sale: SourceSale): boolean {
  return sale.salonPostingEpoch === 1 && sale.salonCommissionOwner === 'salon_v1'
}

/** Both void routes check the same authorized original while holding its FOR UPDATE lock. */
export async function assertNoActiveReturn(
  tx: TenantDb,
  request: { tenantId: string; originalSaleId: string },
): Promise<void> {
  const result = await withScopeElevated(tx, () => tx.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM ${sales}
      WHERE ${sales.tenantId} = ${request.tenantId}
        AND ${sales.returnAgainst} = ${request.originalSaleId}
        AND ${sales.isReturn} = true
        AND ${sales.status} <> 'void'
    ) AS active
  `))
  if (result.rows[0]?.active) throw new Error('SALE_HAS_ACTIVE_RETURN')
}

async function readParents(tx: TenantDb, sale: SourceSale, lines: readonly SourceLine[]) {
  if (!lines.length) return []
  const rows = await tx.select({
    id: entries.id,
    userId: entries.userId,
    currency: entries.currency,
    sourceLineId: entries.sourceLineId,
    sourceTierMonth: entries.sourceTierMonth,
    itemId: entries.itemId,
    postingZone: entries.postingZone,
    poolZone: entries.poolZone,
    lineOrdinal: entries.lineOrdinal,
    shareBps: entries.shareBps,
    quantityDelta: entries.quantityDelta,
    baseDelta: entries.baseDelta,
    commissionAmount: entries.commissionAmount,
  }).from(entries).where(and(
    eq(entries.tenantId, sale.tenantId),
    eq(entries.sourceSaleId, sale.id),
    eq(entries.kind, 'earn'),
    inArray(entries.sourceLineId, lines.map((line) => line.id)),
  )).orderBy(entries.sourceLineId, entries.userId)

  const byLine = Map.groupBy(rows, (row) => row.sourceLineId)
  for (const line of lines) {
    const posted = byLine.get(line.id) ?? []
    const staff = line.salonCommissionExpectedStaff
    if (line.salonCommissionExpectedCount !== posted.length ||
        !Array.isArray(staff) || staff.length !== posted.length ||
        posted.some((row) => !staff.some((person) => person?.userId === row.userId && person?.shareBps === row.shareBps) ||
          row.itemId !== line.itemId || parseMoney(row.quantityDelta) !== lineEffectiveQuantity(line))) {
      throw new SalonReversalError('SALON_INTEGRITY', 'The earnings do not match the original invoice line')
    }
  }

  return rows.map((row) => ({
    ...row,
    quantity: parseMoney(row.quantityDelta),
    base: parseMoney(row.baseDelta),
    commission: parseMoney(row.commissionAmount),
  }))
}

type Earn = Awaited<ReturnType<typeof readParents>>[number]

/** The scoped reads occur after source, destination and origin-register authorization. */
async function readHistory(tx: TenantDb, sale: SourceSale, parents: readonly Earn[]) {
  if (!parents.length) return { documents: [], reversals: [] }

  return withScopeElevated(tx, async () => {
    const documents = await tx.select({
      saleId: saleItems.saleId,
      lineId: saleItems.id,
      sourceLineId: saleItems.originalSaleItemId,
      itemId: saleItems.itemId,
      quantity: saleItems.quantity,
      baseQuantity: saleItems.baseQuantity,
    }).from(saleItems).innerJoin(sales, and(
      eq(sales.id, saleItems.saleId),
      eq(sales.tenantId, sale.tenantId),
    )).where(and(
      eq(saleItems.tenantId, sale.tenantId),
      eq(sales.returnAgainst, sale.id),
      eq(sales.isReturn, true),
      ne(sales.status, 'void'),
      // Section 1.6 asks for the history of the AFFECTED lines: a malformed
      // historical return of another line of the same invoice must not block
      // every future return of the invoice.
      inArray(saleItems.originalSaleItemId, parents.map((parent) => parent.sourceLineId)),
    ))

    const reversals = await tx.select({
      parentId: entries.parentId,
      kind: entries.kind,
      eventSaleId: entries.eventSaleId,
      eventLineId: entries.eventLineId,
      quantity: entries.quantityDelta,
      base: entries.baseDelta,
      commission: entries.commissionAmount,
      sessions: entries.sessionDelta,
    }).from(entries).where(and(
      eq(entries.tenantId, sale.tenantId),
      eq(entries.sourceSaleId, sale.id),
      inArray(entries.parentId, parents.map((parent) => parent.id)),
      inArray(entries.kind, ['return', 'void']),
    )).orderBy(entries.seq)

    return { documents, reversals }
  })
}

function historyError(): SalonReversalError {
  return new SalonReversalError('SALON_HISTORY_INCONSISTENT', 'The commission history does not match the original and its returns')
}

function cumulativeDelta(amount: bigint, sold: bigint, before: bigint, after: bigint): bigint {
  return roundMills(amount * before, sold) - roundMills(amount * after, sold)
}

function reconcileHistory(
  parents: readonly Earn[],
  originals: readonly SourceLine[],
  { documents, reversals }: Awaited<ReturnType<typeof readHistory>>,
): Map<string, bigint> {
  const sourceById = new Map(originals.map((line) => [line.id, line]))
  const documentsBySource = Map.groupBy(documents, (document) => {
    const source = document.sourceLineId && sourceById.get(document.sourceLineId)
    if (!source || source.itemId !== document.itemId) {
      throw historyError()
    }
    return source.id
  })
  const reversalsByParent = Map.groupBy(reversals, (row) => row.parentId)
  const returned = new Map<string, bigint>()

  for (const parent of parents) {
    let before = BigInt(0)
    const remaining = new Map((documentsBySource.get(parent.sourceLineId) ?? []).map((row) => [row.lineId, row]))
    for (const row of reversalsByParent.get(parent.id) ?? []) {
      const document = remaining.get(row.eventLineId)
      if (row.kind !== 'return' || !document || row.eventSaleId !== document.saleId) throw historyError()
      const docQty = lineEffectiveQuantity(document)
      if (parseMoney(document.quantity) >= BigInt(0) || docQty >= BigInt(0)) throw historyError()
      if (parseMoney(row.quantity) !== docQty) throw historyError()
      remaining.delete(row.eventLineId)
      const after = before - docQty
      if (after <= before || after > parent.quantity ||
          parseMoney(row.commission) !== cumulativeDelta(parent.commission, parent.quantity, before, after) ||
          parseMoney(row.base) !== cumulativeDelta(parent.base, parent.quantity, before, after) ||
          row.sessions !== (after === parent.quantity ? -1 : 0)) throw historyError()
      before = after
    }
    if (remaining.size) throw historyError()
    returned.set(parent.id, before)
  }
  return returned
}

export interface ReturnSourceRequest {
  readonly originalSaleItemId?: string | null
  readonly itemId?: string | null
}

export function validateSalonReturnLinks(
  originals: readonly SourceLine[],
  returns: readonly ReturnSourceRequest[],
): string[] {
  const byId = new Map(originals.map((line) => [line.id, line]))
  return returns.map((line) => {
    if (!line.originalSaleItemId) {
      throw new SalonReversalError('SALON_SOURCE_LINK_REQUIRED', 'A salon return line must identify its original invoice line')
    }
    const source = byId.get(line.originalSaleItemId)
    if (!source || source.itemId !== (line.itemId || null)) {
      throw new SalonReversalError('SALON_SOURCE_LINK_INVALID', 'The original invoice line and catalog item must match')
    }
    return source.id
  })
}

interface PendingReversal {
  parent: Earn
  ordinal: number
  quantity: bigint
  base: bigint
  commission: bigint
  sessions: number
}

interface PreparedReversals {
  sale: SourceSale
  kind: 'return' | 'void'
  instant: string
  rows: PendingReversal[]
}

/** Resolve immutable parent pricing and complete history before the return writes business rows. */
export async function prepareSalonReturnReversals(
  tx: TenantDb,
  sale: SourceSale,
  originals: readonly SourceLine[],
  returns: readonly (ReturnSourceRequest & { quantity: string; baseQuantity?: string | null })[],
  currency: string,
  instant: string,
): Promise<PreparedReversals> {
  const sourceIds = validateSalonReturnLinks(originals, returns)
  const affected = new Set(sourceIds)
  const parents = await readParents(tx, sale, originals.filter((line) => affected.has(line.id)))
  if (parents.some((parent) => parent.currency !== currency)) {
    throw new SalonReversalError('SALON_INTEGRITY', 'An earning has a different currency from the refund')
  }
  const returned = reconcileHistory(parents, originals, await readHistory(tx, sale, parents))
  const byLine = Map.groupBy(parents, (parent) => parent.sourceLineId)
  const originalById = new Map(originals.map((line) => [line.id, line]))
  const rows: PendingReversal[] = []
  for (const [ordinal, line] of returns.entries()) {
    if (parseMoney(line.quantity) >= BigInt(0)) {
      throw new SalonReversalError('SALON_SOURCE_LINK_INVALID', 'A return line must reduce quantity')
    }
    const source = originalById.get(sourceIds[ordinal])
    if (
      line.baseQuantity == null &&
      source?.baseQuantity != null &&
      parseMoney(source.baseQuantity) !== parseMoney(source.quantity)
    ) {
      throw new SalonReversalError(
        'SALON_SOURCE_LINK_INVALID',
        'A return of a unit-converted sale line must specify baseQuantity',
      )
    }
    const rawQty = line.baseQuantity != null ? line.baseQuantity : line.quantity
    const quantity = -parseMoney(rawQty)
    if (quantity <= BigInt(0)) throw new SalonReversalError('SALON_SOURCE_LINK_INVALID', 'A return line must reduce quantity')
    for (const parent of byLine.get(sourceIds[ordinal]) ?? []) {
      const before = returned.get(parent.id) ?? BigInt(0)
      const after = before + quantity
      if (after > parent.quantity) {
        throw new SalonReversalError('SALON_RETURN_EXCEEDS_SOLD', 'The return exceeds the remaining quantity')
      }
      rows.push({
        parent, ordinal, quantity: -quantity,
        base: cumulativeDelta(parent.base, parent.quantity, before, after),
        commission: cumulativeDelta(parent.commission, parent.quantity, before, after),
        sessions: after === parent.quantity ? -1 : 0,
      })
      returned.set(parent.id, after)
    }
  }
  return { sale, kind: 'return', instant, rows }
}

/** Verify the expected earns and absence of reversals before changing the invoice. */
export async function prepareSalonVoidReversals(
  tx: TenantDb, sale: SourceSale, instant: string,
): Promise<PreparedReversals | null> {
  if (!isSalonReversalSource(sale)) return null
  const originals = await tx.select().from(saleItems)
    .where(and(eq(saleItems.tenantId, sale.tenantId), eq(saleItems.saleId, sale.id)))
  const parents = await readParents(tx, sale, originals)
  const history = await readHistory(tx, sale, parents)
  if (history.reversals.length || history.documents.length) throw historyError()

  return { sale, kind: 'void', instant, rows: parents.map((parent) => ({
    parent, ordinal: parent.lineOrdinal, quantity: -parent.quantity,
    base: -parent.base, commission: -parent.commission, sessions: -1,
  })) }
}

function decimalText(minor: bigint): string {
  const absolute = minor < BigInt(0) ? -minor : minor
  const fraction = (absolute % MINOR_PER_UNIT).toString().padStart(3, '0')
  return `${minor < BigInt(0) ? '-' : ''}${absolute / MINOR_PER_UNIT}.${fraction}`
}

function periodKey(earn: Earn): string {
  return `${earn.userId}|${earn.currency}|${earn.sourceTierMonth}`
}

/** Append after operational writes. Periods are locked canonically, then deltas are applied in request order. */
export async function postSalonReversals(
  tx: TenantDb,
  prepared: PreparedReversals,
  event: { saleId: string; branchId: string; lineIds?: readonly string[] },
): Promise<void> {
  const { sale, kind, instant, rows } = prepared
  if (!rows.length) return

  const dates = new Map<string, string>()
  for (const zone of new Set(rows.map(({ parent }) => parent.postingZone))) {
    const result = await tx.execute<{ business_date: string }>(
      sql`SELECT (${instant}::timestamptz AT TIME ZONE ${zone})::date::text AS business_date`,
    )
    dates.set(zone, result.rows[0].business_date)
  }

  const balances = new Map<string, { base: bigint; sessions: bigint; seq: bigint }>()
  const periodFilter = (earn: Earn) => and(
    eq(periods.tenantId, sale.tenantId),
    eq(periods.userId, earn.userId),
    eq(periods.currency, earn.currency),
    eq(periods.tierMonth, earn.sourceTierMonth),
  )
  const keys = new Map(rows.map(({ parent }) => [periodKey(parent), parent]))
  for (const key of [...keys.keys()].sort()) {
    const [period] = await tx.select({
      base: sql<string>`trunc(${periods.qualifyingAmount} * ${MINOR_PER_UNIT})::text`,
      sessions: sql<string>`${periods.sessions}::text`,
      seq: sql<string>`${periods.lastSeq}::text`,
    }).from(periods).where(periodFilter(keys.get(key)!)).for('no key update')
    if (!period) throw new SalonReversalError('SALON_INTEGRITY', 'The original commission period is missing')
    balances.set(key, { base: BigInt(period.base), sessions: BigInt(period.sessions), seq: BigInt(period.seq) })
  }

  for (const { parent, ordinal, quantity, base, commission, sessions } of rows) {
    const eventLineId = kind === 'void' ? parent.sourceLineId : event.lineIds?.[ordinal]
    if (!eventLineId) throw new SalonReversalError('SALON_INTEGRITY', 'A finalized return line is missing')
    const balance = balances.get(periodKey(parent))!
    const businessDate = dates.get(parent.postingZone)!
    balance.base += base
    balance.sessions += BigInt(sessions)
    balance.seq += BigInt(1)
    await tx.insert(entries).values({
      tenantId: sale.tenantId, kind, userId: parent.userId, currency: parent.currency,
      sourceTierMonth: parent.sourceTierMonth, progressMonth: parent.sourceTierMonth,
      statementMonth: businessDate.slice(0, 7) + '-01', seq: sql`${balance.seq.toString()}::bigint`,
      eventSaleId: event.saleId, eventLineId, branchId: event.branchId,
      sourceSaleId: sale.id, sourceLineId: parent.sourceLineId, earningBranchId: sale.branchId,
      itemId: parent.itemId, parentId: parent.id, postedAt: sql`${instant}::timestamptz`,
      postingZone: parent.postingZone, poolZone: parent.poolZone, businessDate,
      lineOrdinal: parent.lineOrdinal, shareBps: parent.shareBps,
      quantityDelta: decimalText(quantity), baseDelta: decimalText(base),
      commissionAmount: decimalText(commission), sessionDelta: sessions,
    })
  }
  for (const [key, balance] of balances) {
    await tx.update(periods).set({
      qualifyingAmount: decimalText(balance.base),
      sessions: sql`${balance.sessions.toString()}::bigint`,
      lastSeq: sql`${balance.seq.toString()}::bigint`,
    }).where(periodFilter(keys.get(key)!))
  }
}
