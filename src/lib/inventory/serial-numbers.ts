import { and, asc, eq, inArray, notInArray } from 'drizzle-orm'
import { itemSerialNumbers, serialNumberMovements, warehouses } from '@/lib/db/schema'
import type { PgDatabase } from 'drizzle-orm/pg-core'
import { requireBranchAccess, warehouseBranchFilter, type BranchScope } from '@/lib/branches/scope'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TenantDb = PgDatabase<any, any, any>

export type SerialNumberStatus = 'available' | 'reserved' | 'sold' | 'returned' | 'defective' | 'scrapped' | 'lost'

// Station 018 (T089): the T026 physical serial validator. The imports sit below
// the handle type on purpose, to leave that type on its original line.
import { uomError } from '@/lib/uom/errors'
import {
  assertUniqueSerialIds,
  expectedWholeSerialCount,
  validatePhysicalSerials,
  type PhysicalSerial,
} from '@/lib/uom/serials'
import { isValidUuid } from '@/lib/uom/snapshot'

export function hasReservedSerialConflict(message: string): boolean {
  if (!message.startsWith('Serial numbers not available:')) return false
  const statuses = /\(status: ([^()]*)\)$/.exec(message)?.[1]
  return statuses?.split(',').some(status => status.trim() === 'reserved') ?? false
}

interface CreateMovementParams {
  tenantId: string
  serialNumberId: string
  fromStatus: SerialNumberStatus | null
  toStatus: SerialNumberStatus
  fromWarehouseId?: string | null
  toWarehouseId?: string | null
  referenceType?: string | null
  referenceId?: string | null
  changedBy?: string | null
  notes?: string | null
}

/**
 * Create a serial number movement audit record.
 * Called by all code paths that change serial number status or warehouse.
 */
export async function createSerialMovement(db: TenantDb, params: CreateMovementParams) {
  const [movement] = await db.insert(serialNumberMovements).values({
    tenantId: params.tenantId,
    serialNumberId: params.serialNumberId,
    fromStatus: params.fromStatus,
    toStatus: params.toStatus,
    fromWarehouseId: params.fromWarehouseId || null,
    toWarehouseId: params.toWarehouseId || null,
    referenceType: params.referenceType || null,
    referenceId: params.referenceId || null,
    changedBy: params.changedBy || null,
    notes: params.notes || null,
  }).returning()
  return movement
}

/**
 * The columns of a serial number, named one by one.
 *
 * The reads of this module join the stock locations on the serial numbers, so
 * the columns are named: a query without a list of columns would return the
 * columns of both tables and the id of the row would be the id of the stock
 * location.
 */
const serialColumns = {
  id: itemSerialNumbers.id,
  tenantId: itemSerialNumbers.tenantId,
  itemId: itemSerialNumbers.itemId,
  warehouseId: itemSerialNumbers.warehouseId,
  serialNumber: itemSerialNumbers.serialNumber,
  status: itemSerialNumbers.status,
  warrantyStartDate: itemSerialNumbers.warrantyStartDate,
  warrantyEndDate: itemSerialNumbers.warrantyEndDate,
  warrantyNotes: itemSerialNumbers.warrantyNotes,
  notes: itemSerialNumbers.notes,
  createdBy: itemSerialNumbers.createdBy,
  createdAt: itemSerialNumbers.createdAt,
  updatedAt: itemSerialNumbers.updatedAt,
}

/**
 * Validate that given serial number IDs are all available and belong to the expected item+warehouse.
 * Returns the serial numbers if valid, throws descriptive error if not.
 *
 * Station 1.9b, B5: the reader takes the scope of the person. A serial number
 * carries no branch of its own: it belongs to the branch of its stock
 * location, so the stock locations are joined and filtered. A serial number
 * without a stock location belongs to no branch, so a scoped person never sees
 * it.
 */
