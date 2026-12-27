import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { withTenant } from '@/lib/db'
import { accountingSettings, chartOfAccounts, costCenters, taxTemplates, tenants } from '@/lib/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { logActivityTx } from '@/lib/utils/activity-log'
import { logError } from '@/lib/ai/error-logger'
import { validateBody } from '@/lib/validation/helpers'
import { updateAccountingSettingsSchema } from '@/lib/validation/schemas/accounting'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { BranchScopeError } from '@/lib/branches/errors'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { errorResponse } from '@/lib/errors/response'
import { freshDeliveryPlatformAuthority, type FreshDeliveryPlatformDecision } from '@/lib/pos/delivery-platform-access'
import type { TenantDb } from '@/lib/db/tenant-context'

/** A `NextResponse` that carries a body, for the typed platform answers. */
type JsonResponse = NextResponse<Record<string, unknown>>

/** The 503 answer of an unreadable authority; every other refusal is redacted, not thrown. */
function permissionsUnavailable(): JsonResponse {
  return NextResponse.json({ error: 'Permissions are temporarily unavailable' }, { status: 503 })
}

/**
 * The fresh `configure` decision of the caller (023 T018), read inside the
 * tenant transaction. The caller maps it: `PERMISSION_UNREADABLE` fails
 * closed with 503 everywhere, a refused mapping is redacted from reads, and
 * a write that carries the field answers `PLATFORM_INELIGIBLE` or
 * `PLATFORM_SETTINGS_FORBIDDEN`.
 */
async function freshPlatformClearingDecision(
  db: TenantDb,
  session: NonNullable<Awaited<ReturnType<typeof authWithCompany>>>,
): Promise<FreshDeliveryPlatformDecision> {
  return freshDeliveryPlatformAuthority(db, session, 'configure')
}

