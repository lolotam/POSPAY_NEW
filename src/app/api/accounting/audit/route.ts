import { NextResponse } from 'next/server'
import { withAuthTenant } from '@/lib/db'
import { requirePermission } from '@/lib/auth/roles'
import { sql } from 'drizzle-orm'
import { subMoney } from '@/lib/money'
import { getTenantCurrency } from '@/lib/utils/tenant-currency'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { hierarchyErrorResponse } from '@/lib/branches/http'
import { requireCompanyScreen, scopeOf } from '@/lib/branches/scope'
import { BranchRowNotFoundError, BranchScopeError } from '@/lib/branches/errors'
import { isErrorContractEnabled } from '@/lib/errors/contract'
import { errorResponse, varyHeaderOf } from '@/lib/errors/response'
import type {
  AccountBalanceConsistencyParams,
  AuditCheckId,
  AuditCheckParams,
  AuditOutcome,
  BalanceDriftRow,
  BuiltInAccountId,
  CostCenterCoverageParams,
  DebitCreditBalanceParams,
  OrphanedGlEntriesParams,
  SystemAccountConfigurationParams,
  UnpostedEntriesParams,
} from '@/lib/accounting/audit-contract'

/**
 * One check of the audit, in the shape the route builds it.
 *
 * The legacy fields are the body every client of the old contract reads, and
 * they are built from the same values as before. The id, the outcome and the
 * typed parameters are the new representation: they name the check, name what
 * happened and carry the values the screen renders, so the screen never reads
 * an English sentence to know what the result was.
 */
interface AuditCheckDraft {
  id: AuditCheckId
  name: string
  status: 'pass' | 'warn' | 'fail'
  message: string
  details?: unknown
  outcome: AuditOutcome
  params?: AuditCheckParams
}

/** The body of a check, in the legacy representation. */
function legacyCheckOf(draft: AuditCheckDraft): Record<string, unknown> {
  const legacy: Record<string, unknown> = {
    name: draft.name,
    status: draft.status,
    message: draft.message,
  }
  if (draft.details !== undefined) legacy.details = draft.details
  return legacy
}

/** The body of a check, in the new representation. */
function contractedCheckOf(draft: AuditCheckDraft): Record<string, unknown> {
  const contracted: Record<string, unknown> = {
    ...legacyCheckOf(draft),
    id: draft.id,
    outcome: draft.outcome,
  }
  if (draft.params !== undefined) contracted.params = draft.params
  return contracted
}