export async function validateSerialAvailability(
  scope: BranchScope,
  db: TenantDb,
  serialNumberIds: string[],
  expectedItemId: string,
  expectedWarehouseId: string | null,
) {
  if (serialNumberIds.length === 0) return []

  // Station 018 (T089): the stock location is joined on the tenant of the
  // serial number as well, and the rows come back in the order of their ids.
  const serials = await db.select(serialColumns)
    .from(itemSerialNumbers)
    .leftJoin(warehouses, and(
      eq(itemSerialNumbers.warehouseId, warehouses.id),
      eq(warehouses.tenantId, itemSerialNumbers.tenantId),
    ))
    .where(and(
      inArray(itemSerialNumbers.id, serialNumberIds),
      warehouseBranchFilter(scope, warehouses.branchId),
    ))
    .orderBy(asc(itemSerialNumbers.id))

  // Check all were found
  if (serials.length !== serialNumberIds.length) {
    const foundIds = new Set(serials.map(s => s.id))
    const missing = serialNumberIds.filter(id => !foundIds.has(id))
    throw new Error(`Serial numbers not found: ${missing.join(', ')}`)
  }

  // Check all are available
  const unavailable = serials.filter(s => s.status !== 'available')
  if (unavailable.length > 0) {
    throw new Error(`Serial numbers not available: ${unavailable.map(s => s.serialNumber).join(', ')} (status: ${unavailable.map(s => s.status).join(', ')})`)
  }

  // Check all belong to expected item
  const wrongItem = serials.filter(s => s.itemId !== expectedItemId)
  if (wrongItem.length > 0) {
    throw new Error(`Serial numbers do not belong to expected item: ${wrongItem.map(s => s.serialNumber).join(', ')}`)
  }

  // Check all are in expected warehouse (if specified)
  if (expectedWarehouseId) {
    const wrongWarehouse = serials.filter(s => s.warehouseId !== expectedWarehouseId)
    if (wrongWarehouse.length > 0) {
      throw new Error(`Serial numbers not in expected warehouse: ${wrongWarehouse.map(s => s.serialNumber).join(', ')}`)
    }
  }

  return serials
}

/**
 * Bulk-allocate serial numbers: update status + create movement records.
 * Used by sales checkout, work order consumption, etc.
 *
 * Station 1.9b, B5: the reader takes the scope of the person. The serial
 * numbers of the stock locations outside the scope are neither read nor
 * written: the write names the serial numbers the filtered read found, so the
 * read and the write always cover the same rows.
 */
export async function allocateSerials(
  scope: BranchScope,
  db: TenantDb,
  params: {
    tenantId: string
    serialNumberIds: string[]
    newStatus: SerialNumberStatus
    referenceType: string
    referenceId: string
    changedBy: string | null
    notes?: string | null
  }
) {
  if (params.serialNumberIds.length === 0) return

  // Get current state of all serials. Station 018 (T089): the read and the
  // write below name the tenant, the stock location is joined on the tenant of
  // the serial number as well, and the rows come back in the order of their ids.
  const serials = await db.select(serialColumns)
    .from(itemSerialNumbers)
    .leftJoin(warehouses, and(
      eq(itemSerialNumbers.warehouseId, warehouses.id),
      eq(warehouses.tenantId, itemSerialNumbers.tenantId),
    ))
    .where(and(
      eq(itemSerialNumbers.tenantId, params.tenantId),
      inArray(itemSerialNumbers.id, params.serialNumberIds),
      warehouseBranchFilter(scope, warehouses.branchId),
    ))
    .orderBy(asc(itemSerialNumbers.id))

  if (serials.length === 0) return

  // Update all serials to new status
  await db.update(itemSerialNumbers)
    .set({
      status: params.newStatus,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(itemSerialNumbers.tenantId, params.tenantId),
        inArray(itemSerialNumbers.id, serials.map((serial) => serial.id)),
      )
    )

  // Create movement records for each
  const movements = serials.map(serial => ({
    tenantId: params.tenantId,
    serialNumberId: serial.id,
    fromStatus: serial.status as SerialNumberStatus,
    toStatus: params.newStatus,
    fromWarehouseId: serial.warehouseId,
    toWarehouseId: serial.warehouseId,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    changedBy: params.changedBy,
    notes: params.notes || null,
  }))

  if (movements.length > 0) {
    await db.insert(serialNumberMovements).values(movements)
  }
}

