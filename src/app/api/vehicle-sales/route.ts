import { addMoney, subMoney } from '@/lib/money'
import { minorFromAmount, amountFromMinor } from '@/lib/uom/money'
import { uomError } from '@/lib/uom/errors'
import { CustomerError, customerRefusal, requireCustomerAuthority } from '@/lib/customers/policy'
import { requireCompanyScreen } from '@/lib/branches/scope'
import { finishIdempotency, hashRequest, parseIdempotencyKey, reserveOrReplay, resolveMembership } from '@/lib/idempotency/server'
import { payments, customerCreditTransactions, posOpeningEntries, tradeInVehicles, users } from '@/lib/db/schema'
import { paymentInsert } from '@/lib/branches/inserts'
import { recalculateDocumentTax } from '@/lib/utils/tax-recalculate'
import { postSaleToGL } from '@/lib/accounting/auto-post'
import { requireOverpaymentAdvanceAccount } from '@/lib/accounting/validate-config'
import { moneyText, toAmountText } from '@/lib/utils/money-values'
import { guardReservedInvoice } from '@/lib/customers/credit-limit'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant, withAuthTenantTransaction } from '@/lib/db'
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

    const key = parseIdempotencyKey(request)
    if ('error' in key) return key.error
    const { tender, tradeInVehicleId } = parsed.data
    const tenantId = session.user.tenantId
    const userId = session.user.id
    const result = await withAuthTenantTransaction(async (current, tx) => {
        if (current.user.id !== userId || current.user.tenantId !== tenantId)
          return NextResponse.json({ error:'Unauthorized' }, { status:401 })
        const permission = requirePermission(current, 'createSales')
        if (permission) return permission
        const op = key.key && { key:key.key, tenantId, scope:'vehicle.sale' }
        if (op) {
          const member = await resolveMembership(tx,current.user.accountId,tenantId)
          const attempt = await reserveOrReplay(tx,{
            ...op, userId, membershipId:member?.id ?? null, membershipActive:member?.isActive ?? !current.user.accountId,
            routeResources:{ vehicleInventoryId }, requestHash:hashRequest(op.scope,{},parsed.data),
          },scopeOf(current))
          if (attempt.kind !== 'reserved') return attempt.response
        }
        const currency = await getTenantCurrency(tx, tenantId)
        const received = minorFromAmount(downPayment,currency)
        if (tender?.method === 'bank_transfer' || (received > BigInt(0)) !== Boolean(tender) ||
            (tender && minorFromAmount(tender.amount,currency) !== received))
          throw new CustomerError('VEHICLE_PAYMENT_UNVERIFIED')
        const [shift] = tender ? await tx.select({branchId:posOpeningEntries.branchId,status:posOpeningEntries.status})
          .from(posOpeningEntries).where(and(eq(posOpeningEntries.tenantId,tenantId),
            eq(posOpeningEntries.id,tender.openingId),eq(posOpeningEntries.userId,userId))).for('update') : []
        if (tender && !shift) throw uomError('OPEN_SHIFT_REQUIRED')
        if (shift && shift.status !== 'open') throw uomError('SHIFT_NOT_OPEN')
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
        if (!vehicle.isActive || vehicle.status !== 'available') throw new CustomerError('CUSTOMER_SOURCE_STALE')
        if (tradeInVehicleId) requireCompanyScreen(scopeOf(current))
        const [trade] = tradeInVehicleId ? await tx.select().from(tradeInVehicles).where(and(
          eq(tradeInVehicles.tenantId,tenantId),eq(tradeInVehicles.id,tradeInVehicleId))).for('update') : []
        if (tradeInVehicleId && (!trade || trade.status !== 'accepted' || trade.saleId || !trade.tradeInAllowance))
          throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')
        if (salespersonId && salespersonId !== userId) {
          const [person] = await tx.select({id:users.id}).from(users).where(and(eq(users.tenantId,tenantId),
            eq(users.id,salespersonId),eq(users.isActive,true))).for('share')
          if (!person) throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')
        }

        // Validate customer if provided
        //
        // Lock order (station 1.10, F4/F6/F7): document -> customer ->
        // nextCounterNumber -> the insert of the sale -> the usage row. The row
        // of the customer is locked before the counter, so this sale and a
        // concurrent POS sale of the same customer cannot deadlock.
        // NO KEY UPDATE serializes debt writers while allowing ownership FK checks.
        let taxExempt = false
        if (customerId) {
          const [lockedCustomer] = await tx
            .select({ id: customers.id, taxExempt: customers.taxExempt })
            .from(customers)
            .where(and(
              eq(customers.id, customerId),
              eq(customers.tenantId, session.user.tenantId),
            ))
            .for('no key update')
          if (!lockedCustomer) {
            throw new CustomerError('CUSTOMER_REFERENCE_NOT_FOUND')
          }
          taxExempt = lockedCustomer.taxExempt === true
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

        if (shift && shift.branchId !== saleBranchId) throw uomError('SHIFT_NOT_OPEN')
        const gross = minorFromAmount(vehicle.askingPrice,currency)
        const discount = minorFromAmount(trade?.tradeInAllowance ?? '0',currency)
        if (gross <= BigInt(0) || gross !== minorFromAmount(askingPrice,currency) ||
            discount !== minorFromAmount(tradeInAllowance,currency) || discount > gross)
          throw uomError('UOM_TOTAL_MISMATCH')
        const allowance = amountFromMinor(discount,currency)
        const net = amountFromMinor(gross-discount,currency)
        const price = await recalculateDocumentTax(tx,tenantId,[{itemId:null,lineTotal:net}],
          {type:'sales',taxExempt,result:'exact'})
        const { total:calculatedTotal, totalTax:tax } = price
        const subtotal = addMoney(subMoney(calculatedTotal,tax,currency),allowance,currency)
        if (taxAmount != null && minorFromAmount(taxAmount,currency) !== minorFromAmount(tax,currency))
          throw uomError('UOM_TOTAL_MISMATCH')
        const due = minorFromAmount(calculatedTotal,currency)
        const paid = amountFromMinor(received > due ? due : received,currency)
        const retained = amountFromMinor(received,currency)
        const excess = subMoney(retained,paid,currency)

        // Station 1.9, K6: the sale lands in the branch of its own stock
        // location, so that branch has to be inside the scope of the person.
        // The check runs before the first write of this handler: taking the
        // number of the invoice writes the counter (B15).
        requireBranchAccess(scopeOf(current), saleBranchId)
        if (!customerId && (financingOptionId || financeAmount || received > due))
          throw new CustomerError('ON_ACCOUNT_NEEDS_CUSTOMER')
        await guardReservedInvoice(tx, {
          tenantId,customerId,total:calculatedTotal,paid,currency,clientTotal:parsed.data.total,
        })
        if (received > due) {
          if (!parsed.data.addOverpaymentToCredit) throw new CustomerError('VEHICLE_PAYMENT_UNVERIFIED')
          await requireCustomerAuthority(tx,{userId,accountId:current.user.accountId},'policy')
          if (await requireOverpaymentAdvanceAccount(tx,tenantId)) throw uomError('GL_ACCOUNTS_MISSING')
        }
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
          discountType: trade ? 'fixed' : null,
          discountReason: trade ? 'Trade-in allowance' : null,
          taxBreakdown: price.taxBreakdown,
          taxAmount: tax,
          total: calculatedTotal,
          paidAmount: paid,
          posOpeningEntryId: tender?.openingId ?? null,
          paymentMethod: tender ? 'cash' : 'credit',
          status: received >= due ? 'completed' : tender ? 'partial' : 'pending',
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
          tradeInVehicleId,
          tradeInAllowance: trade ? allowance : null,
          downPayment: tender ? paid : null,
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

        if (trade) await tx.update(tradeInVehicles).set({saleId:newSale.id})
          .where(and(eq(tradeInVehicles.tenantId,tenantId),eq(tradeInVehicles.id,trade.id)))
        if (tender) await tx.insert(payments).values(paymentInsert({
          tenantId, saleId:newSale.id, branchId:newSale.branchId, posOpeningEntryId:tender.openingId,
          amount:retained, appliedAmount:paid, method:'cash', receivedBy:userId,
        }))
        if (customerId && received > due) {
          const [buyer] = await tx.update(customers).set({balance:sql`${customers.balance} + ${excess}`,updatedAt:new Date()})
            .where(and(eq(customers.tenantId,tenantId),eq(customers.id,customerId))).returning({balance:customers.balance})
          await tx.insert(customerCreditTransactions).values({tenantId,customerId,amount:excess,balanceAfter:buyer.balance,
            type:'overpayment',referenceType:'sale',referenceId:newSale.id,createdBy:userId})
        }
        try {
          if (due > BigInt(0) || tender) await postSaleToGL(tx,tenantId,{
            saleId:newSale.id,invoiceNumber:invoiceNo,saleDate:newSale.createdAt.toISOString().slice(0,10),
            subtotal,tax,discount:allowance,total:calculatedTotal,amountPaid:retained,creditAmount:'0',
            overpaymentCredit:excess,costOfGoodsSold:'0',paymentMethod:tender ? 'cash' : 'credit',customerId,
          })
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('GL_ACCOUNTS_MISSING')) throw uomError('GL_ACCOUNTS_MISSING')
          throw new CustomerError('GL_POSTING_FAILED')
        }
        const body = { sale:newSale,vehicleSaleDetails:newVehicleSale }
        if (op) await finishIdempotency(tx,op,{status:200,body,resourceId:newSale.id,branchId:newSale.branchId})
        return body
    })
    if (!result) return NextResponse.json({error:'Unauthorized'},{status:401})
    if (result instanceof NextResponse) return result
    logAndBroadcast(tenantId,'vehicle-sale','created',result.vehicleSaleDetails.id)
    logAndBroadcast(tenantId,'vehicle-inventory','updated',vehicleInventoryId)
    logAndBroadcast(tenantId,'sale','created',result.sale.id,{branchIds:[result.sale.branchId]})
    return NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}})
  } catch (error) {
    // Station 1.8: a rule conflict of the resolver is a 409 with a stable
    // reason, and an access refusal of the resolver is a 403.
    // Station 1.9b, B14: the mapping comes before anything is logged.
    const hierarchyResponse = hierarchyErrorResponse(error)
    if (hierarchyResponse) return hierarchyResponse

    const customerError = customerRefusal(request, error)
    if (customerError) return customerError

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
