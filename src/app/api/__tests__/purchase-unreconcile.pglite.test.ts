/** @jest-environment node */

import { setup, origin } from '@/lib/db/test-support/offline-fixture'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { NextRequest } from 'next/server'
import { POST } from '@/app/api/accounting/payment-reconciliation/unreconcile/route'
import * as crypto from 'crypto'
import { asc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { paymentEntries, paymentEntryReferences, paymentLedger, purchases, suppliers } from '@/lib/db/schema'

jest.mock('@/lib/websocket/broadcast', () => ({
  logAndBroadcast: jest.fn(),
  broadcastChange: jest.fn(),
}))

const byId = <T extends { id: string }>(rows: T[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

const pick = (v: unknown, key: string): unknown =>
  typeof v === 'object' && v !== null && key in v ? (v as Record<string, unknown>)[key] : undefined

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

function diagnoseError(err: unknown) {
  const cause = pick(err, 'cause')
  const sqlState = [str(pick(cause, 'code')), str(pick(err, 'code'))]
    .find((code) => code !== undefined && /^[0-9A-Z]{5}$/.test(code)) ?? 'none'
  const msg = (str(cause !== undefined ? pick(cause, 'message') : pick(err, 'message')) ?? '').toLowerCase()
  const kind = msg.includes('purchase_status')
    ? 'purchase_status'
    : msg.includes('received') ? 'received' : 'unexpected-error'
  return { sqlState, kind }
}

describe('POST /api/accounting/payment-reconciliation/unreconcile', () => {
  it('releases a purchase allocation and treats immediate replay as a no-op', async () => {
    const f = await setup()
    try {
      const { accounts } = await ledger(f, false)
      const db = drizzle(f.pg)
      const tenantId = f.a.tenantId
      const supplierId = crypto.randomUUID()
      const run = crypto.randomUUID().slice(0, 8)

      const statusEnum = await f.pg.query<{ label: string }>(
        `SELECT e.enumlabel::text AS label FROM pg_enum e
         JOIN pg_type t ON t.oid = e.enumtypid
         WHERE t.typname = 'purchase_status' ORDER BY e.enumsortorder`
      )
      expect(statusEnum.rows.map((r) => r.label)).toEqual(expect.arrayContaining(['partial', 'pending']))

      await db.insert(suppliers).values({
        id: supplierId, tenantId, name: 'Unreconcile Test Supplier', balance: '7.250',
      })

      const seed = async (
        tag: string, postingDate: string, total: string, paidAmount: string,
        allocatedAmount: string, unallocatedAmount: string, ledgerAmount: string
      ) => {
        const purchase = {
          id: crypto.randomUUID(), purchaseNo: `PUR-${tag}-${run}`, supplierId,
          subtotal: total, total, paidAmount: allocatedAmount, status: 'partial' as const,
        }
        const entry = {
          id: crypto.randomUUID(), entryNumber: `PE-${tag}-${run}`, partyType: 'supplier' as const,
          partyId: supplierId, paidAmount, receivedAmount: paidAmount,
          totalAllocatedAmount: allocatedAmount, unallocatedAmount, status: 'submitted' as const,
        }
        const ref = {
          id: crypto.randomUUID(), paymentEntryId: entry.id, referenceType: 'purchase' as const,
          referenceId: purchase.id, totalAmount: total, outstandingAmount: total, allocatedAmount,
        }
        const ledgerRow = {
          id: crypto.randomUUID(), accountId: accounts.payable, partyType: 'supplier' as const,
          partyId: supplierId, voucherType: 'payment_entry' as const, voucherId: entry.id,
          againstVoucherType: 'purchase' as const, againstVoucherId: purchase.id, amount: ledgerAmount,
        }
        await db.insert(purchases).values({ ...purchase, tenantId, branchId: f.a1.branchId })
        await db.insert(paymentEntries).values({
          ...entry, tenantId, paymentType: 'pay', postingDate, createdBy: f.cashier,
          paidFromAccountId: accounts.cash, paidToAccountId: accounts.payable,
        })
        await db.insert(paymentEntryReferences).values({ ...ref, tenantId })
        await db.insert(paymentLedger).values({ ...ledgerRow, tenantId, postingDate, accountType: 'payable' })
        return { purchase, entry, ref, ledger: ledgerRow }
      }

      const readState = async () => ({
        supplier: await db.select({ id: suppliers.id, balance: suppliers.balance })
          .from(suppliers).where(eq(suppliers.tenantId, tenantId)).orderBy(asc(suppliers.id)),
        purchases: await db.select({
          id: purchases.id, purchaseNo: purchases.purchaseNo, supplierId: purchases.supplierId,
          subtotal: purchases.subtotal, total: purchases.total, paidAmount: purchases.paidAmount, status: purchases.status,
        }).from(purchases).where(eq(purchases.tenantId, tenantId)).orderBy(asc(purchases.id)),
        entries: await db.select({
          id: paymentEntries.id, entryNumber: paymentEntries.entryNumber, partyType: paymentEntries.partyType,
          partyId: paymentEntries.partyId, paidAmount: paymentEntries.paidAmount, receivedAmount: paymentEntries.receivedAmount,
          totalAllocatedAmount: paymentEntries.totalAllocatedAmount, unallocatedAmount: paymentEntries.unallocatedAmount, status: paymentEntries.status,
        }).from(paymentEntries).where(eq(paymentEntries.tenantId, tenantId)).orderBy(asc(paymentEntries.id)),
        refs: await db.select({
          id: paymentEntryReferences.id, paymentEntryId: paymentEntryReferences.paymentEntryId,
          referenceType: paymentEntryReferences.referenceType, referenceId: paymentEntryReferences.referenceId,
          totalAmount: paymentEntryReferences.totalAmount, outstandingAmount: paymentEntryReferences.outstandingAmount, allocatedAmount: paymentEntryReferences.allocatedAmount,
        }).from(paymentEntryReferences).where(eq(paymentEntryReferences.tenantId, tenantId)).orderBy(asc(paymentEntryReferences.id)),
        ledger: await db.select({
          id: paymentLedger.id, accountId: paymentLedger.accountId, partyType: paymentLedger.partyType,
          partyId: paymentLedger.partyId, voucherType: paymentLedger.voucherType, voucherId: paymentLedger.voucherId,
          againstVoucherType: paymentLedger.againstVoucherType, againstVoucherId: paymentLedger.againstVoucherId, amount: paymentLedger.amount,
        }).from(paymentLedger).where(eq(paymentLedger.tenantId, tenantId)).orderBy(asc(paymentLedger.id)),
      })

      const invoke = async (refId: string) => {
        const req = new NextRequest(origin + '/api/accounting/payment-reconciliation/unreconcile', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentEntryReferenceIds: [refId] }),
        })
        let outcome: unknown
        try {
          const res = await POST(req)
          let body: unknown = '[non-json-response]'
          try {
            body = await res.json()
          } catch {
            body = '[non-json-response]'
          }
          outcome = { status: res.status, body }
        } catch (err: unknown) {
          outcome = { thrown: diagnoseError(err) }
        }
        return { outcome, state: await readState() }
      }

      const target = await seed('T', '2026-12-22', '10.000', '11.000', '9.999', '1.001', '-9.999')
      const sentinel = await seed('S', '2026-12-21', '25.500', '15.000', '12.345', '2.655', '-12.345')
      const supplier = [{ id: supplierId, balance: '7.250' }]

      expect(await readState()).toEqual({
        supplier,
        purchases: byId([target.purchase, sentinel.purchase]),
        entries: byId([target.entry, sentinel.entry]),
        refs: byId([target.ref, sentinel.ref]),
        ledger: byId([target.ledger, sentinel.ledger]),
      })

      const expectedPost = {
        supplier,
        purchases: byId([{ ...target.purchase, paidAmount: '0.000', status: 'pending' }, sentinel.purchase]),
        entries: byId([{ ...target.entry, totalAllocatedAmount: '0.000', unallocatedAmount: '11.000' }, sentinel.entry]),
        refs: [sentinel.ref],
        ledger: [sentinel.ledger],
      }

      expect(await invoke(target.ref.id)).toEqual({
        outcome: { status: 200, body: { success: true, unreconciled: 1 } },
        state: expectedPost,
      })
      expect(await invoke(target.ref.id)).toEqual({
        outcome: { status: 200, body: { success: true, unreconciled: 0 } },
        state: expectedPost,
      })
    } finally {
      await f.pg.close()
    }
  }, 90000)
})
