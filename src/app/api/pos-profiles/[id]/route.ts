import { posOfflineDevices } from '@/lib/db/schema'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { customers, posProfiles, posProfileUsers, posProfilePaymentMethods, posProfileItemGroups, tenants, warehouses } from '@/lib/db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updatePosProfileSchema } from '@/lib/validation/schemas/pos'
import { idParamSchema } from '@/lib/validation/schemas/common'
import {
  assertNoOpenShift,
  assertResourcesMovable,
  hierarchyErrorResponse,
  lockHierarchy,
  resolveBranchForNewProfile,
  resolveEffectiveProfileBranch,
} from '@/lib/branches'
import { assertRowInScope, requireBranchAccess, requireCompanyScope, scopeOf, visibleRow } from '@/lib/branches/scope'

// GET a single POS profile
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
      const profile = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
        with: {
          warehouse: true,
          defaultCustomer: true,
          costCenter: true,
          paymentMethods: {
            orderBy: (pm, { asc }) => [asc(pm.sortOrder)],
          },
          users: {
            with: {
              user: { columns: { id: true, fullName: true, email: true, role: true } },
            },
          },
          itemGroups: {
            with: {
              category: true,
            },
          },
        },
      })

      if (!profile) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9b (D): a register of another branch is invisible to a
      // scoped person, so it is answered like a register that does not exist:
      // the same body as a missing id.
      const visible = visibleRow(scopeOf(session), profile)
      if (!visible) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      return NextResponse.json(visible)
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/pos-profiles/[id]', error)
    return NextResponse.json({ error: 'Failed to fetch POS profile' }, { status: 500 })
  }
}

