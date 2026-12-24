/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { ctx, purchasing, req, result, v1 } from '../test-support/purchasing'
import { GET as list, POST as create } from '@/app/api/purchases/route'
import { PUT as submit, DELETE as removePurchase } from '@/app/api/purchases/[id]/route'
import { GET as receipts } from '@/app/api/purchase-receipts/route'
import { GET as receipt, DELETE as cancelReceipt } from '@/app/api/purchase-receipts/[id]/route'
import { GET as orders } from '@/app/api/purchase-orders/route'

test('US2 FR-109 AC-1 bind tenant on each purchasing relation and refuse hidden parents', () =>
  purchasing(async ({ po, a, b, queries, login, doc, sql }) => {
    const o = await po()
    const { receiptId, receivedItems: [r] } = await result(o.accept())
    await result(receipt(req(), ctx(receiptId)))
    await result(receipts(req()))
    const items = [{ purchaseReceiptItemId: r.id, baseQuantity: '12' }]
    const { id } = await result(create(v1({ ...doc, purchaseOrderId: o.id, items }, randomUUID())))
    await result(submit(req({ status: 'pending' }), ctx(id)))
    await result(o.bill(items))
    await result(list(req()))
    await result(orders(req()))
    expect(queries.some(q => q.sql === 'set local role app_user')).toBe(true)
    for (const table of ['purchase_orders', 'purchase_order_items', 'purchase_receipts', 'purchase_receipt_items',
      'purchases', 'purchase_items', 'warehouse_stock', 'suppliers', 'warehouses']) {
      const mentions = new RegExp('(?:from|join|^update) ' + table + ' ')
      const hits = queries.filter(q => mentions.test(q.sql))
      expect(hits.length).toBeGreaterThan(0)
      for (const q of hits) {
        const prefix = q.sql.includes(' join ') ? table + '\\.' : '(?:' + table + '\\.)?'
        const predicate = new RegExp(prefix + 'tenant_id = \\$(\\d+)').exec(q.sql)
        expect([q.sql, predicate && q.args[Number(predicate[1]) - 1]]).toEqual([q.sql, a.tenantId])
      }
    }
    login(b)
    await result(receipt(req(), ctx(receiptId)), 404)
    await sql("update users set role='purchase_manager',access_mode='scoped' where tenant_id=$1 and id=$2", a.userId)
    login()
    await result(receipt(req(), ctx(receiptId)), 404)
    expect([403, 404]).toContain((await o.bill(items))!.status)
  }), 240000)

