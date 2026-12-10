import { NextRequest, NextResponse } from 'next/server'
import { withAuthTenantTransaction, TenantDb } from '@/lib/db'
import { workOrderServices, workOrders, workOrderParts, serviceTypes } from '@/lib/db/schema'
import { eq, and, sql } from 'drizzle-orm'
import { requirePermission } from '@/lib/auth/roles'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { MoneyRangeError, MoneyScaleError, addMoney, mulMoney, parseMoneyInput, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { calculateItemTaxForCurrency, aggregateTaxBreakdownForCurrency, type TaxBreakdownItem } from '@/lib/utils/tax-template'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { resolveTaxTemplatesForItems, getDefaultTaxTemplate, getEffectiveTaxTemplate } from '@/lib/utils/tax-template-resolver'
import { checkWorkOrderAnomalies } from '@/lib/ai/anomaly-detector'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody, validateParams } from '@/lib/validation/helpers'
import { addWorkOrderServiceSchema, updateWorkOrderServiceSchema } from '@/lib/validation/schemas/work-orders'
import { idParamSchema } from '@/lib/validation/schemas/common'
import { assertRowInScope, COMPANY_SCOPE, scopeOf, type BranchScope } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
// Helper function to recalculate work order totals with per-item tax templates
async function recalculateWorkOrderTotals(db: TenantDb, workOrderId: string, tenantId: string, scope: BranchScope) {
  // The currency of the tenant decides the number of decimals of every amount below.
  const currency = await getTenantCurrency(db, tenantId)

  // Get line-level data for per-item tax calculation
  const parts = await db.query.workOrderParts.findMany({
    where: eq(workOrderParts.workOrderId, workOrderId),
    columns: { itemId: true, total: true },
  })

  const [servicesResult] = await db
    .select({
      servicesTotal: sql<string>`COALESCE(SUM(CAST(amount AS DECIMAL)), 0)`,
    })
    .from(sql`work_order_services`)
    .where(sql`work_order_id = ${workOrderId} AND tenant_id = ${tenantId}`)

  // The subtotal is money: the lines are summed exactly at the currency's decimals.
  const servicesTotal = moneyText(servicesResult?.servicesTotal || '0', currency)
  const partsTotal = sumMoney(parts.map(p => moneyText(p.total, currency)), currency)
  const subtotal = addMoney(servicesTotal, partsTotal, currency)

  // Per-item tax calculation using tax templates
  const defaultTemplate = await getDefaultTaxTemplate(db, tenantId)
  const partItemIds = parts.map(p => p.itemId).filter(Boolean)
  const itemTemplateMap = partItemIds.length > 0
    ? await resolveTaxTemplatesForItems(db, partItemIds)
    : new Map()

  const allBreakdowns: TaxBreakdownItem[][] = []
  const taxAmounts: string[] = []

  // Tax on parts (per-item template)
  for (const part of parts) {
    const lineTotal = moneyText(part.total, currency)
    if (Number(lineTotal) <= 0) continue
    const template = getEffectiveTaxTemplate(itemTemplateMap, part.itemId, defaultTemplate)
    const taxResult = calculateItemTaxForCurrency(lineTotal, currency, template)
    taxAmounts.push(moneyText(taxResult.totalTax, currency))
    if (taxResult.breakdown.length > 0) allBreakdowns.push(taxResult.breakdown)
  }

  // Tax on services (default template only — services have no itemId)
  if (Number(servicesTotal) > 0) {
    const taxResult = calculateItemTaxForCurrency(servicesTotal, currency, defaultTemplate)
    taxAmounts.push(moneyText(taxResult.totalTax, currency))
    if (taxResult.breakdown.length > 0) allBreakdowns.push(taxResult.breakdown)
  }

  const totalTax = sumMoney(taxAmounts, currency)
  const taxBreakdown = allBreakdowns.length > 0 ? aggregateTaxBreakdownForCurrency(allBreakdowns, currency) : null

  // Determine total: inclusive tax is already in subtotal, only add exclusive
  const exclusiveTax = sumMoney(
    (taxBreakdown || []).filter(b => !b.includedInPrice).map(b => moneyText(b.amount, currency)),
    currency,
  )
  const total = addMoney(subtotal, exclusiveTax, currency)

  // Station 1.9, K6: the work order is a row of a branch, so the branch it
  // carries has to be inside the scope of the person before it is written.
  const [workOrder] = await db
    .select({ id: workOrders.id, branchId: workOrders.branchId })
    .from(workOrders)
    .where(and(
      eq(workOrders.id, workOrderId),
      eq(workOrders.tenantId, tenantId),
    ))
    .limit(1)

  assertRowInScope(scope, workOrder ?? null)

  await db.update(workOrders)
    .set({
      subtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
      taxAmount: toDbAmount(totalTax, currency, { integerDigits: 11 }),
      // The tax breakdown is stored as decimal text, so a reader gets the same amount
      // back whatever wrote it.
      taxBreakdown: toTaxBreakdownJson(taxBreakdown),
      total: toDbAmount(total, currency, { integerDigits: 11 }),
      updatedAt: new Date(),
    })
    .where(eq(workOrders.id, workOrderId))
}

