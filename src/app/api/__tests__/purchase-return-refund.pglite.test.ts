/** @jest-environment node */

/**
 * Partial-quantity refunds.
 *
 * A partial refund is the stored line prorated by the returned quantity, rounded once;
 * the return that brings the returned quantity to the sold quantity takes the remainder,
 * so repeated partial returns sum exactly to the stored line and never exceed it
 * (owner decision 3).
 */

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { addMoney, sumMoney, toDbAmount } from '@/lib/money'
import { proratedRefund } from '@/lib/utils/money-values'

// Station 1.8: the branch of the company that the fixtures below use.
const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

const TENANT_ID = '33333333-3333-4333-8333-333333333333'
const SUPPLIER_ID = '77777777-7777-4777-8777-777777777777'
const ITEM_ID = '88888888-8888-4888-8888-888888888888'
const CURRENCY = 'KWD'

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

describe('a partial-quantity refund (PGlite)', () => {
  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleClient = {
      query: (queryOrText: string | PgQueryConfig, values?: unknown[]) => {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        return pglite
          .query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
          .then((res) => ({
            rows: res.rows,
            rowCount: res.rows.length > 0 ? res.rows.length : (res.affectedRows ?? 0),
            fields: res.fields,
            command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
          }))
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journal = JSON.parse(
      fs.readFileSync(path.join(drizzleDir, 'meta', '_journal.json'), 'utf8'),
    ) as { entries: Array<{ tag: string }> }

    for (const entry of journal.entries) {
      const rawSql = fs.readFileSync(path.join(drizzleDir, `${entry.tag}.sql`), 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(drizzleClient as never, { schema })
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('splits a three-unit line into three refunds that sum to the stored line', async () => {
    await testDb.insert(schema.tenants).values({
      id: TENANT_ID,
      name: 'Refund Store',
      slug: 'refund-store',
      email: 'refund@example.com',
      currency: CURRENCY,
    })
    // Station 1.8: every operational row carries a branch stamp, so the
    // fixture seeds the default hierarchy of the company first.
    await testDb.insert(schema.activities).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      name: 'retail',
      businessType: 'retail',
      isDefault: true,
      isActive: true,
    })
    await testDb.insert(schema.branches).values({
      id: BRANCH_ID,
      tenantId: TENANT_ID,
      activityId: BRANCH_ID,
      name: 'Main',
      code: 'MAIN',
      isDefault: true,
      isActive: true,
    })

    await testDb.insert(schema.suppliers).values({
      id: SUPPLIER_ID,
      tenantId: TENANT_ID,
      name: 'Refund Supplier',
    })
    await testDb.insert(schema.items).values({
      id: ITEM_ID,
      tenantId: TENANT_ID,
      name: 'Refund Item',
      sku: 'REFUND-ITEM',
      sellingPrice: '1.000',
      costPrice: '0.000',
    })

    const [purchase] = await testDb
      .insert(schema.purchases)
      .values({
        tenantId: TENANT_ID,
        branchId: BRANCH_ID,
        purchaseNo: 'PO-0001',
        supplierId: SUPPLIER_ID,
        subtotal: '3.000',
        taxAmount: '0.000',
        total: '3.000',
      })
      .returning()

    // One line of three units at 1.000 each.
    const storedTotal = '3.000'
    await testDb.insert(schema.purchaseItems).values({
      tenantId: TENANT_ID,
      purchaseId: purchase.id,
      itemId: ITEM_ID,
      itemName: 'Refund Item',
      quantity: '3.000',
      unitPrice: '1.000',
      tax: '0.000',
      taxRate: '0',
      taxAmount: '0.000',
      total: storedTotal,
    })

    // Three returns of one unit each.
    const refunds: string[] = []
    let alreadyRefunded = '0'
    let alreadyReturnedQuantity = 0

    for (let index = 0; index < 3; index++) {
      const refund = proratedRefund(
        storedTotal,
        3,
        1,
        alreadyRefunded,
        alreadyReturnedQuantity,
        CURRENCY,
      )
      refunds.push(refund)

      const [returnPurchase] = await testDb
        .insert(schema.purchases)
        .values({
          tenantId: TENANT_ID,
          branchId: BRANCH_ID,
          purchaseNo: `PR-000${index + 1}`,
          supplierId: SUPPLIER_ID,
          subtotal: toDbAmount(refund, CURRENCY, { integerDigits: 11 }),
          taxAmount: toDbAmount('0', CURRENCY, { integerDigits: 11 }),
          total: toDbAmount(refund, CURRENCY, { integerDigits: 11 }),
          isReturn: true,
          returnAgainst: purchase.id,
        })
        .returning()

      await testDb.insert(schema.purchaseItems).values({
        tenantId: TENANT_ID,
        purchaseId: returnPurchase.id,
        itemId: ITEM_ID,
        itemName: 'Refund Item',
        quantity: '-1.000',
        unitPrice: toDbAmount('1.000', CURRENCY, { integerDigits: 11 }),
        tax: toDbAmount('0', CURRENCY, { integerDigits: 13 }),
        taxRate: '0',
        taxAmount: toDbAmount('0', CURRENCY, { integerDigits: 13 }),
        total: toDbAmount(refund, CURRENCY, { integerDigits: 11 }),
      })

      alreadyRefunded = addMoney(alreadyRefunded, refund, CURRENCY)
      alreadyReturnedQuantity += 1
    }

    // The last return takes the remainder, so the refunds sum to the stored line.
    expect(refunds).toEqual(['1.000', '1.000', '1.000'])
    expect(sumMoney(refunds, CURRENCY)).toBe(storedTotal)

    const rows = await testDb
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.purchaseId, purchase.id))
    expect(rows).toHaveLength(1)

    const returnRows = await testDb
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.itemId, ITEM_ID))
    const refundRows = returnRows.filter((row) => parseFloat(row.quantity) < 0)
    expect(refundRows).toHaveLength(3)
    expect(sumMoney(refundRows.map((row) => row.total), CURRENCY)).toBe(storedTotal)
  })

  it('gives the last return the remainder of a line that does not divide', () => {
    const stored = '1.000'
    const sold = 3

    const first = proratedRefund(stored, sold, 1, '0', 0, CURRENCY)
    const second = proratedRefund(stored, sold, 1, first, 1, CURRENCY)
    const third = proratedRefund(stored, sold, 1, addMoney(first, second, CURRENCY), 2, CURRENCY)

    expect([first, second, third]).toEqual(['0.333', '0.333', '0.334'])
    expect(sumMoney([first, second, third], CURRENCY)).toBe(stored)
  })
})
