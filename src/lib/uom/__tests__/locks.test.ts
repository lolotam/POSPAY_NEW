import type { UomQueryable } from '../resolve'
import { isUomError } from '../errors'
import {
  acquireUomNamespaceLocks,
  assertLockSetUnchanged,
  prelockInventory,
  sortedNamespaceKeys,
  tenantNamespaceLockKey,
  UOM_LOCK_POSITIONS,
} from '../locks'

function expectCode(fn: () => unknown, code: string) {
  try { fn(); throw new Error('Expected refusal ' + code) }
  catch (error) {
    expect(isUomError(error)).toBe(true)
    if (isUomError(error)) expect(error.code).toBe(code)
  }
}

interface RecordedQuery {
  text: string
  params: unknown[]
}

function recordingClient(options: {
  existing?: Record<string, Set<string>>
  stock?: Set<string>
} = {}) {
  const calls: RecordedQuery[] = []
  const tables: string[] = []
  const client: UomQueryable = {
    async query<R = Record<string, unknown>>(text: string, params?: unknown[]) {
      calls.push({ text, params: params ?? [] })
      const lockMatch = /SELECT id FROM (\w+)/.exec(text)
      if (lockMatch) {
        const table = lockMatch[1]
        tables.push(table)
        const ids = (params?.[1] as string[]) ?? []
        const existing = options.existing?.[table]
        const rows = ids
          .filter((id) => !existing || existing.has(id))
          .map((id) => ({ id }))
        return { rows: rows as R[] }
      }
      if (text.includes('SELECT item_id, warehouse_id FROM warehouse_stock')) {
        tables.push('warehouse_stock')
        const pair = String(params?.[1]) + ':' + String(params?.[2])
        const exists = !options.stock || options.stock.has(pair)
        const rows = exists ? [{ item_id: params?.[1], warehouse_id: params?.[2] }] : []
        return { rows: rows as R[] }
      }
      return { rows: [] as R[] }
    },
  }
  return { client, calls, tables }
}

