import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { bankAccounts, bankTransactions } from '@/lib/db/schema'
import { eq, and } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { matchBankTransactionSchema } from '@/lib/validation/schemas/accounting'
import { z } from 'zod'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; txnId: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    const quotaError = await requireQuota(tenantId, 'standard')
    if (quotaError) return quotaError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, z.object({ id: z.string().uuid(), txnId: z.string().uuid() }))
      if (!paramsParsed.success) return paramsParsed.response
      const { id, txnId } = paramsParsed.data
      const parsed = await validateBody(request, matchBankTransactionSchema)
      if (!parsed.success) return parsed.response
      const { voucherType, voucherId } = parsed.data

      // Verify bank account exists
      const account = await db.query.bankAccounts.findFirst({
        where: eq(bankAccounts.id, id),
      })

      if (!account) {
        return NextResponse.json({ error: 'Bank account not found' }, { status: 404 })
      }

      // Fetch the transaction and verify it belongs to this bank account
      const transaction = await db.query.bankTransactions.findFirst({
        where: and(
          eq(bankTransactions.id, txnId),
          eq(bankTransactions.bankAccountId, id)
        ),
      })

      if (!transaction) {
        return NextResponse.json({ error: 'Bank transaction not found' }, { status: 404 })
      }

      if (transaction.status === 'reconciled') {
        return NextResponse.json(
          { error: 'Cannot match an already reconciled transaction' },
          { status: 400 }
        )
      }

      const [updated] = await db
        .update(bankTransactions)
        .set({
          status: 'matched',
          matchedVoucherType: voucherType,
          matchedVoucherId: voucherId,
        })
        .where(eq(bankTransactions.id, txnId))
        .returning()

      logAndBroadcast(tenantId, 'bank-transaction', 'updated', txnId)
      return NextResponse.json(updated)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/bank-accounts/[id]/transactions/[txnId]/match', error)
    return NextResponse.json({ error: 'Failed to match bank transaction' }, { status: 500 })
  }
}