// PUT update a POS profile
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
    const parsed = await validateBody(request, updatePosProfileSchema, { preserveNullFields: ['defaultCustomerId'] })
    if (!parsed.success) return parsed.response

    return await withTenant(session, async (db) => {
      // The hierarchy lock comes first: the register and its stock location
      // are read under it, so a branch edit cannot slip in between.
      await lockHierarchy(db, session.user.tenantId)

      // Check if profile exists
      const existing = await db.query.posProfiles.findFirst({
        where: and(eq(posProfiles.id, id), eq(posProfiles.tenantId, session.user.tenantId)),
      })

      if (!existing) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9, K6: a scoped person may edit only the registers of their
      // own branches.
      assertRowInScope(scopeOf(session), existing)

      // Station 0189: lock tenants FOR KEY SHARE after lockHierarchy (K3)
      // and before any row lock or lockTenantUsageForGL, matching company
      // deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('key share')
        .limit(1)

      const {
        name,
        code,
        warehouseId,
        defaultCustomerId,
        costCenterId,
        isDefault,
        applyDiscountOn,
        allowRateChange,
        allowDiscountChange,
        maxDiscountPercent,
        allowNegativeStock,
        validateStockOnSave,
        hideUnavailableItems,
        autoAddItemToCart,
        printReceiptOnComplete,
        skipPrintPreview,
        receiptPrintFormat,
        showLogoOnReceipt,
        receiptHeader,
        receiptFooter,
        defaultPaymentMethod,
        allowCreditSale,
        status,
        paymentMethods,
        userIds,
        userAssignments,
        categoryIds,
      } = parsed.data

      if (defaultCustomerId) {
        const [customer] = await db.select({ id: customers.id }).from(customers)
          .where(and(
            eq(customers.tenantId, session.user.tenantId),
            eq(customers.id, defaultCustomerId),
            isNull(customers.archivedAt),
          )).for('share')
        if (!customer) {
          return NextResponse.json({ code: 'CUSTOMER_ARCHIVED' }, { status: 400 })
        }
      }

      // Changing the stock location of a register is a hierarchy change: the
      // register follows its stock location. A register with an open shift
      // cannot be moved, and a stock location of another branch is refused.
      let branchUpdate: string | null | undefined
      if (warehouseId !== undefined && warehouseId !== existing.warehouseId) {
        const newWarehouse = warehouseId
          ? await db.query.warehouses.findFirst({
              where: and(
                eq(warehouses.id, warehouseId),
                eq(warehouses.tenantId, session.user.tenantId)
              ),
            })
          : null
        if (warehouseId && !newWarehouse) {
          return NextResponse.json({ error: 'Warehouse not found' }, { status: 404 })
        }

        // The register follows its stock location, so the new stock location
        // has to sit on an active branch of this tenant.
        let newBranchId: string | null
        try {
          newBranchId = await resolveBranchForNewProfile(
            db,
            session.user.tenantId,
            newWarehouse?.id ?? null
          )
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) return conflict
          throw error
        }

        // The effective branch of the register before the change. A register
        // whose branch is still NULL has an effective branch too, so it is a
        // move when that branch changes.
        const currentBranchId = await resolveEffectiveProfileBranch(
          db,
          session.user.tenantId,
          existing
        )
        const branchChanges = currentBranchId !== newBranchId

        // A register with an open shift stays where it is.
        try {
          await assertNoOpenShift(db, session.user.tenantId, [id])
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) return conflict
          throw error
        }

        // K2: a register that already carries shifts cannot change its branch
        // before the branch history is recorded.
        if (branchChanges) {
          try {
            await assertResourcesMovable(db, session.user.tenantId, {
              posProfileIds: [id],
            })
          } catch (error) {
            const conflict = hierarchyErrorResponse(error)
            if (conflict) return conflict
            throw error
          }
        }

        // Station 1.9, K6: moving a register to another branch stays company
        // scope (section 4 of the spec).
        if (branchChanges) {
          requireCompanyScope(scopeOf(session))
        }

        branchUpdate = newBranchId
      }

      // Station 1.8: a register with an open shift stays active. Deactivating
      // it would make every sale of that shift fail, so the register row is
      // locked FOR UPDATE NOWAIT first and the open shift is checked before
      // the status is written.
      if (status === 'inactive' && existing.status !== 'inactive') {
        try {
          await db
            .select({ id: posProfiles.id })
            .from(posProfiles)
            .where(and(
              eq(posProfiles.id, id),
              eq(posProfiles.tenantId, session.user.tenantId),
            ))
            .for('update', { noWait: true })
        } catch {
          // A checkout holds the register row: the deactivation does not
          // race it, it is refused.
          return NextResponse.json(
            { error: 'This register is busy. Try again in a moment.', reason: 'PROFILE_BUSY' },
            { status: 409 }
          )
        }

        try {
          await assertNoOpenShift(db, session.user.tenantId, [id])
        } catch (error) {
          const conflict = hierarchyErrorResponse(error)
          if (conflict) return conflict
          throw error
        }
      }

      // If setting as default, unset other defaults
      if (isDefault === true && !existing.isDefault) {
        // Station 1.9, K6: the other default registers are unset here, so the
        // branch of this register has to be inside the scope of the person.
        requireBranchAccess(scopeOf(session), existing.branchId)

        // Station 1.9b (the backlog of 1.9a, item 7): the reset of the
        // company-wide default register touches the registers of every
        // branch, so it is a company action a scoped person may not run.
        requireCompanyScope(scopeOf(session))

        await db.update(posProfiles)
          .set({ isDefault: false })
          .where(and(
            eq(posProfiles.isDefault, true),
            eq(posProfiles.tenantId, session.user.tenantId),
          ))
      }

      // Build update object with only provided fields
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const updateData: any = { updatedAt: new Date() }
      if (name !== undefined) updateData.name = name.trim()
      if (code !== undefined) updateData.code = code?.trim() || null
      if (warehouseId !== undefined) updateData.warehouseId = warehouseId || null
      if (branchUpdate !== undefined) updateData.branchId = branchUpdate
      if (defaultCustomerId !== undefined) updateData.defaultCustomerId = defaultCustomerId || null
      if (costCenterId !== undefined) updateData.costCenterId = costCenterId || null
      if (isDefault !== undefined) updateData.isDefault = isDefault
      if (applyDiscountOn !== undefined) updateData.applyDiscountOn = applyDiscountOn
      if (allowRateChange !== undefined) updateData.allowRateChange = allowRateChange
      if (allowDiscountChange !== undefined) updateData.allowDiscountChange = allowDiscountChange
      if (maxDiscountPercent !== undefined) updateData.maxDiscountPercent = String(maxDiscountPercent)
      if (allowNegativeStock !== undefined) updateData.allowNegativeStock = allowNegativeStock
      if (validateStockOnSave !== undefined) updateData.validateStockOnSave = validateStockOnSave
      if (hideUnavailableItems !== undefined) updateData.hideUnavailableItems = hideUnavailableItems
      if (autoAddItemToCart !== undefined) updateData.autoAddItemToCart = autoAddItemToCart
      if (printReceiptOnComplete !== undefined) updateData.printReceiptOnComplete = printReceiptOnComplete
      if (skipPrintPreview !== undefined) updateData.skipPrintPreview = skipPrintPreview
      if (receiptPrintFormat !== undefined) updateData.receiptPrintFormat = receiptPrintFormat
      if (showLogoOnReceipt !== undefined) updateData.showLogoOnReceipt = showLogoOnReceipt
      if (receiptHeader !== undefined) updateData.receiptHeader = receiptHeader || null
      if (receiptFooter !== undefined) updateData.receiptFooter = receiptFooter || null
      if (defaultPaymentMethod !== undefined) updateData.defaultPaymentMethod = defaultPaymentMethod
      if (allowCreditSale !== undefined) updateData.allowCreditSale = allowCreditSale
      if (status !== undefined) updateData.status = status

      // Update main profile
      await db.update(posProfiles)
        .set(updateData)
        .where(and(eq(posProfiles.id, id), eq(posProfiles.tenantId, session.user.tenantId)))
        .returning()

      // Update related records (withTenant already wraps in a transaction —
      // no nested db.transaction() which resets SET LOCAL RLS context).
      const resolvedUserAssignments = userAssignments || (userIds !== undefined ? userIds.map((uid: string) => ({ userId: uid })) : undefined)
      if (resolvedUserAssignments !== undefined) {
        // Station 1.8, K2 & Station 0189: lock pos_profile_users ordered by id
        // before lockTenantUsageForGL / tracked payment-method replacement so
        // PUT matches DELETE /api/pos-profiles/[id]/users (pos_profile_users ->
        // tenant_usage).
        await db
          .select({ id: posProfileUsers.id })
          .from(posProfileUsers)
          .where(and(
            eq(posProfileUsers.posProfileId, id),
            eq(posProfileUsers.tenantId, session.user.tenantId),
          ))
          .orderBy(posProfileUsers.id)
          .for('update')
      }

      if (categoryIds !== undefined) {
        // Station 0189: lock pos_profile_item_groups ordered by id before
        // lockTenantUsageForGL / tracked child replacement so PUT matches
        // DELETE /api/pos-profiles/[id]/item-groups (pos_profile_item_groups
        // -> tenant_usage).
        await db
          .select({ id: posProfileItemGroups.id })
          .from(posProfileItemGroups)
          .where(and(
            eq(posProfileItemGroups.posProfileId, id),
            eq(posProfileItemGroups.tenantId, session.user.tenantId),
          ))
          .orderBy(posProfileItemGroups.id)
          .for('update')
      }

      // Update payment methods if provided
      if (paymentMethods !== undefined) {
        // Station 0189: tenant_usage (slot 12) is locked after the register
        // row is written and before its payment methods go, so the FK on
        // account_id cannot race the RI_FKey_noaction_del check of DELETE
        // accounts/[id].
        await lockTenantUsageForGL(db, session.user.tenantId)
        await db.delete(posProfilePaymentMethods)
          .where(and(eq(posProfilePaymentMethods.posProfileId, id), eq(posProfilePaymentMethods.tenantId, session.user.tenantId)))

        if (paymentMethods.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const pmValues = paymentMethods.map((method: any, index: number) => {
            if (typeof method === 'string') {
              return {
                tenantId: session.user.tenantId,
                posProfileId: id,
                paymentMethod: method,
                isDefault: index === 0,
                allowInReturns: true,
                sortOrder: index,
              }
            }
            return {
              tenantId: session.user.tenantId,
              posProfileId: id,
              paymentMethod: method.paymentMethod || method.method,
              isDefault: !!method.isDefault,
              allowInReturns: method.allowInReturns !== false,
              sortOrder: method.sortOrder ?? index,
            }
          })
          await db.insert(posProfilePaymentMethods).values(pmValues)
        }
      }

      // Update user assignments if provided
      if (resolvedUserAssignments !== undefined) {
        await db.delete(posProfileUsers)
          .where(and(eq(posProfileUsers.posProfileId, id), eq(posProfileUsers.tenantId, session.user.tenantId)))

        if (resolvedUserAssignments.length > 0) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const userValues = resolvedUserAssignments.map((ua: any, index: number) => ({
            tenantId: session.user.tenantId,
            posProfileId: id,
            userId: ua.userId || ua,
            isDefault: ua.isDefault ?? index === 0,
          }))
          await db.insert(posProfileUsers).values(userValues)
        }
      }

      // Update category filters if provided
      if (categoryIds !== undefined) {
        await db.delete(posProfileItemGroups)
          .where(and(eq(posProfileItemGroups.posProfileId, id), eq(posProfileItemGroups.tenantId, session.user.tenantId)))

        if (categoryIds.length > 0) {
          const catValues = categoryIds.map((categoryId: string) => ({
            tenantId: session.user.tenantId,
            posProfileId: id,
            categoryId,
          }))
          await db.insert(posProfileItemGroups).values(catValues)
        }
      }

      // Fetch complete updated profile
      const completeProfile = await db.query.posProfiles.findFirst({
        where: and(eq(posProfiles.id, id), eq(posProfiles.tenantId, session.user.tenantId)),
        with: {
          defaultCustomer: true,
          costCenter: true,
          paymentMethods: {
            orderBy: (pm, { asc }) => [asc(pm.sortOrder)],
          },
          users: {
            with: {
              user: { columns: { id: true, fullName: true, email: true, role: true } },
            },
          },
          itemGroups: {
            with: {
              category: true,
            },
          },
        },
      })

      // The stock location is read with an explicit tenant predicate, not
      // through the relation (which matches the id only).
      const profileWarehouse = completeProfile?.warehouseId
        ? (
            await db
              .select()
              .from(warehouses)
              .where(
                and(
                  eq(warehouses.id, completeProfile.warehouseId),
                  eq(warehouses.tenantId, session.user.tenantId)
                )
              )
              .limit(1)
          )[0] ?? null
        : null

      // Station 1.9b, review round 2: the register event is published only
      // when the branch of the register is known, so no event of a
      // branch-bound type is ever sent with an empty branch list (B17).
      if (completeProfile?.branchId) {
        logAndBroadcast(session.user.tenantId, 'pos-profile', 'updated', id, { branchIds: [completeProfile.branchId] })
      }

      return NextResponse.json(
        completeProfile
          ? { ...completeProfile, warehouse: profileWarehouse }
          : completeProfile
      )
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/pos-profiles/[id]', error)
    return NextResponse.json({ error: 'Failed to update POS profile' }, { status: 500 })
  }
}

