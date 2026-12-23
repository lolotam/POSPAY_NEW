import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { commissions, commissionRates, sales, workOrders, users } from '@/lib/db/schema'
import { eq, and, isNull } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { absMoney, addMoney, compareMoney, mulMoney, roundMoney, subMoney, sumMoney, toDbAmount } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { toAmountText } from '@/lib/utils/money-values'
import { calculateCommissionAmount } from '@/lib/utils/commission'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { validateBody } from '@/lib/validation/helpers'
import { calculateCommissionSchema } from '@/lib/validation/schemas/commissions'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { requireNonSalonBusinessType } from '@/lib/commissions/salon-guard'
import { assertLegacyCommissionOwnership, SalonOwnershipError } from '@/lib/commissions/ownership'
import { legacyEngineRefusalResponse, lockAndAssertLegacyEngine } from '@/lib/commissions/legacy-cutover'
import type { TenantDb } from '@/lib/db/tenant-context'
import { hierarchyErrorResponse } from '@/lib/branches/http'

interface CommissionCalculation {
  itemName: string
  amount: number
  rate: number
  rateType: string
  commissionAmount: number
  serviceTypeId?: string | null
  categoryId?: string | null
}

// Helper function to find the best matching commission rate
// Priority: user-specific > service-type > category > default
async function findCommissionRate(
  db: Parameters<Parameters<typeof withTenant>[1]>[0],
  userId: string,
  serviceTypeId?: string | null,
  categoryId?: string | null
): Promise<{ rate: number; rateType: string } | null> {
  // 1. Try user + service type specific rate
  if (serviceTypeId) {
    const userServiceRate = await db.query.commissionRates.findFirst({
      where: and(
        eq(commissionRates.userId, userId),
        eq(commissionRates.serviceTypeId, serviceTypeId),
        eq(commissionRates.isActive, true)
      ),
    })
    if (userServiceRate) {
      return { rate: parseFloat(userServiceRate.rate), rateType: userServiceRate.rateType }
    }
  }

  // 2. Try user + category specific rate
  if (categoryId) {
    const userCategoryRate = await db.query.commissionRates.findFirst({
      where: and(
        eq(commissionRates.userId, userId),
        eq(commissionRates.categoryId, categoryId),
        eq(commissionRates.isActive, true)
      ),
    })
    if (userCategoryRate) {
      return { rate: parseFloat(userCategoryRate.rate), rateType: userCategoryRate.rateType }
    }
  }

  // 3. Try user-specific default rate (no service type or category)
  const userDefaultRate = await db.query.commissionRates.findFirst({
    where: and(
      eq(commissionRates.userId, userId),
      isNull(commissionRates.serviceTypeId),
      isNull(commissionRates.categoryId),
      eq(commissionRates.isActive, true)
    ),
  })
  if (userDefaultRate) {
    return { rate: parseFloat(userDefaultRate.rate), rateType: userDefaultRate.rateType }
  }

  // 4. Try service type rate (no user)
  if (serviceTypeId) {
    const serviceTypeRate = await db.query.commissionRates.findFirst({
      where: and(
        isNull(commissionRates.userId),
        eq(commissionRates.serviceTypeId, serviceTypeId),
        eq(commissionRates.isActive, true)
      ),
    })
    if (serviceTypeRate) {
      return { rate: parseFloat(serviceTypeRate.rate), rateType: serviceTypeRate.rateType }
    }
  }

  // 5. Try category rate (no user)
  if (categoryId) {
    const categoryRate = await db.query.commissionRates.findFirst({
      where: and(
        isNull(commissionRates.userId),
        eq(commissionRates.categoryId, categoryId),
        eq(commissionRates.isActive, true)
      ),
    })
    if (categoryRate) {
      return { rate: parseFloat(categoryRate.rate), rateType: categoryRate.rateType }
    }
  }

  // 6. Try default rate (no user, no service type, no category)
  const defaultRate = await db.query.commissionRates.findFirst({
    where: and(
      isNull(commissionRates.userId),
      isNull(commissionRates.serviceTypeId),
      isNull(commissionRates.categoryId),
      eq(commissionRates.isActive, true)
    ),
  })
  if (defaultRate) {
    return { rate: parseFloat(defaultRate.rate), rateType: defaultRate.rateType }
  }

  return null
}