/**
 * Transfer serial numbers between warehouses.
 * Updates warehouseId and creates movement records.
 *
 * Station 1.9b, B5: the reader takes the scope of the person. The serial
 * numbers of the stock locations outside the scope are neither read nor
 * written: the write names the serial numbers the filtered read found, so the
 * read and the write always cover the same rows.
 */
export async function transferSerials(
  scope: BranchScope,
  db: TenantDb,
  params: {
    tenantId: string
    serialNumberIds: string[]
    toWarehouseId: string
    referenceType: string
    referenceId: string
    changedBy: string | null
    notes?: string | null
  }
) {
  if (params.serialNumberIds.length === 0) return

  // Station 018 (T089): the read and the write below name the tenant, the
  // stock location is joined on the tenant of the serial number as well, and
  // the rows come back in the order of their ids.
  const serials = await db.select(serialColumns)
    .from(itemSerialNumbers)
    .leftJoin(warehouses, and(
      eq(itemSerialNumbers.warehouseId, warehouses.id),
      eq(warehouses.tenantId, itemSerialNumbers.tenantId),
    ))
    .where(and(
      eq(itemSerialNumbers.tenantId, params.tenantId),
      inArray(itemSerialNumbers.id, params.serialNumberIds),
      warehouseBranchFilter(scope, warehouses.branchId),
    ))
    .orderBy(asc(itemSerialNumbers.id))

  // Station 1.9b, review round 1 (Carbon finding 2): a serial number that the
  // filtered read does not return is never moved, so the caller would record a
  // transfer it did not make. The partial move is refused instead of leaving
  // the serial numbers behind in the other stock location.
  if (serials.length !== params.serialNumberIds.length) {
    throw new Error(
      `SERIAL_NUMBERS_NOT_MOVED: ${params.serialNumberIds.length - serials.length} of ${params.serialNumberIds.length} serial numbers are missing or outside the scope.`
    )
  }

  // Update warehouse
  await db.update(itemSerialNumbers)
    .set({
      warehouseId: params.toWarehouseId,
      updatedAt: new Date(),
    })
    .where(and(
      eq(itemSerialNumbers.tenantId, params.tenantId),
      inArray(itemSerialNumbers.id, serials.map((serial) => serial.id)),
    ))

  // Create movement records
  const movements = serials.map(serial => ({
    tenantId: params.tenantId,
    serialNumberId: serial.id,
    fromStatus: serial.status as SerialNumberStatus,
    toStatus: serial.status as SerialNumberStatus,
    fromWarehouseId: serial.warehouseId,
    toWarehouseId: params.toWarehouseId,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    changedBy: params.changedBy,
    notes: params.notes || null,
  }))

  if (movements.length > 0) {
    await db.insert(serialNumberMovements).values(movements)
  }
}

/**
 * Parse serial number input. Supports:
 * - One per line
 * - Comma-separated
 * - Range (SN001-SN050)
 */
export function parseSerialNumberInput(input: string): string[] {
  const lines = input.split(/[\n,]/).map(s => s.trim()).filter(Boolean)
  const result: string[] = []

  for (const line of lines) {
    // Check if it's a range like SN001-SN050
    const rangeMatch = line.match(/^([A-Za-z]*)(\d+)\s*-\s*([A-Za-z]*)(\d+)$/)
    if (rangeMatch) {
      const prefix = rangeMatch[1] || rangeMatch[3]
      const start = parseInt(rangeMatch[2], 10)
      const end = parseInt(rangeMatch[4], 10)
      const padLength = rangeMatch[2].length

      if (!isNaN(start) && !isNaN(end) && end >= start && (end - start) <= 1000) {
        for (let i = start; i <= end; i++) {
          result.push(prefix + String(i).padStart(padLength, '0'))
        }
        continue
      }
    }
    result.push(line)
  }

  return [...new Set(result)] // Deduplicate
}

