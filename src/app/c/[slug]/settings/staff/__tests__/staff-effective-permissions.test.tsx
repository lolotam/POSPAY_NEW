/** @jest-environment jsdom */

import '@/test-utils/fetch-globals'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import en from '../../../../../../../messages/en/settings.json'
import ar from '../../../../../../../messages/ar/settings.json'
import enLayout from '../../../../../../../messages/en/layout.json'
import arLayout from '../../../../../../../messages/ar/layout.json'
import StaffPage from '../page'

const mockSession = jest.fn()
const mockEffectivePermissions = jest.fn()
const mockToastError = jest.fn()

// roles.ts imports NextResponse even for its client-side permission helpers.
jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('next-auth/react', () => ({ useSession: () => mockSession() }))
jest.mock('@/hooks/useEffectivePermissions', () => ({
  useEffectivePermissions: () => mockEffectivePermissions(),
}))
jest.mock('next/navigation', () => ({
  usePathname: () => '/c/salon-test/settings/staff',
  useParams: () => ({ slug: 'salon-test' }),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
jest.mock('@/hooks/useRealtimeData', () => ({ useRealtimeData: jest.fn() }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'salon-test' }),
}))
jest.mock('../UserScopeSection', () => () => null)
jest.mock('@/components/ui/toast', () => ({
  toast: { error: (...args: unknown[]) => mockToastError(...args), success: jest.fn() },
}))

const staffMember = {
  id: 'staff-1',
  fullName: 'Test Stylist',
  email: 'staff-row@salon.test',
  role: 'technician',
  isActive: true,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}
const invite = {
  id: 'invite-1',
  email: 'pending-invite@salon.test',
  role: 'cashier',
  status: 'pending',
  createdAt: '2026-01-02T00:00:00Z',
  expiresAt: '2030-01-02T00:00:00Z',
}

const originalFetch = global.fetch
const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()

afterEach(() => {
  global.fetch = originalFetch
  jest.clearAllMocks()
})

function setPermissions(manageUsers: boolean | null, loading = false, stale = false) {
  mockEffectivePermissions.mockReturnValue({
    permissions: manageUsers === null ? null : { manageUsers },
    hasPermission: (key: string) => key === 'manageUsers' && manageUsers === true,
    loading,
    stale,
    failed: false,
  })
}

function requestPath(input: RequestInfo | URL) {
  const url = typeof input === 'string' || input instanceof URL ? input : input.url
  return new URL(url, location.origin).pathname
}

function staffRequests() {
  return fetchMock.mock.calls
    .map(([input]) => requestPath(input))
    .filter(path => path === '/api/users' || path === '/api/users/invites')
}

