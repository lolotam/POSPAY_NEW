import { isKnet } from '@/lib/accounting/knet-method'
import { lockTenantUsageForGL } from '@/lib/accounting/gl'
import { NextRequest, NextResponse } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { requirePermission } from '@/lib/auth/roles'
import { withTenant } from '@/lib/db'
import { chartOfAccounts, accountingSettings, modesOfPayment, tenants } from '@/lib/db/schema'
import { eq, sql, isNotNull } from 'drizzle-orm'
import { provisionSalonWamdMode, resolveBankAccountId } from '@/lib/accounting/modes-of-payment'
import { logAndBroadcast } from '@/lib/websocket/broadcast'
import { getChartOfAccountsForBusinessType, SYSTEM_ACCOUNT_DEFAULTS, type AccountTemplate } from '@/lib/accounting/default-coa'
import { logError } from '@/lib/ai/error-logger'
import { requireQuota } from '@/lib/db/storage-quota'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { hierarchyErrorResponse } from '@/lib/branches/http'

export async function POST(_request: NextRequest) {
  try {
    const session = await authWithCompany()
    const permError = requirePermission(session, 'manageAccounting')
    if (permError) return permError

    const tenantId = session!.user.tenantId

    const quotaError = await requireQuota(tenantId, 'standard')
    if (quotaError) return quotaError

    return await withTenant(session!, async (db) => {
      // Station 1.9b: a screen with no branch dimension is a company screen:
      // a scoped person is refused before any read (B7, OD-3).
      requireCompanyScreen(scopeOf(session!))

      // Check if chart of accounts already has entries for this tenant
      const [{ totalCount }] = await db
        .select({ totalCount: sql<number>`count(*)::int` })
        .from(chartOfAccounts)

      const [{ childCount }] = await db
        .select({ childCount: sql<number>`count(*)::int` })
        .from(chartOfAccounts)
        .where(isNotNull(chartOfAccounts.parentId))

      const total = Number(totalCount)
      const children = Number(childCount)

      // If fully seeded (has child accounts), skip
      if (total > 0 && children > 0) {
        return NextResponse.json({
          message: 'Accounting is already set up for this tenant',
          alreadySetup: true,
        })
      }

      // Station 0189: global accounting lock order in docs/pospay/LOCK_ORDER.md is
      // tenants (FOR KEY SHARE) -> accounting_settings -> bank_accounts -> cost_centers ->
      // tax_templates -> tenant_usage (slot 12) ->
      // period_closing_vouchers / budgets / modes_of_payment ->
      // fiscal_years / chart_of_accounts (slot 13). The locks sit before the
      // branch: the partial re-seed (delete) and the fresh setup (insertAccounts)
      // both write tracked tables.
      await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('key share')
        .limit(1)

      await db
        .select({ id: accountingSettings.id })
        .from(accountingSettings)
        .where(eq(accountingSettings.tenantId, tenantId))
        .for('update')

      await lockTenantUsageForGL(db, tenantId)

      // If partially seeded (only root groups, no children), delete and re-seed
      if (total > 0 && children === 0) {
        // Delete existing incomplete accounts and settings
        await db.delete(accountingSettings)
        await db.delete(modesOfPayment)
        await db.delete(chartOfAccounts)
      }

      // Seed chart of accounts from business-type-specific template
      const businessType = session!.user.businessType || 'retail'
      const template = getChartOfAccountsForBusinessType(businessType)
      const accountNumberToId = new Map<string, string>()

      // Recursive function to insert accounts with correct parentId linkage
      async function insertAccounts(accounts: AccountTemplate[], parentId: string | null) {
        for (const account of accounts) {
          const [inserted] = await db.insert(chartOfAccounts).values({
            tenantId,
            name: account.name,
            accountNumber: account.accountNumber,
            rootType: account.rootType,
            accountType: account.accountType as typeof chartOfAccounts.$inferInsert['accountType'],
            isGroup: account.isGroup,
            isSystemAccount: account.isSystemAccount,
            parentId,
          }).returning()

          accountNumberToId.set(account.accountNumber, inserted.id)

          // Recursively insert children
          if (account.children && account.children.length > 0) {
            await insertAccounts(account.children, inserted.id)
          }
        }
      }

      await insertAccounts(template, null)

      // Create accounting settings with system account defaults mapped via account numbers
      const settingsData: Record<string, unknown> = {
        tenantId,
      }

      for (const [settingKey, accountNumber] of Object.entries(SYSTEM_ACCOUNT_DEFAULTS)) {
        const accountId = accountNumberToId.get(accountNumber)
        if (accountId) {
          settingsData[settingKey] = accountId
        }
      }

      // Auto-enable journal posting for sales and purchases
      settingsData.autoPostSales = true
      settingsData.autoPostPurchases = true

      const [settings] = await db.insert(accountingSettings).values(settingsData as typeof accountingSettings.$inferInsert).returning()

      // Seed default modes of payment
      const defaultModes = [
        { name: 'Cash', type: 'cash' as const, methodKey: undefined as string | undefined, sortOrder: 1 },
        { name: 'Bank Transfer', type: 'bank' as const, methodKey: 'bank_transfer', sortOrder: 2 },
        { name: 'Credit Card', type: 'bank' as const, methodKey: 'card', sortOrder: 3 },
        { name: 'Cheque', type: 'bank' as const, methodKey: undefined as string | undefined, sortOrder: 4 },
        // Station 3.4 (decision D1): KNET is a payment method of its own and
        // its money is money of the bank. The key resolves the configured
        // KNET account for both sales and standalone deposit receipts.
        { name: 'KNET', type: 'bank' as const, methodKey: 'knet', sortOrder: 5 },
      ]

      // Map modes to default accounts where possible
      const cashAccountId = accountNumberToId.get('1110') || null // Cash account
      const bankAccountId = accountNumberToId.get('1120') || null // Bank Accounts group (individual bank COA entries are created when bank accounts are added)
      const actualBankAccountId = await resolveBankAccountId(db, tenantId)

      for (const mode of defaultModes) {
        await db.insert(modesOfPayment).values({
          tenantId,
          name: mode.name,
          type: mode.type,
          methodKey: mode.methodKey,
          // Station R36 (P2-a): the mode of payment of KNET carries NO
          // account. The number 1120 is the GROUP of the banks of the default
          // chart of accounts, and a group never carries a voucher: the
          // account of the money of the KNET amounts is the bank account of
          // the company, and it is resolved where the money is posted.
          //
          // The other keyed bank tenders (a bank transfer, a card) point at
          // the bank account of the company when one exists: the default
          // 1120 group cannot carry a deposit voucher, so a keyed tender
          // stays unmapped until a postable bank exists. A company that has
          // no bank account of its own yet keeps the group of the banks,
          // the way the other bank tenders do.
          defaultAccountId: isKnet(mode.methodKey)
            ? null
            : mode.methodKey
              ? actualBankAccountId ?? bankAccountId
              : mode.type === 'cash' ? cashAccountId : bankAccountId,
          isEnabled: true,
          sortOrder: mode.sortOrder,
        }).onConflictDoNothing()
      }
      const tenant = await db.query.tenants.findFirst({ where: eq(tenants.id, tenantId), columns: { country: true, currency: true } })
      if (tenant?.country === 'KW' && tenant.currency === 'KWD') await provisionSalonWamdMode(db, tenantId, actualBankAccountId)

      logAndBroadcast(tenantId, 'account', 'created', settings.id)

      return NextResponse.json({
        message: 'Accounting setup completed successfully',
        accountsCreated: accountNumberToId.size,
        settingsId: settings.id,
      })
    })
  } catch (error) {
    // Station 1.9b: a refusal of the branch scope is a 403, not a server fault.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    logError('api/accounting/setup', error)
    return NextResponse.json({ error: 'Failed to set up accounting' }, { status: 500 })
  }
}
