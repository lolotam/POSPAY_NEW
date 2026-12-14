/**
 * @jest-environment node
 */

/**
 * QA-021: the screens of the appointments belong to the auto service and to
 * the dealership.
 *
 * The address of the page was reachable in a company of another business type
 * (a salon), and it opened the screen of the auto service in English. The
 * module of the service center has an owner, and a company that does not own
 * it gets the page of "not found", and not a refusal: the answer does not
 * disclose that the page exists.
 *
 * The guard is the layout of the module: it covers the list of the
 * appointments and the detail of one appointment, and it asks the business
 * type of the company before anything of the module is rendered.
 */

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  usePathname: () => '/c/acme/appointments',
  useParams: () => ({ slug: 'acme' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
}))

import { authWithCompany } from '@/lib/auth'
import AppointmentsLayout from '../layout'

const TENANT_ID = '22222222-2222-4222-8222-222222222222'
const USER_ID = '11111111-1111-4111-8111-111111111111'

/** The screens of the module, as the layout receives them. */
const CHILDREN = 'the screens of the appointments'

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

/** The business types that do not own the module of the service center. */
const OTHER_BUSINESS_TYPES = ['salon', 'retail', 'restaurant', 'supermarket']

/** The business types that own the module of the service center. */
const SERVICE_BUSINESS_TYPES = ['auto_service', 'dealership']

describe('the layout of the appointments', () => {
  afterEach(() => {
    jest.clearAllMocks()
  })

  it.each(OTHER_BUSINESS_TYPES)('answers not found to a %s company', async (businessType) => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(businessType))

    await expect(AppointmentsLayout({ children: CHILDREN })).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it.each(SERVICE_BUSINESS_TYPES)('renders the screens for a %s company', async (businessType) => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(sessionOf(businessType))

    const element = await AppointmentsLayout({ children: CHILDREN })

    expect(element).toBeTruthy()
    expect(element.props.children).toBe(CHILDREN)
  })

  it('answers not found to a request without a session', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)

    await expect(AppointmentsLayout({ children: CHILDREN })).rejects.toThrow('NEXT_NOT_FOUND')
  })
})
