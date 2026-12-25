import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { heldSales } from '@/lib/db/schema'
import { and, eq, desc, sql, gt } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateSearchParams } from '@/lib/validation/helpers'
import { heldSalesListSchema, createHeldSaleSchema } from '@/lib/validation/schemas/held-sales'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { computeHoldExpiry, resolveHeldSaleReferences } from '@/lib/held-sales/references'
import { branchIdOf, lockBoundShift, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { heldSaleInsert } from '@/lib/branches/inserts'
import { lockBranchTableBills } from '@/lib/pos/open-table-bills'
import { nextCounterNumber } from '@/lib/db/document-number'
import { branchFilter, requireBranchAccess, scopeOf } from '@/lib/branches/scope'
import { checkStaffAllowedInBranch } from '@/lib/branches/staff'
import { validatePerformerShares } from '@/lib/sales/performers'
import type { TenantDb } from '@/lib/db/tenant-context'
import {
  buildHeldSaleCartSnapshots,
  extractUomClient,
  handleDeferredUnversionedHoldRequest,
  heldSaleBodyOptions,
} from '@/lib/uom/holds'
import { uomErrorResponse } from '@/lib/uom/http'

// GET all held sales for the tenant
// Query params:
//   - includeExpired: 'true' to include expired held sales (default: false)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, heldSalesListSchema)
    if (!parsed.success) return parsed.response
    const { includeExpired } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where condition based on includeExpired flag
      const conditions: ReturnType<typeof eq>[] = []
      if (!includeExpired) {
        conditions.push(gt(heldSales.expiresAt, sql`NOW()`))  // Only non-expired
      }

      // Station 1.9b (F): a hold belongs to the branch it was taken at, so a
      // scoped person sees only the holds of their own branches.
      const scoped = branchFilter(scopeOf(session), heldSales.branchId)
      if (scoped) conditions.push(scoped)

      const whereCondition = conditions.length > 0 ? and(...conditions) : undefined

      const result = await db.query.heldSales.findMany({
        where: whereCondition,
        with: {
          customer: true,
          vehicle: true,
          heldByUser: { columns: { id: true, fullName: true, email: true, role: true } },
        },
        orderBy: [desc(heldSales.createdAt)],
      })

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/held-sales', error)
    return NextResponse.json({ error: 'Failed to fetch held sales' }, { status: 500 })
  }
}

