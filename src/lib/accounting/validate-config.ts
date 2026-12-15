// Pre-validation helper for accounting configuration
// Call BEFORE starting a transaction to give the user a clear 400 error
// instead of a cryptic 500 after the transaction rolls back.

import { accountingSettings } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { NextResponse } from 'next/server'
import { withTenant, type TenantDb } from '@/lib/db'
import { systemTenant } from '@/lib/db/system-tenant'
import { readCustomerAdvancesAccount } from '@/lib/accounting/customer-advance'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DbOrTx = any

type OperationType =
  | 'sale'
  | 'purchase'
  | 'payment'
  | 'stock_adjustment'
  | 'stock_transfer'
  | 'gift_card_sale'
  | 'pos_shift_close'
  | 'work_order_invoice'

// Maps each operation to the accounts it requires and the auto-post flag it checks
const OPERATION_REQUIREMENTS: Record<OperationType, {
  autoPostFlag: 'autoPostSales' | 'autoPostPurchases'
  accounts: { field: string; label: string }[]
}> = {
  sale: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultIncomeAccountId', label: 'Sales Revenue' },
      { field: 'defaultReceivableAccountId', label: 'Accounts Receivable' },
      { field: 'defaultCashAccountId', label: 'Cash' },
    ],
  },
  purchase: {
    autoPostFlag: 'autoPostPurchases',
    accounts: [
      { field: 'defaultPayableAccountId', label: 'Accounts Payable' },
      { field: 'defaultCashAccountId', label: 'Cash' },
      // Stock OR COGS — at least one must exist (checked separately)
    ],
  },
  payment: {
    autoPostFlag: 'autoPostSales', // payments follow sales auto-post flag
    accounts: [
      { field: 'defaultCashAccountId', label: 'Cash' },
      { field: 'defaultReceivableAccountId', label: 'Accounts Receivable' },
      { field: 'defaultPayableAccountId', label: 'Accounts Payable' },
    ],
  },
  stock_adjustment: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultStockAccountId', label: 'Stock / Inventory' },
      { field: 'defaultStockAdjustmentAccountId', label: 'Stock Adjustment' },
    ],
  },
  stock_transfer: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultStockAccountId', label: 'Stock / Inventory' },
    ],
  },
  gift_card_sale: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultGiftCardLiabilityAccountId', label: 'Gift Card Liability' },
      { field: 'defaultCashAccountId', label: 'Cash' },
    ],
  },
  pos_shift_close: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultCashOverShortAccountId', label: 'Cash Over/Short' },
      { field: 'defaultCashAccountId', label: 'Cash' },
    ],
  },
  work_order_invoice: {
    autoPostFlag: 'autoPostSales',
    accounts: [
      { field: 'defaultIncomeAccountId', label: 'Sales Revenue' },
      { field: 'defaultReceivableAccountId', label: 'Accounts Receivable' },
      { field: 'defaultCashAccountId', label: 'Cash' },
    ],
  },
}

/**
 * Pre-validates that the accounting configuration has the required accounts
 * for a given operation type. Returns a NextResponse (400 error) if accounts
 * are missing, or null if everything is configured correctly.
 *
 * If auto-posting is disabled for this operation type, returns null (no error)
 * since GL entries won't be created anyway.
 */
export async function requireAccountingConfig(
  _db: DbOrTx,
  tenantId: string,
  operation: OperationType,
  options?: {
    readThroughHandle?: boolean
    /**
     * The accounts the caller does not need for THIS request.
     *
     * The cash account of the company is not needed by a request that moves
     * no money of the drawer (a KNET payment, whose money is money of the
     * bank). The names are the fields of the settings of the company.
     */
    skipAccounts?: readonly string[]
  }
): Promise<NextResponse | null> {
  // Use withTenant to ensure proper RLS context instead of raw db,
  // which can pick up leaked app_user role from the shared connection pool.
  // A caller that already owns a tenant handle (a route inside withTenant) reads through
  // it instead, so the check sees the same snapshot as the write it guards.
  const settings = options?.readThroughHandle
    ? await readAccountingSettings(_db as DbOrTx, tenantId)
    : await withTenant(systemTenant(tenantId, 'the accounting configuration check has no session'), async (tdb) => readAccountingSettings(tdb, tenantId))

  // No accounting settings at all — auto-posting won't happen, so no error
  if (!settings) return null

  const requirements = OPERATION_REQUIREMENTS[operation]

  // If auto-posting is disabled for this operation type, skip validation
  if (!settings[requirements.autoPostFlag]) return null

  // Check for purchase special case: needs Stock OR COGS
  if (operation === 'purchase') {
    if (!settings.defaultStockAccountId && !settings.defaultCOGSAccountId) {
      return NextResponse.json({
        error: 'Accounting not configured: missing Stock/Inventory or Cost of Goods Sold account. Go to Settings → Accounting to configure default accounts.',
        code: 'GL_ACCOUNTS_MISSING',
      }, { status: 400 })
    }
  }

  // Check all required accounts
  const missing: string[] = []
  const skipped = new Set(options?.skipAccounts ?? [])
  for (const account of requirements.accounts) {
    if (skipped.has(account.field)) continue
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!(settings as any)[account.field]) {
      missing.push(account.label)
    }
  }

  if (missing.length > 0) {
    return missingAccountsResponse(missing)
  }

  return null
}

/**
 * The accounting settings of a tenant, read through the given handle.
 */
async function readAccountingSettings(
  db: Pick<TenantDb, 'select'>,
  tenantId: string
): Promise<typeof accountingSettings.$inferSelect | null> {
  const [row] = await db.select()
    .from(accountingSettings)
    .where(eq(accountingSettings.tenantId, tenantId))
    .limit(1)
  return row || null
}

function missingAccountsResponse(missing: string[]): NextResponse {
  return NextResponse.json({
    error: `Accounting not configured: missing ${missing.join(', ')} account${missing.length > 1 ? 's' : ''}. Go to Settings → Accounting to configure default accounts.`,
    code: 'GL_ACCOUNTS_MISSING',
  }, { status: 400 })
}

/**
 * The Customer Advances account of a company that posts its sales.
 *
 * A sale that settles with the advance of the customer needs the account: the
 * completion of a layaway pays the sale with the money the instalments
 * brought in, so without the account the voucher of the sale would leave the
 * receivable of the sale open and the advance of the customer untouched.
 *
 * A company that does not post its sales needs no account: nothing is written
 * to the ledger.
 */
export async function requireCustomerAdvancesAccount(
  tx: Pick<TenantDb, 'select'>,
  tenantId: string,
  options: { settledByRecordedAccounts?: boolean } = {},
): Promise<NextResponse | null> {
  const settings = await readCustomerAdvancesAccount(tx, tenantId)

  // The money of the instalments of a layaway was credited to the account of
  // the advance of the day they were collected. When the instalments credit
  // the whole money of the contract, the account of today is not needed: the
  // sale settles against the accounts the instalments built (fix round 3,
  // P1-b).
  if (options.settledByRecordedAccounts) return null

  return settings.autoPostSales && !settings.advanceAccountId
    ? missingAccountsResponse(['Customer Advances'])
    : null
}

/**
 * The account of the overpayment of a sale: the same account of the advance of
 * the customer.
 */
export async function requireOverpaymentAdvanceAccount(
  tx: Pick<TenantDb, 'select'>,
  tenantId: string,
): Promise<NextResponse | null> {
  return requireCustomerAdvancesAccount(tx, tenantId)
}
