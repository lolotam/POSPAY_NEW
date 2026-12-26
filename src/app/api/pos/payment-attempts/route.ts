import { NextRequest, NextResponse } from 'next/server'
import { and, eq, inArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { CompanySession } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { customers, posOpeningEntries, posPaymentAttempts, restaurantOrders, users } from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { AbortWrite, hashRequest } from '@/lib/idempotency'
import { addMoney, compareMoney, compareMoneyExact, parseMoneyInput, subMoney, sumMoney } from '@/lib/money'
import { priceRedemption } from '@/lib/sales/loyalty-redemption'
import { planTenders } from '@/lib/sales/tenders'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { assertProtectedDeliveryPaymentAllowed, attemptWhere, OPEN_PAYMENT_ATTEMPT_STATES, openPaymentAttempt, paymentAttemptBodyOptions, posSaleProtection, paymentAttemptView, refuseAttempt, validateProtectedSaleUomSnapshot, type AttemptResults } from '@/lib/pos/payment-attempts'
import { applyTerminalCommand, physical, recordEvidence, resolvePayment } from '@/lib/pos/terminal-attempt-core'
import { hasUnitCheckoutIdentity } from '@/lib/pos/checkout-intent'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { acceptedSettlement, assertUnpaid } from '@/lib/pos/restaurant-bill'
import { hasServiceSnapshot } from '@/lib/pos/restaurant-service-charge'

const command = z.discriminatedUnion('action', [posSaleProtection, recordEvidence, resolvePayment])
const query = z.object({ attemptKey: z.string().uuid() })

export async function GET(request: Request) {
  const parsed = validateSearchParams(request, query)
  if (!parsed.success) return parsed.response
  try {
    const result = await withAuthTenantTransaction(async (session, db) => {
      const { tenantId } = session.user
      const [row] = await db.select().from(posPaymentAttempts).where(attemptWhere(tenantId, parsed.data.attemptKey))
      if (!row) refuseAttempt('POS_ATTEMPT_NOT_FOUND', 404)
      requireBranchAccess(scopeOf(session), row.branchId)
      const actor = await attemptActor(db, session)
      const manager = !requirePermission(session, 'manageSales')
      if (actor !== row.actor && !manager) refuseAttempt('Forbidden', 403)
      return NextResponse.json(paymentAttemptView(row, manager))
    })
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    return attemptError(error)
  }
}

export async function POST(request: Request) {
  // The unit keys of the snapshot of a protected sale are kept as they were sent and its
  // unit contract is checked before anything is coerced (station 6.1, 018 T091).
  const parsed = await validateBody(request, command, paymentAttemptBodyOptions)
  if (!parsed.success) return parsed.response
  const input = parsed.data
  // The key of an attempt whose sale has to be created once the transaction of
  // the attempt is committed (see settleApprovedAttempt).
  let approvedKey: string | null = null
  try {
    const result = await withAuthTenantTransaction(async (session, db) => {
      const { tenantId } = session.user
      const manager = !requirePermission(session, 'manageSales')
      const denied = requirePermission(session, input.action === 'resolve_terminal_payment' ? 'manageSales' : 'createSales')
      if (denied) return denied
      const actor = await attemptActor(db, session)
      const scope = scopeOf(session)
      const where = attemptWhere(tenantId, input.attemptKey)
      const read = async () => (await db.select().from(posPaymentAttempts).where(where).for('update'))[0]

      if (input.action === 'protect_payment') {
        const [shift] = await db.select().from(posOpeningEntries).where(and(
          eq(posOpeningEntries.tenantId, tenantId), eq(posOpeningEntries.id, input.posOpeningEntryId),
          eq(posOpeningEntries.userId, actor),
        )).for('no key update')
        if (!shift) refuseAttempt('SHIFT_NOT_OPEN', 409)
        requireBranchAccess(scope, shift.branchId)
        const digest = (value: unknown) => hashRequest('pos_sale.protect', { tenantId }, value)
        const replay = (row: typeof posPaymentAttempts.$inferSelect) => {
          if (row.actor !== actor || row.branchId !== shift.branchId || digest(row.terms) !== digest(input)) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          return NextResponse.json({ ...paymentAttemptView(row, manager), created: false })
        }
        const existing = await read()
        if (existing) return replay(existing)
        if (shift.status !== 'open') refuseAttempt('SHIFT_NOT_OPEN', 409)
        const currency = await getTenantCurrency(db, tenantId)
        if (input.currency !== currency || !input.payments.some(physical) ||
          input.payments.some(leg => physical(leg) && (!leg.terminalId || !leg.businessDate)) ||
          [input.total, input.depositApplied, input.creditAmount, ...input.payments.map(leg => leg.amount)].some(amount => {
            const parsed = parseMoneyInput(amount, currency)
            return !parsed.ok || compareMoneyExact(parsed.value, amount) !== 0
          }) || compareMoneyExact(input.total, '0') <= 0 ||
          !(input.payments.length === 1 && physical(input.payments[0])
            ? compareMoneyExact(input.payments[0].amount, '0') > 0 &&
              compareMoneyExact(sumMoney([input.creditAmount, input.payments[0].amount], currency), input.total) <= 0
            : planTenders({ tenders: input.payments, total: input.total, creditUsed: input.creditAmount, currency }).ok)) {
          refuseAttempt('POS_ATTEMPT_TERMS', 400)
        }
        // Station 3: the redemption is priced before the terminal is charged.
        // A redemption the sale route refuses (below the minimum of the
        // program, more points than the customer owns, no active program)
        // must never reach the terminal: the cashier would pay the customer
        // back for a sale the server refuses afterwards.
        //
        // The customer is named by the terms: the redemption is priced
        // against the account of that customer, exactly as POST /api/sales
        // prices it. A client that redeems points without naming the
        // customer cannot be priced here (the balance and the tier of the
        // customer are unknown), and the sale route refuses a redemption
        // without a customer too: the attempt is refused here, before the
        // terminal is charged for a sale the server would refuse later.
        const pricePoints = async (billTotal?: string) => {
          if (!input.loyaltyPointsRedeemed) return '0'
          const customerId = input.customerId
          if (!customerId) refuseAttempt('LOYALTY_CUSTOMER_REQUIRED', 400, 'A customer is required to redeem loyalty points')
          const member = await db.query.customers.findFirst({ where: and(
            eq(customers.tenantId, tenantId), eq(customers.id, customerId)) })
          if (!member) refuseAttempt('LOYALTY_CUSTOMER_INVALID', 400, 'Invalid customer')
          // Restaurant checkout knows the full bill before redemption. Other
          // carts only supply the net due and the appointment deposit here.
          const preTipPayable = subMoney(billTotal ?? addMoney(input.total, input.depositApplied, currency),
            input.tipAmount, currency)
          const redemption = await priceRedemption(db, tenantId, member, input.loyaltyPointsRedeemed, currency, preTipPayable)
          if ('error' in redemption) {
            // Only a cart with no known gross total can exceed this provisional cap.
            const overCap = redemption.code === 'LOYALTY_OVER_PRE_TIP_CAP'
            if (billTotal !== undefined || !overCap || compareMoney(input.total, input.tipAmount, currency) < 0) {
              refuseAttempt(redemption.code ?? 'LOYALTY_REFUSED', 400, redemption.error)
            }
            return '0'
          }
          return redemption.value
        }
        // Station 5.2: the accepted restaurant bill association. The order is
        // resolved by the server from the persisted terms and locked before the
        // attempt row is written, so removal, offline replay and settlement
        // serialize against the same bill identity. The terms are not rewritten:
        // the digest of a retry stays the digest of what the cashier sent.
        const snapshotSale = input.sale && typeof input.sale === 'object' && !Array.isArray(input.sale)
          ? input.sale as Record<string, unknown> : null
        if (snapshotSale && snapshotSale.restaurantOrderId !== undefined &&
            (typeof snapshotSale.restaurantOrderId !== 'string' ||
              !z.string().uuid().safeParse(snapshotSale.restaurantOrderId).success)) {
          refuseAttempt('POS_ATTEMPT_TERMS', 400)
        }
        const snapshotOrderId = snapshotSale && typeof snapshotSale.restaurantOrderId === 'string'
          ? snapshotSale.restaurantOrderId : undefined
        if (input.restaurantOrderId !== undefined && snapshotOrderId !== undefined &&
            input.restaurantOrderId !== snapshotOrderId) {
          refuseAttempt('POS_ATTEMPT_TERMS', 400)
        }
        // Station 6.1 (018 T091): a snapshot that carries units is read before the attempt
        // row is written and before the terminal is charged:
        // - the unit contract of the snapshot is validated again (the raw body was already
        //   checked before anything was stripped). The sale of an attempt the manager
        //   verifies as approved is created from this snapshot, so the terminal is never
        //   charged for a sale the sale route refuses afterwards;
        // - a snapshot that carries units and says it is a return is refused: a return is
        //   not protected with its units here. A legacy return snapshot carries none and
        //   is not read;
        // - the invoice total of the snapshot is the money that is due after the deposit of
        //   the appointment, which is the total the attempt protects.
        validateProtectedSaleUomSnapshot(input.sale)
        if (snapshotSale && hasUnitCheckoutIdentity(snapshotSale)) {
          if (snapshotSale.isReturn !== undefined && snapshotSale.isReturn !== false) refuseAttempt('POS_ATTEMPT_TERMS', 400)
          if (snapshotSale.total === undefined) refuseAttempt('POS_ATTEMPT_TERMS', 400)
          const snapshotTotalText = String(snapshotSale.total).trim()
          const snapshotTotal = parseMoneyInput(snapshotTotalText, currency)
          if (!snapshotTotal.ok || !isExactMoneyText(snapshotTotal.value, snapshotTotalText)) {
            refuseAttempt('POS_ATTEMPT_TERMS', 400)
          }
          if (compareMoneyExact(subMoney(snapshotTotal.value, input.depositApplied, currency), input.total) !== 0) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
        }
        const associatedOrderId = input.restaurantOrderId ?? snapshotOrderId
        if (associatedOrderId) {
          // The same lock order as the sale writer: shift, branch table bills, order.
          await lockBranchTableBills(db, tenantId, shift.branchId)
          const [order] = await db.select().from(restaurantOrders).where(and(
            eq(restaurantOrders.tenantId, tenantId),
            eq(restaurantOrders.branchId, shift.branchId),
            eq(restaurantOrders.id, associatedOrderId),
          )).for('update')
          if (!order) refuseAttempt('POS_ATTEMPT_TERMS', 400)
          if (order.saleId || order.pendingOfflineActionId || order.splitMode ||
              !['open', 'closed'].includes(order.status)) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          // The order lock serializes new keys across shifts. A sale may already
          // hold the attempt row while waiting for this order, so only read it.
          const [active] = await db.select().from(posPaymentAttempts).where(and(
            eq(posPaymentAttempts.tenantId, tenantId),
            eq(posPaymentAttempts.branchId, shift.branchId),
            eq(posPaymentAttempts.restaurantOrderId, order.id),
            inArray(posPaymentAttempts.state, OPEN_PAYMENT_ATTEMPT_STATES),
          )).limit(1)
          if (active) {
            if (active.attemptKey === input.attemptKey) return replay(active)
            refuseAttempt('PAYMENT_VERIFICATION_PENDING', 409)
          }
          const orderVersion = input.restaurantOrderVersion ??
            (snapshotSale && typeof snapshotSale.expectedUpdatedAt === 'string'
              ? snapshotSale.expectedUpdatedAt : undefined)
          if (orderVersion !== undefined && Date.parse(orderVersion) !== order.updatedAt.getTime()) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          const tracked = hasServiceSnapshot(order)
          const orderServiceAmount = tracked ? order.serviceAmount ?? undefined : undefined
          const termServiceAmount = input.serviceAmount ??
            (snapshotSale && typeof snapshotSale.serviceAmount === 'string'
              ? snapshotSale.serviceAmount : undefined)
          if (termServiceAmount !== undefined && compareMoneyExact(termServiceAmount, '0') > 0 &&
              (!tracked || order.orderType !== 'dine_in')) {
            refuseAttempt('SERVICE_CHARGE_INELIGIBLE', 400)
          }
          if (tracked) {
            if (orderServiceAmount !== undefined && termServiceAmount !== undefined &&
                compareMoneyExact(orderServiceAmount, termServiceAmount) !== 0) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
            if (orderServiceAmount !== undefined && compareMoneyExact(orderServiceAmount, '0') > 0 &&
                termServiceAmount === undefined) {
              refuseAttempt('POS_ATTEMPT_TERMS', 400)
            }
            if (input.serviceBase !== undefined && order.serviceBase !== null &&
                compareMoneyExact(input.serviceBase, order.serviceBase) !== 0) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
            if (input.serviceRateBps !== undefined && input.serviceRateBps !== order.serviceRateBps) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
            if (input.servicePolicyRevision !== undefined && order.servicePolicyRevision !== null &&
                input.servicePolicyRevision !== String(order.servicePolicyRevision)) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
            if (input.serviceRemovalId !== undefined &&
                input.serviceRemovalId !== (order.serviceRemovalId ?? undefined)) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
          }
          await assertUnpaid(db, order)
          const bill = await acceptedSettlement(db, order)
          // Appointments and restaurant orders cannot share a checkout.
          if (compareMoneyExact(input.depositApplied, '0') !== 0 ||
              compareMoneyExact(input.tipAmount, order.tipAmount) !== 0 ||
              (input.loyaltyPointsRedeemed > 0 && input.customerId !== order.customerId) ||
              (tracked && compareMoneyExact(bill.service.amount, order.serviceAmount ?? '0') !== 0)) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
          if (snapshotSale?.total !== undefined) {
            const total = posSaleProtection.shape.total.safeParse(snapshotSale.total)
            if (!total.success || compareMoneyExact(total.data, input.total) !== 0) {
              refuseAttempt('POS_ATTEMPT_TERMS', 409)
            }
          }
          const loyaltyValue = await pricePoints(bill.settlementTotal)
          if (compareMoneyExact(input.total, subMoney(bill.settlementTotal, loyaltyValue, currency)) !== 0) {
            refuseAttempt('POS_ATTEMPT_TERMS', 409)
          }
        } else {
          await pricePoints()
        }
        // An unconfirmed delivery order never starts a terminal charge.
        await assertProtectedDeliveryPaymentAllowed(db, tenantId, input, shift.branchId)
        const [row] = await db.insert(posPaymentAttempts).values({
          tenantId, branchId: shift.branchId, actor, attemptKey: input.attemptKey,
          terms: input, amount: input.total, currency, state: 'pending',
          restaurantOrderId: associatedOrderId ?? null,
        }).onConflictDoNothing({ target: [posPaymentAttempts.tenantId, posPaymentAttempts.attemptKey] }).returning()
        if (row) return NextResponse.json({ ...paymentAttemptView(row, manager), created: true })
        const concurrent = await read()
        if (!concurrent) refuseAttempt('POS_ATTEMPT_CHANGED', 409)
        return replay(concurrent)
      }

      const row = await read()
      if (!row) refuseAttempt('POS_ATTEMPT_NOT_FOUND', 404)
      requireBranchAccess(scope, row.branchId)
      if (actor !== row.actor && !manager) refuseAttempt('Forbidden', 403)
      const attempt = paymentAttemptView(row, manager)
      const stored = row.results as AttemptResults
      // A verified approval creates the sale of the snapshot the attempt
      // protected. An attempt that carries no snapshot cannot be verified as
      // approved, and an attempt whose snapshot was already refused is never
      // sold again: only review_required and verified_compensated remain.
      const approve = input.action === 'resolve_terminal_payment' && input.decision === 'verified_approved'
      // The sale of a verified approval is created by POST /api/sales with the
      // session of the person who verifies it. A person who may resolve an
      // attempt (manageSales) but may not create a sale (createSales) would
      // leave the attempt approved and never sold: the sale route answers 403
      // and this route turned that into a 502 POS_ATTEMPT_SALE_PENDING. The
      // permission is therefore checked here, BEFORE the attempt is approved,
      // so the answer is a clear 403 and the attempt stays open.
      if (approve) {
        const saleDenied = requirePermission(session, 'createSales')
        if (saleDenied) return saleDenied
      }
      if (approve && openPaymentAttempt(row.state)) {
        if (stored.saleRefused) refuseAttempt('POS_ATTEMPT_SALE_REFUSED', 409)
        if (!attempt.terms.sale) refuseAttempt('POS_ATTEMPT_SALE_SNAPSHOT_MISSING', 409)
      }
      const hash = hashRequest('pos_sale.' + input.action, { actor }, input)
      if (stored.commands?.[input.expectedAttemptRevision] === hash) {
        // The same decision again: the sale is created again if the attempt is
        // still waiting for it (a lost answer of the sale route).
        if (approve && row.state === 'approved') approvedKey = input.attemptKey
        return NextResponse.json(attempt)
      }
      if (!openPaymentAttempt(row.state)) refuseAttempt('POS_ATTEMPT_CLOSED', 409)
      if (row.version !== input.expectedAttemptRevision) refuseAttempt('POS_ATTEMPT_REVISION', 409)
      const next = { ...attempt, actor: row.actor, revision: row.version }
      applyTerminalCommand(next, input, actor, manager, (code, status) =>
        refuseAttempt(code.replace(/^SPLIT_/, 'POS_ATTEMPT_'), status))
      const [updated] = await db.update(posPaymentAttempts).set({
        state: next.state, version: next.revision, updatedAt: new Date(),
        // The refusal of the sale is remembered: a decision never erases it,
        // so the snapshot of a refused attempt is never sold a second time.
        results: { evidence: next.results, commands: { ...stored.commands, [row.version]: hash },
          resolution: input.action === 'resolve_terminal_payment' ? input : stored.resolution,
          ...(stored.saleRefused ? { saleRefused: true } : {}) },
        ...(input.action === 'resolve_terminal_payment' && { resolvedBy: actor, resolvedAt: new Date() }),
      }).where(where).returning()
      if (approve) approvedKey = input.attemptKey
      return NextResponse.json(paymentAttemptView(updated, manager))
    })
    if (approvedKey && result) {
      const settled = await settleApprovedAttempt(request, approvedKey)
      if (settled) return settled
    }
    return result ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  } catch (error) {
    return attemptError(error)
  }
}

/**
 * Creates the sale of an attempt the manager verified as approved.
 *
 * The sale is created by POST /api/sales itself, with the request the client
 * protected (the snapshot of the terms) and the key of the attempt as its
 * Idempotency-Key: no sale logic is duplicated here, and the sale route settles
 * the attempt (state `settled`, `saleId`).
 *
 * It runs after the transaction of the attempt is committed, because the sale
 * route opens a transaction of its own and locks the attempt row FOR UPDATE.
 *
 * - the sale is created: the settled attempt is the answer;
 * - the sale route answers 5xx, or the session is refused: the outcome is
 *   unknown, the attempt stays `approved` and the same decision may be sent
 *   again (the sale route replays the key of the attempt);
 * - the sale route refuses the snapshot: it can no longer be sold. The attempt
 *   goes back to `review` and remembers it, so only `review_required` and
 *   `verified_compensated` remain (the shift can always be closed after a
 *   compensation).
 */
async function settleApprovedAttempt(request: Request, attemptKey: string) {
  const prepared = await withAuthTenantTransaction(async (session, db) => {
    const [row] = await db.select().from(posPaymentAttempts)
      .where(attemptWhere(session.user.tenantId, attemptKey))
    if (!row || row.state !== 'approved') return null
    const terms = paymentAttemptView(row, false).terms
    return terms.sale ? { sale: terms.sale } : null
  })
  if (!prepared) return null

  const headers = new Headers(request.headers)
  headers.set('Content-Type', 'application/json')
  headers.set('Idempotency-Key', attemptKey)
  const financial = new NextRequest(new URL('/api/sales', request.url), {
    method: 'POST', headers, body: JSON.stringify({ ...prepared.sale, attemptKey }),
  })

  const { POST: createSale } = await import('@/app/api/sales/route')
  const response = await createSale(financial).catch(() => null)

  if (response?.ok) {
    const settled = await attemptAnswer(attemptKey)
    return settled ?? NextResponse.json({ error: 'POS_ATTEMPT_NOT_FOUND', code: 'POS_ATTEMPT_NOT_FOUND' }, { status: 404 })
  }

  // The sale route did not answer a success: it may have refused the snapshot,
  // it may have crashed, and the answer may have been lost after the sale was
  // committed. The attempt is read again before anything is decided: a settled
  // attempt is the answer, whatever the caller of the sale route saw.
  const settled = await attemptAnswer(attemptKey, true)
  if (settled) return settled

  if (!response || response.status >= 500 || [401, 403, 408, 429].includes(response.status)) {
    return NextResponse.json({ error: 'POS_ATTEMPT_SALE_PENDING', code: 'POS_ATTEMPT_SALE_PENDING' }, { status: 502 })
  }

  const refusal = await response.clone().json().catch(() => null)
  await withAuthTenantTransaction(async (session, db) => {
    const where = attemptWhere(session.user.tenantId, attemptKey)
    const [row] = await db.select().from(posPaymentAttempts).where(where).for('update')
    if (!row || row.state !== 'approved') return
    await db.update(posPaymentAttempts).set({
      state: 'review', updatedAt: new Date(),
      results: { ...(row.results as AttemptResults), saleRefused: true },
    }).where(where)
  })
  return NextResponse.json({
    error: 'POS_ATTEMPT_SALE_REFUSED', code: 'POS_ATTEMPT_SALE_REFUSED', sale: refusal,
  }, { status: 409 })
}

/**
 * The attempt as the answer of a decision, or `null` when there is nothing to
 * answer with. A settled attempt is the answer of a sale call that failed: the
 * sale exists and the attempt carries its id, so `onlySettled` reads the
 * attempt again after a crash or a lost answer.
 */
async function attemptAnswer(attemptKey: string, onlySettled = false) {
  return withAuthTenantTransaction(async (session, db) => {
    const [row] = await db.select().from(posPaymentAttempts)
      .where(attemptWhere(session.user.tenantId, attemptKey))
    if (!row || (onlySettled && row.state !== 'settled')) return null
    return NextResponse.json(paymentAttemptView(row, !requirePermission(session, 'manageSales')))
  })
}

async function attemptActor(db: TenantDb, session: CompanySession) {
  const { tenantId, id, accountId } = session.user
  const [actor] = await db.select({ id: users.id }).from(users).where(and(
    eq(users.tenantId, tenantId),
    or(eq(users.id, id), accountId ? eq(users.accountId, accountId) : undefined),
  )).orderBy(sql`${users.id} = ${id} desc`).limit(1)
  if (!actor) refuseAttempt('Forbidden', 403)
  return actor.id
}

/**
 * True when the amount the parser read is exactly the text it was given. The parser also
 * reads grouping commas and other digits; such a text is not an exact amount of the snapshot.
 */
function isExactMoneyText(value: string, text: string): boolean {
  try {
    return compareMoneyExact(value, text) === 0
  } catch {
    return false
  }
}

function attemptError(error: unknown) {
  if (error instanceof AbortWrite) return error.response
  const scoped = hierarchyErrorResponse(error)
  if (scoped) return scoped
  console.error('POS payment attempt failed', error)
  return NextResponse.json({ error: 'POS_ATTEMPT_FAILED' }, { status: 500 })
}
