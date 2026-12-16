import { addMoney, subMoney } from '@/lib/money'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { guardReservedInvoice } from '@/lib/customers/credit-limit'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { vehicleSaleDetails, vehicleInventory, vehicleMakes, vehicleModels, sales, customers, financingOptions, warehouses } from '@/lib/db/schema'
import { eq, and, desc, sql, or, ilike, inArray } from 'drizzle-orm'
import { escapeLikePattern } from '@/lib/utils/sql'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { nextCounterNumber } from '@/lib/db/document-number'
import { invoiceMarksFor } from '@/lib/commissions/ownership'
import { validateSearchParams, validateBody } from '@/lib/validation/helpers'
import { vehicleSalesListSchema, createVehicleSaleSchema } from '@/lib/validation/schemas/vehicles'
import { branchIdOf, resolveBranch } from '@/lib/branches/operations'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { branchFilter, requireBranchAccess, scopeOf, warehouseBranchFilter } from '@/lib/branches/scope'
import type { TenantDb } from '@/lib/db/tenant-context'
import { salesInsert } from '@/lib/branches/inserts'
import { vehicleNameFields, vehicleListLabel } from '@/lib/dealership/vehicle-names'

// GET all vehicle sale details for the tenant (with pagination)
export async function GET(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsed = validateSearchParams(request, vehicleSalesListSchema)
    if (!parsed.success) return parsed.response
    const { search, customerId, vehicleInventoryId, page, pageSize, all } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      // Build where clause (the tenant is filtered explicitly, WSR-012)
      const conditions = []
      conditions.push(eq(vehicleSaleDetails.tenantId, session.user.tenantId))

      // Station 1.9b: the vehicle sale detail is a child of the sale, and the
      // sale carries the branch. The list joins the sale and filters on its
      // branch, so a scoped person sees the vehicle sales of their own
      // branches only. The count carries the same filter (B10).
      const scope = scopeOf(session)
      const scoped = branchFilter(scope, sales.branchId)
      if (scoped) conditions.push(scoped)

      // Station 1.9b, Codex final review P0 #6: the inventory row joined here
      // carries the data of TODAY, and a vehicle may have moved to a stock
      // location of another branch since the sale. The join is filtered by
      // the branch of the stock location of the vehicle, so an out-of-scope
      // vehicle answers null fields and its current VIN and stock number can
      // neither be read nor searched (the search and the count use the same
      // join).
      const inventoryScope = warehouseBranchFilter(scope, warehouses.branchId)
      const inventoryJoin = inventoryScope
        ? and(
            eq(vehicleSaleDetails.vehicleInventoryId, vehicleInventory.id),
            inArray(
              vehicleInventory.warehouseId,
              db.select({ id: warehouses.id }).from(warehouses).where(inventoryScope)
            )
          )
        : eq(vehicleSaleDetails.vehicleInventoryId, vehicleInventory.id)

      if (vehicleInventoryId) {
        conditions.push(eq(vehicleSaleDetails.vehicleInventoryId, vehicleInventoryId))
      }
      if (customerId) {
        conditions.push(eq(sales.customerId, customerId))
      }
      if (search) {
        const escaped = escapeLikePattern(search)
        conditions.push(
          or(
            ilike(vehicleMakes.name, `%${escaped}%`),
            ilike(vehicleModels.name, `%${escaped}%`),
            ilike(vehicleInventory.vin, `%${escaped}%`),
            ilike(vehicleInventory.stockNo, `%${escaped}%`),
            ilike(sales.invoiceNo, `%${escaped}%`)
          )
        )
      }
      const whereClause = conditions.length > 0 ? and(...conditions) : undefined

      // Get total count for pagination
      const countResult = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(vehicleSaleDetails)
        .leftJoin(vehicleInventory, inventoryJoin)
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(sales, eq(vehicleSaleDetails.saleId, sales.id))
        .where(whereClause)

      const totalCount = countResult[0]?.count ?? 0

      // Calculate pagination
      const limit = all ? 1000 : Math.min(pageSize, 100)
      const offset = all ? undefined : (page - 1) * pageSize

      // Get vehicle sale details with joins
      const result = await db
        .select({
          vehicleSale: vehicleSaleDetails,
          vehicleMakeName: vehicleMakes.name,
          vehicleModelName: vehicleModels.name,
          vehicleYear: vehicleInventory.year,
          vehicleVin: vehicleInventory.vin,
          vehicleStockNo: vehicleInventory.stockNo,
          saleInvoiceNo: sales.invoiceNo,
          saleTotal: sales.total,
          saleStatus: sales.status,
          saleDate: sales.createdAt,
          customerName: customers.name,
          customerPhone: customers.phone,
          financingLenderName: financingOptions.lenderName,
        })
        .from(vehicleSaleDetails)
        .leftJoin(vehicleInventory, inventoryJoin)
        .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
        .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
        .leftJoin(sales, eq(vehicleSaleDetails.saleId, sales.id))
        .leftJoin(customers, eq(sales.customerId, customers.id))
        .leftJoin(financingOptions, eq(vehicleSaleDetails.financingOptionId, financingOptions.id))
        .where(whereClause)
        .orderBy(desc(vehicleSaleDetails.createdAt))
        .limit(limit)
        .offset(offset ?? 0)

      const data = result.map(r => ({
        ...r.vehicleSale,
        // The names of the make and the model are joined columns, so every row
        // carries them twice: under makeName/modelName and under make/model.
        ...vehicleNameFields({
          makeName: r.vehicleMakeName,
          modelName: r.vehicleModelName,
        }),
        vehicleMake: r.vehicleMakeName,
        vehicleModel: r.vehicleModelName,
        vehicleYear: r.vehicleYear,
        vehicleVin: r.vehicleVin,
        vehicleStockNo: r.vehicleStockNo,
        vehicleName: vehicleListLabel({
          make: r.vehicleMakeName,
          model: r.vehicleModelName,
          year: r.vehicleYear,
          stockNo: r.vehicleStockNo,
        }),
        saleInvoiceNo: r.saleInvoiceNo,
        saleTotal: r.saleTotal,
        saleStatus: r.saleStatus,
        saleDate: r.saleDate,
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        financingName: r.financingLenderName,
      }))

      // Return paginated response
      if (all) {
        return NextResponse.json(data)
      }

      return NextResponse.json({
        data,
        pagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.ceil(totalCount / pageSize),
        }
      })
    })
  } catch (error) {
    // Station 1.9b, B14: a refusal of the branch scope is mapped before
    // anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    logError('api/vehicle-sales', error)
    return NextResponse.json({ error: 'Failed to fetch vehicle sales' }, { status: 500 })
  }
}

