import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { modesOfPayment, chartOfAccounts, tenants } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { updateModeOfPaymentSchema } from '@/lib/validation/schemas/accounting'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { normalizeMethodKey } from '@/lib/accounting/knet-method'
import { knetBankAccountRefusal } from '@/lib/accounting/modes-of-payment'
import { refusalSetting } from '@/lib/accounting/knet-bank-account-setting'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const [mode] = await db.select({
      id: modesOfPayment.id,
      tenantId: modesOfPayment.tenantId,
      name: modesOfPayment.name,
      type: modesOfPayment.type,
      methodKey: modesOfPayment.methodKey,
      defaultAccountId: modesOfPayment.defaultAccountId,
      isEnabled: modesOfPayment.isEnabled,
      sortOrder: modesOfPayment.sortOrder,
      createdAt: modesOfPayment.createdAt,
      updatedAt: modesOfPayment.updatedAt,
      accountName: chartOfAccounts.name,
      accountNumber: chartOfAccounts.accountNumber,
    })
      .from(modesOfPayment)
      .leftJoin(chartOfAccounts, eq(modesOfPayment.defaultAccountId, chartOfAccounts.id))
      .where(eq(modesOfPayment.id, id))

    if (!mode) {
      return NextResponse.json({ error: 'Mode of payment not found' }, { status: 404 })
    }
    return NextResponse.json(mode)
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

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    const parsed = await validateBody(request, updateModeOfPaymentSchema)
    if (!parsed.success) return parsed.response
    const { name, type, methodKey, defaultAccountId, isEnabled, sortOrder } = parsed.data

    // The row of the company, read before the write: the refusal of a mode of
    // payment of KNET is about the row the write produces (the method and the
    // account it ends with).
    //
    // The row is read FOR UPDATE, inside the transaction of the request
    // (R36, fix round 4, P6): two requests that change the mode of payment of
    // KNET wait for each other, and the refusal of the mapping is decided on
    // the LOCKED row. Two requests that map KNET to an account that is not a
    // bank account can therefore never be saved together: the second one
    // reads the row the first one wrote.
    const [existing] = await db
      .select({
        id: modesOfPayment.id,
        methodKey: modesOfPayment.methodKey,
        defaultAccountId: modesOfPayment.defaultAccountId,
      })
      .from(modesOfPayment)
      .where(and(
        eq(modesOfPayment.id, id),
        eq(modesOfPayment.tenantId, session.user.tenantId),
      ))
      .limit(1)
      .for('update')

    if (!existing) {
      return NextResponse.json({ error: 'Mode of payment not found' }, { status: 404 })
    }

    // Station R36: the money of a KNET amount is money of the bank. A mode of
    // payment of KNET that points at another kind of account is refused with
    // the code of the refusal (GL_ACCOUNT_INVALID, 400).
    const knetRefusal = await knetBankAccountRefusal(
      db,
      session.user.tenantId,
      methodKey !== undefined ? methodKey : existing.methodKey,
      defaultAccountId !== undefined ? defaultAccountId : existing.defaultAccountId,
    )
    if (knetRefusal) {
      // The refusal names the setting the owner has to fix beside the code
      // (fix round 2, P2-1).
      const setting = refusalSetting(knetRefusal)
      return NextResponse.json(
        { error: knetRefusal.message, code: knetRefusal.code, ...(setting ? { setting } : {}) },
        { status: 400 },
      )
    }

    const updateData: Record<string, unknown> = { updatedAt: new Date() }
    if (name !== undefined) updateData.name = name
    if (type !== undefined) updateData.type = type
    if (methodKey !== undefined) updateData.methodKey = normalizeMethodKey(methodKey)
    if (defaultAccountId !== undefined) updateData.defaultAccountId = defaultAccountId
    if (isEnabled !== undefined) updateData.isEnabled = isEnabled
    if (sortOrder !== undefined) updateData.sortOrder = sortOrder

    const [updated] = await db
      .update(modesOfPayment)
      .set(updateData)
      .where(and(
        eq(modesOfPayment.id, id),
        eq(modesOfPayment.tenantId, session.user.tenantId),
      ))
      .returning()
    if (!updated) {
      return NextResponse.json({ error: 'Mode of payment not found' }, { status: 404 })
    }

    logAndBroadcast(session.user.tenantId, 'mode-of-payment', 'updated', id)
    return NextResponse.json(updated)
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

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id } = paramsParsed.data
  const result = await withAuthTenant(async (session, db) => {
    // Station 1.9b: a screen with no branch dimension is a company screen:
    // a scoped person is refused before any read (B7, OD-3).
    requireCompanyScreen(scopeOf(session))

    const denied = requirePermission(session, 'manageAccounting')
    if (denied) return denied

    // Station 0189: lock tenants FOR KEY SHARE before tenant_usage (slot 12),
    // matching company deletion (tenants FOR UPDATE -> child tables -> tenant_usage).
    await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, session.user.tenantId))
      .for('key share')
      .limit(1)

    // Station 0189: lock tenant_usage (slot 12) before deleting
    // modes_of_payment (whose AFTER DELETE trigger updates tenant_usage).
    await lockTenantUsageForGL(db, session.user.tenantId)

    const [deleted] = await db.delete(modesOfPayment).where(eq(modesOfPayment.id, id)).returning()
    if (!deleted) {
      return NextResponse.json({ error: 'Mode of payment not found' }, { status: 404 })
    }

    logAndBroadcast(session.user.tenantId, 'mode-of-payment', 'deleted', id)
    return NextResponse.json({ success: true })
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
