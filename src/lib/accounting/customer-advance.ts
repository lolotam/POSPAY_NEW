/**
 * The Customer Advances account of a company (fix round 3, P1-b).
 *
 * The money of a layaway enters the store through its instalments: every
 * instalment is credited to the account of the advance that was configured
 * when it was collected. The completion of the contract settles the sale
 * against THOSE accounts, so the reader of the account of today has to be
 * one place, read under the same lock everywhere it is used.
 *
 * The income account is read here as well: the forfeiture of a layaway posts
 * the money it keeps to that account (station layaway cash, R07), and the two
 * accounts have to be read under the same lock, in the same snapshot.
 */

import { accountingSettings } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db'

/**
 * The Customer Advances account of the company, the account the income of the
 * company lands on, and whether the company posts its sales at all.
 *
 * The settings are read with a SHARE lock, so they stay stable through the
 * posting of the transaction.
 */
export async function readCustomerAdvancesAccount(
  tx: Pick<TenantDb, 'select'>,
  tenantId: string,
): Promise<{
  autoPostSales: boolean
  advanceAccountId: string | null
  incomeAccountId: string | null
  cashAccountId: string | null
  currentFiscalYearId: string | null
}> {
  const [settings] = await tx
    .select({
      autoPostSales: accountingSettings.autoPostSales,
      advanceAccountId: accountingSettings.defaultAdvanceReceivedAccountId,
      incomeAccountId: accountingSettings.defaultIncomeAccountId,
      cashAccountId: accountingSettings.defaultCashAccountId,
      currentFiscalYearId: accountingSettings.currentFiscalYearId,
    })
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    // Keep the accounting settings stable through posting.
    .for('share')

  return {
    autoPostSales: settings?.autoPostSales === true,
    advanceAccountId: settings?.advanceAccountId ?? null,
    incomeAccountId: settings?.incomeAccountId ?? null,
    cashAccountId: settings?.cashAccountId ?? null,
    currentFiscalYearId: settings?.currentFiscalYearId ?? null,
  }
}
