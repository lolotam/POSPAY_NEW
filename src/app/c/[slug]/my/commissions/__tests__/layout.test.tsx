/** @jest-environment node */

/**
 * The page of the self-service of the commissions.
 *
 * The screen shows the commissions and the payouts of the legacy engine of
 * the commissions. A salon runs the engine of the plans and the statements,
 * so the page of a salon is the page of "not found": the answer does not
 * disclose that the screen exists.
 */

import { authWithCompany } from '@/lib/auth'
import MyCommissionsLayout from '@/app/c/[slug]/my/commissions/layout'

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

const mockAuthWithCompany = authWithCompany as jest.Mock

describe('the page of the self-service of the commissions', () => {
  it('answers not found for a salon and renders the page for the other companies', async () => {
    mockAuthWithCompany.mockResolvedValueOnce({
      user: { businessType: 'salon' },
    })
    await expect(MyCommissionsLayout({ children: null })).rejects.toThrow('NEXT_NOT_FOUND')

    mockAuthWithCompany.mockResolvedValueOnce({
      user: { businessType: 'auto_service' },
    })
    await expect(MyCommissionsLayout({ children: null })).resolves.toBeDefined()

    // A request without a session is answered the same way: there is no
    // company whose business type could own the screen.
    mockAuthWithCompany.mockResolvedValueOnce(null)
    await expect(MyCommissionsLayout({ children: null })).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
