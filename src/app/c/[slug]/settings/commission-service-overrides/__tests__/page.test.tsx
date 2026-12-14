/**
 * @jest-environment node
 */

/**
 * QA-020: the page of the service overrides is a page of a salon company.
 *
 * A company of another business type gets the page of "not found", and not a
 * refusal: the answer does not disclose that the page exists.
 */

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  usePathname: () => '/c/acme/settings/commission-service-overrides',
  useParams: () => ({ slug: 'acme' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

// The screen is not the subject of this test: the question is the answer of
// the page, and not what the screen draws.
jest.mock('../CommissionServiceOverridesScreen', () => ({
  CommissionServiceOverridesScreen: () => null,
  default: () => null,
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => children,
}))

import { authWithCompany } from '@/lib/auth'
import CommissionServiceOverridesPage from '../page'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '11111111-1111-4111-8111-111111111111'

/** A session of a company of the given business type. */
function sessionOf(businessType: string) {
  return {
    user: {
      id: USER_ID,
      accountId: null,
      email: 'owner@example.com',
      name: 'Owner',
      role: 'owner',
      customRoleId: null,
      tenantId: TENANT_ID,
      tenantSlug: 'acme',
      tenantName: 'Acme',
      businessType,
      aiEnabled: false,
      isSuperAdmin: false,
      isOwner: true,
      mode: 'company' as const,
    },
  }
}

describe('the page of the service overrides', () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it('answers not found to a company that is not a salon', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('retail'))

    await expect(CommissionServiceOverridesPage()).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('is offered to a salon company', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('salon'))

    const element = await CommissionServiceOverridesPage()

    expect(element).toBeTruthy()
  })
})
