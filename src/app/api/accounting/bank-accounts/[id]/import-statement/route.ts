import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { bankAccounts, bankTransactions } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { importBankStatementSchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const quotaError = await requireQuota(session!.user.tenantId, 'file')
    if (quotaError) return quotaError

    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, importBankStatementSchema)
      if (!parsed.success) return parsed.response
      const { rows } = parsed.data

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(db, tenantId)

      // Verify bank account exists
      const account = await db.query.bankAccounts.findFirst({
        where: eq(bankAccounts.id, id),
      })

      if (!account) {
        return NextResponse.json({ error: 'Bank account not found' }, { status: 404 })
      }

      // Generate import batch ID
      const importBatch = new Date().toISOString()

      return await db.transaction(async (tx) => {
        let importedCount = 0

        for (const row of rows) {
          const { transactionDate, description, referenceNumber, debit, credit } = row

          if (!transactionDate) {
            continue // Skip rows without a transaction date
          }

          // The amounts arrive as decimal text; an amount with more decimals than
          // the currency has is refused instead of being rounded.
          const debitText = readMoneyAmount(debit || '0', currency)
          const creditText = readMoneyAmount(credit || '0', currency)
          if (debitText === null || creditText === null) {
            throw new Error('MONEY_INPUT: Each statement row needs amounts with at most the decimals of the currency')
          }

          await tx.insert(bankTransactions).values({
            tenantId,
            bankAccountId: id,
            transactionDate,
            description: description || null,
            referenceNumber: referenceNumber || null,
            debit: toDbAmount(debitText, currency, { integerDigits: 13 }),
            credit: toDbAmount(creditText, currency, { integerDigits: 13 }),
            status: 'unmatched',
            importBatch,
          })

          importedCount++
        }

        logAndBroadcast(tenantId, 'bank-transaction', 'created', id)
        return NextResponse.json({
          success: true,
          importedCount,
          importBatch,
        })
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message?.startsWith('MONEY_INPUT:')) {
      return NextResponse.json(
        { error: err.message.replace('MONEY_INPUT: ', '') },
        { status: 400 }
      )
    }
    logError('api/accounting/bank-accounts/[id]/import-statement', error)
    return NextResponse.json({ error: 'Failed to import bank statement' }, { status: 500 })
  }
}