describe.each(['en', 'ar'] as const)('DEF-ACCESS-004 staff permissions (%s)', locale => {
  const { staff } = { en, ar }[locale]

  function mount(role: string, { sessionLoading = false, forbidden = false } = {}) {
    const user = { role, id: 'actor', tenantId: 'tenant-1', tenantSlug: 'salon-test' }
    mockSession.mockReturnValue(sessionLoading
      ? { status: 'loading', data: undefined }
      : { status: 'authenticated', data: { user } })

    // A forbidden read should be caught even if the page hides all returned data.
    global.fetch = fetchMock.mockImplementation(async input => {
      const path = requestPath(input)
      const body = path === '/api/users' ? [staffMember] : [invite]
      return {
        ok: !forbidden,
        status: forbidden ? 403 : 200,
        json: async () => forbidden ? {} : body,
      } as Response
    })
    return renderWithIntl(<StaffPage />, { locale })
  }

  function protectedContent() {
    return {
      tables: screen.queryAllByRole('table', { hidden: true }).length,
      addButtons: screen.queryAllByRole('button', { name: staff.add }).length,
      names: screen.queryAllByText(staffMember.fullName).length,
      emails: screen.queryAllByText(staffMember.email).length,
      invites: screen.queryAllByText(invite.email).length,
    }
  }

  const empty = { tables: 0, addButtons: 0, names: 0, emails: 0, invites: 0 }

  it.each(['cashier', 'receptionist', 'employee', 'accountant', 'manager'])(
    'denies %s without staff requests or error toasts when manageUsers is false',
    async role => {
      setPermissions(false)
      // Flush the entire mocked 403 response before checking for late error toasts.
      await act(async () => { mount(role, { forbidden: true }) })

      expect({
        denied: screen.queryAllByText(staff.accessDenied).length,
        requests: staffRequests(),
        errors: mockToastError.mock.calls.length,
        content: protectedContent(),
      }).toEqual({ denied: 1, requests: [], errors: 0, content: empty })
    },
  )

  it.each([
    { state: 'session loading', sessionLoading: true, loading: false, stale: false, grant: true },
    { state: 'permissions loading', sessionLoading: false, loading: true, stale: false, grant: true },
    { state: 'stale permissions', sessionLoading: false, loading: false, stale: true, grant: true },
    { state: 'missing permissions', sessionLoading: false, loading: false, stale: false, grant: null },
  ])('fails closed with $state', async ({ sessionLoading, loading, stale, grant }) => {
    setPermissions(grant, loading, stale)
    await act(async () => { mount('manager', { sessionLoading }) })
    expect({ requests: staffRequests(), content: protectedContent() })
      .toEqual({ requests: [], content: empty })
  })

  it.each(['cashier', 'owner'])('loads staff and pending invites for a granted %s', async role => {
    setPermissions(true)
    await act(async () => { mount(role) })
    expect(screen.queryByText(staff.accessDenied)).toBeNull()
    const table = await screen.findByRole('table', { name: staff.tableCaption })
    expect(within(table).getByText(staffMember.email)).toBeInTheDocument()
    expect(await screen.findByText(invite.email)).toBeInTheDocument()
    expect(staffRequests()).toEqual(expect.arrayContaining(['/api/users', '/api/users/invites']))
  })

  it('immediately removes the loaded staff row and invite when a manager loses access', async () => {
    setPermissions(true)
    const view = mount('manager')
    expect(await screen.findByText(staffMember.email)).toBeInTheDocument()
    expect(await screen.findByText(invite.email)).toBeInTheDocument()
    expect(screen.getByText(staffMember.fullName)).toBeInTheDocument()

    setPermissions(false)
    fetchMock.mockClear()
    view.rerender(<StaffPage />)
    const immediate = {
      denied: screen.queryAllByText(staff.accessDenied).length,
      content: protectedContent(),
    }
    // Capture the DOM synchronously, then drain any erroneous refresh before teardown.
    await act(async () => {})
    expect({ ...immediate, requests: staffRequests() })
      .toEqual({ denied: 1, content: empty, requests: [] })
  })
})

function deferStaffReads(member: typeof staffMember, pending: typeof invite) {
  const { promise, resolve } = Promise.withResolvers<void>()
  global.fetch = fetchMock.mockImplementation(async input => {
    const path = requestPath(input)
    await promise
    const body = path === '/api/users' ? [member] : [pending]
    return { ok: true, status: 200, json: async () => body } as Response
  })
  return async () => { await act(async () => { resolve() }) }
}

