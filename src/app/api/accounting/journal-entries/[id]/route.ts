import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { journalEntries, journalEntryItems, users } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { readMoneyAmount } from '@/lib/accounting/gl'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateJournalEntrySchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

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
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const entry = await db.query.journalEntries.findFirst({
        where: eq(journalEntries.id, id),
        with: {
          items: {
            with: {
              account: true,
            },
          },
        },
      })

      if (!entry) {
        return NextResponse.json({ error: 'Journal entry not found' }, { status: 404 })
      }

      // Fetch creator name
      let createdByName: string | null = null
      if (entry.createdBy) {
        const [creator] = await db.select({ fullName: users.fullName }).from(users).where(eq(users.id, entry.createdBy))
        createdByName = creator?.fullName || null
      }

      // Flatten account relation into each item for frontend consumption
      const items = entry.items.map((item) => ({
        ...item,
        accountNumber: item.account?.accountNumber ?? '',
        accountName: item.account?.name ?? '',
      }))

      return NextResponse.json({ ...entry, items, createdByName })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/journal-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch journal entry' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const paramsParsed = validateParams(await params, idParamSchema)
      if (!paramsParsed.success) return paramsParsed.response
      const { id } = paramsParsed.data
      const parsed = await validateBody(request, updateJournalEntrySchema)
      if (!parsed.success) return parsed.response
      const { expectedUpdatedAt, postingDate, entryType, remarks, items } = parsed.data

      // The currency of the tenant decides how many decimals an amount may carry.
      const currency = await getTenantCurrency(db, tenantId)

      const result = await db.transaction(async (tx) => {
        // Lock the row for update to prevent race conditions
        const [current] = await tx.select().from(journalEntries)
          .where(eq(journalEntries.id, id))
          .for('update')

        if (!current) {
          throw new Error('NOT_FOUND')
        }

        if (current.status !== 'draft') {
          throw new Error('VALIDATION: Only draft entries can be edited')
        }

        // Optimistic locking: check for concurrent modification
        if (expectedUpdatedAt) {
          const clientTime = new Date(expectedUpdatedAt).getTime()
          const serverTime = current.updatedAt ? new Date(current.updatedAt).getTime() : 0
          if (serverTime > clientTime) {
            throw new Error('CONFLICT')
          }
        }

        // Update main entry
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updateData: Record<string, any> = { updatedAt: new Date() }
        if (postingDate !== undefined) updateData.postingDate = postingDate
        if (entryType !== undefined) updateData.entryType = entryType
        if (remarks !== undefined) updateData.remarks = remarks

        // If items are provided, recalculate totals and replace items
        if (items && Array.isArray(items) && items.length >= 2) {
          // The amounts arrive as decimal text; an amount with more decimals than
          // the currency has is refused instead of being rounded.
          const lines: Array<{ debit: string; credit: string }> = []
          for (const item of items) {
            const debit = readMoneyAmount(item.debit, currency)
            const credit = readMoneyAmount(item.credit, currency)
            if (debit === null || credit === null) {
              throw new Error('VALIDATION: Each line needs an amount with at most the decimals of the currency')
            }
            lines.push({ debit, credit })
          }

          // The sums are exact, at the currency's decimals.
          const totalDebit = sumMoney(lines.map((line) => line.debit), currency)
          const totalCredit = sumMoney(lines.map((line) => line.credit), currency)
          const difference = subMoney(totalDebit, totalCredit, currency)
          if (Number(difference) !== 0) {
            throw new Error(`VALIDATION: Debits and credits must be equal. Difference: ${difference}`)
          }

          updateData.totalDebit = toDbAmount(totalDebit, currency, { integerDigits: 13 })
          updateData.totalCredit = toDbAmount(totalCredit, currency, { integerDigits: 13 })

          // Delete old items and insert new
          await tx.delete(journalEntryItems).where(eq(journalEntryItems.journalEntryId, id))

          for (const [index, item] of items.entries()) {
            await tx.insert(journalEntryItems).values({
              tenantId,
              journalEntryId: id,
              accountId: item.accountId,
              debit: toDbAmount(lines[index].debit, currency, { integerDigits: 13 }),
              credit: toDbAmount(lines[index].credit, currency, { integerDigits: 13 }),
              partyType: item.partyType || null,
              partyId: item.partyId || null,
              costCenterId: item.costCenterId || null,
              remarks: item.remarks || null,
            })
          }
        }

        const [updated] = await tx.update(journalEntries)
          .set(updateData)
          .where(eq(journalEntries.id, id))
          .returning()

        return updated
      })

      logAndBroadcast(tenantId, 'journal-entry', 'updated', id)
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    const err = error as Error
    if (err.message === 'NOT_FOUND') {
      return NextResponse.json({ error: 'Journal entry not found' }, { status: 404 })
    }
    if (err.message === 'CONFLICT') {
      return NextResponse.json({
        error: 'This record was modified by another user. Please refresh and try again.',
        code: 'CONFLICT'
      }, { status: 409 })
    }
    if (err.message?.startsWith('VALIDATION:')) {
      return NextResponse.json({ error: err.message.replace('VALIDATION: ', '') }, { status: 400 })
    }
    logError('api/accounting/journal-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to update journal entry' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const existing = await db.query.journalEntries.findFirst({
        where: eq(journalEntries.id, id),
      })

      if (!existing) {
        return NextResponse.json({ error: 'Journal entry not found' }, { status: 404 })
      }

      if (existing.status !== 'draft') {
        return NextResponse.json({ error: 'Only draft entries can be deleted' }, { status: 400 })
      }

      await db.delete(journalEntries).where(eq(journalEntries.id, id))

      logAndBroadcast(tenantId, 'journal-entry', 'deleted', id)
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/journal-entries/[id]', error)
    return NextResponse.json({ error: 'Failed to delete journal entry' }, { status: 500 })
  }
}
