import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { giftCards, giftCardTransactions, sales } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { compareMoney, isZeroMoney, parseMoneyInput, subMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requireAccountingConfig } from '@/lib/accounting/validate-config'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { redeemGiftCardSchema } from '@/lib/validation/schemas/gift-cards'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { postGiftCardRedemptionToGL } from '@/lib/accounting/auto-post'
import { AbortWrite, hashRequest, parseIdempotencyKey, resolveMembership, runIdempotentWrite, type IdempotencyReservation } from '@/lib/idempotency'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { requireBranchAccess, requireCompanyScope, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// POST redeem/use gift card
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    // The idempotency key is read before the body: a malformed key is refused before
    // any write. A missing key is accepted (owner decision C4) and logged once below.
    const parsedKey = parseIdempotencyKey(request)
    if ('error' in parsedKey) return parsedKey.error
    const idempotencyKey = parsedKey.key

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: giftCardId } = paramsParsed.data

    const parsed = await validateBody(request, redeemGiftCardSchema)
    if (!parsed.success) return parsed.response
    const { amount, saleId } = parsed.data

    if (!idempotencyKey) {
      console.warn('[idempotency] idempotency_key_missing', {
        operation: 'POST /api/gift-cards/[id]/redeem',
        tenantId: session.user.tenantId,
      })
    }

    // K7: the actor is the resolved tenant user, not the raw session id (a stale JWT
    // can carry an account id here). It is resolved only after the request is known to
    // be valid, so an invalid request provisions no user.
    const userId = await resolveUserIdRequired(session)

    // The scope and the fingerprint of the request: a retry of the same key must carry
    // the same body and the same gift card.
    const scope = 'gift-card.redeem'
    const requestHash = hashRequest('POST /api/gift-cards/[id]/redeem', { giftCardId }, parsed.data)
    const routeResources: Record<string, unknown> = { giftCardId }

    // The branch of the redemption: the branch of the sale it pays, when the
    // redemption is linked to a sale. A redemption without a sale has no
    // branch of its own (station 1.8 stamps the money tables, the gift-card
    // tables carry no branch), so its key stores no branch.
    let operationBranchId: string | null = null

    // The write and its idempotency key share one transaction: an error rolls both
    // back, so the same key can be retried. The side effects wait for the commit.
    const { value: response, effects } = await withDeferredEffects(async () =>
      withTenant(session, async (db) => {
        // The membership of the actor (K2): a replay must come from the same membership.
        const membership = idempotencyKey
          ? await resolveMembership(db, session.user.accountId, session.user.tenantId)
          : null

        const reservation: IdempotencyReservation | null = idempotencyKey
          ? {
              tenantId: session.user.tenantId,
              scope,
              key: idempotencyKey,
              userId,
              membershipId: membership?.id ?? null,
              membershipActive: membership?.isActive ?? true,
              routeResources,
              requestHash,
            }
          : null

        return runIdempotentWrite(db, reservation, async () => {
          // Station 1.9, K8: a redemption without a sale has no branch of its
          // own, so its idempotency key cannot carry one and a retry of that
          // key cannot be checked against the scope of the person. A scoped
          // person is refused before anything is written (station 1.9, fix
          // round 2, item 6).
          if (!saleId) {
            requireCompanyScope(scopeOf(session))
          }

          // K6: the quota is a mutable row, so it is read after the reservation: a
          // committed redemption replays even when the quota ran out meanwhile.
          const quotaError = await requireQuota(session.user.tenantId, 'essential', undefined, db)
          if (quotaError) return quotaError

          // K6: the accounting configuration is read through the tenant handle, after
          // the reservation, so a committed redemption replays even when the setup
          // changed meanwhile. Only a standalone redemption posts a GL entry here, so
          // only it needs the accounts checked.
          if (!saleId) {
            const acctError = await requireAccountingConfig(db, session.user.tenantId, 'gift_card_sale', { readThroughHandle: true })
            if (acctError) return acctError
          }

          const currency = await getTenantCurrency(db, session.user.tenantId)
          const parsedAmount = parseMoneyInput(toAmountText(amount), currency)
          if (!parsedAmount.ok) {
            return NextResponse.json(
              { error: `Redeem amount is not valid for ${currency}: ${parsedAmount.reason}` },
              { status: 400 },
            )
          }
          const redeemAmountStr = parsedAmount.value
          const redeemAmount = Number(redeemAmountStr)

          // Use transaction with FOR UPDATE to prevent race conditions
          const result = await db.transaction(async (tx) => {
            // Canonical lock order (station 1.10): sale -> customer ->
            // gift card -> counter -> usage. The sale is locked before the
            // gift card, so a redemption that runs with a POS sale of the
            // same sale cannot deadlock. The lock of the sale is for key
            // share: the redemption does not change the row of the sale.
            let saleFound = true
            let saleBranchId: string | null = null
            if (saleId) {
              const [lockedSale] = await tx
                .select({ id: sales.id, branchId: sales.branchId })
                .from(sales)
                .where(and(
                  eq(sales.id, saleId),
                  eq(sales.tenantId, session.user.tenantId),
                ))
                .for('key share')
              saleFound = !!lockedSale
              saleBranchId = lockedSale?.branchId ?? null
            }

            // Lock and get current card
            const [currentCard] = await tx
              .select()
              .from(giftCards)
              .where(and(
                eq(giftCards.id, giftCardId),
                eq(giftCards.tenantId, session.user.tenantId),
              ))
              .for('update')

            if (!currentCard) {
              throw new Error('NOT_FOUND')
            }

            // Validate card is active
            if (currentCard.status !== 'active') {
              throw new Error('NOT_ACTIVE')
            }

            // Check if card is expired
            if (currentCard.expiryDate) {
              const expiryDate = new Date(currentCard.expiryDate)
              const today = new Date()
              today.setHours(0, 0, 0, 0)
              if (expiryDate < today) {
                // Mark card as expired
                await tx.update(giftCards)
                  .set({ status: 'expired' })
                  .where(and(
                    eq(giftCards.id, giftCardId),
                    eq(giftCards.tenantId, session.user.tenantId),
                  ))
                throw new Error('EXPIRED')
              }
            }

            // Check sufficient balance
            const currentBalanceStr = currentCard.currentBalance || '0'
            if (compareMoney(currentBalanceStr, redeemAmountStr, currency) < 0) {
              throw new Error('INSUFFICIENT_BALANCE')
            }

            // Validate saleId if provided. The sale was locked above, before
            // the gift card, so a missing sale keeps the same answer as before.
            if (saleId && !saleFound) {
              throw new Error('SALE_NOT_FOUND')
            }
            if (saleId) {
              // Station 1.9, K6: the redemption pays a sale, so the branch of
              // that sale has to be inside the scope of the person.
              requireBranchAccess(scopeOf(session), saleBranchId)
              operationBranchId = saleBranchId
            }

            // Calculate new balance
            const newBalanceStr = subMoney(currentBalanceStr, redeemAmountStr, currency)
            const newStatus = isZeroMoney(newBalanceStr, currency) ? 'used' : 'active'

            // Update gift card balance
            const [updatedCard] = await tx.update(giftCards)
              .set({
                currentBalance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
                status: newStatus,
              })
              .where(and(
                eq(giftCards.id, giftCardId),
                eq(giftCards.tenantId, session.user.tenantId),
              ))
              .returning()

            // Create transaction record
            const [transaction] = await tx.insert(giftCardTransactions).values({
              tenantId: session.user.tenantId,
              giftCardId,
              type: 'redemption',
              amount: toDbAmount(redeemAmountStr, currency, { integerDigits: 11 }),
              balanceAfter: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
              saleId: saleId || null,
              createdBy: userId,
            }).returning()

            // A standalone redemption posts its own GL entry, and a posting failure
            // must roll the redemption back; a sale-linked redemption is posted by the
            // sale route, so it keeps its current path here.
            await postGiftCardRedemptionToGL(tx, session.user.tenantId, {
              giftCardId,
              transactionId: transaction.id,
              amount: redeemAmount,
              saleId: saleId || null,
            })

            return {
              card: updatedCard,
              transaction,
              previousBalance: Number(currentBalanceStr),
              amountRedeemed: redeemAmount,
              newBalance: Number(newBalanceStr),
            }
          })

          // Broadcast the change to connected clients
          logAndBroadcast(session.user.tenantId, 'gift-card', 'updated', giftCardId)

          return NextResponse.json(result)
        }, {
          // Station 1.9, K8: the scope of the person decides whether a stored
          // key may be replayed.
          scope: scopeOf(session),
          // The branch of the operation: the branch of the sale the
          // redemption pays (station 1.9, K8). A redemption without a sale
          // has no branch, so its key stores none.
          operationBranch: () => operationBranchId,
          // The written resource is the gift-card transaction, not the card.
          resourceIdFromBody: (body) => {
            const transactionId = (body as { transaction?: { id?: string } } | null)?.transaction?.id
            return typeof transactionId === 'string' ? transactionId : null
          },
        })
      })
    )

    // The write is committed: the broadcast can run now.
    flushEffects(effects)

    return response
  } catch (error) {
    // The write was refused on purpose: the transaction is rolled back and the answer
    // of the route is the one the write produced.
    if (error instanceof AbortWrite) return error.response

    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/gift-cards/[id]/redeem', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Gift card not found' }, { status: 404 })
    }
    if (message === 'NOT_ACTIVE') {
      return NextResponse.json({ error: 'Gift card is not active' }, { status: 400 })
    }
    if (message === 'EXPIRED') {
      return NextResponse.json({ error: 'Gift card has expired' }, { status: 400 })
    }
    if (message === 'INSUFFICIENT_BALANCE') {
      return NextResponse.json({ error: 'Insufficient balance on gift card' }, { status: 400 })
    }
    if (message === 'SALE_NOT_FOUND') {
      return NextResponse.json({ error: 'Sale not found' }, { status: 400 })
    }
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to redeem gift card' }, { status: 500 })
  }
}