describe.each(['en', 'ar'] as const)('DEF-ACCESS-004 staff read ordering (%s)', locale => {
  const freshMember = { ...staffMember, fullName: 'Current Stylist', email: 'current-staff@salon.test' }
  const freshInvite = { ...invite, email: 'current-invite@salon.test' }
  const old = [staffMember.fullName, staffMember.email, invite.email]
  const fresh = [freshMember.fullName, freshMember.email, freshInvite.email]
  const records = () => [...old, ...fresh].filter(text => screen.queryAllByText(text).length > 0)

  it.each(['while denied', 'during reload', 'after fresh data'])(
    'ignores prior-grant staff and invite responses arriving %s', async timing => {
      const user = { role: 'manager', id: 'actor', tenantId: 'tenant-1', tenantSlug: 'salon-test' }
      mockSession.mockReturnValue({ status: 'authenticated', data: { user } })
      setPermissions(true)
      const finishOld = deferStaffReads(staffMember, invite)
      const view = renderWithIntl(<StaffPage />, { locale })
      const paths = ['/api/users', '/api/users/invites']
      expect(staffRequests().sort()).toEqual(paths)

      fetchMock.mockClear()
      setPermissions(false)
      view.rerender(<StaffPage />)
      if (timing === 'while denied') await finishOld()
      expect(screen.getByText({ en, ar }[locale].staff.accessDenied)).toBeInTheDocument()
      expect(records()).toEqual([])
      expect(staffRequests()).toEqual([])

      const finishFresh = deferStaffReads(freshMember, freshInvite)
      setPermissions(true)
      view.rerender(<StaffPage />)
      expect(staffRequests().sort()).toEqual(paths)
      if (timing === 'during reload') await finishOld()
      const duringReload = records()
      await finishFresh()
      expect(records()).toEqual(fresh)
      if (timing === 'after fresh data') await finishOld()
      expect({ duringReload, settled: records() }).toEqual({ duringReload: [], settled: fresh })
    },
  )

  const paths = ['/api/users', '/api/users/invites']
  const refreshLabel = { en: enLayout, ar: arLayout }[locale].listPage.refresh
  const refresh = () => fireEvent.click(screen.getByRole('button', { name: refreshLabel }))

  function setActor(id: string) {
    const user = { role: 'manager', id, tenantId: 'tenant-1', tenantSlug: 'salon-test' }
    mockSession.mockReturnValue({ status: 'authenticated', data: { user } })
  }

  async function renderGrantedStaff() {
    setActor('actor')
    setPermissions(true)
    const finish = deferStaffReads(staffMember, invite)
    const view = renderWithIntl(<StaffPage />, { locale })
    expect(staffRequests().sort()).toEqual(paths)
    await finish()
    expect(records()).toEqual(old)
    fetchMock.mockClear()
    return view
  }

  it('DA004-IDENTITY replaces staff and invites when the actor changes without losing manageUsers', async () => {
    const view = await renderGrantedStaff()
    const finishOld = deferStaffReads(staffMember, invite)
    refresh()
    expect(staffRequests().sort()).toEqual(paths)
    fetchMock.mockClear()

    const finishFresh = deferStaffReads(freshMember, freshInvite)
    setActor('replacement-actor')
    view.rerender(<StaffPage />)
    const duringReload = records()
    await finishFresh()
    const afterReload = records()
    await finishOld()
    expect({ requests: staffRequests().sort(), duringReload, afterReload, settled: records() })
      .toEqual({ requests: paths, duringReload: [], afterReload: fresh, settled: fresh })
  })

  it.each([{ status: 403 }, { status: 503 }])(
    'DA004-REFRESH-$status hides previously loaded staff and invites when refresh is refused',
    async ({ status }) => {
      await renderGrantedStaff()
      fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({}) } as Response)
      await act(async () => { refresh() })
      expect(staffRequests().sort()).toEqual(paths)
      expect(records()).toEqual([])
    },
  )

  it.each([{ stage: 'transport' }, { stage: 'json' }])(
    'DA004-LATE-$stage ignores a staff read error from a retired grant',
    async ({ stage }) => {
      const view = await renderGrantedStaff()
      const { promise, resolve } = Promise.withResolvers<void>()
      const failAfterRetirement = jest.fn(async () => {
        await promise
        throw new Error('Retired staff read failed')
      })
      fetchMock.mockImplementation(async input => {
        if (requestPath(input) === '/api/users/invites') {
          return { ok: true, status: 200, json: async () => [invite] } as Response
        }
        if (stage === 'transport') return failAfterRetirement()
        const response = new Response('[]')
        jest.spyOn(response, 'json').mockImplementation(failAfterRetirement)
        return response
      })
      await act(async () => { refresh() })
      expect(failAfterRetirement).toHaveBeenCalledTimes(1)

      setPermissions(false)
      view.rerender(<StaffPage />)
      expect(screen.getByText({ en, ar }[locale].staff.accessDenied)).toBeInTheDocument()
      expect(records()).toEqual([])
      const finishFresh = deferStaffReads(freshMember, freshInvite)
      setPermissions(true)
      view.rerender(<StaffPage />)
      await finishFresh()
      expect(records()).toEqual(fresh)

      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
      try {
        await act(async () => { resolve() })
        expect({ errors: mockToastError.mock.calls.length, settled: records() })
          .toEqual({ errors: 0, settled: fresh })
      } finally {
        consoleError.mockRestore()
      }
    },
  )

  it('DA004-SUPERSESSION keeps the latest staff and invite refresh within the same grant', async () => {
    await renderGrantedStaff()
    const finishOld = deferStaffReads(staffMember, invite)
    refresh()
    expect(staffRequests().sort()).toEqual(paths)
    fetchMock.mockClear()

    const finishFresh = deferStaffReads(freshMember, freshInvite)
    refresh()
    expect(staffRequests().sort()).toEqual(paths)
    await finishFresh()
    expect(records()).toEqual(fresh)
    await finishOld()
    expect(records()).toEqual(fresh)
  })
})