// POST add service to work order
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

  const parsed = await validateBody(request, addWorkOrderServiceSchema)
  if (!parsed.success) return parsed.response
  const { serviceTypeId, description, hours: parsedHours, rate: parsedRate, technicianId } = parsed.data

  // Use transaction to ensure service addition + total recalculation are atomic
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return { error: quotaError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the rate is checked against it.
    const rateAmount = parseMoneyInput(toAmountText(parsedRate), currency)
    if (!rateAmount.ok) {
      return { error: NextResponse.json(
        { error: `Rate is not valid for ${currency}: ${rateAmount.reason}` },
        { status: 400 },
      ) }
    }

    // Lock work order with FOR UPDATE to prevent concurrent service additions from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    if (!workOrder) {
      return { error: NextResponse.json({ error: 'Work order not found' }, { status: 404 }) }
    }

    // Station 1.9, K6: the work order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before a service is
    // written.
    assertRowInScope(scopeOf(session), workOrder)

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // W-H5: Validate serviceTypeId belongs to tenant if provided
    if (serviceTypeId) {
      const serviceType = await db.query.serviceTypes.findFirst({
        where: eq(serviceTypes.id, serviceTypeId),
      })
      if (!serviceType) {
        return { error: NextResponse.json({ error: 'Invalid service type' }, { status: 400 }) }
      }
    }

    // The amount of the line is money: the hours times the rate, rounded once at the
    // currency's decimals.
    const amount = mulMoney(parsedHours, rateAmount.value, currency)

    // The money the line is stored in, or the reason the amount does not fit the column.
    let rateStored: string
    let amountStored: string
    try {
      rateStored = toDbAmount(rateAmount.value, currency, { integerDigits: 11 })
      amountStored = toDbAmount(amount, currency, { integerDigits: 11 })
    } catch (error) {
      if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
        return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
      }
      throw error
    }

    // AEW-7: Warn if rate is $0 (service will have no revenue)
    const zeroRateWarning = parsedRate === 0

    const [newService] = await db.insert(workOrderServices).values({
      tenantId: session.user.tenantId,
      workOrderId,
      serviceTypeId: serviceTypeId || null,
      description: description || null,
      hours: String(parsedHours),
      rate: rateStored,
      amount: amountStored,
      technicianId: technicianId || null,
    }).returning()

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt to prevent client conflicts
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // Broadcast work order update
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })

    // AI: Work order anomaly detection (fire-and-forget)
    // Get all services to compute labor total
    const allServices = await db.query.workOrderServices.findMany({
      where: eq(workOrderServices.workOrderId, workOrderId),
    })
    const laborTotal = allServices.reduce((sum, s) => sum + parseFloat(s.amount || '0'), 0)
    checkWorkOrderAnomalies(COMPANY_SCOPE, session.user.tenantId, {
      id: workOrderId,
      workOrderNo: workOrder.orderNo || workOrderId,
      laborTotal,
      partsTotal: 0, // Services route doesn't have parts info; parts route handles its own checks
      services: allServices.map(s => ({
        serviceName: s.description || 'Service',
        laborCharge: parseFloat(s.amount || '0'),
      })),
    })

    return {
      data: {
        ...newService,
        workOrderUpdatedAt: updatedWorkOrder?.updatedAt,
        zeroRateWarning, // AEW-7: Client can show warning if true
      }
    }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// PUT update service in work order
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data

  const parsed = await validateBody(request, updateWorkOrderServiceSchema)
  if (!parsed.success) return parsed.response
  const { serviceId, hours: parsedHours, rate: parsedRate, technicianId, expectedUpdatedAt } = parsed.data

  // Use transaction to ensure service update + total recalculation are atomic
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // The currency of the tenant decides the number of decimals of every amount below.
    const currency = await getTenantCurrency(db, session.user.tenantId)

    // The currency is known now, so the rate is checked against it.
    const rateAmount = parseMoneyInput(toAmountText(parsedRate), currency)
    if (!rateAmount.ok) {
      return { error: NextResponse.json(
        { error: `Rate is not valid for ${currency}: ${rateAmount.reason}` },
        { status: 400 },
      ) }
    }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    if (!workOrder) {
      return { error: NextResponse.json({ error: 'Work order not found' }, { status: 404 }) }
    }

    // Station 1.9, K6: the work order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before a service is
    // written.
    assertRowInScope(scopeOf(session), workOrder)

    // Optimistic locking (checked after lock)
    if (expectedUpdatedAt) {
      const clientUpdatedAt = new Date(expectedUpdatedAt).getTime()
      const serverUpdatedAt = workOrder.updatedAt ? new Date(workOrder.updatedAt).getTime() : 0
      if (serverUpdatedAt > clientUpdatedAt) {
        return { error: NextResponse.json({
          error: 'This work order was modified by another user. Please refresh and try again.',
          code: 'CONFLICT'
        }, { status: 409 }) }
      }
    }

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    // The amount of the line is money: the hours times the rate, rounded once at the
    // currency's decimals.
    const amount = mulMoney(parsedHours, rateAmount.value, currency)

    // The money the line is stored in, or the reason the amount does not fit the column.
    let rateStored: string
    let amountStored: string
    try {
      rateStored = toDbAmount(rateAmount.value, currency, { integerDigits: 11 })
      amountStored = toDbAmount(amount, currency, { integerDigits: 11 })
    } catch (error) {
      if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
        return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
      }
      throw error
    }

    const [updated] = await db.update(workOrderServices)
      .set({
        hours: String(parsedHours),
        rate: rateStored,
        amount: amountStored,
        // W21: Update technician if provided (can be null to unassign)
        ...(technicianId !== undefined && { technicianId: technicianId || null }),
      })
      .where(and(
        eq(workOrderServices.id, serviceId),
        eq(workOrderServices.workOrderId, workOrderId),
      ))
      .returning()

    if (!updated) {
      return { error: NextResponse.json({ error: 'Service not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt to prevent client conflicts
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // Broadcast work order update
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })

    return { data: { ...updated, workOrderUpdatedAt: updatedWorkOrder?.updatedAt } }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}

// DELETE remove service from work order
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const paramsParsed = validateParams(await params, idParamSchema)
    if (!paramsParsed.success) return paramsParsed.response
    const { id: workOrderId } = paramsParsed.data
  const { searchParams } = new URL(request.url)
  const serviceId = searchParams.get('serviceId')

  if (!serviceId) {
    return NextResponse.json({ error: 'Service ID is required' }, { status: 400 })
  }

  // Use transaction to ensure service deletion + total recalculation are atomic
  const result = await withAuthTenantTransaction(async (session, db) => {
    // W8: Check permission
    const permError = requirePermission(session, 'manageWorkOrders')
    if (permError) return { error: permError }

    // Lock work order with FOR UPDATE to prevent concurrent modifications from producing incorrect totals
    const [workOrder] = await db
      .select()
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))
      .for('update')

    if (!workOrder) {
      return { error: NextResponse.json({ error: 'Work order not found' }, { status: 404 }) }
    }

    // Station 1.9, K6: the work order is a row of a branch, so the branch it
    // carries has to be inside the scope of the person before a service is
    // written.
    assertRowInScope(scopeOf(session), workOrder)

    // Check if work order can be modified (checked after lock)
    if (['invoiced', 'cancelled'].includes(workOrder.status)) {
      return { error: NextResponse.json({ error: 'Cannot modify invoiced or cancelled work orders' }, { status: 400 }) }
    }

    const [deleted] = await db.delete(workOrderServices)
      .where(and(
        eq(workOrderServices.id, serviceId),
        eq(workOrderServices.workOrderId, workOrderId),
      ))
      .returning()

    if (!deleted) {
      return { error: NextResponse.json({ error: 'Service not found' }, { status: 404 }) }
    }

    // Recalculate work order totals (inside transaction with work order locked)
    await recalculateWorkOrderTotals(db, workOrderId, session.user.tenantId, scopeOf(session))

    // Get the updated work order's updatedAt to prevent client conflicts
    const [updatedWorkOrder] = await db
      .select({ updatedAt: workOrders.updatedAt })
      .from(workOrders)
      .where(eq(workOrders.id, workOrderId))

    // Broadcast work order update
    logAndBroadcast(session.user.tenantId, 'work-order', 'updated', workOrderId, { userId: session.user.id, branchIds: [workOrder.branchId] })

    return { data: { success: true, workOrderUpdatedAt: updatedWorkOrder?.updatedAt } }
  }).catch((error) => {
    // Station 1.9: a branch outside the scope of the person is a 403, not a
    // server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return { error: refusal }

    // A money value that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return { error: NextResponse.json({ error: error.message }, { status: 400 }) }
    }
    throw error
  })

  if (!result) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if ('error' in result) {
    return result.error
  }
  return NextResponse.json(result.data)
}
