import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { paymentEntries } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { validateSearchParams } from '@/lib/validation/helpers'
import { unallocatedPaymentsQuerySchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function GET(request: NextRequest) {
  try {
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const parsed = validateSearchParams(request, unallocatedPaymentsQuerySchema)
    if (!parsed.success) return parsed.response
    const { partyType, partyId } = parsed.data

    const unallocated = await db.select({
      id: paymentEntries.id,
      entryNumber: paymentEntries.entryNumber,
      postingDate: paymentEntries.postingDate,
      paidAmount: paymentEntries.paidAmount,
      totalAllocatedAmount: paymentEntries.totalAllocatedAmount,
      unallocatedAmount: paymentEntries.unallocatedAmount,
      referenceNo: paymentEntries.referenceNo,
    })
      .from(paymentEntries)
      .where(and(
        eq(paymentEntries.partyType, partyType as 'customer' | 'supplier'),
        eq(paymentEntries.paymentType, partyType === 'customer' ? 'receive' : 'pay'),
        eq(paymentEntries.partyId, partyId),
        eq(paymentEntries.status, 'submitted'),
        sql`CAST(${paymentEntries.unallocatedAmount} AS numeric) > 0`,
      ))

    return NextResponse.json(unallocated)
  })

  if (!result) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return result
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