describe('UOM lock helpers', () => {
  it('shares one identifier namespace for barcode and PLU claims and exposes the lock positions', () => {
    expect(UOM_LOCK_POSITIONS).toEqual({
      namespace: '10a',
      items: '11a',
      unitsAndMappings: '11b',
      warehouseStock: '11c',
      serials: '11d',
      storage: '12',
    })
    expect(tenantNamespaceLockKey('tenant-1', 'barcode', '000123')).toBe('uom:tenant-1:identifier:000123')
    expect(tenantNamespaceLockKey('tenant-1', 'plu', '000123'))
      .toBe(tenantNamespaceLockKey('tenant-1', 'barcode', '000123'))
    expect(tenantNamespaceLockKey('tenant-1', 'unit-code', 'box')).toBe('uom:tenant-1:unit-code:box')
    expect(tenantNamespaceLockKey('tenant-1', 'serial', 'S-1')).toBe('uom:tenant-1:serial:S-1')
    expect(tenantNamespaceLockKey('tenant-2', 'barcode', '000123'))
      .not.toBe(tenantNamespaceLockKey('tenant-1', 'barcode', '000123'))
  })

  it('normalizes SQL namespace keys before deduplication without folding serials', () => {
    expect(sortedNamespaceKeys(' TENANT-A ', [
      { kind: 'barcode', value: ' Bc-100 ' },
      { kind: 'plu', value: 'BC-100' },
      { kind: 'unit-code', value: ' KG ' },
      { kind: 'serial', value: 'S-1' },
    ])).toEqual(['uom:tenant-a:identifier:bc-100', 'uom:tenant-a:serial:S-1', 'uom:tenant-a:unit-code:kg'])
  })

  it('deduplicates and sorts namespace keys deterministically', () => {
    const keys = [
      { kind: 'plu' as const, value: '0002' },
      { kind: 'serial' as const, value: 'zzz' },
      { kind: 'barcode' as const, value: '0001' },
      { kind: 'barcode' as const, value: '0001' },
      { kind: 'plu' as const, value: '0001' },
    ]
    const sorted = sortedNamespaceKeys('tenant-1', keys)
    expect(sorted).toEqual([
      'uom:tenant-1:identifier:0001',
      'uom:tenant-1:identifier:0002',
      'uom:tenant-1:serial:zzz',
    ])
    expect(sortedNamespaceKeys('tenant-1', [...keys].reverse())).toEqual(sorted)
  })

  it('refuses a changed discovered lock set', () => {
    expect(() => assertLockSetUnchanged(['b', 'a', 'a'], ['a', 'b'])).not.toThrow()
    expectCode(() => assertLockSetUnchanged(['a'], ['a', 'b']), 'UOM_CONFIG_STALE')
    expectCode(() => assertLockSetUnchanged(['a', 'b'], ['a']), 'UOM_CONFIG_STALE')
    expectCode(() => assertLockSetUnchanged(['A'], ['a']), 'UOM_CONFIG_STALE')
  })

  it('prelocks items, vocabulary, mappings, stock and serials in the documented order', async () => {
    const recording = recordingClient({
      existing: {
        items: new Set(['item-a', 'item-b']),
        units_of_measure: new Set(['unit-a', 'unit-b']),
        item_units: new Set(['map-a']),
        item_serial_numbers: new Set(['ser-a', 'ser-b']),
      },
      stock: new Set(['item-a:wh-1', 'item-b:wh-2']),
    })
    const result = await prelockInventory(recording.client, {
      tenantId: 'tenant-1',
      itemIds: ['item-b', 'ITEM-A', 'item-b'],
      unitIds: ['unit-b', 'UNIT-A'],
      itemUnitIds: ['map-a', 'map-missing'],
      stockPairs: [
        { itemId: 'ITEM-B', warehouseId: 'WH-2' },
        { itemId: 'item-a', warehouseId: 'wh-1' },
        { itemId: 'item-a', warehouseId: 'wh-missing' },
      ],
      serialIds: ['ser-b', 'SER-A', 'ser-missing'],
    })
    expect(recording.tables).toEqual([
      'items',
      'units_of_measure',
      'item_units',
      'warehouse_stock',
      'warehouse_stock',
      'warehouse_stock',
      'item_serial_numbers',
    ])
    const stockCalls = recording.calls.filter((call) => call.text.includes('FROM warehouse_stock'))
    expect(stockCalls.map((call) => call.params)).toEqual([
      ['tenant-1', 'item-a', 'wh-1'],
      ['tenant-1', 'item-a', 'wh-missing'],
      ['tenant-1', 'item-b', 'wh-2'],
    ])
    expect(result).toEqual({
      itemIds: ['item-a', 'item-b'],
      unitIds: ['unit-a', 'unit-b'],
      itemUnitIds: ['map-a'],
      stockPairs: [
        { itemId: 'item-a', warehouseId: 'wh-1' },
        { itemId: 'item-b', warehouseId: 'wh-2' },
      ],
      serialIds: ['ser-a', 'ser-b'],
    })
    const itemLock = recording.calls.find((call) => call.text.includes('FROM items'))
    expect(itemLock?.text).toContain('WHERE tenant_id = $1')
    expect(itemLock?.text).toContain('FOR UPDATE')
    expect(itemLock?.params).toEqual(['tenant-1', ['item-a', 'item-b']])
    const unitLock = recording.calls.find((call) => call.text.includes('FROM units_of_measure'))
    expect(unitLock?.params).toEqual(['tenant-1', ['unit-a', 'unit-b']])
    expect(recording.calls.every((call) => call.params[0] === 'tenant-1')).toBe(true)
  })

  it('skips queries for an empty plan and refuses a missing tenant', async () => {
    const recording = recordingClient()
    await expect(prelockInventory(recording.client, { tenantId: 'tenant-1', itemIds: [] }))
      .resolves.toEqual({ itemIds: [], unitIds: [], itemUnitIds: [], stockPairs: [], serialIds: [] })
    expect(recording.calls).toEqual([])
    await expect(prelockInventory(recording.client, { tenantId: '', itemIds: [] }))
      .rejects.toMatchObject({ name: 'UomError', code: 'UOM_REFERENCE_INVALID' })
  })

  it('acquires one advisory transaction lock per unique sorted namespace key', async () => {
    const recording = recordingClient()
    const keys = await acquireUomNamespaceLocks(recording.client, 'tenant-1', [
      { kind: 'plu', value: '000123' },
      { kind: 'barcode', value: '000123' },
      { kind: 'unit-code', value: 'box' },
      { kind: 'serial', value: 'S-01' },
    ])
    expect(keys).toEqual([
      'uom:tenant-1:identifier:000123',
      'uom:tenant-1:serial:S-01',
      'uom:tenant-1:unit-code:box',
    ])
    expect(recording.calls).toHaveLength(3)
    recording.calls.forEach((call, index) => {
      expect(call.text).toBe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))')
      expect(call.params).toEqual([keys[index]])
    })
  })
})
