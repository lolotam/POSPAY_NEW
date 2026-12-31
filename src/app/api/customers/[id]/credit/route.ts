import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { customers, customerCreditTransactions } from '@/lib/db/schema'
import { eq, desc, and, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { customerCreditSchema } from '@/lib/validation/schemas/customers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { postCustomerCreditToGL } from '@/lib/accounting/auto-post'
import { glRefusal, logGLRefusal } from '@/lib/accounting/gl-refusal'
import { absMoney, addMoney, compareMoney, parseMoneyInput, roundMoney, subMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

// GET credit history for a customer
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: customerId } = paramsParsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Station 1.9b, Codex final review P0 #5: the snapshots of the credit of
      // a customer are the balance of the company, and the difference of two
      // visible snapshots tells the net of the hidden movements, so the screen
      // is company-only and a branch-limited person is refused before any read
      // (B7).
      requireCompanyScreen(scopeOf(session))

      // Get customer with balance (RLS scopes to tenant)
      const customer = await db.query.customers.findFirst({
        where: and(eq(customers.tenantId, session.user.tenantId), eq(customers.id, customerId), isNull(customers.archivedAt)),
      })

      if (!customer) {
        return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
      }

      const transactions = await db.query.customerCreditTransactions.findMany({
        where: and(eq(customerCreditTransactions.tenantId, session.user.tenantId),
          eq(customerCreditTransactions.customerId, customerId)),
        with: {
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [desc(customerCreditTransactions.createdAt)],
        limit: 50,
      })

      const visibleTransactions = transactions

      const currency = await getTenantCurrency(db, session.user.tenantId)
      return NextResponse.json({
        customerId: customer.id,
        customerName: customer.name,
        balance: customer.balance,
        transactions: visibleTransactions.map(t => {
          const createdByUser = Array.isArray(t.createdByUser) ? t.createdByUser[0] : t.createdByUser
          return {
            id: t.id,
            type: t.type,
            amount: t.type === 'use' ? absMoney(t.amount, currency) : t.amount,
            balanceAfter: t.balanceAfter,
            referenceType: t.referenceType,
            referenceId: t.referenceId,
            notes: t.notes,
            createdBy: createdByUser?.fullName || null,
            createdAt: t.createdAt,
          }
        }),
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/customers/[id]/credit', error)
    return NextResponse.json({ error: 'Failed to fetch credit history' }, { status: 500 })
  }
}

// POST add credit to customer
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // The company of the request, for the log of a refused posting (R36): the
  // refusal is logged outside the transaction, where the session is gone.
  let requestTenantId: string | undefined
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCustomerCredit')
    if (permError) return permError
    requestTenantId = session!.user.tenantId

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Execute with RLS tenant context. The side effects (broadcasts and their
    // activity rows) wait for the commit: a rolled-back write leaves none.
    const { value: response, effects } = await withDeferredEffects(() => withTenant(session!, async (db) => {
      // Station 1.9b, disposition C (Carbon finding 1): the write changes the
      // credit of a customer and posts a ledger entry for the company as a
      // whole, so a scoped person is refused before anything is read.
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id: customerId } = paramsParsed.data
      const parsed = await validateBody(request, customerCreditSchema)
      if (!parsed.success) return parsed.response
      const { amount, type, notes } = parsed.data

      const currency = await getTenantCurrency(db, session!.user.tenantId)
      const parsedAmount = parseMoneyInput(toAmountText(amount), currency)
      if (!parsedAmount.ok) {
        return NextResponse.json(
          { error: `Credit amount is not valid for ${currency}: ${parsedAmount.reason}` },
          { status: 400 },
        )
      }
      const transactionAmountStr = parsedAmount.value
      const absAmountStr = transactionAmountStr.startsWith('-')
        ? transactionAmountStr.slice(1)
        : transactionAmountStr

      const activeCustomer = and(eq(customers.tenantId, session!.user.tenantId),
        eq(customers.id, customerId), isNull(customers.archivedAt))
      // Create transaction with row-level locking to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // Lock customer row and get current balance (RLS scopes to tenant)
        const [customer] = await tx
          .select()
          .from(customers)
          .where(activeCustomer)
          .for('update') // Row-level lock prevents concurrent balance modifications

        if (!customer) return null

        const currentBalanceStr = roundMoney(customer.balance || '0', currency)

        // Calculate new balance based on type (using locked row's balance)
        let newBalanceStr: string
        if (type === 'add' || type === 'refund') {
          newBalanceStr = addMoney(currentBalanceStr, absAmountStr, currency)
        } else if (type === 'use') {
          if (compareMoney(absAmountStr, currentBalanceStr, currency) > 0) {
            throw new Error('Insufficient credit balance')
          }
          newBalanceStr = subMoney(currentBalanceStr, absAmountStr, currency)
        } else {
          // type === 'adjustment'
          newBalanceStr = addMoney(currentBalanceStr, transactionAmountStr, currency)
        }

        // Update customer balance
        await tx.update(customers)
          .set({
            balance: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
            updatedAt: new Date(),
          })
          .where(activeCustomer)

        // Create credit transaction record (manual adjustments cannot forge sale/overpayment references)
        const [transaction] = await tx.insert(customerCreditTransactions).values({
          tenantId: session!.user.tenantId,
          customerId,
          type,
          amount: toDbAmount(absAmountStr, currency, { integerDigits: 11 }),
          balanceAfter: toDbAmount(newBalanceStr, currency, { integerDigits: 11 }),
          referenceType: 'manual',
          referenceId: null,
          notes: notes || null,
          createdBy: session!.user.id,
        }).returning()

        // Post GL entry for manual credit operations
        //
        // Station R36 (P2-c): a REFUSAL of the ledger (a KNET deposit without
        // a bank account of the company) is NOT swallowed: it leaves the
        // transaction, the transaction rolls back and nothing of the credit is
        // kept, and the route answers the coded refusal outside the
        // transaction. For a manual `add` any failure of the posting is a
        // failure of the write: the money of the credit has no ledger backing,
        // so the transaction rolls back and the failure reaches the handler
        // outside. The other operations keep the behaviour of main: the credit
        // is saved and the posting is only reported.
        try {
          await postCustomerCreditToGL(tx, session!.user.tenantId, {
            transactionId: transaction.id,
            customerId,
            type: type as 'add' | 'refund' | 'use' | 'adjustment',
            amount: Number(transactionAmountStr),
            notes: notes || undefined,
          })
        } catch (glErr) {
          if (glRefusal(glErr) || type === 'add') throw glErr
          console.warn('[GL] Failed to post customer credit GL entry:', glErr instanceof Error ? glErr.name : 'unknown')
        }

        return { transaction, newBalance: newBalanceStr }
      })

      if (!result) return NextResponse.json({ error: 'Customer not found' }, { status: 404 })

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'customer', 'updated', customerId)

      return NextResponse.json({
        transaction: result.transaction,
        newBalance: result.newBalance,
      })
    }))

    // The outer transaction is committed: the queued side effects may run now.
    flushEffects(effects)
    return response
  } catch (error) {
    // Station R36: the ledger refused the posting of the money (a KNET amount
    // needs a bank account of the company, and a mode of payment that points
    // at an account that cannot carry the voucher is refused). The refusal
    // leaves the transaction, the transaction rolls back and nothing of the
    // credit is kept: the answer is built here, outside the transaction.
    const glRefusalAnswer = glRefusal(error)
    if (glRefusalAnswer) {
      logGLRefusal('api/customers/[id]/credit', error, requestTenantId)
      return NextResponse.json(glRefusalAnswer.body, { status: glRefusalAnswer.status })
    }

    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/customers/[id]/credit', error)
    const message = error instanceof Error ? error.message : 'Failed to add credit'
    // Return specific error messages for known errors
    if (message === 'Insufficient credit balance') {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to add credit' }, { status: 500 })
  }
}
