import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import {
  posOpeningEntries,
  posOpeningBalances,
  posProfiles,
  posProfileUsers,
  warehouses,
} from '@/lib/db/schema'
import { eq, and, desc } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { hasPermission, requirePermission } from '@/lib/auth/roles'
import { validateBody, validateSearchParams } from '@/lib/validation'
import { posOpeningListSchema, createPosOpeningSchema } from '@/lib/validation/schemas/pos'
import {
  assertShiftBranchReady,
  branchIdOf,
  hierarchyConflictResponse,
  hierarchyErrorResponse,
  lockHierarchy,
  resolveBranch,
} from '@/lib/branches'
import { posOpeningEntryInsert } from '@/lib/branches/inserts'
import { assertRowInScope, branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { nextDailyCounterNumber } from '@/lib/db/document-number'
import { toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'

// GET list of opening entries (shifts)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, posOpeningListSchema)
    if (!parsed.success) return parsed.response
    const { status, userId, current } = parsed.data

    return await withTenant(session, async (db) => {
      // Station 1.9b (F): a shift belongs to the branch it was opened at, so
      // a scoped person sees only the shifts of their own branches.
      const scope = scopeOf(session)

      // If requesting current user's open shift
      if (current) {
        const openShift = await db.query.posOpeningEntries.findFirst({
          where: and(
            eq(posOpeningEntries.userId, session.user.id),
            eq(posOpeningEntries.status, 'open'),
            branchFilter(scope, posOpeningEntries.branchId),
          ),
          with: {
            posProfile: {
              with: {
                warehouse: true,
                paymentMethods: true,
              },
            },
            warehouse: true,
            balances: true,
          },
        })

        return NextResponse.json({
          shift: openShift || null,
          hasOpenShift: !!openShift,
        })
      }

      // Build where clause
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let where: any = undefined
      if (status && status !== 'all') {
        where = eq(posOpeningEntries.status, status as 'open' | 'closed' | 'cancelled')
      }
      if (userId) {
        where = where
          ? and(where, eq(posOpeningEntries.userId, userId))
          : eq(posOpeningEntries.userId, userId)
      }
      // The shifts of the branches outside the scope of the person are absent.
      const scoped = branchFilter(scope, posOpeningEntries.branchId)
      if (scoped) {
        where = where ? and(where, scoped) : scoped
      }
      // QA-028: the shifts of the colleagues are the shifts of the manager.
      // A person without the permission to manage the sales of the company
      // sees the shifts of their own only: the shift of a colleague is not
      // theirs to close, and the name of the colleague is not theirs to
      // read.
      const canManageShifts = hasPermission(
        session.user.role,
        'manageSales',
        session.user.tenantId,
        (session.user as Record<string, unknown>).customRoleId as string | undefined,
      )
      if (!canManageShifts) {
        const ownShifts = eq(posOpeningEntries.userId, session.user.id)
        where = where ? and(where, ownShifts) : ownShifts
      }

      const entries = await db.query.posOpeningEntries.findMany({
        where,
        with: {
          posProfile: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
          warehouse: true,
          balances: true,
        },
        orderBy: [desc(posOpeningEntries.openingTime)],
        limit: 50,
      })

      return NextResponse.json(entries)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-opening-entries', error)
    return NextResponse.json({ error: 'Failed to fetch opening entries' }, { status: 500 })
  }
}

// POST create a new opening entry (start shift)
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'createSales')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createPosOpeningSchema)
    if (!parsed.success) return parsed.response
    const { posProfileId, openingBalances = [], notes } = parsed.data

    return await withTenant(session, async (db) => {
      // The hierarchy lock comes first, before the numbering lock: the branch
      // of the register and of its stock location are read under it, so a
      // branch edit cannot slip in between the check and the insert.
      await lockHierarchy(db, session.user.tenantId)

      // Verify profile exists and user has access. The stock location is read
      // with an explicit tenant predicate (no relation load), so a row of
      // another tenant is a missing row, not a silent NULL.
      const profile = await db.query.posProfiles.findFirst({
        where: and(eq(posProfiles.id, posProfileId), eq(posProfiles.tenantId, session.user.tenantId)),
      })

      if (!profile) {
        // The register of the request does not exist for this tenant: the
        // existing contract of this route is a 404, not a hierarchy conflict.
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      if (!profile.warehouseId) {
        return NextResponse.json({ error: 'POS profile has no warehouse assigned. Please configure the profile first.' }, { status: 400 })
      }

      const warehouseRows = await db
        .select({ id: warehouses.id, branchId: warehouses.branchId })
        .from(warehouses)
        .where(
          and(
            eq(warehouses.id, profile.warehouseId),
            eq(warehouses.tenantId, session.user.tenantId)
          )
        )
        .limit(1)

      if (warehouseRows.length === 0) {
        return hierarchyConflictResponse(
          'WAREHOUSE_NOT_FOUND',
          'The stock location of this register does not belong to this tenant.'
        )
      }

      // Check user has access to this profile
      const userAccess = await db.query.posProfileUsers.findFirst({
        where: and(
          eq(posProfileUsers.posProfileId, posProfileId),
          eq(posProfileUsers.userId, session.user.id),
          eq(posProfileUsers.tenantId, session.user.tenantId)
        ),
      })

      // Strict: only assigned users can open a shift
      if (!userAccess) {
        return NextResponse.json({ error: 'You are not assigned to this POS profile' }, { status: 403 })
      }

      // The register and its stock location have to sit on the same active
      // branch, so a shift never opens on a branch that was deactivated. The
      // rows that were read above are passed on, so nothing is read twice.
      try {
        await assertShiftBranchReady(
          db,
          session.user.tenantId,
          profile,
          warehouseRows[0]
        )
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // Station 1.8: the branch of the shift. The register and its stock
      // location have to sit on the same branch, and the check above already
      // refused the case where only one of them is linked. When BOTH are
      // unlinked, the default branch of the company is their common site
      // (owner decision of 2026-12-06): the two resources are linked to it
      // and the shift is stamped with it, all in this same transaction.
      let shiftBranchId: string | null = null
      try {
        if (profile.branchId) {
          shiftBranchId = profile.branchId
        } else {
          const defaultBranch = await resolveBranch(
            db,
            session.user.tenantId,
            { kind: 'default' }
          )
          shiftBranchId = branchIdOf(defaultBranch)

          if (shiftBranchId) {
            // Station 1.9, K6: linking a register or a stock location to a
            // branch moves a resource between branches, and that stays company
            // scope (section 4 of the spec). A resource without a branch is
            // outside the scope of a scoped person, so the move is refused.
            assertRowInScope(scopeOf(session), profile)
            assertRowInScope(scopeOf(session), warehouseRows[0])

            await db
              .update(posProfiles)
              .set({ branchId: shiftBranchId })
              .where(
                and(
                  eq(posProfiles.id, posProfileId),
                  eq(posProfiles.tenantId, session.user.tenantId)
                )
              )

            await db
              .update(warehouses)
              .set({ branchId: shiftBranchId })
              .where(
                and(
                  eq(warehouses.id, profile.warehouseId!),
                  eq(warehouses.tenantId, session.user.tenantId)
                )
              )
          }
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // Check if user already has an open shift
      const existingShift = await db.query.posOpeningEntries.findFirst({
        where: and(
          eq(posOpeningEntries.userId, session.user.id),
          eq(posOpeningEntries.status, 'open'),
          eq(posOpeningEntries.tenantId, session.user.tenantId)
        ),
      })

      if (existingShift) {
        return NextResponse.json({
          error: 'You already have an open shift. Please close it first.',
          existingShiftId: existingShift.id,
        }, { status: 400 })
      }

      // Generate the entry number (station 1.9, K5): the number comes from the counter
      // of the day, not from the rows the session can see, so a scoped session cannot
      // take a number another branch already has.
      // withTenant already wraps in a transaction — no nested db.transaction()
      // (nested transactions reset SET LOCAL RLS context on commit).
      // Station 1.9, K6: the shift lands in this branch, so the branch has to
      // be inside the scope of the person. The check runs before the counter
      // and before the insert, so a refusal of the scope writes nothing (B15).
      requireBranchAccess(scopeOf(session), shiftBranchId)

      const entryNumber = await nextDailyCounterNumber(db, session.user.tenantId, 'POS', new Date())

      // Create opening entry
      const [openingEntry] = await db.insert(posOpeningEntries).values(posOpeningEntryInsert({
        tenantId: session.user.tenantId,
        entryNumber,
        posProfileId,
        userId: session.user.id,
        warehouseId: profile.warehouseId!,
        // Station 1.8: the branch the shift happens at.
        branchId: shiftBranchId,
        openingTime: new Date(),
        status: 'open',
        notes: notes || null,
      })).returning()

      // Create opening balances. The amount is an exact decimal text at the
      // decimals of the currency of the company: it is never carried as a
      // float on the way to the drawer.
      if (openingBalances.length > 0) {
        const currency = await getTenantCurrency(db, session.user.tenantId)
        const balanceValues = openingBalances.map((balance) => ({
          tenantId: session.user.tenantId,
          openingEntryId: openingEntry.id,
          paymentMethod: balance.paymentMethod,
          openingAmount: toDbAmount(balance.amount, currency, { integerDigits: 13 }),
        }))
        await db.insert(posOpeningBalances).values(balanceValues)
      }

      // Fetch complete entry
      const completeEntry = await db.query.posOpeningEntries.findFirst({
        where: eq(posOpeningEntries.id, openingEntry.id),
        with: {
          posProfile: {
            with: {
              warehouse: true,
              paymentMethods: true,
            },
          },
          warehouse: true,
          balances: true,
          user: { columns: { id: true, fullName: true, email: true, role: true } },
        },
      })

      // Station 1.9b, review round 2: the shift event is published only when
      // the branch of the shift is known, so no event of a branch-bound type
      // is ever sent with an empty branch list (B17).
      if (shiftBranchId) {
        logAndBroadcast(session.user.tenantId, 'pos-shift', 'created', openingEntry.id, { branchIds: [shiftBranchId] })
      }

      return NextResponse.json(completeEntry)
    })
  } catch (error) {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/pos-opening-entries', error)
    console.error('POST /api/pos-opening-entries error:', error)
    return NextResponse.json({ error: 'Failed to start shift' }, { status: 500 })
  }
}
