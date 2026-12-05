/** @jest-environment node */
import { NextRequest } from 'next/server'

const mockFindFirst = jest.fn()
jest.mock('@/lib/db', () => ({
  db: { query: { payhereTransactions: { findFirst: (...args: unknown[]) => mockFindFirst(...args) } } },
}))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: jest.fn() }))

import { GET } from '@/app/api/payhere/return/route'
import { accountAuth } from '@/lib/auth/account-auth'

const mockAuth = accountAuth as unknown as jest.Mock
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function callReturn(orderId: string) {
  return GET(new NextRequest(`http://localhost/api/payhere/return?order_id=${orderId}`))
}

function redirectParams(res: Response) {
  return new URL(res.headers.get('location') as string).searchParams
}

describe('GET /api/payhere/return (WSR-011)', () => {
  beforeEach(() => {
    mockFindFirst.mockReset()
    mockAuth.mockReset()
    mockFindFirst.mockResolvedValue({ orderId: 'ORD-1', accountId: OWNER, status: 'success' })
  })

  it('reveals no payment status without a session', async () => {
    mockAuth.mockResolvedValue(null)

    const params = redirectParams(await callReturn('ORD-1'))

    expect(params.get('payment')).toBeNull()
    expect(params.get('order_id')).toBeNull()
  })

  it("answers another account's order like an unknown order", async () => {
    mockAuth.mockResolvedValue({ user: { accountId: OTHER } })

    const params = redirectParams(await callReturn('ORD-1'))

    expect(params.get('payment')).toBeNull()
    expect(params.get('error')).toBe('transaction_not_found')
  })

  it('redirects the owner with the stored status', async () => {
    mockAuth.mockResolvedValue({ user: { accountId: OWNER } })

    const params = redirectParams(await callReturn('ORD-1'))

    expect(params.get('payment')).toBe('success')
    expect(params.get('order_id')).toBe('ORD-1')
  })
})
