/** @jest-environment node */

import { NextRequest } from 'next/server'
import { COMPANY_SCOPE, setRequestScope } from '@/lib/branches/scope'
import { items, sales } from '@/lib/db/schema'
import { GET } from '../route'

jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({
    user: { tenantId: 'tenant-1', tenantSlug: 'test-shop', businessType: 'retail' },
  }),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/db', () => ({
  withTenant: async (session: object, callback: (db: unknown) => Promise<Response>) => {
    setRequestScope(session, COMPANY_SCOPE)
    const rows = new Map<unknown, object[]>([
      [sales, [{ id: 'sale-1', invoiceNo: 'INV-001', total: '9.450', customerName: null }]],
      [items, [{ id: 'item-1', name: 'Coffee beans', sellingPrice: '12.500', sku: null }]],
    ])

    return callback({
      query: { tenants: { findFirst: async () => ({ currency: 'KWD' }) } },
      select: () => ({
        from: (table: unknown) => {
          const query = {
            leftJoin: () => query,
            where: () => query,
            limit: async () => rows.get(table) ?? [],
          }
          return query
        },
      }),
    })
  },
}))

it.each([['en', 'KWD'], ['ar', 'د.ك']] as const)('formats search result amounts for ?locale=%s', async (locale, prefix) => {
  const response = await GET(new NextRequest(`http://localhost/api/search?q=coffee&locale=${locale}`))
  expect(response.status).toBe(200)
  const { results } = await response.json()

  expect(results.sales).toEqual([expect.objectContaining({ subtitle: `${prefix} 9.450` })])
  expect(results.items).toEqual([expect.objectContaining({ subtitle: `${prefix} 12.500` })])
})