// POST calculate and create commission for a sale or work order
export async function POST(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageCommissions')
    if (permError) return permError

    // Execute with RLS tenant context
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // The legacy engine of the commissions does not belong to a salon: the
      // refusal of the business type comes after the refusals of the person
      // (403) and before the body of the request (400).
      const businessRefusal = requireNonSalonBusinessType(session!.user.businessType)
      if (businessRefusal) return businessRefusal

      // Station 4.6: the calculation of a legacy commission is a write of
      // the legacy engine, so it takes the advisory lock of the cutover
      // FIRST, inside this transaction, BEFORE it reads anything of the
      // company: the currency, the person of the commission and the
      // ownership of the invoice are all read under the lock.
      //
      // The business type of the company is read AFTER the lock, from the
      // database: the value of the session is never the authority, because a
      // session that was opened before the cutover still carries the business
      // type the company had before it. A company that became a salon is
      // refused with 404 BEFORE the ownership of the invoice is read, so the
      // refusal never leaks the conflict of the ownership (409) of an
      // invoice of a company that is not there any more.
      await lockAndAssertLegacyEngine(db as unknown as TenantDb, session!.user.tenantId)

      const parsed = await validateBody(request, calculateCommissionSchema)
      if (!parsed.success) return parsed.response
      const { saleId, workOrderId, userId } = parsed.data

      // The currency of the tenant decides the number of decimals of every amount.
      const currency = await getTenantCurrency(db, session!.user.tenantId)

      // Verify user exists
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
      })
      if (!user) {
        return NextResponse.json({ error: 'User not found' }, { status: 404 })
      }

      // Station 4.5 (section 1.8): the ownership of the invoice is verified
      // before anything is computed, so an invoice the salon commission owns
      // is refused even when it earns nothing. The work order is locked here,
      // so a salon checkout of the same work order waits for this decision.
      await assertLegacyCommissionOwnership(db as unknown as TenantDb, {
        tenantId: session!.user.tenantId,
        saleId: saleId ?? null,
        workOrderId: workOrderId ?? null,
      })

      const calculations: CommissionCalculation[] = []

      if (saleId) {
        // Process sale commission
        const sale = await db.query.sales.findFirst({
          where: eq(sales.id, saleId),
          with: {
            items: {
              with: {
                item: true,
              },
            },
          },
        })

        if (!sale) {
          return NextResponse.json({ error: 'Sale not found' }, { status: 404 })
        }

        // Check if commission already exists for this sale and user
        const existingCommission = await db.query.commissions.findFirst({
          where: and(
            eq(commissions.saleId, saleId),
            eq(commissions.userId, userId)
          ),
        })

        if (existingCommission) {
          return NextResponse.json({
            error: 'Commission already calculated for this sale and user'
          }, { status: 400 })
        }

        // T026: the service_charge line is not merchandise. It is excluded from
        // the commission of every line and from the sale-level fallback base;
        // a historical null line_kind and merchandise lines keep their behavior.
        // Calculate commission for each sale item
        for (const saleItem of sale.items) {
          if (saleItem.lineKind === 'service_charge') continue
          const categoryId = saleItem.item?.categoryId || null
          const amount = Number(roundMoney(saleItem.total, currency))

          // Find applicable commission rate
          const rateConfig = await findCommissionRate(db, userId, null, categoryId)

          if (rateConfig) {
            const commissionAmount = calculateCommissionAmount(amount, rateConfig.rate, rateConfig.rateType, currency)

            if (commissionAmount > 0) {
              calculations.push({
                itemName: saleItem.itemName || saleItem.item?.name || 'Unknown Item',
                amount,
                rate: rateConfig.rate,
                rateType: rateConfig.rateType,
                commissionAmount,
                categoryId,
              })
            }
          }
        }

        // If no item-level commissions, try sale-level commission
        if (calculations.length === 0) {
          // T026: exclude the stored service_charge line from the fallback base
          // regardless of header sign convention: POST /api/sales linked returns
          // store a positive sales.total with negative sale_items totals, while
          // negative-header returns move toward zero when adding the magnitude.
          const saleTotal = roundMoney(sale.total, currency)
          const serviceChargeTotal = sumMoney(
            sale.items
              .filter((saleItem) => saleItem.lineKind === 'service_charge')
              .map((saleItem) => roundMoney(saleItem.total, currency)),
            currency,
          )
          const serviceChargeMagnitude = absMoney(serviceChargeTotal, currency)
          const totalAmount = Number(
            compareMoney(saleTotal, '0', currency) < 0
              ? addMoney(saleTotal, serviceChargeMagnitude, currency)
              : subMoney(saleTotal, serviceChargeMagnitude, currency),
          )
          const rateConfig = await findCommissionRate(db, userId, null, null)

          if (rateConfig) {
            const commissionAmount = calculateCommissionAmount(totalAmount, rateConfig.rate, rateConfig.rateType, currency)

            if (commissionAmount > 0) {
              calculations.push({
                itemName: `Sale ${sale.invoiceNo}`,
                amount: totalAmount,
                rate: rateConfig.rate,
                rateType: rateConfig.rateType,
                commissionAmount,
              })
            }
          }
        }

      } else if (workOrderId) {
        // Process work order commission
        const workOrder = await db.query.workOrders.findFirst({
          where: eq(workOrders.id, workOrderId),
          with: {
            services: {
              with: {
                serviceType: true,
              },
            },
            parts: {
              with: {
                item: true,
              },
            },
          },
        })

        if (!workOrder) {
          return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
        }

        // Check if commission already exists for this work order and user
        const existingCommission = await db.query.commissions.findFirst({
          where: and(
            eq(commissions.workOrderId, workOrderId),
            eq(commissions.userId, userId)
          ),
        })

        if (existingCommission) {
          return NextResponse.json({
            error: 'Commission already calculated for this work order and user'
          }, { status: 400 })
        }

        // Calculate commission for services (labor)
        for (const service of workOrder.services) {
          const serviceTypeId = service.serviceTypeId || null
          // Fix #9: Round intermediate amount before commission calculation
          const amount = Number(mulMoney(service.hours, service.rate, currency))

          // Find applicable commission rate for service
          const rateConfig = await findCommissionRate(db, userId, serviceTypeId, null)

          if (rateConfig) {
            const commissionAmount = calculateCommissionAmount(amount, rateConfig.rate, rateConfig.rateType, currency)

            if (commissionAmount > 0) {
              calculations.push({
                itemName: service.description || service.serviceType?.name || 'Service',
                amount,
                rate: rateConfig.rate,
                rateType: rateConfig.rateType,
                commissionAmount,
                serviceTypeId,
              })
            }
          }
        }

        // Calculate commission for parts
        for (const part of workOrder.parts) {
          const categoryId = part.item?.categoryId || null
          // Fix #9: Round intermediate amount before commission calculation
          const amount = Number(mulMoney(part.quantity, part.unitPrice, currency))

          // Find applicable commission rate for part
          const rateConfig = await findCommissionRate(db, userId, null, categoryId)

          if (rateConfig) {
            const commissionAmount = calculateCommissionAmount(amount, rateConfig.rate, rateConfig.rateType, currency)

            if (commissionAmount > 0) {
              calculations.push({
                itemName: part.item?.name || 'Part',
                amount,
                rate: rateConfig.rate,
                rateType: rateConfig.rateType,
                commissionAmount,
                categoryId,
              })
            }
          }
        }

        // If no item-level commissions, try work order-level commission
        if (calculations.length === 0) {
          const totalAmount = Number(roundMoney(workOrder.total, currency))
          const rateConfig = await findCommissionRate(db, userId, null, null)

          if (rateConfig) {
            const commissionAmount = calculateCommissionAmount(totalAmount, rateConfig.rate, rateConfig.rateType, currency)

            if (commissionAmount > 0) {
              calculations.push({
                itemName: `Work Order ${workOrder.orderNo}`,
                amount: totalAmount,
                rate: rateConfig.rate,
                rateType: rateConfig.rateType,
                commissionAmount,
              })
            }
          }
        }
      }

      // No commissions to create
      if (calculations.length === 0) {
        return NextResponse.json({
          message: 'No applicable commission rate found',
          commissions: [],
          totalCommission: 0,
        })
      }

      // Create commission records in transaction with duplicate re-check (FOR UPDATE)
      const outcome = await db.transaction(async (tx) => {
        // Station 4.6: the advisory lock of the cutover is ALREADY held by
        // this transaction: it was taken first, before the first read of the
        // company, and the write below runs under it.
        //
        // Station 4.5: the ownership is verified again in the write itself, on
        // the same connection and under the same locks, so the invoice that is
        // written is the invoice that was checked.
        await assertLegacyCommissionOwnership(tx as unknown as TenantDb, {
          tenantId: session!.user.tenantId,
          saleId: saleId ?? null,
          workOrderId: workOrderId ?? null,
        })

        // Re-check for duplicates inside transaction with lock to prevent race conditions
        const duplicateCheck = saleId
          ? await tx.select({ id: commissions.id }).from(commissions)
              .where(and(eq(commissions.saleId, saleId), eq(commissions.userId, userId)))
              .for('update')
          : workOrderId
          ? await tx.select({ id: commissions.id }).from(commissions)
              .where(and(eq(commissions.workOrderId, workOrderId), eq(commissions.userId, userId)))
              .for('update')
          : []

        if (duplicateCheck.length > 0) {
          throw new Error('COMMISSION_ALREADY_EXISTS')
        }

        // The quota of the company is asked AFTER every refusal of the
        // request: the refusals of the person (403), the body of the request
        // (400), the user, the sale and the work order that do not exist
        // (404), the invoice that the salon commission owns (409) and the
        // commission that is already calculated (400 and 409). A request that
        // is refused for a reason of its own never reaches the quota of the
        // plan, and the quota is asked before the first write, so a refused
        // request writes nothing.
        // The quota is asked ON the transaction of the writer: a second
        // connection would read outside the transaction that holds the lock
        // of the cutover.
        const quotaError = await requireQuota(
          session!.user.tenantId,
          'standard',
          undefined,
          tx as unknown as TenantDb,
        )
        if (quotaError) return { kind: 'quota' as const, response: quotaError }

        const results = []

        for (const calc of calculations) {
          const [newCommission] = await tx.insert(commissions).values({
            tenantId: session!.user.tenantId,
            userId,
            saleId: saleId || null,
            workOrderId: workOrderId || null,
            itemName: calc.itemName,
            amount: toDbAmount(toAmountText(calc.amount), currency, { integerDigits: 11 }),
            rate: calc.rateType === 'fixed'
              ? toDbAmount(toAmountText(calc.rate), currency, { integerDigits: 11 })
              : String(calc.rate),
            rateType: calc.rateType,
            commissionAmount: toDbAmount(toAmountText(calc.commissionAmount), currency, { integerDigits: 11 }),
            status: 'pending',
          }).returning()

          results.push(newCommission)
        }

        return { kind: 'created' as const, createdCommissions: results }
      })

      // The quota of the plan refused the request: nothing was written, and
      // the answer of the plan is the answer of the route.
      if (outcome.kind === 'quota') return outcome.response
      const createdCommissions = outcome.createdCommissions

      // Calculate total commission
      const totalCommissionStr = sumMoney(
        calculations.map((calc) => toAmountText(calc.commissionAmount)),
        currency,
      )

      // Broadcast the change
      logAndBroadcast(session!.user.tenantId, 'commission', 'created', createdCommissions[0]?.id || 'bulk')

      return NextResponse.json({
        message: 'Commission calculated successfully',
        commissions: createdCommissions,
        calculations,
        totalCommission: Number(totalCommissionStr),
      })
    })
  } catch (error) {
    // Station 4.6: the refusal of the legacy engine (the company is a salon
    // when the lock is taken) is a 404 and not a server fault.
    const legacyRefusal = legacyEngineRefusalResponse(error)
    if (legacyRefusal) return legacyRefusal

    // Station 1.9b: a refusal of the branch scope is a 403, not a server
    // fault. The mapping comes before the log (B14).
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal

    if (error instanceof Error && error.message === 'COMMISSION_ALREADY_EXISTS') {
      return NextResponse.json({ error: 'Commission already calculated for this user' }, { status: 409 })
    }

    // Station 4.5: an invoice the salon commission owns is a conflict, not a
    // server fault; a sale that does not belong to the work order of the
    // request is refused the same way. Nothing was written in either case.
    if (error instanceof SalonOwnershipError) {
      // Station 4.5: the ownership check now runs before the lookups of the
      // route, so it is the one that answers for a document that does not
      // exist. The answer keeps the contract the clients already read: the same
      // 404 and the same message, and no new code in the body.
      if (error.code === 'COMMISSION_SALE_NOT_FOUND') {
        return NextResponse.json({ error: 'Sale not found' }, { status: 404 })
      }
      if (error.code === 'COMMISSION_WORK_ORDER_NOT_FOUND') {
        return NextResponse.json({ error: 'Work order not found' }, { status: 404 })
      }
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    logError('api/commissions/calculate', error)
    return NextResponse.json({ error: 'Failed to calculate commission' }, { status: 500 })
  }
}