export async function GET(request: Request) {
  // The header asks for the representation only; the access, the scope and the
  // disclosure are the same in both modes.
  const contracted = isErrorContractEnabled(request)

  try {
    const result = await withAuthTenant(async (session, db) => {
      // Station 1.9b, disposition C (B7): the accounting audit has no
      // branch dimension, so a scoped person is refused before any read.
      requireCompanyScreen(scopeOf(session))

      const permError = requirePermission(session, 'viewAccounting')
      if (permError) {
        // The refusal keeps its legacy body; the new representation names it.
        return {
          kind: 'refusal' as const,
          body: { error: 'Insufficient permissions' },
          status: 403,
          issue: { code: 'FORBIDDEN' as const },
        }
      }

      const tenantId = session.user.tenantId
      // The currency of the tenant decides the decimals of every amount.
      const currency = await getTenantCurrency(db, tenantId)
      const checks: AuditCheckDraft[] = []

      // 1. Debit/Credit Balance Check - total debits must equal total credits
      try {
        const balanceResult = await db.execute(sql`
          SELECT
            COALESCE(SUM(debit::numeric), 0) as total_debit,
            COALESCE(SUM(credit::numeric), 0) as total_credit,
            COALESCE(SUM(debit::numeric), 0) - COALESCE(SUM(credit::numeric), 0) as imbalance
          FROM gl_entries
          WHERE tenant_id = ${tenantId}
        `)
        const balanceCheck = (balanceResult as { rows?: Record<string, unknown>[] }).rows?.[0]
        // The imbalance is money: it is compared exactly, at the currency's decimals.
        const imbalanceText = subMoney(
          String(balanceCheck?.total_debit || '0'),
          String(balanceCheck?.total_credit || '0'),
          currency
        )
        const imbalance = moneyNumber(imbalanceText, currency)
        const totalDebit = moneyNumber(String(balanceCheck?.total_debit || '0'), currency)
        const totalCredit = moneyNumber(String(balanceCheck?.total_credit || '0'), currency)
        const balanced = Number(imbalanceText) === 0

        const params: DebitCreditBalanceParams = {
          totalDebit: moneyText(String(balanceCheck?.total_debit || '0'), currency),
          totalCredit: moneyText(String(balanceCheck?.total_credit || '0'), currency),
          imbalance: moneyText(imbalanceText, currency),
        }

        checks.push({
          id: 'debitCreditBalance',
          name: 'Debit/Credit Balance',
          status: balanced ? 'pass' : 'fail',
          message: balanced
            ? `Balanced. Total debits: ${totalDebit.toLocaleString()}, Total credits: ${totalCredit.toLocaleString()}`
            : `IMBALANCED by ${imbalance.toLocaleString()}. Total debits: ${totalDebit.toLocaleString()}, Total credits: ${totalCredit.toLocaleString()}`,
          details: { totalDebit, totalCredit, imbalance },
          outcome: balanced ? 'balanced' : 'imbalanced',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'debitCreditBalance',
          name: 'Debit/Credit Balance',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 2. Account Balance Consistency - compare running balance with GL sum
      try {
        const inconsistencies = await db.execute(sql`
          SELECT
            coa.id,
            coa.account_number,
            coa.name,
            coa.balance as running_balance,
            COALESCE(SUM(gl.debit::numeric), 0) - COALESCE(SUM(gl.credit::numeric), 0) as calculated_balance,
            coa.balance::numeric - (COALESCE(SUM(gl.debit::numeric), 0) - COALESCE(SUM(gl.credit::numeric), 0)) as drift
          FROM chart_of_accounts coa
          LEFT JOIN gl_entries gl ON gl.account_id = coa.id
          WHERE coa.tenant_id = ${tenantId} AND coa.is_group = false
          GROUP BY coa.id, coa.account_number, coa.name, coa.balance
          HAVING coa.balance::numeric - (COALESCE(SUM(gl.debit::numeric), 0) - COALESCE(SUM(gl.credit::numeric), 0)) <> 0
          ORDER BY ABS(coa.balance::numeric - (COALESCE(SUM(gl.debit::numeric), 0) - COALESCE(SUM(gl.credit::numeric), 0))) DESC
          LIMIT 20
        `)

        const rows = inconsistencies.rows || []
        const shownRows = rows.slice(0, 10)
        const driftRows: BalanceDriftRow[] = shownRows.map((r: Record<string, unknown>) => ({
          accountNumber: String(r.account_number ?? ''),
          name: String(r.name ?? ''),
          runningBalance: moneyText(r.running_balance as string | number, currency),
          calculatedBalance: moneyText(r.calculated_balance as string | number, currency),
          drift: moneyText(r.drift as string | number, currency),
        }))
        const params: AccountBalanceConsistencyParams = {
          driftCount: rows.length,
          driftRows,
        }

        checks.push({
          id: 'accountBalanceConsistency',
          name: 'Account Balance Consistency',
          status: rows.length === 0 ? 'pass' : 'warn',
          message: rows.length === 0
            ? 'All account balances match GL entry sums'
            : `${rows.length} account(s) have balance drift`,
          details: rows.length > 0
            ? shownRows.map((r: Record<string, unknown>) => ({
              accountNumber: r.account_number,
              name: r.name,
              runningBalance: r.running_balance,
              calculatedBalance: r.calculated_balance,
              drift: r.drift,
            }))
            : undefined,
          outcome: rows.length === 0 ? 'balancesMatch' : 'balanceDrift',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'accountBalanceConsistency',
          name: 'Account Balance Consistency',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 3. Unposted Sales - completed sales without GL entries
      try {
        const unpostedSalesRes = await db.execute(sql`
          SELECT count(*)::int as count
          FROM sales s
          WHERE s.tenant_id = ${tenantId}
            AND s.status = 'completed'
            AND NOT EXISTS (
              SELECT 1 FROM gl_entries gl
              WHERE gl.voucher_id = s.id
              AND gl.voucher_type = 'sale'
            )
        `)
        const unpostedSales = (unpostedSalesRes as { rows?: Record<string, unknown>[] }).rows?.[0]

        const count = Number(unpostedSales?.count || 0)
        const params: UnpostedEntriesParams = { count }

        checks.push({
          id: 'unpostedSales',
          name: 'Unposted Sales',
          status: count === 0 ? 'pass' : 'warn',
          message: count === 0
            ? 'All completed sales have GL entries'
            : `${count} completed sale(s) without GL entries`,
          outcome: count === 0 ? 'allPosted' : 'missingEntries',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'unpostedSales',
          name: 'Unposted Sales',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 4. Unposted Purchases - submitted purchases without GL entries
      try {
        const unpostedPurchasesRes = await db.execute(sql`
          SELECT count(*)::int as count
          FROM purchases p
          WHERE p.tenant_id = ${tenantId}
            AND p.status NOT IN ('cancelled', 'draft')
            AND NOT EXISTS (
              SELECT 1 FROM gl_entries gl
              WHERE gl.voucher_id = p.id
              AND gl.voucher_type = 'purchase'
            )
        `)
        const unpostedPurchases = (unpostedPurchasesRes as { rows?: Record<string, unknown>[] }).rows?.[0]

        const count = Number(unpostedPurchases?.count || 0)
        const params: UnpostedEntriesParams = { count }

        checks.push({
          id: 'unpostedPurchases',
          name: 'Unposted Purchases',
          status: count === 0 ? 'pass' : 'warn',
          message: count === 0
            ? 'All submitted purchases have GL entries'
            : `${count} submitted purchase(s) without GL entries`,
          outcome: count === 0 ? 'allPosted' : 'missingEntries',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'unpostedPurchases',
          name: 'Unposted Purchases',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 5. Missing System Accounts - check all required default accounts
      try {
        const settingsRes = await db.execute(sql`
          SELECT
            default_cash_account_id,
            default_bank_account_id,
            default_receivable_account_id,
            default_payable_account_id,
            default_income_account_id,
            default_cogs_account_id,
            default_stock_account_id,
            default_tax_account_id,
            default_round_off_account_id,
            default_stock_adjustment_account_id,
            default_wip_account_id,
            auto_post_sales,
            auto_post_purchases
          FROM accounting_settings
          WHERE tenant_id = ${tenantId}
          LIMIT 1
        `)
        const settings = (settingsRes as { rows?: Record<string, unknown>[] }).rows?.[0]

        if (!settings) {
          checks.push({
            id: 'systemAccountConfiguration',
            name: 'System Account Configuration',
            status: 'fail',
            message: 'No accounting settings found. Run setup wizard.',
            outcome: 'noSettings',
          })
        } else {
          const required: Array<{ key: string; label: string; id: BuiltInAccountId }> = [
            { key: 'default_cash_account_id', label: 'Cash', id: 'cash' },
            { key: 'default_bank_account_id', label: 'Bank', id: 'bank' },
            { key: 'default_receivable_account_id', label: 'Receivable', id: 'receivable' },
            { key: 'default_payable_account_id', label: 'Payable', id: 'payable' },
            { key: 'default_income_account_id', label: 'Income', id: 'income' },
            { key: 'default_cogs_account_id', label: 'COGS', id: 'cogs' },
            { key: 'default_stock_account_id', label: 'Stock', id: 'stock' },
            { key: 'default_tax_account_id', label: 'Tax', id: 'tax' },
          ]
          const missing = required.filter(r => !(settings as Record<string, unknown>)[r.key])

          const params: SystemAccountConfigurationParams = {
            missingAccountIds: missing.map(m => m.id),
            autoPostSales: (settings as Record<string, unknown>).auto_post_sales === true,
            autoPostPurchases: (settings as Record<string, unknown>).auto_post_purchases === true,
          }

          checks.push({
            id: 'systemAccountConfiguration',
            name: 'System Account Configuration',
            status: missing.length === 0 ? 'pass' : 'fail',
            message: missing.length === 0
              ? 'All required system accounts configured'
              : `Missing: ${missing.map(m => m.label).join(', ')}`,
            details: {
              autoPostSales: (settings as Record<string, unknown>).auto_post_sales,
              autoPostPurchases: (settings as Record<string, unknown>).auto_post_purchases,
              missing: missing.map(m => m.label),
            },
            outcome: missing.length === 0 ? 'configured' : 'missingAccounts',
            params,
          })
        }
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'systemAccountConfiguration',
          name: 'System Account Configuration',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 6. Cost Center Coverage
      try {
        const salesCoverageRes = await db.execute(sql`
          SELECT
            count(*)::int as total,
            count(cost_center_id)::int as with_cost_center
          FROM sales
          WHERE tenant_id = ${tenantId} AND status = 'completed'
        `)
        const salesCoverage = (salesCoverageRes as { rows?: Record<string, unknown>[] }).rows?.[0]

        const total = Number(salesCoverage?.total || 0)
        const withCC = Number(salesCoverage?.with_cost_center || 0)
        const pct = total > 0 ? Math.round((withCC / total) * 100) : 100

        const params: CostCenterCoverageParams = { percent: pct, assigned: withCC, total }

        checks.push({
          id: 'costCenterCoverageSales',
          name: 'Cost Center Coverage (Sales)',
          status: pct >= 80 ? 'pass' : pct >= 50 ? 'warn' : 'fail',
          message: `${pct}% of completed sales have cost centers assigned (${withCC}/${total})`,
          outcome: 'coverage',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'costCenterCoverageSales',
          name: 'Cost Center Coverage (Sales)',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // 7. Orphaned GL Entries
      try {
        const orphanedResults = await db.execute(sql`
          SELECT voucher_type, count(DISTINCT voucher_id)::int as count
          FROM gl_entries
          WHERE tenant_id = ${tenantId}
            AND voucher_type = 'sale'
            AND voucher_id NOT IN (SELECT id FROM sales WHERE tenant_id = ${tenantId})
          GROUP BY voucher_type
          UNION ALL
          SELECT voucher_type, count(DISTINCT voucher_id)::int as count
          FROM gl_entries
          WHERE tenant_id = ${tenantId}
            AND voucher_type = 'purchase'
            AND voucher_id NOT IN (SELECT id FROM purchases WHERE tenant_id = ${tenantId})
          GROUP BY voucher_type
        `)

        const orphanRows = orphanedResults.rows || []
        const totalOrphaned = orphanRows.reduce((sum: number, r: Record<string, unknown>) => sum + Number(r.count || 0), 0)

        const params: OrphanedGlEntriesParams = {
          total: totalOrphaned,
          entries: orphanRows.map((r: Record<string, unknown>) => ({
            voucherType: String(r.voucher_type ?? ''),
            count: Number(r.count || 0),
          })),
        }

        checks.push({
          id: 'orphanedGlEntries',
          name: 'Orphaned GL Entries',
          status: totalOrphaned === 0 ? 'pass' : 'warn',
          message: totalOrphaned === 0
            ? 'No orphaned GL entries found'
            : `${totalOrphaned} GL entries reference deleted documents`,
          details: totalOrphaned > 0 ? orphanRows : undefined,
          outcome: totalOrphaned === 0 ? 'noOrphans' : 'orphansFound',
          params,
        })
      } catch (error) {
        // Station 1.9b, B14: a scope refusal is never swallowed by a check.
        if (error instanceof BranchScopeError || error instanceof BranchRowNotFoundError) throw error
        checks.push({
          id: 'orphanedGlEntries',
          name: 'Orphaned GL Entries',
          status: 'fail',
          message: 'Failed to check',
          outcome: 'checkFailed',
        })
      }

      // Summary
      const passCount = checks.filter(c => c.status === 'pass').length
      const warnCount = checks.filter(c => c.status === 'warn').length
      const failCount = checks.filter(c => c.status === 'fail').length

      return {
        kind: 'payload' as const,
        payload: {
          checks: contracted ? checks.map(contractedCheckOf) : checks.map(legacyCheckOf),
          summary: {
            total: checks.length,
            pass: passCount,
            warn: warnCount,
            fail: failCount,
            overallStatus: failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass',
          },
          auditedAt: new Date().toISOString(),
        },
      }
    })

    if (!result) {
      return errorResponse(
        request,
        { error: 'Unauthorized' },
        { status: 401, issue: { code: 'UNAUTHORIZED' } },
      )
    }

    if (result.kind === 'refusal') {
      return errorResponse(request, result.body, {
        status: result.status,
        issue: result.issue,
      })
    }

    // The two representations are kept apart for any cache that holds them:
    // both of them declare the header they vary by.
    return NextResponse.json(result.payload, {
      headers: { Vary: varyHeaderOf(null) },
    })
  } catch (error) {
    // Station 1.9b, B14: a scope refusal is mapped before anything is logged.
    const refusal = hierarchyErrorResponse(error)
    if (refusal) return refusal
    throw error
  }
}
