import { useEffect } from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { SalesDashboard } from '@/components/pos/SalesDashboard'

jest.mock('@/hooks', () => ({
  useRealtimeData: (fn: () => void) => {
    useEffect(() => {
      fn()
    }, [fn])
    return { refresh: jest.fn(), isRealtime: false }
  },
}))

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

describe('sales namespace — SalesDashboard Arabic plurals', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    [0, 'لا توجد معاملات', 'لا توجد استرجاعات'],
    [1, 'معاملة واحدة', 'استرجاع واحد'],
    [2, 'معاملتان', 'استرجاعان'],
    [3, '3 معاملات', '3 استرجاعات'],
    [11, '11 معاملة', '11 استرجاعاً'],
    [100, '100 معاملة', '100 استرجاع'],
  ])(
    'renders Arabic transaction and return plurals for count %i',
    async (count, expectedTransactions, expectedReturns) => {
      global.fetch = jest.fn(async () => ({
        ok: true,
        json: async () => ({
          today: {
            totalSales: 10,
            totalReturns: 1,
            netSales: 9,
            transactionCount: count,
            returnCount: count,
            pendingCount: 0,
          },
          week: { totalSales: 10, netSales: 9, transactionCount: count },
          month: { totalSales: 10, netSales: 9, transactionCount: count },
          paymentBreakdown: [],
        }),
      })) as unknown as typeof fetch

      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <SalesDashboard />
        </CompanyContextProvider>,
        { locale: 'ar' },
      )

      expect((await screen.findAllByText(expectedTransactions)).length).toBe(2)
      expect(screen.getByText(expectedReturns)).toBeInTheDocument()
      expect(screen.getByText('مبيعات اليوم')).toBeInTheDocument()
      expect(screen.getByText('استرجاعات اليوم')).toBeInTheDocument()
    },
  )
})
