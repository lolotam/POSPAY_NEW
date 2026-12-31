/**
 * Stations 4.1–4.3, T081: same-editor scope save + profile save coordination.
 *
 * Verifies against the real StaffPage + UserScopeSection editor that:
 *   1. Editing the profile draft, saving scope (which returns committed
 *      `updatedAt: T2`), and then saving the profile sends
 *      `expectedUpdatedAt: T2` (200, NO 409) while preserving the unsaved
 *      profile name draft.
 *   2. A failed scope save (409 or 500) never advances the tracked version.
 *   3. A late scope save response arriving after switching from User A to
 *      User B is suppressed and never overwrites User B's version or draft.
 *   4. A real concurrent profile edit (server moved to T3 while editor holds
 *      T2) still yields 409 cleanly.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { invalidateSharedRead } from '@/lib/client/shared-read'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'

const toastSuccess = jest.fn()
const toastError = jest.fn()

jest.mock('next-auth/react', () => ({
  useSession: () => ({
    status: 'authenticated',
    data: {
      user: {
        id: 'owner-1',
        role: 'owner',
        email: 'owner@salon.test',
        name: 'Owner',
        tenantId: 'tenant-1',
        tenantSlug: 'salon-test',
        tenantName: 'Salon Test',
      },
    },
  }),
}))

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/salon-test/settings/staff',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'salon-test' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: jest.fn(),
}))

jest.mock('@/hooks/useResponsive', () => ({
  useIsMobile: () => false,
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

import StaffPage from '../page'
import UserScopeSection from '../UserScopeSection'

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'salon-test',
  tenantName: 'Salon Test',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const BRANCH_EAST = 'bbbb1111-1111-4111-8111-111111111111'
const ACT_SALON = 'aaaa1111-1111-4111-8111-111111111111'

const USER_A = {
  id: 'user-a-1111-4111-8111-111111111111',
  email: 'alice@salon.test',
  fullName: 'Alice Stylist',
  role: 'technician',
  isActive: true,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
}

const USER_B = {
  id: 'user-b-2222-4222-8222-222222222222',
  email: 'bella@salon.test',
  fullName: 'Bella Stylist',
  role: 'technician',
  isActive: true,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-12-01T11:00:00.000Z',
}

const ACTIVITIES = [
  { id: ACT_SALON, name: 'Salon', nameAr: 'صالون', isDefault: true, isActive: true },
]

const BRANCHES = [
  {
    id: BRANCH_EAST,
    name: 'East Branch',
    nameAr: 'فرع الشرق',
    code: 'EAST',
    activityId: ACT_SALON,
    isDefault: true,
    isActive: true,
  },
]

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function renderStaffPage() {
  const effectivePermissionsUrl = '/api/role-permissions/effective'
  invalidateSharedRead(effectivePermissionsUrl)
  const fetchFixture = global.fetch
  global.fetch = (input, init) =>
    String(input) === effectivePermissionsUrl && (init?.method ?? 'GET') === 'GET'
      ? Promise.resolve(jsonResponse({ permissions: { manageUsers: true } }))
      : fetchFixture(input, init)

  return renderWithIntl(
    <CompanyContextProvider value={COMPANY}>
      <StaffPage />
    </CompanyContextProvider>,
    { locale: 'en' },
  )
}

async function openEditorFor(fullName: string) {
  const row = (await screen.findByText(fullName)).closest('tr')
  expect(row).not.toBeNull()
  fireEvent.click(within(row!).getByRole('button', { name: 'Edit' }))
  return screen.findByRole('dialog')
}

async function selectBranchScope(dialog: HTMLElement) {
  const branchesRadio = await within(dialog).findByRole('radio', { name: /Chosen branches/i })
  fireEvent.click(branchesRadio)
  const branchCheckbox = await within(dialog).findByRole('checkbox', { name: /East Branch/i })
  fireEvent.click(branchCheckbox)
}

describe('StaffPage + UserScopeSection optimistic version handoff (T081)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('sends expectedUpdatedAt on scope save, preserves unsaved profile draft, and saves profile with the new committed updatedAt without 409', async () => {
    const t2 = '2026-12-01T10:05:00.000Z'
    const scopePutBodies: Array<Record<string, unknown>> = []
    const profilePutBodies: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url === '/api/users' && method === 'GET') return jsonResponse([USER_A])
      if (url === '/api/users/invites') return jsonResponse([])
      if (url === '/api/activities') return jsonResponse(ACTIVITIES)
      if (url === '/api/branches') return jsonResponse(BRANCHES)
      if (url === `/api/users/${USER_A.id}/scope` && method === 'GET') {
        return jsonResponse({ accessMode: 'company', grants: [] })
      }
      if (url === `/api/users/${USER_A.id}/scope` && method === 'PUT') {
        scopePutBodies.push(JSON.parse(String(init?.body)))
        return jsonResponse({
          accessMode: 'scoped',
          grants: [{ branchId: BRANCH_EAST }],
          updatedAt: t2,
        })
      }
      if (url === `/api/users/${USER_A.id}` && method === 'PUT') {
        profilePutBodies.push(JSON.parse(String(init?.body)))
        return jsonResponse({ ...USER_A, fullName: 'Alice Renamed', updatedAt: '2026-12-01T10:06:00.000Z' })
      }
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    renderStaffPage()
    const dialog = await openEditorFor(USER_A.fullName)

    const nameInput = within(dialog).getByDisplayValue(USER_A.fullName) as HTMLInputElement
    fireEvent.input(nameInput, { target: { value: 'Alice Renamed' } })

    await selectBranchScope(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(scopePutBodies).toHaveLength(1)
      expect(toastSuccess).toHaveBeenCalled()
    })
    expect(scopePutBodies[0]).toMatchObject({
      accessMode: 'scoped',
      branchIds: [BRANCH_EAST],
      expectedUpdatedAt: USER_A.updatedAt,
    })

    // Unsaved profile draft must survive the scope save.
    expect(nameInput.value).toBe('Alice Renamed')

    // Now submit the profile form: must send T2 (NOT stale T1).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Update' }))

    await waitFor(() => {
      expect(profilePutBodies).toHaveLength(1)
    })
    expect(profilePutBodies[0]).toMatchObject({
      fullName: 'Alice Renamed',
      expectedUpdatedAt: t2,
    })
    expect(toastError).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalled()
  })

  it.each([409, 500])(
    'does not advance tracked updatedAt when scope save fails (%i)',
    async (status) => {
      const profilePutBodies: Array<Record<string, unknown>> = []

      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method ?? 'GET').toUpperCase()

        if (url === '/api/users' && method === 'GET') return jsonResponse([USER_A])
        if (url === '/api/users/invites') return jsonResponse([])
        if (url === '/api/activities') return jsonResponse(ACTIVITIES)
        if (url === '/api/branches') return jsonResponse(BRANCHES)
        if (url === `/api/users/${USER_A.id}/scope` && method === 'GET') {
          return jsonResponse({ accessMode: 'company', grants: [] })
        }
        if (url === `/api/users/${USER_A.id}/scope` && method === 'PUT') {
          return jsonResponse(
            {
              error: 'Failed',
              updatedAt: '2026-12-01T10:99:00.000Z',
            },
            status,
          )
        }
        if (url === `/api/users/${USER_A.id}` && method === 'PUT') {
          profilePutBodies.push(JSON.parse(String(init?.body)))
          return jsonResponse({ ...USER_A, fullName: 'Alice Draft' })
        }
        return jsonResponse({}, 404)
      }) as unknown as typeof fetch

      renderStaffPage()
      const dialog = await openEditorFor(USER_A.fullName)

      const nameInput = within(dialog).getByDisplayValue(USER_A.fullName) as HTMLInputElement
      fireEvent.input(nameInput, { target: { value: 'Alice Draft' } })

      await selectBranchScope(dialog)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(toastError).toHaveBeenCalled()
      })

      fireEvent.click(within(dialog).getByRole('button', { name: 'Update' }))
      await waitFor(() => {
        expect(profilePutBodies).toHaveLength(1)
      })
      expect(profilePutBodies[0].expectedUpdatedAt).toBe(USER_A.updatedAt)
    },
  )

  it('ignores a late scope save response after switching the editor from User A to User B', async () => {
    const deferredScopeA = createDeferred<Response>()
    const userBProfilePuts: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url === '/api/users' && method === 'GET') return jsonResponse([USER_A, USER_B])
      if (url === '/api/users/invites') return jsonResponse([])
      if (url === '/api/activities') return jsonResponse(ACTIVITIES)
      if (url === '/api/branches') return jsonResponse(BRANCHES)
      if (url === `/api/users/${USER_A.id}/scope` && method === 'GET') {
        return jsonResponse({ accessMode: 'company', grants: [] })
      }
      if (url === `/api/users/${USER_B.id}/scope` && method === 'GET') {
        return jsonResponse({ accessMode: 'company', grants: [] })
      }
      if (url === `/api/users/${USER_A.id}/scope` && method === 'PUT') {
        return deferredScopeA.promise
      }
      if (url === `/api/users/${USER_B.id}` && method === 'PUT') {
        userBProfilePuts.push(JSON.parse(String(init?.body)))
        return jsonResponse({ ...USER_B, fullName: 'Bella Draft' })
      }
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    renderStaffPage()
    const dialogA = await openEditorFor(USER_A.fullName)
    await selectBranchScope(dialogA)
    fireEvent.click(within(dialogA).getByRole('button', { name: 'Save' }))

    // Close User A editor and open User B editor before User A's scope save resolves.
    fireEvent.click(within(dialogA).getByRole('button', { name: 'Cancel' }))
    const dialogB = await openEditorFor(USER_B.fullName)
    const nameInputB = within(dialogB).getByDisplayValue(USER_B.fullName) as HTMLInputElement
    fireEvent.input(nameInputB, { target: { value: 'Bella Draft' } })

    // Late response for User A resolves now.
    await act(async () => {
      deferredScopeA.resolve(
        jsonResponse({
          accessMode: 'scoped',
          grants: [{ branchId: BRANCH_EAST }],
          updatedAt: '2026-12-01T10:59:00.000Z',
        }),
      )
      await Promise.resolve()
    })

    expect(toastSuccess).not.toHaveBeenCalled()

    // User B's draft and expectedUpdatedAt must remain untouched.
    expect(nameInputB.value).toBe('Bella Draft')
    fireEvent.click(within(dialogB).getByRole('button', { name: 'Update' }))

    await waitFor(() => {
      expect(userBProfilePuts).toHaveLength(1)
    })
    expect(userBProfilePuts[0]).toMatchObject({
      fullName: 'Bella Draft',
      expectedUpdatedAt: USER_B.updatedAt,
    })
  })

  it.each(['switch', 'unmount'] as const)(
    'never invokes onScopeSaved or toast.success when a late User A scope response settles after %s',
    async (mode) => {
      const deferredScopeA = createDeferred<Response>()
      const onScopeSaved = jest.fn()
      let scopePutCalls = 0

      global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method ?? 'GET').toUpperCase()

        if (url === '/api/activities') return jsonResponse(ACTIVITIES)
        if (url === '/api/branches') return jsonResponse(BRANCHES)
        if (url === `/api/users/${USER_A.id}/scope` && method === 'GET') {
          return jsonResponse({ accessMode: 'company', grants: [] })
        }
        if (url === `/api/users/${USER_B.id}/scope` && method === 'GET') {
          return jsonResponse({ accessMode: 'company', grants: [] })
        }
        if (url === `/api/users/${USER_A.id}/scope` && method === 'PUT') {
          scopePutCalls += 1
          return deferredScopeA.promise
        }
        return jsonResponse({}, 404)
      }) as unknown as typeof fetch

      const view = renderWithIntl(
        <UserScopeSection
          userId={USER_A.id}
          expectedUpdatedAt={USER_A.updatedAt}
          onScopeSaved={onScopeSaved}
        />,
        { locale: 'en' },
      )

      const branchesRadio = await screen.findByRole('radio', { name: /Chosen branches/i })
      fireEvent.click(branchesRadio)
      const branchCheckbox = await screen.findByRole('checkbox', { name: /East Branch/i })
      fireEvent.click(branchCheckbox)
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        expect(scopePutCalls).toBe(1)
      })

      if (mode === 'switch') {
        view.rerender(
          <UserScopeSection
            userId={USER_B.id}
            expectedUpdatedAt={USER_B.updatedAt}
            onScopeSaved={onScopeSaved}
          />,
        )
      } else {
        view.unmount()
      }

      await act(async () => {
        deferredScopeA.resolve(
          jsonResponse({
            accessMode: 'scoped',
            grants: [{ branchId: BRANCH_EAST }],
            updatedAt: '2026-12-01T10:59:00.000Z',
          }),
        )
        await Promise.resolve()
      })

      expect(onScopeSaved).not.toHaveBeenCalled()
      expect(toastSuccess).not.toHaveBeenCalled()
    },
  )

  it('keeps real concurrent profile conflicts returning 409 cleanly', async () => {
    const t2 = '2026-12-01T10:05:00.000Z'
    let serverVersion = USER_A.updatedAt
    const profilePutBodies: Array<Record<string, unknown>> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url === '/api/users' && method === 'GET') return jsonResponse([USER_A])
      if (url === '/api/users/invites') return jsonResponse([])
      if (url === '/api/activities') return jsonResponse(ACTIVITIES)
      if (url === '/api/branches') return jsonResponse(BRANCHES)
      if (url === `/api/users/${USER_A.id}/scope` && method === 'GET') {
        return jsonResponse({ accessMode: 'company', grants: [] })
      }
      if (url === `/api/users/${USER_A.id}/scope` && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        if (body.expectedUpdatedAt !== serverVersion) {
          return jsonResponse({ error: 'Conflict', code: 'CONFLICT' }, 409)
        }
        serverVersion = t2
        return jsonResponse({
          accessMode: 'scoped',
          grants: [{ branchId: BRANCH_EAST }],
          updatedAt: t2,
        })
      }
      if (url === `/api/users/${USER_A.id}` && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>
        profilePutBodies.push(body)
        if (body.expectedUpdatedAt !== serverVersion) {
          return jsonResponse({ error: 'Conflict', code: 'CONFLICT' }, 409)
        }
        return jsonResponse({ ...USER_A, updatedAt: '2026-12-01T10:08:00.000Z' })
      }
      return jsonResponse({}, 404)
    }) as unknown as typeof fetch

    renderStaffPage()
    const dialog = await openEditorFor(USER_A.fullName)
    await selectBranchScope(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalled()
    })

    // Simulate an external concurrent edit advancing the server version after scope save.
    serverVersion = '2026-12-01T10:07:00.000Z'

    fireEvent.click(within(dialog).getByRole('button', { name: 'Update' }))

    await waitFor(() => {
      expect(profilePutBodies).toHaveLength(1)
    })
    expect(profilePutBodies[0].expectedUpdatedAt).toBe(t2)
    expect(toastError).toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
