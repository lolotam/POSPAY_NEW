import { uomError } from './errors'

export interface PhysicalSerial {
  id: string
  tenantId?: string
  itemId?: string
  status?: string
  warehouseId?: string | null
}

export interface PhysicalSerialCheckInput {
  baseMills: bigint
  serialIds: readonly string[]
  serials: readonly PhysicalSerial[]
  tenantId?: string
  itemId?: string
  warehouseId?: string | null
  requireAvailable?: boolean
}

const ZERO = BigInt(0)
const THOUSAND = BigInt(1000)

/** One physical serial is required per whole base unit. */
export function expectedWholeSerialCount(baseMills: bigint): number {
  if (baseMills < ZERO) throw uomError('UOM_QTY_INVALID')
  if (baseMills % THOUSAND !== ZERO) throw uomError('UOM_QTY_NOT_DIVISIBLE')
  return Number(baseMills / THOUSAND)
}

export function assertUniqueSerialIds(serialIds: readonly string[]): void {
  const seen = new Set<string>()
  for (const id of serialIds) {
    if (typeof id !== 'string' || id.trim().length === 0) throw uomError('UOM_SERIAL_INVALID')
    if (seen.has(id)) throw uomError('UOM_SERIAL_INVALID', 'A serial is duplicated')
    seen.add(id)
  }
}

export function validatePhysicalSerials(input: PhysicalSerialCheckInput): {
  count: number
  serialIds: readonly string[]
} {
  const count = expectedWholeSerialCount(input.baseMills)
  if (input.serialIds.length !== count) throw uomError('UOM_SERIAL_COUNT_MISMATCH')
  assertUniqueSerialIds(input.serialIds)

  const byId = new Map(input.serials.map((serial) => [serial.id, serial]))
  const requireAvailable = input.requireAvailable ?? true
  for (const id of input.serialIds) {
    const serial = byId.get(id)
    if (!serial) throw uomError('UOM_SERIAL_INVALID', 'A serial is not eligible')
    if (input.tenantId !== undefined && serial.tenantId !== input.tenantId) {
      throw uomError('UOM_SERIAL_INVALID', 'A serial belongs to another company')
    }
    if (input.itemId !== undefined && serial.itemId !== input.itemId) {
      throw uomError('UOM_SERIAL_INVALID', 'A serial belongs to another item')
    }
    if (input.warehouseId !== undefined && input.warehouseId !== null
      && serial.warehouseId !== undefined && serial.warehouseId !== input.warehouseId) {
      throw uomError('UOM_SERIAL_INVALID', 'A serial is in another warehouse')
    }
    if (requireAvailable && serial.status !== undefined && serial.status !== 'available') {
      throw uomError('UOM_SERIAL_INVALID', 'A serial is not available')
    }
  }
  return { count, serialIds: input.serialIds }
}