/**
 * Check if a serial number already exists for an item within tenant (via RLS context).
 *
 * Station 1.9b, review round 1 (Carbon finding 6): the uniqueness of a serial
 * number is a constraint of the whole tenant
 * (`item_serial_numbers_tenant_id_item_id_serial_number_key`), not of a stock
 * location. A check narrowed to the branches of the person let a number that
 * already exists in another branch through, and the insert then failed on the
 * constraint with a 500. The check is therefore tenant-wide; the answer names
 * the serial numbers the caller submitted and never the stock location or the
 * branch that holds them.
 *
 * The scope stays in the signature (B5): every exported reader of this module
 * takes it, and this one deliberately does not narrow the check with it.
 */
export async function checkDuplicateSerials(
  _scope: BranchScope,
  db: TenantDb,
  itemId: string,
  serialNumbers: string[],
): Promise<string[]> {
  if (serialNumbers.length === 0) return []

  const existing = await db.select({ serialNumber: itemSerialNumbers.serialNumber })
    .from(itemSerialNumbers)
    .where(
      and(
        eq(itemSerialNumbers.itemId, itemId),
        inArray(itemSerialNumbers.serialNumber, serialNumbers),
      )
    )

  return existing.map(e => e.serialNumber)
}

/** Code-unit order: the order of the deterministic serial readers of a sale. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

/** One serial row, with the columns the T026 physical validator compares. */
type PhysicalSerialRow = {
  id: string
  tenantId: string
  itemId: string
  warehouseId: string | null
  status: string
}

/** The row in the canonical form of a request: every identifier in lower case. */
function toPhysicalSerial(row: PhysicalSerialRow): PhysicalSerial {
  return {
    id: row.id.toLowerCase(),
    tenantId: row.tenantId.toLowerCase(),
    itemId: row.itemId.toLowerCase(),
    warehouseId: row.warehouseId ? row.warehouseId.toLowerCase() : null,
    status: row.status,
  }
}

/**
 * The columns of a serial number the deterministic selection reads. That read
 * is a read of the serial table alone; the list keeps the answer to the columns
 * the physical validator compares.
 */
const physicalSerialColumns = {
  id: itemSerialNumbers.id,
  tenantId: itemSerialNumbers.tenantId,
  itemId: itemSerialNumbers.itemId,
  warehouseId: itemSerialNumbers.warehouseId,
  status: itemSerialNumbers.status,
}

/** One serialised line of a sale: its physical demand and the serial numbers named for it. */
export interface SalePhysicalSerialLineInput {
  itemId: string
  warehouseId?: string | null
  baseMills: bigint
  serialNumberIds: readonly string[]
  requireAvailable?: boolean
  allowedStatuses?: readonly SerialNumberStatus[]
}

/** A serialised line after validation: its serial numbers in lower case, sorted by id. */
export interface ValidatedSaleSerialLine {
  itemId: string
  warehouseId: string | null
  count: number
  serialIds: string[]
}

/**
 * Validates the serial numbers of every serialised line of a sale against its
 * physical base quantity (station 018, T089, on the T026 validator).
 *
 * One serial number is required for every whole physical unit, a serial number
 * is used once in the whole request, and every serial number read belongs to
 * the company of the request. A serial number belongs to the branch of its
 * stock location (station 1.9b, B5): a scoped person never reads one outside
 * that scope. All serial numbers of the request are read in one batch, in the
 * order of their ids; `lock` takes the serial rows (11d) for the transaction.
 *
 * `requireAvailable` (the default) accepts an available serial number only.
 * Without it `allowedStatuses` is required and has to name at least one status:
 * a line that names none is refused (`UOM_SERIAL_INVALID`) before the serial
 * numbers are read, so a scrapped or lost serial number is never accepted by
 * omission.
 *
 * @throws uomError UOM_REFERENCE_INVALID when the company or an item is not a uuid
 * @throws uomError UOM_QTY_INVALID / UOM_QTY_NOT_DIVISIBLE when a demand is not whole physical units
 * @throws uomError UOM_SERIAL_COUNT_MISMATCH when the serial numbers of a line differ from its demand
 * @throws uomError UOM_SERIAL_INVALID when a serial number is duplicated, malformed, missing or not eligible
 */