// POST create new vehicle sale (creates sale record + vehicle sale details)
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'createSales')
    if (permError) return permError
    const quotaError = await requireQuota(session.user.tenantId, 'essential')
    if (quotaError) return quotaError

    const parsed = await validateBody(request, createVehicleSaleSchema)
    if (!parsed.success) return parsed.response
    const {
      vehicleInventoryId, customerId,
      askingPrice, tradeInAllowance, downPayment,
      financingOptionId, financeAmount, monthlyPayment, loanTermMonths, interestRate,
      salespersonId, commissionAmount,
      warrantyType, warrantyMonths, warrantyMileage, warrantyPrice,
      taxAmount,
      notes, deliveryDate, deliveryNotes,
    } = parsed.data

    // Execute with RLS tenant context
    return await withTenant(session, async (db) => {
      const result = await db.transaction(async (tx) => {
        // Validate vehicle exists and is available for sale
        const vehicleResult = await tx
          .select({
            vehicle: vehicleInventory,
            makeName: vehicleMakes.name,
            modelName: vehicleModels.name,
          })
          .from(vehicleInventory)
          .leftJoin(vehicleMakes, eq(vehicleInventory.makeId, vehicleMakes.id))
          .leftJoin(vehicleModels, eq(vehicleInventory.modelId, vehicleModels.id))
          .where(and(
            eq(vehicleInventory.id, vehicleInventoryId),
            eq(vehicleInventory.tenantId, session.user.tenantId),
          ))
          // Lock only the vehicle: app_user cannot UPDATE vehicle_makes or
          // vehicle_models (0138), and FOR UPDATE cannot reach the nullable
          // side of an outer join.
          .for('update', { of: vehicleInventory })

        if (!vehicleResult.length) {
          throw new Error('VEHICLE_NOT_FOUND')
        }

        const vehicle = vehicleResult[0].vehicle
        const makeName = vehicleResult[0].makeName
        const modelName = vehicleResult[0].modelName

        if (vehicle.status === 'sold') {
          throw new Error('VEHICLE_ALREADY_SOLD')
        }

        // Validate customer if provided
        //
        // Lock order (station 1.10, F4/F6/F7): document -> customer ->
        // nextCounterNumber -> the insert of the sale -> the usage row. The row
        // of the customer is locked before the counter, so this sale and a
        // concurrent POS sale of the same customer cannot deadlock.
        // NO KEY UPDATE serializes debt writers while allowing ownership FK checks.
        let lockedLimit: string | null = null
        if (customerId) {
          const [lockedCustomer] = await tx
            .select({ id: customers.id, limit: customers.creditLimit })
            .from(customers)
            .where(and(
              eq(customers.id, customerId),
              eq(customers.tenantId, session.user.tenantId),
            ))
            .for('no key update')
          if (!lockedCustomer) {
            throw new Error('CUSTOMER_NOT_FOUND')
          }
          lockedLimit = lockedCustomer.limit
        }

        // Validate financing option if provided
        if (financingOptionId) {
          const option = await tx.query.financingOptions.findFirst({
            where: and(
              eq(financingOptions.id, financingOptionId),
              eq(financingOptions.tenantId, session.user.tenantId),
            ),
          })
          if (!option) {
            throw new Error('FINANCING_OPTION_NOT_FOUND')
          }
        }

        // Station 1.8: the branch of this operation.
        //
        // The sale copies the stock location of the LOCKED vehicle inventory
        // row, and its branch is the branch of that stock location. A vehicle
        // without a stock location has no site of its own: the sale keeps an
        // empty stock location and takes the default branch of the company.
        let saleBranchId: string | null = null
        let saleWarehouseId: string | null = null
        if (vehicle.warehouseId) {
          const warehouseBranch = await resolveBranch(
            tx as unknown as TenantDb,
            session.user.tenantId,
            { kind: 'warehouse', warehouseId: vehicle.warehouseId }
          )
          saleBranchId = branchIdOf(warehouseBranch)
          saleWarehouseId = vehicle.warehouseId
        } else {
          const defaultBranch = await resolveBranch(
            tx as unknown as TenantDb,
            session.user.tenantId,
            { kind: 'default' }
          )
          saleBranchId = branchIdOf(defaultBranch)
        }

        // Calculate total (Zod already provides numbers)
        const currency = await getTenantCurrency(tx, session.user.tenantId)
        const subtotal = moneyText(askingPrice, currency)
        const allowance = moneyText(tradeInAllowance, currency)
        const tax = moneyText(taxAmount, currency)
        const paid = moneyText(downPayment, currency)
        const calculatedTotal = addMoney(subMoney(subtotal, allowance, currency), tax, currency)

        // Station 1.9, K6: the sale lands in the branch of its own stock
        // location, so that branch has to be inside the scope of the person.
        // The check runs before the first write of this handler: taking the
        // number of the invoice writes the counter (B15).
        requireBranchAccess(scopeOf(session), saleBranchId)

        if (customerId) await guardReservedInvoice(tx as unknown as TenantDb, {
          tenantId: session.user.tenantId, customerId, total: calculatedTotal, paid, currency, lockedLimit,
        })
        const invoiceNo = await nextCounterNumber(tx, session.user.tenantId, 'VS')

        // Create the sale record

        const [newSale] = await tx.insert(sales).values(salesInsert({
          tenantId: session.user.tenantId,
          invoiceNo,
          customerId: customerId || null,
          customerName: null,
          // Station 1.8: the sale takes the stock location of the locked
          // vehicle inventory row and the branch of that stock location.
          warehouseId: saleWarehouseId,
          branchId: saleBranchId,
          vehicleDescription: `${vehicle.year} ${makeName || ''} ${modelName || ''}${vehicle.trim ? ' ' + vehicle.trim : ''}`.trim(),
          subtotal: subtotal,
          discountAmount: allowance,
          discountType: tradeInAllowance > 0 ? 'fixed' : null,
          discountReason: tradeInAllowance > 0 ? 'Trade-in allowance' : null,
          taxAmount: tax,
          total: calculatedTotal,
          paidAmount: paid,
          paymentMethod: financingOptionId ? 'bank_transfer' : 'cash',
          status: 'completed',
          notes: notes || null,
          createdBy: session.user.id,
          // Station 4.5 (section 1.8): the marks of the invoice.
          ...(await invoiceMarksFor(tx as unknown as TenantDb, {
            tenantId: session.user.tenantId,
            writer: 'vehicle_sale',
            owner: 'legacy',
          })),
        })).returning()

        // Create vehicle sale details
        const [newVehicleSale] = await tx.insert(vehicleSaleDetails).values({
          tenantId: session.user.tenantId,
          saleId: newSale.id,
          vehicleInventoryId,
          tradeInAllowance: tradeInAllowance > 0 ? allowance : null,
          downPayment: downPayment > 0 ? paid : null,
          financingOptionId: financingOptionId || null,
          financeAmount: financeAmount != null ? moneyText(financeAmount, currency) : null,
          monthlyPayment: monthlyPayment != null ? moneyText(monthlyPayment, currency) : null,
          loanTermMonths: loanTermMonths ?? null,
          interestRate: interestRate != null ? toAmountText(interestRate) : null,
          salespersonId: salespersonId || session.user.id,
          commissionAmount: commissionAmount != null ? moneyText(commissionAmount, currency) : null,
          warrantyType: warrantyType || null,
          warrantyMonths: warrantyMonths ?? null,
          warrantyMileage: warrantyMileage ?? null,
          warrantyPrice: warrantyPrice != null ? moneyText(warrantyPrice, currency) : null,
          deliveryDate: deliveryDate || null,
          deliveryNotes: deliveryNotes || null,
        }).returning()

        // Update vehicle inventory status to sold
        await tx.update(vehicleInventory)
          .set({
            status: 'sold',
            soldDate: deliveryDate || new Date().toISOString().split('T')[0],
            soldPrice: calculatedTotal,
            saleId: newSale.id,
            updatedAt: new Date(),
          })
          .where(and(
            eq(vehicleInventory.id, vehicleInventoryId),
            eq(vehicleInventory.tenantId, session.user.tenantId),
          ))

        return {
          sale: newSale,
          vehicleSaleDetails: newVehicleSale,
        }
      })

      // Broadcast changes
      logAndBroadcast(session.user.tenantId, 'vehicle-sale', 'created', result.vehicleSaleDetails.id)
      logAndBroadcast(session.user.tenantId, 'vehicle-inventory', 'updated', vehicleInventoryId)
      logAndBroadcast(session.user.tenantId, 'sale', 'created', result.sale.id, { branchIds: [result.sale.branchId] })

      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    // Station 1.9b, B14: the mapping comes before anything is logged.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    if (error instanceof Error && error.message === 'CREDIT_LIMIT_EXCEEDED') {
      return NextResponse.json({ error: error.message, code: error.message }, { status: 409 })
    }

    logError('api/vehicle-sales', error)
    const message = error instanceof Error ? error.message : ''

    if (message === 'VEHICLE_NOT_FOUND') {
      return NextResponse.json({ error: 'Vehicle not found' }, { status: 400 })
    }
    if (message === 'VEHICLE_ALREADY_SOLD') {
      return NextResponse.json({ error: 'Vehicle has already been sold' }, { status: 400 })
    }
    if (message === 'CUSTOMER_NOT_FOUND') {
      return NextResponse.json({ error: 'Customer not found' }, { status: 400 })
    }
    if (message === 'FINANCING_OPTION_NOT_FOUND') {
      return NextResponse.json({ error: 'Financing option not found' }, { status: 400 })
    }

    return NextResponse.json({ error: 'Failed to create vehicle sale' }, { status: 500 })
  }
}
