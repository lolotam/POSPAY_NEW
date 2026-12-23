/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { purchasing, req, result, v1, ctx } from '../test-support/purchasing'
import { POST as purchase } from '@/app/api/purchases/route'
import { POST as append } from '@/app/api/purchases/[id]/items/route'
import { DELETE as remove } from '@/app/api/purchases/[id]/items/[itemId]/route'
import { POST as quote } from '@/app/api/supplier-quotations/route'
import { PUT as transition } from '@/app/api/supplier-quotations/[id]/route'
import { logAndBroadcast } from '@/lib/websocket/broadcast'

type Mode = 'rollback' | 'commit'
type TargetKind = 'delete_purchase_item' | 'update_supplier_quotation'
type TargetTx = { txId: number; commitOutcome: 'committed' | 'failed' | null; commitError: string | null }
type BroadcastSnap = {
  event: [unknown, unknown, unknown]
  activeTxId: number | null
  targetTxId: number | null
  commitOutcome: 'committed' | 'failed' | null
}
type ObsSpec = {
  label: string
  mode: Mode
  writePrefix: string
  requiredParamIds: string[]
  targetRowId: string
  triggerTable: 'purchases' | 'supplier_quotations'
  triggerWhenId: string
  expectedBroadcast: [string, string, string]
}

const normalizeSql = (input: unknown): string =>
  typeof input === 'string'
    ? input.replace(/"/g, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/;$/, '')
    : ''

const hasUuid = (values: unknown[], id: string): boolean => {
  const wanted = id.toLowerCase()
  return values.some((v) => typeof v === 'string' && v.toLowerCase() === wanted)
}

function rowMatchesId(out: { rows?: unknown[]; fields?: Array<{ name: string }> }, targetRowId: string): boolean {
  if (!Array.isArray(out.rows) || out.rows.length === 0) return false
  const wanted = targetRowId.toLowerCase()
  const idIdx = Array.isArray(out.fields) ? out.fields.findIndex((f) => f.name === 'id') : -1
  return out.rows.some((row) => {
    if (Array.isArray(row)) return idIdx >= 0 && typeof row[idIdx] === 'string' && row[idIdx].toLowerCase() === wanted
    if (typeof row === 'object' && row !== null && 'id' in row) {
      const value = (row as { id?: unknown }).id
      return typeof value === 'string' && value.toLowerCase() === wanted
    }
    return false
  })
}

function hasMarkerInErrorChain(error: unknown, marker: string): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current)
    if (typeof current === 'string') return current.includes(marker)
    if (typeof current !== 'object') return false
    const message = 'message' in current ? (current as { message?: unknown }).message : undefined
    if (typeof message === 'string' && message.includes(marker)) return true
    current = 'cause' in current ? (current as { cause?: unknown }).cause : undefined
  }
  return false
}

