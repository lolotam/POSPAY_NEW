/**
 * @jest-environment node
 */

/**
 * QA-023: the old screen of the commissions belongs to the companies that do
 * not run the engine of the salon.
 *
 * The salon runs one commission system, the one of the plans, the service
 * overrides and the statements. The old screen of the rates, of the matrix and
 * of the payouts belongs to the workshop, and a salon that opens its address
 * gets the page of "not found", and not a refusal: the answer does not
 * disclose that the page exists.
 *
 * The guard is the layout of the screen, and not a rewrite of the screen
 * itself: the screen keeps its body, its tabs and its routes.
 */

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  usePathname: () => '/c/acme/settings/commissions',
  useParams: () => ({ slug: 'acme' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import CommissionsLayout from '../layout'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '11111111-1111-4111-8111-111111111111'

/** The screen of the old commissions, as the layout receives it. */
const CHILDREN = 'the screen of the old commissions'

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

/**
 * The business types that keep the old system of the commissions: the sale of
 * the workshop, of the retail store, of the restaurant, of the supermarket and
 * of the dealership all carry a commission of the old calculator.
 */
const LEGACY_BUSINESS_TYPES = [
  'auto_service',
  'dealership',
  'retail',
  'restaurant',
  'supermarket',
]

describe('the layout of the old screen of the commissions', () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it('answers not found to a salon company', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf('salon'))

    await expect(CommissionsLayout({ children: CHILDREN })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it.each(LEGACY_BUSINESS_TYPES)('renders the screen for a %s company', async (businessType) => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(businessType))

    const element = await CommissionsLayout({ children: CHILDREN })

    expect(element).toBeTruthy()
    expect(element.props.children).toBe(CHILDREN)
  })

  it('answers not found to a request without a session', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)

    await expect(CommissionsLayout({ children: CHILDREN })).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
