import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { withTenant } from '@/lib/db'
import { accountingSettings, chartOfAccounts, costCenters, taxTemplates, tenants } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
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
        preserveNullFields: ['deliveryRevenueAccountId', 'defaultCostCenterId'],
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

      // Station 0189: global accounting lock order in docs/pospay/LOCK_ORDER.md is
      // tenants (FOR KEY SHARE) -> accounting_settings -> bank_accounts -> cost_centers ->
      // tax_templates -> tenant_usage (slot 12) ->
      // period_closing_vouchers / budgets / modes_of_payment ->
      // fiscal_years / chart_of_accounts (slot 13).
      // Lock tenants FOR KEY SHARE first so first-time creation (whose
      // tenant_id FK also takes KEY SHARE on tenants) matches company deletion
      // (tenants FOR UPDATE -> tenant_usage).
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      const [existing] = await db
        .select({ id: accountingSettings.id, defaultCostCenterId: accountingSettings.defaultCostCenterId })
        .from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId))
        .for('update')
        .limit(1)

      // Station 0189: track_storage is AFTER INSERT OR DELETE, so an ordinary
      // UPDATE of the existing row that leaves defaultCostCenterId intact does
      // not fire it and never locks tenant_usage; such a PUT cannot cycle with
      // sales/layaway FOR SHARE readers. First-time creation (!existing, when
      // FOR UPDATE locked zero rows) writes a tracked row, while clearing or
      // changing an existing defaultCostCenterId (clearingDefaultCostCenter)
      // does not fire track_storage on its own; both take the referenced
      // cost_centers / tax_templates rows FOR KEY SHARE by identifier (their
      // foreign keys ask for it anyway) and then tenant_usage (slot 12)
      // before writing, which keeps a GL writer holding tenant_usage from
      // racing DELETE cost-centers/[id] on the removed default.
      const clearingDefaultCostCenter = Boolean(
        existing?.defaultCostCenterId
        && defaultCostCenterId !== undefined
        && (defaultCostCenterId || null) !== existing.defaultCostCenterId
      )
      if (!existing || clearingDefaultCostCenter) {
        if (defaultCostCenterId) {
          await db.select({ id: costCenters.id }).from(costCenters)
            .where(and(eq(costCenters.tenantId, tenantId), eq(costCenters.id, defaultCostCenterId)))
            .for('key share')
            .limit(1)
        }
        const taxTemplateIds = [...new Set([defaultTaxTemplateId, defaultPurchaseTaxTemplateId].filter((v): v is string => Boolean(v)))].sort()
        if (taxTemplateIds.length > 0) {
          await db.select({ id: taxTemplates.id }).from(taxTemplates)
            .where(and(eq(taxTemplates.tenantId, tenantId), inArray(taxTemplates.id, taxTemplateIds)))
            .orderBy(taxTemplates.id)
            .for('key share')
        }
        await lockTenantUsageForGL(db, tenantId)
      }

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