// DELETE a POS profile
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const permError = requirePermission(session, 'manageSettings')
    if (permError) return permError

    const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data

    return await withTenant(session, async (db) => {
      // Check if profile exists (WSR-012: the tenant is filtered explicitly)
      const existing = await db.query.posProfiles.findFirst({
        where: and(
          eq(posProfiles.id, id),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (!existing) {
        return NextResponse.json({ error: 'POS profile not found' }, { status: 404 })
      }

      // Station 1.9, K6: a scoped person may delete only the registers of their
      // own branches.
      assertRowInScope(scopeOf(session), existing)

      // Station 0189: lock tenants FOR KEY SHARE before pos_profiles
      // (FOR UPDATE) and tenant_usage (slot 12), matching company deletion
      // (tenants FOR UPDATE -> child tables -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, session.user.tenantId))
        .for('key share')
        .limit(1)

      // Serialize with enrollment before checking both active and retired registrations.
      const registerTenant = session!.user.tenantId
      await db.select({ id: posProfiles.id }).from(posProfiles).where(and(
        eq(posProfiles.tenantId, registerTenant), eq(posProfiles.id, id),
      )).for('update')
      const [device] = await db.select({ id: posOfflineDevices.id }).from(posOfflineDevices).where(and(
        eq(posOfflineDevices.tenantId, registerTenant), eq(posOfflineDevices.posProfileId, id),
      )).limit(1)
      if (device) return NextResponse.json({ error: 'REGISTER_HISTORY_EXISTS' }, { status: 409 })

      // Check if this is the only profile
      const profileCount = await db.query.posProfiles.findMany({
        where: and(
          eq(posProfiles.status, 'active'),
          eq(posProfiles.tenantId, session.user.tenantId),
        ),
      })

      if (profileCount.length === 1 && profileCount[0].id === id) {
        return NextResponse.json({
          error: 'Cannot delete the only active POS profile. Create another profile first.',
        }, { status: 400 })
      }

      // Delete the profile (cascades will handle child records)
      // Station 0189: lock pos_profile_users ordered by id before
      // lockTenantUsageForGL (slot 12) so the cascade over assignments matches
      // DELETE /api/pos-profiles/[id]/users (pos_profile_users -> tenant_usage).
      await db
        .select({ id: posProfileUsers.id })
        .from(posProfileUsers)
        .where(and(
          eq(posProfileUsers.posProfileId, id),
          eq(posProfileUsers.tenantId, session.user.tenantId),
        ))
        .orderBy(posProfileUsers.id)
        .for('update')
      // Station 0189: lock pos_profile_item_groups ordered by id before
      // lockTenantUsageForGL (slot 12) so the cascade over item groups matches
      // DELETE /api/pos-profiles/[id]/item-groups (pos_profile_item_groups ->
      // tenant_usage).
      await db
        .select({ id: posProfileItemGroups.id })
        .from(posProfileItemGroups)
        .where(and(
          eq(posProfileItemGroups.posProfileId, id),
          eq(posProfileItemGroups.tenantId, session.user.tenantId),
        ))
        .orderBy(posProfileItemGroups.id)
        .for('update')
      // Station 0189: pos_profiles (FOR UPDATE above) -> pos_profile_users
      // (FOR UPDATE above) -> pos_profile_item_groups (FOR UPDATE above) ->
      // tenant_usage (slot 12) -> the cascade over the children of the register.
      await lockTenantUsageForGL(db, session.user.tenantId)
      await db.delete(posProfiles).where(and(
        eq(posProfiles.id, id),
        eq(posProfiles.tenantId, session.user.tenantId),
      ))

      logAndBroadcast(session.user.tenantId, 'pos-profile', 'deleted', id, { branchIds: [existing.branchId] })

      return NextResponse.json({ success: true })
    })
  } catch (error) {
    // Station 1.9: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    logError('api/pos-profiles/[id]', error)
    return NextResponse.json({ error: 'Failed to delete POS profile' }, { status: 500 })
  }
}