async function runObserved<R>(pg: PGlite, spec: ObsSpec, run: () => Promise<R>) {
  const suffix = randomUUID().replace(/-/g, '_')
  const marker = `B2_9_${spec.triggerTable.toUpperCase()}_${suffix}`
  const fnName = `b2_9_fn_${suffix}`
  const trgName = `b2_9_trg_${suffix}`
  const hadOwnQuery = Object.prototype.hasOwnProperty.call(pg, 'query')
  const prevQuery = pg.query
  const boundQuery = pg.query.bind(pg)
  const broadcastMock = jest.mocked(logAndBroadcast)
  const prevBroadcastImpl = broadcastMock.getMockImplementation()
  const state: { txSeq: number; activeTxId: number | null; target: TargetTx | null; invalid: string | null } = {
    txSeq: 0, activeTxId: null, target: null, invalid: null,
  }
  const broadcasts: BroadcastSnap[] = []
  let outcome: R | undefined
  let thrown: unknown = null
  let triggerInstalled = false

  broadcastMock.mockClear()
  broadcastMock.mockImplementation((...args) => {
    broadcasts.push({
      event: [args[1], args[2], args[3]],
      activeTxId: state.activeTxId,
      targetTxId: state.target?.txId ?? null,
      commitOutcome: state.target?.commitOutcome ?? null,
    })
  })

  try {
    if (spec.mode === 'rollback') {
      await pg.exec(`CREATE OR REPLACE FUNCTION ${fnName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${marker}'; END; $$;`)
      await pg.exec(
        `CREATE CONSTRAINT TRIGGER ${trgName} AFTER UPDATE ON ${spec.triggerTable} ` +
        `DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.id = '${spec.triggerWhenId}'::uuid) ` +
        `EXECUTE FUNCTION ${fnName}();`,
      )
      triggerInstalled = true
    }

    pg.query = (async (...args: Parameters<typeof pg.query>) => {
      const sqlText = normalizeSql(args[0])
      const params = Array.isArray(args[1]) ? args[1] : []
      if (sqlText === 'commit' || sqlText === 'commit transaction' || sqlText === 'commit work') {
        const txId = state.activeTxId
        const isTarget = txId !== null && state.target?.txId === txId && state.target.commitOutcome === null
        try {
          const out = await boundQuery(...args)
          if (isTarget && state.target) state.target.commitOutcome = 'committed'
          state.activeTxId = null
          return out
        } catch (error) {
          if (isTarget && state.target) {
            state.target.commitOutcome = 'failed'
            state.target.commitError = error instanceof Error ? error.message : String(error)
          }
          state.activeTxId = null
          throw error
        }
      }

      const out = await boundQuery(...args)
      if (sqlText === 'begin' || sqlText.startsWith('begin ')) {
        if (state.activeTxId !== null) state.invalid ??= 'nested begin'
        state.txSeq += 1
        state.activeTxId = state.txSeq
      } else if (sqlText === 'rollback' || sqlText === 'rollback transaction' || sqlText === 'rollback work') {
        const txId = state.activeTxId
        if (txId !== null && state.target?.txId === txId && state.target.commitOutcome === null) {
          state.invalid ??= 'intervening rollback'
        }
        if (txId !== null) state.activeTxId = null
      } else if (sqlText.startsWith(spec.writePrefix) && spec.requiredParamIds.every((id) => hasUuid(params, id))) {
        const viewed = out as { rows?: unknown[]; affectedRows?: number; fields?: Array<{ name: string }> }
        const affected = typeof viewed.affectedRows === 'number' ? viewed.affectedRows : (viewed.rows?.length ?? 0)
        if (affected > 0 && rowMatchesId(viewed, spec.targetRowId)) {
          if (state.activeTxId === null) state.invalid ??= 'write outside tx'
          else if (state.target !== null) state.invalid ??= 'duplicate target write'
          else state.target = { txId: state.activeTxId, commitOutcome: null, commitError: null }
        }
      }
      return out
    }) as typeof pg.query

    try {
      outcome = await run()
    } catch (error) {
      thrown = error
    }
  } finally {
    if (hadOwnQuery) pg.query = prevQuery
    else delete (pg as { query?: unknown }).query
    broadcastMock.mockReset()
    if (prevBroadcastImpl) broadcastMock.mockImplementation(prevBroadcastImpl)
    if (triggerInstalled) {
      await pg.exec(`DROP TRIGGER IF EXISTS ${trgName} ON ${spec.triggerTable}; DROP FUNCTION IF EXISTS ${fnName}();`)
    }
  }

  return { marker, outcome, thrown, state, broadcasts }
}

async function assertOutcome<R extends { status: number; json(): Promise<unknown> } | undefined>(
  spec: ObsSpec,
  obs: Awaited<ReturnType<typeof runObserved<R>>>,
) {
  expect(obs.state.invalid).toBeNull()
  expect(obs.state.activeTxId).toBeNull()
  expect(obs.state.target?.txId).toBeGreaterThanOrEqual(1)
  if (spec.mode === 'rollback') {
    expect(obs.state.target?.commitOutcome).toBe('failed')
    expect(obs.state.target?.commitError).toContain(obs.marker)
    expect(obs.broadcasts).toEqual([])
    if (obs.thrown !== null) {
      expect(hasMarkerInErrorChain(obs.thrown, obs.marker)).toBe(true)
    } else {
      if (!obs.outcome) throw new Error(`${spec.label} returned undefined response without throwing`)
      const body = (await obs.outcome.json()) as { success?: unknown; error?: unknown }
      expect(obs.outcome.status).toBeGreaterThanOrEqual(400)
      expect(body.success).not.toBe(true)
      expect(typeof body.error).toBe('string')
    }
    return
  }
  expect(obs.thrown).toBeNull()
  expect(obs.state.target?.commitOutcome).toBe('committed')
  expect(obs.state.target?.commitError).toBeNull()
  expect(obs.broadcasts).toEqual([{
    event: spec.expectedBroadcast,
    activeTxId: null,
    targetTxId: obs.state.target?.txId ?? null,
    commitOutcome: 'committed',
  }])
  if (!obs.outcome) throw new Error(`${spec.label} returned undefined response`)
  expect(obs.outcome.status).toBe(200)
}