test('US2 FR-109 AC-1 T020 bind tenant on purchase and receipt cancellation and DELETE and refuse foreign and scoped actors', () =>
  purchasing(async ({ po, a, b, doc, line, queries, login, sql }) => {
    // Prepare the 4 operations that will be audited under app_user:
    // 1. Direct carton purchase cancel (PUT status='cancelled')
    const direct = await result(create(v1({ ...doc, items: [{ ...line, quantity: '2', unitPrice: '6' }] })))
    await result(submit(req({ status: 'pending' }), ctx(direct.id)))

    // 2. Receipt-backed PO invoice cancel (PUT status='cancelled') & 3. Receipt cancel (DELETE)
    const o1 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: r1Id, receivedItems: [r1] } = await result(o1.accept())
    const inv1 = await result(o1.bill([{ purchaseReceiptItemId: r1.id, baseQuantity: '24' }], randomUUID()))

    // 4. Clean standalone draft delete (DELETE)
    const draft = await result(create(v1({ ...doc, items: [{ ...line, quantity: '1', unitPrice: '6' }] })))

    const TENANT_TABLES = new Set([
      'purchase_orders',
      'purchase_order_items',
      'purchase_receipts',
      'purchase_receipt_items',
      'purchases',
      'purchase_items',
      'purchase_payments',
      'items',
      'warehouse_stock',
      'stock_movements',
      'item_cost_history',
      'item_supplier_costs',
      'serial_number_movements',
      'suppliers',
      'supplier_balance_audit',
      'gl_entries',
      'warehouses',
    ])
    const SQL_KEYWORDS = new Set([
      'where', 'set', 'on', 'inner', 'left', 'right', 'full', 'cross', 'outer',
      'join', 'order', 'group', 'having', 'limit', 'offset', 'returning', 'values',
      'union', 'intersect', 'except', 'for', 'as', 'using', 'natural', 'and', 'or',
      'into', 'only', 'when', 'then', 'else', 'end', 'from', 'select', 'update', 'delete',
    ])
    const splitTopLevel = (input: string, sep: string): string[] => {
      const parts: string[] = []
      let depth = 0
      let inQuote = false
      let start = 0
      for (let i = 0; i < input.length; i += 1) {
        const ch = input[i]
        if (inQuote) {
          if (ch === "'" && input[i + 1] === "'") {
            i += 1
          } else if (ch === "'") {
            inQuote = false
          }
          continue
        }
        if (ch === "'") inQuote = true
        else if (ch === '(') depth += 1
        else if (ch === ')') depth -= 1
        else if (ch === sep && depth === 0) {
          parts.push(input.slice(start, i))
          start = i + 1
        }
      }
      parts.push(input.slice(start))
      return parts
    }
    const extractValueTuples = (valuesSql: string): string[] => {
      const tuples: string[] = []
      let i = 0
      while (i < valuesSql.length) {
        if (valuesSql[i] !== '(') {
          i += 1
          continue
        }
        let depth = 0
        let inQuote = false
        const start = i + 1
        for (; i < valuesSql.length; i += 1) {
          const ch = valuesSql[i]
          if (inQuote) {
            if (ch === "'" && valuesSql[i + 1] === "'") {
              i += 1
            } else if (ch === "'") {
              inQuote = false
            }
            continue
          }
          if (ch === "'") inQuote = true
          else if (ch === '(') depth += 1
          else if (ch === ')') {
            depth -= 1
            if (depth === 0) {
              tuples.push(valuesSql.slice(start, i))
              i += 1
              break
            }
          }
        }
      }
      return tuples
    }
    const assertTenantBoundQueries = (
      opName: string,
      opQueries: { sql: string; args: unknown[] }[],
      coreTables: string[],
    ) => {
      expect([opName, opQueries.some(q => q.sql === 'set local role app_user')]).toEqual([opName, true])
      const hits = new Map<string, number>()
      const recordHit = (table: string) => hits.set(table, (hits.get(table) ?? 0) + 1)

      for (const q of opQueries) {
        let restSql = q.sql
        const insertMatch = /^insert into ([a-z0-9_]+)\s*\(([^)]+)\)\s*values\s+([\s\S]+?)(?:\s+on conflict\b|\s+returning\b|$)/.exec(q.sql)
        if (insertMatch) {
          const [, table, colsRaw, valuesRaw] = insertMatch
          if (TENANT_TABLES.has(table)) {
            recordHit(table)
            const cols = splitTopLevel(colsRaw, ',').map(c => c.trim())
            const tenantIdx = cols.indexOf('tenant_id')
            expect([opName, q.sql, tenantIdx >= 0]).toEqual([opName, q.sql, true])
            const tuples = extractValueTuples(valuesRaw)
            expect([opName, q.sql, tuples.length > 0]).toEqual([opName, q.sql, true])
            for (const tuple of tuples) {
              const vals = splitTopLevel(tuple, ',')
              const tenantExpr = (vals[tenantIdx] ?? '').trim()
              const paramMatch = /^\$(\d+)$/.exec(tenantExpr)
              const bound = paramMatch ? q.args[Number(paramMatch[1]) - 1] : null
              expect([opName, table, q.sql, bound]).toEqual([opName, table, q.sql, a.tenantId])
            }
          }
          continue
        }

        const insertOtherMatch = /^insert into ([a-z0-9_]+)\b/.exec(q.sql)
        if (insertOtherMatch && TENANT_TABLES.has(insertOtherMatch[1])) {
          recordHit(insertOtherMatch[1])
          restSql = q.sql.slice(insertOtherMatch[0].length)
        }

        const tableRefRegex = /(?:^update|\b(?:from|join|delete from))\s+([a-z0-9_]+)(?:\s+(?:as\s+)?([a-z0-9_]+))?/g
        const refs: { table: string; alias: string | null }[] = []
        let match: RegExpExecArray | null
        while ((match = tableRefRegex.exec(restSql)) !== null) {
          const table = match[1]
          if (!TENANT_TABLES.has(table)) continue
          const candidateAlias = match[2] && !SQL_KEYWORDS.has(match[2]) ? match[2] : null
          refs.push({ table, alias: candidateAlias })
          recordHit(table)
        }

        if (refs.length === 0) continue
        const hasJoin = /\bjoin\b/.test(restSql)
        for (const ref of refs) {
          const prefix = ref.alias
            ? ref.alias + '\\.'
            : hasJoin
              ? ref.table + '\\.'
              : '(?:' + ref.table + '\\.)?'
          const predicateRegex = new RegExp('(?:^|[^a-z0-9_.])' + prefix + 'tenant_id = \\$(\\d+)', 'g')
          let matchedTenant = false
          let pMatch: RegExpExecArray | null
          while ((pMatch = predicateRegex.exec(restSql)) !== null) {
            if (q.args[Number(pMatch[1]) - 1] === a.tenantId) {
              matchedTenant = true
              break
            }
          }
          expect([opName, ref.table, ref.alias, q.sql, matchedTenant]).toEqual([
            opName, ref.table, ref.alias, q.sql, true,
          ])
        }
      }

      for (const table of coreTables) {
        expect([opName, table, (hits.get(table) ?? 0) > 0]).toEqual([opName, table, true])
      }
    }

    // Audit bound SQL separately for each of the 4 operations
    queries.length = 0
    await result(submit(req({ status: 'cancelled', cancellationReason: 't020-direct' }), ctx(direct.id)), 200)
    assertTenantBoundQueries('direct-cancel', queries.slice(), [
      'purchases',
      'purchase_items',
      'warehouse_stock',
      'stock_movements',
      'items',
      'item_cost_history',
      'item_supplier_costs',
      'suppliers',
      'supplier_balance_audit',
    ])

    queries.length = 0
    await result(submit(req({ status: 'cancelled', cancellationReason: 't020-invoice' }), ctx(inv1.purchase.id)), 200)
    assertTenantBoundQueries('po-invoice-cancel', queries.slice(), [
      'purchase_orders',
      'purchase_order_items',
      'purchase_receipts',
      'purchase_receipt_items',
      'purchases',
      'purchase_items',
      'suppliers',
      'supplier_balance_audit',
    ])

    queries.length = 0
    await result(cancelReceipt(req({ cancellationReason: 't020-receipt' }), ctx(r1Id)), 200)
    assertTenantBoundQueries('receipt-cancel', queries.slice(), [
      'purchase_orders',
      'purchase_order_items',
      'purchase_receipts',
      'purchase_receipt_items',
      'purchases',
      'purchase_items',
      'warehouse_stock',
      'stock_movements',
      'items',
      'item_cost_history',
      'warehouses',
    ])

    queries.length = 0
    await result(removePurchase(req(), ctx(draft.id)), 200)
    assertTenantBoundQueries('draft-delete', queries.slice(), [
      'purchases',
      'purchase_items',
      'purchase_payments',
      'stock_movements',
      'item_cost_history',
    ])

    // Prepare active targets owned by tenant a for foreign and scoped refusal checks
    const targetPurchase = await result(create(v1({ ...doc, items: [{ ...line, quantity: '1', unitPrice: '6' }] })))
    await result(submit(req({ status: 'pending' }), ctx(targetPurchase.id)))
    const targetDraft = await result(create(v1({ ...doc, items: [{ ...line, quantity: '1', unitPrice: '6' }] })))
    const o2 = await po({ ...line, quantity: '1', unitPrice: '6' })
    const { receiptId: targetReceiptId } = await result(o2.accept())

    const snapshotA = async () => ({
      purchases: await sql('select id, status, cancellation_reason from purchases where tenant_id=$1 order by id'),
      purchaseItems: await sql('select id, purchase_id, quantity, base_quantity from purchase_items where tenant_id=$1 order by id'),
      purchaseReceipts: await sql('select id, status, cancellation_reason from purchase_receipts where tenant_id=$1 order by id'),
      purchaseOrderItems: await sql('select id, received_base_quantity from purchase_order_items where tenant_id=$1 order by id'),
      warehouseStock: await sql('select id, current_stock from warehouse_stock where tenant_id=$1 order by id'),
      suppliers: await sql('select id, balance from suppliers where tenant_id=$1 order by id'),
    })
    const beforeRefusals = await snapshotA()

    // Foreign tenant b must receive 404 on every mutation with zero change to tenant a
    login(b)
    await result(submit(req({ status: 'cancelled', cancellationReason: 'foreign' }), ctx(targetPurchase.id)), 404)
    await result(removePurchase(req(), ctx(targetDraft.id)), 404)
    await result(cancelReceipt(req({ cancellationReason: 'foreign' }), ctx(targetReceiptId)), 404)
    expect(await snapshotA()).toEqual(beforeRefusals)

    // Scoped actor with no branch scope row must receive 403 or 404 with zero change to tenant a
    await sql("update users set role='purchase_manager',access_mode='scoped' where tenant_id=$1 and id=$2", a.userId)
    login()
    expect([403, 404]).toContain(
      (await submit(req({ status: 'cancelled', cancellationReason: 'scoped' }), ctx(targetPurchase.id)))!.status,
    )
    expect([403, 404]).toContain((await removePurchase(req(), ctx(targetDraft.id)))!.status)
    expect([403, 404]).toContain((await cancelReceipt(req({ cancellationReason: 'scoped' }), ctx(targetReceiptId)))!.status)
    expect(await snapshotA()).toEqual(beforeRefusals)
  }), 240000)
