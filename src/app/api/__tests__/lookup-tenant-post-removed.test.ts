/** @jest-environment node */
jest.mock('@/lib/db', () => ({
  db: {},
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import * as mod from '@/app/api/lookup-tenant/route'

// PB1: public email -> company lookup removed, 2026-12-01
describe('/api/lookup-tenant route exports (PB1)', () => {
  it('does not export POST and still exports GET', () => {
    expect((mod as Record<string, unknown>).POST).toBeUndefined()
    expect(typeof mod.GET).toBe('function')
  })
})