export async function GET(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const permError = requirePermission(session, 'viewAccounting')
    if (permError) return permError

    const tenantId = session.user.tenantId
    return await withTenant(session, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session))

      const settings = await db.query.accountingSettings.findFirst({
        where: eq(accountingSettings.tenantId, tenantId),
      })

      // 023 T023: the platform clearing mapping is a commercial term. A
      // caller the fresh authority does not name genuine restaurant owner
      // reads the row without the field; an unreadable authority fails
      // closed with 503.
      const decision = await freshPlatformClearingDecision(db, session)
      if (decision.kind === 'refused' && decision.code === 'PERMISSION_UNREADABLE') {
        return permissionsUnavailable()
      }
      const body = (settings || {}) as Record<string, unknown>
      if (decision.kind !== 'granted') delete body.platformClearingAccountId
      return NextResponse.json(body)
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
    if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    // 023 T023 (AC-003, R5 finding 1): a caller without `manageAccounting` —
    // a `system_manager` holding `manageSettings`, a cashier, chef, waiter or
    // a revoked manager — is denied BEFORE the body is parsed and can never
    // mutate the settings or the audit. For a restaurant session the blanket
    // 403 keeps the generic permission error and carries the platform code:
    // a mapping attempt cannot be told apart from an unrelated settings
    // write without a payload peek. A non-restaurant session, an unreadable
    // permission state (503) and every other status keep the helper's
    // answer untouched.
    const permError = requirePermission(session, 'manageAccounting')
    if (
      permError
      && permError.status === 403
      && session.user.businessType === 'restaurant'
    ) {
      return NextResponse.json(
        { error: 'Insufficient permissions', code: 'PLATFORM_SETTINGS_FORBIDDEN' },
        { status: 403 },
      )
    }
    if (permError) return permError

    const tenantId = session.user.tenantId

    return await withTenant(session, async (db) => {
      // withTenant loads the actor’s branch scope on this session. An
      // inactive actor also has empty scope. Preserve both refusal contracts
      // in that case without inspecting the request body (023 T023).
      try {
        requireCompanyScreen(scopeOf(session))
      } catch (error) {
        if (!(error instanceof BranchScopeError) || error.reason !== 'COMPANY_SCOPE_REQUIRED') throw error
        const decision = await freshPlatformClearingDecision(db, session)
        if (decision.kind !== 'refused' || decision.code !== 'NO_ACTIVE_ACTOR') throw error
        return NextResponse.json(
          { error: error.message, reason: error.reason, code: 'PLATFORM_SETTINGS_FORBIDDEN' },
          { status: 403 },
        )
      }
      // Use the same fresh decision for the raw field guard and response.
      // An unrelated accounting update can proceed with the mapping redacted.
      const clearingDecision = await freshPlatformClearingDecision(db, session)
      const parsed = await validateBody(request, updateAccountingSettingsSchema, {
        preserveNullFields: ['deliveryRevenueAccountId', 'defaultCostCenterId', 'platformClearingAccountId'],
        checkRaw: (body) => {
          if (clearingDecision.kind === 'granted' || typeof body !== 'object' || body === null
            || Array.isArray(body) || !Object.prototype.hasOwnProperty.call(body, 'platformClearingAccountId')) {
            return null
          }
          if (clearingDecision.code === 'PERMISSION_UNREADABLE') return permissionsUnavailable()
          if (clearingDecision.code === 'PLATFORM_INELIGIBLE') {
            return NextResponse.json(
              { error: 'Delivery platforms are available to restaurant companies only', code: 'PLATFORM_INELIGIBLE' },
              { status: 400 },
            )
          }
          return NextResponse.json(
            { error: 'Only the owner manages the platform clearing account', code: 'PLATFORM_SETTINGS_FORBIDDEN' },
            { status: 403 },
          )
        },
      })
      if (!parsed.success) return parsed.response
      const {
        defaultReceivableAccountId,
        defaultPayableAccountId,
        defaultIncomeAccountId,
        deliveryRevenueAccountId,
        platformClearingAccountId,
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
        .select({
          id: accountingSettings.id,
          defaultCostCenterId: accountingSettings.defaultCostCenterId,
          platformClearingAccountId: accountingSettings.platformClearingAccountId,
        })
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

      // An empty select value becomes undefined. Only explicit null clears
      // the mapping. Resubmitting the stored value causes no write or audit.
      let clearingChanged = false
      let clearingBefore: string | null = null
      if (clearingDecision.kind === 'granted' && platformClearingAccountId !== undefined) {
        clearingBefore = existing?.platformClearingAccountId ?? null
        clearingChanged = (platformClearingAccountId || null) !== clearingBefore
      }

      // Station 0189 + 023: cost_centers / tax_templates FOR KEY SHARE and
      // `tenant_usage` (slot 12) precede the `chart_of_accounts FOR SHARE` of
      // the clearing eligibility (slot 13) whenever ANY of the three reasons
      // holds — first creation, a changed default cost center, or an accepted
      // clearing change. The UPDATE below takes its own foreign-key KEY
      // SHAREs on cost_centers / tax_templates; holding them since before
      // slot 12 keeps the order 12 → 13 and never inverts into the
      // cost-center / tax-template deletion cycle.
      if (!existing || clearingDefaultCostCenter || clearingChanged) {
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
      if (clearingChanged) {
        if (platformClearingAccountId) {
          const [account] = await db.select({ id: chartOfAccounts.id }).from(chartOfAccounts).where(and(
            eq(chartOfAccounts.tenantId, tenantId),
            eq(chartOfAccounts.id, platformClearingAccountId),
            eq(chartOfAccounts.rootType, 'asset'),
            eq(chartOfAccounts.isActive, true),
            eq(chartOfAccounts.isGroup, false),
            inArray(chartOfAccounts.accountType, ['current_asset', 'receivable', 'temporary']),
          )).for('share')
          if (!account) {
            return NextResponse.json(
              { error: 'Choose an active, non-group asset account of this company (current asset, receivable or temporary)', code: 'INVALID_PLATFORM_CLEARING_ACCOUNT' },
              { status: 400 },
            )
          }
        }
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
      // 023 T023: the platform clearing account of the delivery platforms.
      if (clearingChanged) updateData.platformClearingAccountId = platformClearingAccountId || null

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

      // 023 T023: the audit of one accepted clearing change rides the same
      // transaction — a write without its audit row is rolled back whole.
      if (clearingChanged) {
        await logActivityTx(db, {
          tenantId,
          userId: session.user.id,
          action: 'update',
          entityType: 'accounting_settings',
          entityId: result.id,
          metadata: {
            before: { platformClearingAccountId: clearingBefore ?? null },
            after: { platformClearingAccountId: (platformClearingAccountId || null) },
          },
        })
      }

      logAndBroadcast(tenantId, 'accounting-settings', 'updated', result.id)
      // The mapping is a commercial term: the answer of a non-owner — and of
      // a non-restaurant company — never names the account.
      const body = result as unknown as Record<string, unknown>
      if (clearingDecision.kind !== 'granted') delete body.platformClearingAccountId
      return NextResponse.json(body)
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/settings', error)
    return NextResponse.json({ error: 'Failed to update accounting settings' }, { status: 500 })
  }
}