export async function validateSalePhysicalSerials(
  scope: BranchScope,
  db: TenantDb,
  params: {
    tenantId: string
    lines: readonly SalePhysicalSerialLineInput[]
    lock?: boolean
  },
): Promise<ValidatedSaleSerialLine[]> {
  if (!isValidUuid(params.tenantId)) throw uomError('UOM_REFERENCE_INVALID')

  const seenAcrossRequest = new Set<string>()
  const parsedLines: Array<{ line: SalePhysicalSerialLineInput; count: number; serialIds: string[] }> = []
  for (const line of params.lines) {
    if (!isValidUuid(line.itemId)) throw uomError('UOM_REFERENCE_INVALID')
    if (line.warehouseId != null && !isValidUuid(line.warehouseId)) throw uomError('UOM_REFERENCE_INVALID')
    const count = expectedWholeSerialCount(line.baseMills)
    if (line.serialNumberIds.length !== count) throw uomError('UOM_SERIAL_COUNT_MISMATCH')
    assertUniqueSerialIds(line.serialNumberIds)
    const serialIds: string[] = []
    for (const serialId of line.serialNumberIds) {
      if (!isValidUuid(serialId)) throw uomError('UOM_SERIAL_INVALID')
      const lowerId = serialId.toLowerCase()
      if (seenAcrossRequest.has(lowerId)) throw uomError('UOM_SERIAL_INVALID', 'A serial is duplicated')
      seenAcrossRequest.add(lowerId)
      serialIds.push(lowerId)
    }
    // Without `requireAvailable` the line has to name the statuses it accepts.
    // Decided here, before the serial numbers are read: a scrapped or lost
    // serial number is never accepted because the list was left out.
    if (line.requireAvailable === false && (!line.allowedStatuses || line.allowedStatuses.length === 0)) {
      throw uomError('UOM_SERIAL_INVALID', 'Allowed statuses are required when requireAvailable is false')
    }
    parsedLines.push({ line, count, serialIds })
  }

  const allIds = Array.from(seenAcrossRequest).sort(compareText)
  const byId = new Map<string, PhysicalSerial>()
  if (allIds.length > 0) {
    const query = db.select(serialColumns)
      .from(itemSerialNumbers)
      .leftJoin(warehouses, and(
        eq(itemSerialNumbers.warehouseId, warehouses.id),
        eq(warehouses.tenantId, params.tenantId),
      ))
      .where(and(
        eq(itemSerialNumbers.tenantId, params.tenantId),
        inArray(itemSerialNumbers.id, allIds),
        warehouseBranchFilter(scope, warehouses.branchId),
      ))
      .orderBy(asc(itemSerialNumbers.id))
    // A serial number without a stock location stays readable for a company
    // person, so the lock names the serial table and never the outer join.
    const rows = params.lock === true
      ? await query.for('update', { of: itemSerialNumbers })
      : await query
    for (const row of rows) byId.set(row.id.toLowerCase(), toPhysicalSerial(row))
  }
  const physicalSerials = Array.from(byId.values())
  const lowerTenantId = params.tenantId.toLowerCase()

  return parsedLines.map(({ line, count, serialIds }) => {
    const requireAvailable = line.requireAvailable ?? true
    validatePhysicalSerials({
      baseMills: line.baseMills,
      serialIds,
      serials: physicalSerials,
      tenantId: lowerTenantId,
      itemId: line.itemId.toLowerCase(),
      warehouseId: line.warehouseId ? line.warehouseId.toLowerCase() : null,
      requireAvailable,
    })
    const allowedStatuses = line.allowedStatuses
    if (!requireAvailable && allowedStatuses !== undefined) {
      for (const serialId of serialIds) {
        const status = byId.get(serialId)?.status
        if (status === undefined || !allowedStatuses.some((allowed) => allowed === status)) {
          throw uomError('UOM_SERIAL_INVALID', 'A serial status is not eligible')
        }
      }
    }
    return {
      itemId: line.itemId,
      warehouseId: line.warehouseId ?? null,
      count,
      serialIds: [...serialIds].sort(compareText),
    }
  })
}

