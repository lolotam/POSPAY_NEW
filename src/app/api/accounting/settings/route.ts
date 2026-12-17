import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { accountingSettings, chartOfAccounts } from '@/lib/db/schema'
import { and, eq } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { updateAccountingSettingsSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { errorResponse } from '@/lib/errors/response'

export async function GET(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId
    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      const settings = await db.query.accountingSettings.findFirst({
        where: eq(accountingSettings.tenantId, tenantId),
      })

      return NextResponse.json(settings || {})
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/settings', error)
    return NextResponse.json({ error: 'Failed to fetch accounting settings' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))
      const parsed = await validateBody(request, updateAccountingSettingsSchema, {
        preserveNullFields: ['deliveryRevenueAccountId'],
      })
      if (!parsed.success) return parsed.response
      const {
        defaultReceivableAccountId,
        defaultPayableAccountId,
        defaultIncomeAccountId,
        deliveryRevenueAccountId,
        defaultExpenseAccountId,
        defaultCashAccountId,
        defaultBankAccountId,
        defaultTaxAccountId,
        defaultCOGSAccountId,
        defaultRoundOffAccountId,
        defaultStockAccountId,
        defaultWriteOffAccountId,
        defaultAdvanceReceivedAccountId,
        defaultAdvancePaidAccountId,
        currentFiscalYearId,
        autoPostSales,
        autoPostPurchases,
        // Cost center & stock adjustment
        defaultCostCenterId,
        defaultStockAdjustmentAccountId,
        // Payroll defaults
        defaultSalaryPayableAccountId,
        defaultStatutoryPayableAccountId,
        defaultSalaryExpenseAccountId,
        defaultEmployerContributionAccountId,
        defaultEmployeeAdvanceAccountId,
        defaultGiftCardLiabilityAccountId,
        defaultCashOverShortAccountId,
        defaultTaxTemplateId,
        defaultPurchaseTaxTemplateId,
      } = parsed.data

      // Check if settings exist
      const existing = await db.query.accountingSettings.findFirst({
        where: eq(accountingSettings.tenantId, tenantId),
      })

      const updateData: Record<string, unknown> = {
        updatedAt: new Date(),
      }

      if (defaultReceivableAccountId !== undefined) updateData.defaultReceivableAccountId = defaultReceivableAccountId || null
      if (defaultPayableAccountId !== undefined) updateData.defaultPayableAccountId = defaultPayableAccountId || null
      if (defaultIncomeAccountId !== undefined) updateData.defaultIncomeAccountId = defaultIncomeAccountId || null
      if (defaultExpenseAccountId !== undefined) updateData.defaultExpenseAccountId = defaultExpenseAccountId || null
      if (defaultCashAccountId !== undefined) updateData.defaultCashAccountId = defaultCashAccountId || null
      if (defaultBankAccountId !== undefined) updateData.defaultBankAccountId = defaultBankAccountId || null
      if (defaultTaxAccountId !== undefined) updateData.defaultTaxAccountId = defaultTaxAccountId || null
      if (defaultCOGSAccountId !== undefined) updateData.defaultCOGSAccountId = defaultCOGSAccountId || null
      if (defaultRoundOffAccountId !== undefined) updateData.defaultRoundOffAccountId = defaultRoundOffAccountId || null
      if (defaultStockAccountId !== undefined) updateData.defaultStockAccountId = defaultStockAccountId || null
      if (defaultWriteOffAccountId !== undefined) updateData.defaultWriteOffAccountId = defaultWriteOffAccountId || null
      if (defaultAdvanceReceivedAccountId !== undefined) updateData.defaultAdvanceReceivedAccountId = defaultAdvanceReceivedAccountId || null
      if (defaultAdvancePaidAccountId !== undefined) updateData.defaultAdvancePaidAccountId = defaultAdvancePaidAccountId || null
      if (currentFiscalYearId !== undefined) updateData.currentFiscalYearId = currentFiscalYearId || null
      if (autoPostSales !== undefined) updateData.autoPostSales = autoPostSales
      if (autoPostPurchases !== undefined) updateData.autoPostPurchases = autoPostPurchases
      // Cost center & stock adjustment
      if (defaultCostCenterId !== undefined) updateData.defaultCostCenterId = defaultCostCenterId || null
      if (defaultStockAdjustmentAccountId !== undefined) updateData.defaultStockAdjustmentAccountId = defaultStockAdjustmentAccountId || null
      // Payroll defaults
      if (defaultSalaryPayableAccountId !== undefined) updateData.defaultSalaryPayableAccountId = defaultSalaryPayableAccountId || null
      if (defaultStatutoryPayableAccountId !== undefined) updateData.defaultStatutoryPayableAccountId = defaultStatutoryPayableAccountId || null
      if (defaultSalaryExpenseAccountId !== undefined) updateData.defaultSalaryExpenseAccountId = defaultSalaryExpenseAccountId || null
      if (defaultEmployerContributionAccountId !== undefined) updateData.defaultEmployerContributionAccountId = defaultEmployerContributionAccountId || null
      if (defaultEmployeeAdvanceAccountId !== undefined) updateData.defaultEmployeeAdvanceAccountId = defaultEmployeeAdvanceAccountId || null
      // Gift card
      if (defaultGiftCardLiabilityAccountId !== undefined) updateData.defaultGiftCardLiabilityAccountId = defaultGiftCardLiabilityAccountId || null
      // POS cash over/short
      if (defaultCashOverShortAccountId !== undefined) updateData.defaultCashOverShortAccountId = defaultCashOverShortAccountId || null
      // Default tax templates
      if (defaultTaxTemplateId !== undefined) updateData.defaultTaxTemplateId = defaultTaxTemplateId || null
      if (defaultPurchaseTaxTemplateId !== undefined) updateData.defaultPurchaseTaxTemplateId = defaultPurchaseTaxTemplateId || null

      if (deliveryRevenueAccountId !== undefined) {
        if (deliveryRevenueAccountId) {
          const [account] = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(
            eq(chartOfAccounts.tenantId, tenantId),
            eq(chartOfAccounts.id, deliveryRevenueAccountId),
            eq(chartOfAccounts.rootType, 'income'),
            eq(chartOfAccounts.isActive, true),
            eq(chartOfAccounts.isGroup, false),
          )).for('share')
          if (!account) {
            const code = 'INVALID_DELIVERY_REVENUE_ACCOUNT'
            return errorResponse(request, { error: code, code }, { status: 400, issue: { code } })
          }
        }
        updateData.deliveryRevenueAccountId = deliveryRevenueAccountId
      }

      // Fix #2: Validate tax account is a liability account
      if (defaultTaxAccountId) {
        const [taxAccount] = await db.select({ rootType: chartOfAccounts.rootType })
          .from(chartOfAccounts)
          .where(eq(chartOfAccounts.id, defaultTaxAccountId))
          .limit(1)
        if (taxAccount && taxAccount.rootType !== 'liability') {
          return NextResponse.json({
            error: 'Tax account must be a liability account (rootType: liability)',
          }, { status: 400 })
        }
      }

      let result
      if (existing) {
        const [updated] = await db.update(accountingSettings)
          .set(updateData)
          .where(eq(accountingSettings.tenantId, tenantId))
          .returning()
        result = updated
      } else {
        // Create settings if they don't exist (upsert behavior)
        const [created] = await db.insert(accountingSettings).values({
          tenantId,
          ...updateData,
        }).returning()
        result = created
      }

      logAndBroadcast(tenantId, 'accounting-settings', 'updated', result.id)
      return NextResponse.json(result)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/settings', error)
    return NextResponse.json({ error: 'Failed to update accounting settings' }, { status: 500 })
  }
}
