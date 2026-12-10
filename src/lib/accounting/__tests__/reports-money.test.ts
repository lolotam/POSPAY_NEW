/** @jest-environment node */

// Station 1.9b: the routes of this suite refuse a scoped person before any read
// (OD-3). This suite replaces withTenant with a plain callback, so the request
// scope is never loaded; every actor here is company-wide.
jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

import { NextRequest } from 'next/server'

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import { withTenant } from '@/lib/db'
import { getBalanceSheet, getProfitAndLoss, getTrialBalance } from '../reports'
import { GET as getProfitAndLossRoute } from '@/app/api/accounting/reports/profit-and-loss/route'
import { GET as getBalanceSheetRoute } from '@/app/api/accounting/reports/balance-sheet/route'

const mockAuthWithCompany = authWithCompany as jest.Mock
const mockWithTenant = withTenant as jest.Mock

describe('accounting reports exact string arithmetic and tenant currency', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('nets wide SQL trial balance sums as decimal strings without TypeError or float drift', async () => {
    const accounts = [
      {
        id: 'acc-1',
        accountNumber: '1000',
        name: 'Cash',
        rootType: 'asset',
      },
    ]
    const openingRows = [
      {
        accountId: 'acc-1',
        totalDebit: '100000000000000.01',
        totalCredit: '100000000000000.00',
      },
    ]
    const periodRows: Array<{ accountId: string; totalDebit: string; totalCredit: string }> = []

    let selectCall = 0
    const mockDb = {
      select: jest.fn(() => {
        selectCall++
        if (selectCall === 1) {
          return {
            from: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                orderBy: jest.fn().mockResolvedValue(accounts),
              }),
            }),
          }
        }
        const rows = selectCall === 2 ? openingRows : periodRows
        return {
          from: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              groupBy: jest.fn().mockResolvedValue(rows),
            }),
          }),
        }
      }),
    }

    const rows = await getTrialBalance(mockDb, 'tenant-1', '2026-01-01', '2026-01-31', undefined, 'SAR')
    expect(rows).toHaveLength(1)
    expect(rows[0].openingDebit).toBe(0.01)
    expect(rows[0].openingCredit).toBe(0)
    expect(rows[0].closingDebit).toBe(0.01)
    expect(rows[0].closingCredit).toBe(0)
  })

  it('preserves 3-decimal KWD balances in profit-and-loss and balance-sheet routes (primary + comparison)', async () => {
    mockAuthWithCompany.mockResolvedValue({
      user: {
        id: 'user-1',
        tenantId: 'tenant-kwd',
        role: 'owner',
      },
    })

    // Mock DB returning KWD tenant currency and 0.001 GL aggregates
    const mockDb = {
      query: {
        tenants: {
          findFirst: jest.fn().mockResolvedValue({ currency: 'KWD' }),
        },
      },
      select: jest.fn((selection?: Record<string, unknown>) => {
        // accountingSettings / fiscalYears queries return empty
        if (!selection) {
          return {
            from: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                limit: jest.fn().mockResolvedValue([]),
              }),
            }),
          }
        }
        // GL aggregate query
        return {
          from: jest.fn().mockReturnValue({
            innerJoin: jest.fn().mockReturnValue({
              where: jest.fn().mockReturnValue({
                groupBy: jest.fn().mockReturnValue({
                  orderBy: jest.fn().mockResolvedValue([
                    {
                      accountId: 'acc-inc',
                      accountNumber: '4000',
                      accountName: 'Sales',
                      rootType: 'income',
                      accountType: 'income',
                      totalDebit: '0',
                      totalCredit: '0.001',
                    },
                    {
                      accountId: 'acc-asset',
                      accountNumber: '1000',
                      accountName: 'Cash',
                      rootType: 'asset',
                      accountType: 'asset',
                      totalDebit: '0.001',
                      totalCredit: '0',
                    },
                  ]),
                }),
              }),
            }),
          }),
        }
      }),
    }

    mockWithTenant.mockImplementation(async (_tenantId: string, cb: (db: unknown) => Promise<unknown>) =>
      cb(mockDb),
    )

    const plRes = await getProfitAndLossRoute(
      new NextRequest(
        'http://localhost/api/accounting/reports/profit-and-loss?fromDate=2026-01-01&toDate=2026-01-31&compareFromDate=2025-01-01&compareToDate=2025-01-31',
      ),
    )
    expect(plRes.status).toBe(200)
    const plBody = (await plRes.json()) as {
      totalIncome: number
      netProfitLoss: number
      comparison: { totalIncome: number; netProfitLoss: number }
    }
    expect(plBody.totalIncome).toBe(0.001)
    expect(plBody.netProfitLoss).toBe(0.001)
    expect(plBody.comparison.totalIncome).toBe(0.001)
    expect(plBody.comparison.netProfitLoss).toBe(0.001)

    const bsRes = await getBalanceSheetRoute(
      new NextRequest(
        'http://localhost/api/accounting/reports/balance-sheet?asOfDate=2026-01-31&compareAsOfDate=2025-01-31',
      ),
    )
    expect(bsRes.status).toBe(200)
    const bsBody = (await bsRes.json()) as {
      totalAssets: number
      netProfit: number
      comparison: { totalAssets: number; netProfit: number }
    }
    expect(bsBody.totalAssets).toBe(0.001)
    expect(bsBody.netProfit).toBe(0.001)
    expect(bsBody.comparison.totalAssets).toBe(0.001)
    expect(bsBody.comparison.netProfit).toBe(0.001)
  })

  it('requires currency on getProfitAndLoss and getBalanceSheet and preserves 3-decimal KWD sums', async () => {
    const mockPlDb = {
      select: jest.fn(() => ({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              groupBy: jest.fn().mockReturnValue({
                orderBy: jest.fn().mockResolvedValue([
                  {
                    accountId: 'acc-1',
                    accountNumber: '4000',
                    accountName: 'Revenue',
                    rootType: 'income',
                    accountType: 'income',
                    totalDebit: '100000000000000.000',
                    totalCredit: '100000000000000.001',
                  },
                ]),
              }),
            }),
          }),
        }),
      })),
    }

    const pl = await getProfitAndLoss(mockPlDb, 'tenant-kwd', '2026-01-01', '2026-01-31', undefined, 'KWD')
    expect(pl.totalIncome).toBe(0.001)
    expect(pl.netProfit).toBe(0.001)

    const bs = await getBalanceSheet(mockPlDb, 'tenant-kwd', '2026-01-31', '2026-01-01', undefined, 'KWD')
    expect(bs.netProfit).toBe(0.001)
  })
})