/**
 * Chooses the serial numbers of a sale line that named none (station 018,
 * T089): the available serial numbers of the item in the stock location, in
 * the order of their ids, so two sales of the same line pick the same set.
 * `excludeSerialIds` leaves out the serial numbers another line of the same
 * request already named; `lock` takes the rows (11d) for the transaction.
 *
 * The stock location is checked against the company and the branch of the line
 * after the branch passed the scope of the person, so no serial number of a
 * stock location outside that scope is ever offered.
 *
 * @throws uomError UOM_REFERENCE_INVALID when the company, the branch, the stock location or the item is not a uuid, or the stock location is not in the branch
 * @throws uomError UOM_SERIAL_INVALID when an excluded serial number is not a uuid
 * @throws uomError UOM_QTY_INVALID / UOM_QTY_NOT_DIVISIBLE when the demand is not whole physical units
 * @throws uomError INSUFFICIENT_STOCK when fewer eligible serial numbers are available than the demand needs
 * @throws BranchScopeError when the branch is outside the scope of the person
 */
export async function selectDeterministicAvailableSerials(
  scope: BranchScope,
  db: TenantDb,
  params: {
    tenantId: string
    branchId: string
    warehouseId: string
    itemId: string
    baseMills: bigint
    excludeSerialIds?: readonly string[]
    lock?: boolean
  },
): Promise<string[]> {
  if (
    !isValidUuid(params.tenantId)
    || !isValidUuid(params.branchId)
    || !isValidUuid(params.warehouseId)
    || !isValidUuid(params.itemId)
  ) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  const excludeIds: string[] = []
  for (const excludedId of params.excludeSerialIds ?? []) {
    if (!isValidUuid(excludedId)) throw uomError('UOM_SERIAL_INVALID')
    excludeIds.push(excludedId.toLowerCase())
  }
  requireBranchAccess(scope, params.branchId)

  const [warehouse] = await db.select({ id: warehouses.id })
    .from(warehouses)
    .where(and(
      eq(warehouses.tenantId, params.tenantId),
      eq(warehouses.id, params.warehouseId),
      eq(warehouses.branchId, params.branchId),
    ))
    .limit(1)
  if (!warehouse) throw uomError('UOM_REFERENCE_INVALID')

  const count = expectedWholeSerialCount(params.baseMills)
  if (count === 0) return []

  const conditions = [
    eq(itemSerialNumbers.tenantId, params.tenantId),
    eq(itemSerialNumbers.itemId, params.itemId),
    eq(itemSerialNumbers.warehouseId, params.warehouseId),
    eq(itemSerialNumbers.status, 'available'),
  ]
  if (excludeIds.length > 0) conditions.push(notInArray(itemSerialNumbers.id, excludeIds))

  const query = db.select(physicalSerialColumns)
    .from(itemSerialNumbers)
    .where(and(...conditions))
    .orderBy(asc(itemSerialNumbers.id))
    .limit(count)
  const rows = params.lock === true ? await query.for('update') : await query
  if (rows.length < count) {
    throw uomError('INSUFFICIENT_STOCK', 'Not enough eligible available serial numbers')
  }

  const serials = rows.map(toPhysicalSerial)
  const serialIds = serials.map((serial) => serial.id).sort(compareText)
  validatePhysicalSerials({
    baseMills: params.baseMills,
    serialIds,
    serials,
    tenantId: params.tenantId.toLowerCase(),
    itemId: params.itemId.toLowerCase(),
    warehouseId: params.warehouseId.toLowerCase(),
  })
  return serialIds
}

