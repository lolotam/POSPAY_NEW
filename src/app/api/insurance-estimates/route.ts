import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany, resolveUserIdRequired } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { insuranceEstimates, insuranceEstimateItems, customers, vehicles, insuranceCompanies, insuranceAssessors, warehouses } from '@/lib/db/schema'
import { eq, desc, sql, and, or, ilike, inArray } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { requirePermission } from '@/lib/auth/roles'
import { generateActivityDescription } from '@/lib/utils/activity-log'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { recalculateDocumentTax, type LineItemInput } from '@/lib/utils/tax-recalculate'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { insuranceEstimatesListSchema, createInsuranceEstimateSchema } from '@/lib/validation/schemas/insurance'
import { MoneyRangeError, MoneyScaleError, mulMoney, parseMoneyInput, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { toTaxBreakdownJson } from '@/lib/utils/tax-template'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import {
  assertReferencesAvailable,
  referenceErrorResponse,
  type TenantReference,
} from '@/lib/validation/tenant-references'

// GET all insurance estimates for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, insuranceEstimatesListSchema)
    if (!parsed.success) return parsed.response
    const { status, insuranceCompanyId, workOrderId, customerId, search, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where conditions (tenantId filter handled by RLS)
      const conditions = []

      // Station 1.9b: an estimate belongs to the branch of its stock location.
      // A scoped person sees only the estimates of the stock locations of
      // their own branches. The helper holds the rule (an estimate without a
      // stock location belongs to no branch), so it is never written by hand
      // here. The count and the rows carry the same filter.
      const scoped = warehouseBranchFilter(scopeOf(session), warehouses.branchId)
      if (scoped) {
        conditions.push(inArray(
          insuranceEstimates.id,
          db.select({ id: insuranceEstimates.id })
            .from(insuranceEstimates)
            .leftJoin(warehouses, eq(insuranceEstimates.warehouseId, warehouses.id))
            .where(scoped)
        ))
      }

      if (customerId) {
        conditions.push(eq(insuranceEstimates.customerId, customerId))
      }
      if (workOrderId) {
        conditions.push(eq(insuranceEstimates.workOrderId, workOrderId))
      }
      if (status) {
        conditions.push(eq(insuranceEstimates.status, status as 'draft' | 'submitted' | 'under_review' | 'approved' | 'partially_approved' | 'rejected' | 'cancelled' | 'work_order_created'))
      }
      if (insuranceCompanyId) {
        conditions.push(eq(insuranceEstimates.insuranceCompanyId, insuranceCompanyId))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(insuranceEstimates.estimateNo, `%${escaped}%`),
            ilike(insuranceEstimates.claimNumber, `%${escaped}%`),
            ilike(insuranceEstimates.policyNumber, `%${escaped}%`)
          )!
        )
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const [{ count: totalCount }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(insuranceEstimates)
        .where(whereClause)

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100) // Max 100 per page
      const offset = all ? undefined : (page - 1) * pageSize

      const result = await db.query.insuranceEstimates.findMany({
        where: whereClause,
        with: {
          customer: true,
          vehicle: true,
          insuranceCompany: true,
          assessor: true,
          createdByUser: { columns: { id: true, fullName: true, email: true, role: true } },
          items: {
            with: {
              serviceType: true,
              item: true,
            },
            orderBy: (items, { asc }) => [asc(items.sortOrder)],
          },
        },
        orderBy: [desc(insuranceEstimates.createdAt)],
        limit,
        offset,
      })

      // Return paginated response (or just array for backward compatibility with all=true)
      if (all) {
        return NextResponse.json(result)
      }

      return NextResponse.json({
        data: result,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal
    logError('api/insurance-estimates', error)
    return NextResponse.json({ error: 'Failed to fetch insurance estimates' }, { status: 500 })
  }
}

// Helper function to build line items for tax template calculation
function buildLineItems(items: Array<{ itemType: string; hours?: number; rate?: number; quantity?: number; unitPrice?: number; itemId?: string | null }>, currency: string): LineItemInput[] {
  return items.map(item => {
    // The line total is money: the hours or the quantity times the price, rounded once
    // at the currency's decimals.
    const lineTotal = item.itemType === 'service'
      ? mulMoney(item.hours || 0, item.rate || 0, currency)
      : mulMoney(item.quantity || 0, item.unitPrice || 0, currency)
    return { itemId: item.itemId || null, lineTotal }
  })
}

// POST create new insurance estimate
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check permission
    const permError = requirePermission(session, 'manageInsuranceEstimates')
    if (permError) return permError

    const quotaError = await requireQuota(session.user.tenantId, 'standard')
    if (quotaError) return quotaError

    // Resolve valid user ID (session.user.id may be accountId for stale JWTs)
    const userId = await resolveUserIdRequired(session)

    const parsed = await validateBody(request, createInsuranceEstimateSchema)
    if (!parsed.success) return parsed.response
    const {
      estimateType,
      customerId,
      vehicleId,
      warehouseId,
      insuranceCompanyId,
      policyNumber,
      claimNumber,
      assessorId,
      assessorName,
      assessorPhone,
      assessorEmail,
      incidentDate,
      incidentDescription,
      odometerIn,
      items,
      confirmCustomerMismatch
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Spec 007 (WSR-012): every client-supplied relationship of this
      // operation is checked against the authenticated tenant and the
      // effective scope before the tax calculation, before the mismatch
      // disclosure and before the first insert. A refusal throws through the
      // transaction boundary, so nothing of the operation is written.
      const supplied: TenantReference[] = []
      if (customerId) supplied.push({ kind: 'customer', id: customerId })
      if (vehicleId) supplied.push({ kind: 'vehicle', id: vehicleId })
      if (warehouseId) supplied.push({ kind: 'warehouse', id: warehouseId })
      if (insuranceCompanyId) supplied.push({ kind: 'insuranceCompany', id: insuranceCompanyId })
      if (assessorId) {
        // An assessor may only be stored next to the insurance company it
        // belongs to, so both are checked as one relationship when the request
        // supplies both.
        supplied.push(
          insuranceCompanyId
            ? { kind: 'insuranceAssessorOfCompany', id: assessorId, insuranceCompanyId }
            : { kind: 'insuranceAssessor', id: assessorId }
        )
      }
      for (const item of items) {
        if (item.serviceTypeId) supplied.push({ kind: 'serviceType', id: item.serviceTypeId })
        if (item.itemId) supplied.push({ kind: 'item', id: item.itemId })
      }
      await assertReferencesAvailable(db, session, supplied)

      // The currency of the tenant decides the number of decimals of every amount below.
      const currency = await getTenantCurrency(db, session.user.tenantId)

      // The currency is known now, so the prices of the lines are checked against it:
      // a third decimal is refused for a two-decimal currency.
      for (const item of items) {
        const money = item.itemType === 'service'
          ? { label: 'Rate', value: item.rate }
          : { label: 'Unit price', value: item.unitPrice }
        if (money.value === undefined) continue
        const parsed = parseMoneyInput(toAmountText(money.value), currency)
        if (!parsed.ok) {
          return NextResponse.json(
            { error: `${money.label} is not valid for ${currency}: ${parsed.reason}` },
            { status: 400 },
          )
        }
      }

      // Calculate totals using tax template system
      const lineItems = buildLineItems(items, currency)
      const taxResult = await recalculateDocumentTax(db, session.user.tenantId, lineItems, { type: 'sales' })
      const { subtotal, totalTax: taxAmount, total, taxBreakdown } = taxResult

      // Validate foreign keys belong to tenant (RLS scopes the queries)
      if (customerId) {
        const customer = await db.query.customers.findFirst({
          where: eq(customers.id, customerId),
        })
        if (!customer) {
          return NextResponse.json({ error: 'Invalid customer' }, { status: 400 })
        }
      }

      if (vehicleId) {
        const vehicle = await db.query.vehicles.findFirst({
          where: eq(vehicles.id, vehicleId),
        })
        if (!vehicle) {
          return NextResponse.json({ error: 'Invalid vehicle' }, { status: 400 })
        }

        // Check if vehicle belongs to the specified customer
        if (customerId && vehicle.customerId && vehicle.customerId !== customerId && !confirmCustomerMismatch) {
          // Spec 007: the stored owner of the vehicle is a relationship this
          // operation consumes, and the mismatch answer names it. It is
          // therefore checked before it is used, so the answer can never
          // disclose a record of another tenant or of another branch.
          await assertReferencesAvailable(db, session, [{ kind: 'customer', id: vehicle.customerId }])

          // Get vehicle owner's name for the warning
          const vehicleOwner = await db.query.customers.findFirst({
            where: eq(customers.id, vehicle.customerId),
          })
          return NextResponse.json({
            error: 'CUSTOMER_VEHICLE_MISMATCH',
            message: `This vehicle belongs to "${vehicleOwner?.name || 'another customer'}". Do you want to proceed?`,
            vehicleOwnerName: vehicleOwner?.name || 'another customer',
            vehicleOwnerId: vehicle.customerId,
          }, { status: 409 })
        }
      }

      if (insuranceCompanyId) {
        const company = await db.query.insuranceCompanies.findFirst({
          where: eq(insuranceCompanies.id, insuranceCompanyId),
        })
        if (!company) {
          return NextResponse.json({ error: 'Invalid insurance company' }, { status: 400 })
        }
      }

      if (assessorId) {
        const assessor = await db.query.insuranceAssessors.findFirst({
          where: eq(insuranceAssessors.id, assessorId),
        })
        if (!assessor) {
          return NextResponse.json({ error: 'Invalid assessor' }, { status: 400 })
        }
      }

      // E8: Pre-check for duplicate claim number (fast UX feedback) - RLS scopes
      if (estimateType === 'insurance' && claimNumber) {
        const existingClaim = await db.query.insuranceEstimates.findFirst({
          where: and(
            eq(insuranceEstimates.claimNumber, claimNumber),
            eq(insuranceEstimates.estimateType, 'insurance')
          ),
        })
        if (existingClaim) {
          return NextResponse.json({
            error: `An estimate with claim number "${claimNumber}" already exists (${existingClaim.estimateNo})`
          }, { status: 400 })
        }
      }

      // Station 1.9b: the estimate lands in the stock location of the
      // request, so that location has to be inside the scope of the person
      // BEFORE anything is written. An estimate without a stock location
      // belongs to no branch, so only a company-wide person may create one.
      const estimateWarehouseId = warehouseId || null
      const [estimateWarehouse] = estimateWarehouseId
        ? await db.select({ branchId: warehouses.branchId })
            .from(warehouses)
            .where(and(eq(warehouses.id, estimateWarehouseId), eq(warehouses.tenantId, session.user.tenantId)))
            .limit(1)
        : []
      requireBranchAccess(scopeOf(session), estimateWarehouse?.branchId ?? null)

      // Create estimate in transaction with atomic number generation and race condition prevention
      const result = await db.transaction(async (tx) => {
        // Re-verify claim number uniqueness inside transaction to prevent race conditions (RLS scopes)
        if (estimateType === 'insurance' && claimNumber) {
          const existingClaimInTx = await tx.query.insuranceEstimates.findFirst({
            where: and(
              eq(insuranceEstimates.claimNumber, claimNumber),
              eq(insuranceEstimates.estimateType, 'insurance')
            ),
          })
          if (existingClaimInTx) {
            throw new Error(`DUPLICATE_CLAIM:${existingClaimInTx.estimateNo}`)
          }
        }

        // Advisory lock prevents duplicate estimate numbers under concurrent load
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('insurance_estimate_' || ${session.user.tenantId}))`)

        // Generate estimate number atomically inside transaction (RLS scopes)
        const [maxResult] = await tx
          .select({ maxNo: sql<string>`MAX(${insuranceEstimates.estimateNo})` })
          .from(insuranceEstimates)

      const lastEstimateNo = maxResult?.maxNo
      const nextNumber = lastEstimateNo ? parseInt(lastEstimateNo.replace(/\D/g, '')) + 1 : 1
      const estimateNo = `EST-${String(nextNumber).padStart(6, '0')}`

      const [newEstimate] = await tx.insert(insuranceEstimates).values({
        tenantId: session.user.tenantId,
        estimateNo,
        estimateType: estimateType as 'insurance' | 'direct',
        customerId: customerId || null,
        vehicleId: vehicleId || null,
        warehouseId: estimateWarehouseId,
        insuranceCompanyId: insuranceCompanyId || null,
        policyNumber: policyNumber || null,
        claimNumber: claimNumber || null,
        assessorId: assessorId || null,
        assessorName: assessorName || null,
        assessorPhone: assessorPhone || null,
        assessorEmail: assessorEmail || null,
        incidentDate: incidentDate || null,
        incidentDescription: incidentDescription || null,
        odometerIn: odometerIn || null,
        status: 'draft',
        revisionNumber: 1,
        originalSubtotal: toDbAmount(subtotal, currency, { integerDigits: 11 }),
        originalTaxAmount: toDbAmount(taxAmount, currency, { integerDigits: 11 }),
        originalTotal: toDbAmount(total, currency, { integerDigits: 11 }),
        // The tax breakdown is stored as decimal text, so a reader gets the same amount
        // back whatever wrote it.
        taxBreakdown: toTaxBreakdownJson(taxBreakdown),
        approvedSubtotal: toDbAmount('0', currency, { integerDigits: 11 }),
        approvedTaxAmount: toDbAmount('0', currency, { integerDigits: 11 }),
        approvedTotal: toDbAmount('0', currency, { integerDigits: 11 }),
        createdBy: userId,
      }).returning()

      // Insert items if provided
      if (items.length > 0) {
        await tx.insert(insuranceEstimateItems).values(
          items.map((item, index: number) => {
            // The amount of the line is money: the hours or the quantity times the
            // price, rounded once at the currency's decimals.
            const amount = item.itemType === 'service'
              ? mulMoney(item.hours || 0, item.rate || 0, currency)
              : mulMoney(item.quantity || 0, item.unitPrice || 0, currency)

            return {
              tenantId: session.user.tenantId,
              estimateId: newEstimate.id,
              itemType: item.itemType,
              serviceTypeId: item.serviceTypeId || null,
              description: item.description || null,
              hours: item.hours ? String(item.hours) : null,
              rate: item.rate ? toDbAmount(item.rate, currency, { integerDigits: 11 }) : null,
              itemId: item.itemId || null,
              partName: item.partName || null,
              quantity: item.quantity ? String(item.quantity) : null,
              unitPrice: item.unitPrice ? toDbAmount(item.unitPrice, currency, { integerDigits: 11 }) : null,
              originalAmount: toDbAmount(amount, currency, { integerDigits: 11 }),
              status: 'pending' as const,
              sortOrder: index,
            }
          })
        )
      }

        return newEstimate
      })

      // Broadcast the change to connected clients
      logAndBroadcast(session.user.tenantId, 'estimate', 'created', result.id, {
        userId,
        entityName: result.estimateNo,
        description: generateActivityDescription('create', 'insurance estimate', result.estimateNo),
      })

      return NextResponse.json(result)
    })
  } catch (error) {
    // Spec 007: an unavailable supplied reference is the generic 400 of the
    // reference contract, mapped before every other handler so it can never be
    // answered as a hierarchy conflict, as a money error or as a server fault.
    const referenceRefusal = referenceErrorResponse(request, error)
    if (referenceRefusal) return referenceRefusal

    // Station 1.9b: a refusal of the branch scope is a 403 with a stable
    // reason, never a 500.
    const scopeRefusal = hierarchyErrorResponse(error)
    if (scopeRefusal) return scopeRefusal

    const message = error instanceof Error ? error.message : String(error)
    if (message === 'USER_NOT_FOUND') {
      return NextResponse.json({ error: 'User not found for this tenant. Please log out and log in again.' }, { status: 400 })
    }
    // An amount that does not fit the money column is a bad request, not a server fault.
    if (error instanceof MoneyScaleError || error instanceof MoneyRangeError) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    logError('api/insurance-estimates', error)
    console.error('POST /api/insurance-estimates error:', error)

    // Handle duplicate claim number race condition (business logic error, safe to expose)
    if (message.startsWith('DUPLICATE_CLAIM:')) {
      const existingEstimateNo = message.replace('DUPLICATE_CLAIM:', '')
      return NextResponse.json({
        error: `An estimate with this claim number already exists (${existingEstimateNo})`
      }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to create insurance estimate' }, { status: 500 })
  }
}