// POST create new held sale (hold current cart)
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

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const deferredRefusal = await handleDeferredUnversionedHoldRequest(request, session)
    if (deferredRefusal) return deferredRefusal

    const parsed = await validateBody(request, createHeldSaleSchema, heldSaleBodyOptions)
    if (!parsed.success) return parsed.response
    const {
      uomContractVersion,
      customerId,
      vehicleId,
      cartItems,
      subtotal,
      notes,
      customerName,
      vehiclePlate,
      vehicleDescription,
      warehouseId,
      expirationHours,
      posOpeningEntryId,
    } = parsed.data

    // Station 4.3: the shares of the performers of the lines of the hold are
    // checked before anything is written. The rule of the branch (who may
    // serve a line) runs below, once the branch of the hold is known.
    for (const [index, cartItem] of cartItems.entries()) {
      const validation = validatePerformerShares(cartItem.performers)
      if (!validation.ok) {
        return NextResponse.json({
          error: validation.message,
          code: 'PERFORMERS_INVALID',
          reason: validation.reason,
          line: index + 1,
        }, { status: 400 })
      }
    }

    // Calculate expiration timestamp (the same policy for a new hold and for a re-hold)
    const expiresAt = computeHoldExpiry(expirationHours)

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const currency = await getTenantCurrency(db, session.user.tenantId)
      // Variables for denormalized fields
      let resolvedCustomerName = customerName
      let resolvedVehiclePlate = vehiclePlate
      let resolvedVehicleDescription = vehicleDescription

      // F6: the references of the hold must belong to the tenant. The foreign keys of
      // the table only check that the row exists, so every reference is checked here
      // with an explicit tenant filter (WSR-012). The same check runs on the update
      // of a hold. The check runs before the branch of the hold is resolved, so a
      // reference outside the tenant keeps its own answer.
      const references = await resolveHeldSaleReferences(scopeOf(session), db, session.user.tenantId, {
        customerId,
        vehicleId,
        warehouseId: warehouseId ?? null,
      })
      if (!references.ok) {
        return NextResponse.json({ error: references.error }, { status: 400 })
      }

      // Station 1.8: the branch of the hold. A hold that names a shift takes
      // the branch and the stock location of that shift; a hold without a
      // shift takes the branch of its stock location; a hold without either
      // takes the default branch of the company. The branch is never taken
      // from the request.
      let holdBranchId: string | null = null
      let holdWarehouseId: string | null = warehouseId ?? null
      try {
        if (posOpeningEntryId) {
          const shift = await resolveBranch(
            db,
            session.user.tenantId,
            {
              kind: 'shift',
              openingEntryId: posOpeningEntryId,
              actorUserId: userId,
              requestedWarehouseId: holdWarehouseId,
            }
          )
          if (shift.kind !== 'shift') {
            throw new Error('BRANCH_SOURCE_MISMATCH')
          }
          holdBranchId = shift.branchId
          holdWarehouseId = shift.warehouseId
        } else if (holdWarehouseId) {
          const warehouse = await resolveBranch(
            db,
            session.user.tenantId,
            { kind: 'warehouse', warehouseId: holdWarehouseId }
          )
          holdBranchId = branchIdOf(warehouse)
        } else {
          const defaultBranch = await resolveBranch(
            db,
            session.user.tenantId,
            { kind: 'default' }
          )
          holdBranchId = branchIdOf(defaultBranch)
        }
      } catch (error) {
        const conflict = hierarchyErrorResponse(error)
        if (conflict) return conflict
        throw error
      }

      // Station 1.9, K6: the hold lands in this branch, so the branch has to
      // be inside the scope of the person. The check runs before the
      // performers of the hold are looked at: a request that names a branch
      // outside the scope never tells the caller whether a person may work in
      // that branch.
      requireBranchAccess(scopeOf(session), holdBranchId)

      // Station 4.3: the people who served the lines of the hold must be
      // allowed in the branch of the hold. The check runs one query for every
      // line of the hold and before the hold is written.
      const performerIds = Array.from(new Set(
        cartItems.flatMap((cartItem) => (cartItem.performers ?? []).map((performer) => performer.userId)),
      ))
      if (performerIds.length > 0) {
        // Station 4.3: the people of the hold are checked against the branch
        // of the hold. A hold without a branch has no rule to check them
        // against, so the hold is refused: the check is never skipped.
        if (!holdBranchId) {
          const refusedLine = cartItems.findIndex((cartItem) => (cartItem.performers ?? []).length > 0)
          return NextResponse.json({
            error: 'A hold with performers needs a branch: the people of the lines must be allowed in it.',
            code: 'PERFORMERS_INVALID',
            reason: 'NOT_ALLOWED',
            line: refusedLine + 1,
          }, { status: 400 })
        }
        const staffCheck = await checkStaffAllowedInBranch(
          db,
          session.user.tenantId,
          holdBranchId,
          performerIds,
        )
        if (!staffCheck.ok) {
          const refused = new Set(staffCheck.refused)
          const refusedLine = cartItems.findIndex((cartItem) =>
            (cartItem.performers ?? []).some((performer) => refused.has(performer.userId)),
          )
          return NextResponse.json({
            error: 'A performer of this hold may not work in the branch of the hold.',
            code: 'PERFORMERS_INVALID',
            reason: 'NOT_ALLOWED',
            line: refusedLine + 1,
          }, { status: 400 })
        }
      }

      if (references.customer && !resolvedCustomerName) {
        resolvedCustomerName = references.customer.name
      }

      if (references.vehicle) {
        if (!resolvedVehiclePlate) {
          resolvedVehiclePlate = references.vehicle.licensePlate
        }
        if (!resolvedVehicleDescription) {
          const { year, make, model } = references.vehicle
          resolvedVehicleDescription = `${year ? `${year} ` : ''}${make} ${model}`
        }
      }

      // Create held sale in transaction with atomic number generation (RLS scopes)
      const result = await db.transaction(async (tx) => {
        // Station 1.9, K6: the hold lands in this branch, so the branch has to
        // be inside the scope of the person. Station 1.9b, B15: the check runs
        // before the counter is written, so a refused request consumes no number.
        requireBranchAccess(scopeOf(session), holdBranchId)

        if (posOpeningEntryId) {
          await lockBoundShift(tx as unknown as TenantDb, session.user.tenantId, posOpeningEntryId)
        }

        // B8 (fix round 4): the amount of a hold is money of its branch, so
        // the hold takes the SAME branch lock the close of a shift takes: a
        // close that confirmed a list of bills can never be followed by an
        // amount change it did not see.
        await lockBranchTableBills(tx, session.user.tenantId, holdBranchId)

        // Generate hold number (lock position 10) before item/unit locks (11a/11b);
        // any UomError thrown by buildHeldSaleCartSnapshots rolls back the transaction,
        // including the HOLD counter increment, so refused requests consume zero numbers.
        const holdNumber = await nextCounterNumber(tx, session.user.tenantId, 'HOLD')

        const builtCart = await buildHeldSaleCartSnapshots(
          tx as unknown as TenantDb,
          extractUomClient(tx as unknown as TenantDb),
          {
            tenantId: session.user.tenantId,
            currency,
            uomContractVersion,
            rawRoot: uomContractVersion === 1 ? { uomContractVersion: 1 } : {},
            cartItems,
            subtotal,
          },
        )

        const [newHeldSale] = await tx.insert(heldSales).values(heldSaleInsert({
          tenantId: session.user.tenantId,
          holdNumber,
          customerId: customerId || null,
          vehicleId: vehicleId || null,
          warehouseId: holdWarehouseId,
          // Station 1.8: the branch the hold was taken at and the shift it
          // was taken in.
          branchId: holdBranchId,
          posOpeningEntryId: posOpeningEntryId ?? null,
          // Denormalized fields for display
          customerName: resolvedCustomerName || null,
          vehiclePlate: resolvedVehiclePlate || null,
          vehicleDescription: resolvedVehicleDescription || null,
          cartItems: builtCart.cartItems,
          subtotal: builtCart.subtotal,
          notes: notes || null,
          heldBy: userId,
          expiresAt: expiresAt,
        })).returning()

        return newHeldSale
      })

      // Broadcast the change
      logAndBroadcast(session.user.tenantId, 'held-sale', 'created', result.id, { branchIds: [holdBranchId] })
      logAndBroadcast(session.user.tenantId, 'warehouse-stock', 'updated', '', { userId: session.user.id, branchIds: [holdBranchId] })

      return NextResponse.json(result)
    })
  } catch (error) {
    const uomRefusal = uomErrorResponse(error)
    if (uomRefusal) return uomRefusal

    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    const message = error instanceof Error ? error.message : ''
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    logError('api/held-sales', error)
    return NextResponse.json({ error: 'Failed to hold sale' }, { status: 500 })
  }
}
