import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { customers, customerCreditTransactions, sales, workOrders } from '@/lib/db/schema'
import { and, eq, desc, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { customerCreditSchema } from '@/lib/validation/schemas/customers'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { postCustomerCreditToGL } from '@/lib/accounting/auto-post'
import { absMoney, addMoney, compareMoney, parseMoneyInput, roundMoney, subMoney, toDbAmount } from '@/lib/money'
import { toAmountText } from '@/lib/utils/money-values'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { branchFilter, requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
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
      // Get customer with balance (RLS scopes to tenant)
      const customer = await db.query.customers.findFirst({
        where: eq(customers.id, customerId),
      })

      if (!customer) {
        return NextResponse.json({ error: 'Customer not found' }, { status: 404 })
      }

      // Get credit transactions (RLS scopes to tenant)
      const transactions = await db.query.customerCreditTransactions.findMany({
        where: eq(customerCreditTransactions.customerId, customerId),
        with: {
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [desc(customerCreditTransactions.createdAt)],
        limit: 50,
      })

      // Station 1.9b, disposition P (Carbon finding 1): a credit transaction
      // carries no branch, it reaches one through the invoice or the work order
      // it settles. A scoped person reads only the transactions of a document
      // inside their scope; a transaction with no document behind it (a manual
      // adjustment) belongs to no branch and is not shown (fail closed).
      const scope = scopeOf(session)
      let visibleTransactions = transactions
      if (scope.mode !== 'company') {
        const saleIds = transactions
          .filter((t) => t.referenceType === 'sale' && t.referenceId)
          .map((t) => t.referenceId as string)
        const workOrderIds = transactions
          .filter((t) => t.referenceType === 'work_order' && t.referenceId)
          .map((t) => t.referenceId as string)
        const inScope = new Set<string>()
        if (saleIds.length > 0) {
          const rows = await db
            .select({ id: sales.id })
            .from(sales)
            .where(and(inArray(sales.id, saleIds), branchFilter(scope, sales.branchId)))
          for (const row of rows) inScope.add(`sale:${row.id}`)
        }
        if (workOrderIds.length > 0) {
          const rows = await db
            .select({ id: workOrders.id })
            .from(workOrders)
            .where(and(inArray(workOrders.id, workOrderIds), branchFilter(scope, workOrders.branchId)))
          for (const row of rows) inScope.add(`work_order:${row.id}`)
        }
        visibleTransactions = transactions.filter(
          (t) => t.referenceId !== null && inScope.has(`${t.referenceType}:${t.referenceId}`)
        )
      }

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
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCustomerCredit')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: customerId } = paramsParsed.data
    const parsed = await validateBody(request, customerCreditSchema)
    if (!parsed.success) return parsed.response
    const { amount, type, notes } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b, disposition C (Carbon finding 1): the write changes the
      // credit of a customer and posts a ledger entry for the company as a
      // whole, so a scoped person is refused before anything is read.
      requireCompanyScreen(scopeOf(session!))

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

      // Create transaction with row-level locking to prevent race conditions
      const result = await db.transaction(async (tx) => {
        // Lock customer row and get current balance (RLS scopes to tenant)
        const [customer] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, customerId))
          .for('update') // Row-level lock prevents concurrent balance modifications

        if (!customer) {
          throw new Error('Customer not found')
        }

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
          .where(eq(customers.id, customerId))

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
        try {
          await postCustomerCreditToGL(tx, session!.user.tenantId, {
            transactionId: transaction.id,
            customerId,
            type: type as 'add' | 'refund' | 'use' | 'adjustment',
            amount: Number(transactionAmountStr),
            notes: notes || undefined,
          })
        } catch (glErr) {
          console.warn('[GL] Failed to post customer credit GL entry:', glErr)
        }

        return { transaction, newBalance: newBalanceStr }
      })

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'customer', 'updated', customerId)

      return NextResponse.json({
        transaction: result.transaction,
        newBalance: result.newBalance,
      })
    })
  } catch (error) {
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/customers/[id]/credit', error)
    const message = error instanceof Error ? error.message : 'Failed to add credit'
    // Return specific error messages for known errors
    if (message === 'Customer not found') {
      return NextResponse.json({ error: message }, { status: 404 })
    }
    if (message === 'Insufficient credit balance') {
      return NextResponse.json({ error: message }, { status: 400 })
    }
    return NextResponse.json({ error: 'Failed to add credit' }, { status: 500 })
  }
}
