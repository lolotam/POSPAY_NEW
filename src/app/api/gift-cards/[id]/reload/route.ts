import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { giftCards, giftCardTransactions } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { addMoney, compareMoney, parseMoneyInput, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { reloadGiftCardSchema } from '@/lib/validation/schemas/gift-cards'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { postGiftCardReloadToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { layawayPostingRefusal } from '@/lib/accounting/layaway-posting'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'

// POST reload/add balance to gift card
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageSales')
    if (permError) return permError
    requestTenantId = session!.user.tenantId

    const quotaError = await requireQuota(session!.user.tenantId, 'essential')
    if (quotaError) return quotaError

    // Execute with RLS tenant context. The side effects of the write (the
    // gift-card update and the ledger notifications of the voucher) wait for
    // the committed outer transaction: a rollback drops them.
    const { value: response, effects } = await withDeferredEffects(() => withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, reloadGiftCardSchema)
      if (!parsed.success) return parsed.response
      const { amount, paymentMethod } = parsed.data

      const currency = await getTenantCurrency(db, session!.user.tenantId)
      const parsedAmount = parseMoneyInput(toAmountText(amount), currency)
      if (!parsedAmount.ok) {
        return NextResponse.json(
          { error: `Reload amount is not valid for ${currency}: ${parsedAmount.reason}` },
          { status: 400 },
        )
      }
      const reloadAmountStr = parsedAmount.value
      const reloadAmount = Number(reloadAmountStr)

      // Use transaction with FOR UPDATE to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // Lock and get current card
        const [currentCard] = await tx
          .select()
          .from(giftCards)
          .where(and(eq(giftCards.id, id), eq(giftCards.tenantId, session!.user.tenantId)))
          .for('update')

        if (!currentCard) {
          throw new Error('NOT_FOUND')
        }

        // Cannot reload blocked or expired cards
        if (currentCard.status === 'blocked') {
          throw new Error('BLOCKED')
        }
        if (currentCard.status === 'expired') {
          throw new Error('EXPIRED')
        }

        // Calculate new balance
        const currentBalanceStr = currentCard.currentBalance || '0'
        const newBalanceStr = addMoney(currentBalanceStr, reloadAmountStr, currency)

        // Enforce maximum balance cap to prevent unlimited reloads
        const MAX_GIFT_CARD_BALANCE = 1_000_000
        if (compareMoney(newBalanceStr, MAX_GIFT_CARD_BALANCE, currency) > 0) {
          throw new Error('MAX_BALANCE_EXCEEDED')
        }

        // If card was 'used' (zero balance), reactivate it
        const newStatus = currentCard.status === 'used' ? 'active' : currentCard.status

        // Update gift card balance
        const [updatedCard] = await tx.update(giftCards)
          .set({
            currentBalance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
            status: newStatus,
          })
          .where(and(eq(giftCards.id, id), eq(giftCards.tenantId, session!.user.tenantId)))
          .returning()

        // Create transaction record
        const [transaction] = await tx.insert(giftCardTransactions).values({
          tenantId: session!.user.tenantId,
          giftCardId: id,
          type: 'reload',
          amount: toDbAmount(reloadAmountStr, currency, { integerDigits: 11 }),
          balanceAfter: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
          saleId: null,
          createdBy: session!.user.id,
        }).returning()

        // Post GL entry: Dr Cash/Bank, Cr Gift Card Liability
        //
        // EX2: with the automatic posting ON the voucher is mandatory. A
        // refusal of the ledger leaves the transaction, the transaction rolls
        // back and nothing of the reload is kept; the route answers the coded
        // refusal outside the transaction. With the posting OFF nothing is
        // posted and the reload is kept as it was.
        await postGiftCardReloadToGL(tx, session!.user.tenantId, {
          giftCardId: id,
          transactionId: transaction.id,
          amount: reloadAmount,
          paymentMethod,
        })

        return {
          card: updatedCard,
          transaction,
          previousBalance: Number(currentBalanceStr),
          amountReloaded: reloadAmount,
          newBalance: Number(newBalanceStr),
        }
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session!.user.tenantId, 'gift-card', 'updated', id)

      return NextResponse.json(result)
    }))

    // The write is committed: run the queued effects (card update and ledger
    // notifications), in the order they were produced.
    flushEffects(effects)

    return response
  } catch (error) {
    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // reload is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/gift-cards/[id]/reload', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    // EX2: with the posting ON a refusal of the ledger that is not a setting
    // of the company (a closed fiscal year, an inactive account) is a state
    // of the books: 409 GL_POSTING_FAILED, the established mapping.
    const postingRefusal = layawayPostingRefusal(error)
    if (postingRefusal) {
      logGLRefusal('api/gift-cards/[id]/reload', error, requestTenantId)
      return NextResponse.json(postingRefusal.body, { status: postingRefusal.status })
    }

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/gift-cards/[id]/reload', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Gift card not found' }, { status: 404 })
    }
    if (message === 'BLOCKED') {
      return NextResponse.json({ error: 'Cannot reload a blocked gift card' }, { status: 400 })
    }
    if (message === 'EXPIRED') {
      return NextResponse.json({ error: 'Cannot reload an expired gift card' }, { status: 400 })
    }
    if (message === 'MAX_BALANCE_EXCEEDED') {
      return NextResponse.json({ error: 'Reload would exceed maximum gift card balance of 1,000,000. Current balance plus reload amount is too high.' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to reload gift card' }, { status: 500 })
  }
}