/**
 * Allocates the physical serial numbers of one serialised line of a sale
 * (station 018, T089). The status and the movement records are written by
 * `allocateSerials`, the one writer of this module for that transition.
 *
 * - The line names its serial numbers: they are validated against the physical
 *   base quantity and used as they are.
 * - The line names none and the new status is `sold` or `reserved`: the
 *   available serial numbers of the item in the stock location are chosen for
 *   it, in the order of their ids.
 * - Any other transition without serial numbers is refused: a return or a
 *   move restores the serial numbers the caller names and never guesses them.
 *
 * `referenceId` and `changedBy` (when it is not `null`) are checked with the
 * other references before anything is read, so a value that is not a uuid
 * never reaches the uuid columns of the movement record.
 *
 * `lock` defaults to `true`: the serial numbers of the line (11d) are taken
 * for the transaction before they are written. `lock: false` is for a caller
 * that holds them already. One call locks one line: a caller that writes
 * several lines in one transaction takes the items (11a) and the stock rows
 * (11c) of all of them first, in the order of `docs/pospay/LOCK_ORDER.md`.
 *
 * @throws uomError UOM_REFERENCE_INVALID when a reference is not a uuid or the stock location is not in the branch of the line
 * @throws uomError UOM_SERIAL_COUNT_MISMATCH when a line names serial numbers for no physical demand, or names none for a transition that needs them
 * @throws BranchScopeError when the branch is outside the scope of the person
 */
export async function allocateSalePhysicalSerials(
  scope: BranchScope,
  db: TenantDb,
  params: {
    tenantId: string
    branchId: string
    itemId: string
    warehouseId?: string | null
    baseMills: bigint
    serialNumberIds?: readonly string[]
    newStatus: SerialNumberStatus
    referenceType: string
    referenceId: string
    changedBy: string | null
    notes?: string | null
    requireAvailable?: boolean
    allowedStatuses?: readonly SerialNumberStatus[]
    lock?: boolean
  },
): Promise<{ count: number; serialIds: string[] }> {
  if (
    !isValidUuid(params.tenantId)
    || !isValidUuid(params.branchId)
    || !isValidUuid(params.itemId)
    || !isValidUuid(params.referenceId)
    || (params.changedBy !== null && !isValidUuid(params.changedBy))
  ) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  if (params.warehouseId != null && !isValidUuid(params.warehouseId)) {
    throw uomError('UOM_REFERENCE_INVALID')
  }
  requireBranchAccess(scope, params.branchId)

  if (params.warehouseId) {
    const [warehouse] = await db.select({ id: warehouses.id })
      .from(warehouses)
      .where(and(
        eq(warehouses.tenantId, params.tenantId),
        eq(warehouses.id, params.warehouseId),
        eq(warehouses.branchId, params.branchId),
      ))
      .limit(1)
    if (!warehouse) throw uomError('UOM_REFERENCE_INVALID')
  }

  const count = expectedWholeSerialCount(params.baseMills)
  if (count === 0) {
    if (params.serialNumberIds && params.serialNumberIds.length > 0) {
      throw uomError('UOM_SERIAL_COUNT_MISMATCH')
    }
    return { count: 0, serialIds: [] }
  }

  // A call that writes locks the serial numbers of the line (11d) unless the
  // caller, which holds them already, says otherwise.
  const shouldLock = params.lock ?? true
  let chosenSerialIds: string[]
  if (params.serialNumberIds !== undefined) {
    const validated = await validateSalePhysicalSerials(scope, db, {
      tenantId: params.tenantId,
      lines: [{
        itemId: params.itemId,
        warehouseId: params.warehouseId,
        baseMills: params.baseMills,
        serialNumberIds: params.serialNumberIds,
        requireAvailable: params.requireAvailable,
        allowedStatuses: params.allowedStatuses,
      }],
      lock: shouldLock,
    })
    chosenSerialIds = validated[0].serialIds
  } else if (params.newStatus === 'sold' || params.newStatus === 'reserved') {
    if (!params.warehouseId) throw uomError('UOM_REFERENCE_INVALID')
    chosenSerialIds = await selectDeterministicAvailableSerials(scope, db, {
      tenantId: params.tenantId,
      branchId: params.branchId,
      warehouseId: params.warehouseId,
      itemId: params.itemId,
      baseMills: params.baseMills,
      lock: shouldLock,
    })
  } else {
    throw uomError('UOM_SERIAL_COUNT_MISMATCH')
  }

  await allocateSerials(scope, db, {
    tenantId: params.tenantId,
    serialNumberIds: chosenSerialIds,
    newStatus: params.newStatus,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    changedBy: params.changedBy,
    notes: params.notes,
  })
  return { count, serialIds: chosenSerialIds }
}