const CASES: Array<{ target: TargetKind; mode: Mode }> = [
  { target: 'delete_purchase_item', mode: 'rollback' },
  { target: 'delete_purchase_item', mode: 'commit' },
  { target: 'update_supplier_quotation', mode: 'rollback' },
  { target: 'update_supplier_quotation', mode: 'commit' },
]

test.each(CASES)('B2/9 $target $mode binds broadcast to exact transaction commit', ({ target, mode }) =>
  purchasing(async ({ a, doc, line, sql, pg }) => {
    if (target === 'delete_purchase_item') {
      const { id } = await result(purchase(req({ ...doc, notes: null, supplierBillDate: null, supplierInvoiceNo: null })))
      await result(append(req({ itemId: null, itemName: 'Fee A', quantity: '1', unitPrice: '2' }), ctx(id)))
      await result(append(req({ itemId: null, itemName: 'Fee B', quantity: '1', unitPrice: '3' }), ctx(id)))
      const readItems = () => sql('select id, item_name, quantity::text as quantity, unit_price::text as unit_price, total::text as total from purchase_items where tenant_id=$1 and purchase_id=$2 order by item_name', id)
      const readPurchase = async () => (await sql('select id, subtotal::text as subtotal, tax_amount::text as tax_amount, total::text as total, updated_at::text as updated_at from purchases where tenant_id=$1 and id=$2', id))[0]
      const beforeItems = await readItems()
      const beforePurchase = await readPurchase()
      expect(beforeItems).toHaveLength(2)
      expect(beforePurchase).toMatchObject({ subtotal: '5.000', tax_amount: '0.000', total: '5.000' })
      const feeAId = String(beforeItems[0].id)
      const spec: ObsSpec = {
        label: 'DELETE purchases/[id]/items/[itemId]', mode,
        writePrefix: 'delete from purchase_items', requiredParamIds: [feeAId, id],
        targetRowId: feeAId, triggerTable: 'purchases', triggerWhenId: id,
        expectedBroadcast: ['purchase', 'updated', id],
      }
      const obs = await runObserved(pg, spec, () => remove(req(), { params: Promise.resolve({ id, itemId: feeAId }) }))
      await assertOutcome(spec, obs)
      expect(await readItems()).toEqual(mode === 'rollback' ? beforeItems : [beforeItems[1]])
      expect(await readPurchase()).toEqual(
        mode === 'rollback'
          ? beforePurchase
          : expect.objectContaining({ subtotal: '3.000', tax_amount: '0.000', total: '3.000' }),
      )
      return
    }

    const quotationId = String((await result(quote(v1({ supplierId: a.supplierId, items: [{ ...line, quantity: '2' }] })), 201)).id)
    const readQuotation = async () => (await sql('select id, status, notes, subtotal::text as subtotal, tax_amount::text as tax_amount, total::text as total, updated_at::text as updated_at from supplier_quotations where tenant_id=$1 and id=$2', quotationId))[0]
    const readItems = () => sql('select id, quantity::text as quantity, unit_price::text as unit_price, total::text as total from supplier_quotation_items where tenant_id=$1 and quotation_id=$2 order by id', quotationId)
    const beforeQuotation = await readQuotation()
    const beforeItems = await readItems()
    expect(beforeQuotation).toMatchObject({ status: 'draft', notes: null, subtotal: '12.000', tax_amount: '0.000', total: '12.000' })
    expect(beforeItems).toHaveLength(1)
    const spec: ObsSpec = {
      label: 'PUT supplier-quotations/[id]', mode,
      writePrefix: 'update supplier_quotations set', requiredParamIds: [quotationId],
      targetRowId: quotationId, triggerTable: 'supplier_quotations', triggerWhenId: quotationId,
      expectedBroadcast: ['supplier-quotation', 'updated', quotationId],
    }
    const obs = await runObserved(pg, spec, () => transition(req({ status: 'submitted', notes: `B2/9 ${mode}` }), ctx(quotationId)))
    await assertOutcome(spec, obs)
    expect(await readItems()).toEqual(beforeItems)
    expect(await readQuotation()).toEqual(
      mode === 'rollback'
        ? beforeQuotation
        : expect.objectContaining({ id: quotationId, status: 'submitted', notes: 'B2/9 commit', subtotal: '12.000', tax_amount: '0.000', total: '12.000' }),
    )
  }), 240000)
