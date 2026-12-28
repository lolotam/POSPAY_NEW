// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'

type Version = { version: 1 }
type Authentication = { authenticated: boolean }
type Permission = { granted: boolean }
type AccountRequest = Version & { action: string; input: Record<string, unknown> }

const TENANT = '37000000-0000-4000-8000-000000000021'
const BRANCH = '37000000-0000-4000-8000-000000000041'
const OTHER_TENANT = '37000000-0000-4000-8000-000000000022'
const OTHER_BRANCH = '37000000-0000-4000-8000-000000000044'

const { api, device, account } = vi.hoisted(() => ({
  api: {
    configuration: vi.fn<(input: Version) => Promise<{ configured: boolean }>>(),
    login: vi.fn<(input: Version & { email: string; password: string }) => Promise<Authentication>>(),
    status: vi.fn<(input: Version) => Promise<Authentication>>(),
    readBranch: vi.fn<(input: Version & { tenantId: string; branchId: string }) => Promise<{ id: string; name: string }>>(),
    logout: vi.fn<(input: Version) => Promise<Authentication>>(),
  },
  device: { cameraPermission: vi.fn<(input: Version) => Promise<Permission>>() },
  account: {
    context: vi.fn<(input: Version) => Promise<unknown>>(),
    selectContext: vi.fn<(input: Version & { tenantId: string; branchId?: string }) => Promise<unknown>>(),
    pendingLink: vi.fn<(input: Version) => Promise<unknown>>(),
    account: vi.fn<(input: AccountRequest) => Promise<unknown>>(),
  },
}))

vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>()
  return {
    ...core,
    Capacitor: {
      ...core.Capacitor,
      getPlatform: () => 'android',
      isNativePlatform: () => true,
      isPluginAvailable: (name: string) =>
        name === 'PosPayApi' || name === 'PosPayDevice' || name === 'PosPayAccount' || core.Capacitor.isPluginAvailable(name),
    },
    registerPlugin(name: string) {
      if (name === 'PosPayApi') return api
      if (name === 'PosPayAccount') return account
      if (name === 'PosPayDevice') return device
      return core.registerPlugin(name)
    },
  }
})

const version = { version: 1 } as const
const password = 'Synthetic-Pass-037'
const confirm = 'Synthetic-Pass-037'

function setDeviceLocale(locale: string) {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([locale])
}

function contextFor(overrides: Partial<{
  language: 'ar' | 'en' | null
  companies: Array<{ id: string; name: string; role: string; branches: Array<{ id: string; name: string }> }>
  tenantId: string | null
  branchId: string | null
  landing: 'account' | 'pos' | 'summary' | 'workspace'
  canManageUsers: boolean
}>) {
  return {
    language: 'en' as const,
    companies: [{ id: TENANT, name: 'Alpha Fixture', role: 'cashier', branches: [{ id: BRANCH, name: 'Alpha Main' }] }],
    tenantId: TENANT,
    branchId: BRANCH,
    landing: 'pos' as const,
    canManageUsers: false,
    ...overrides,
  }
}

async function signIn(user: ReturnType<typeof userEvent.setup>, email = 'cashier@example.test') {
  await user.type(await screen.findByLabelText(/^Email$/i), email)
  await user.type(screen.getByLabelText(/^Password$/i), password)
  api.status.mockResolvedValue({ authenticated: true })
  await user.click(screen.getByRole('button', { name: /sign in/i }))
  return screen.findByRole('button', { name: /sign out/i })
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  document.dispatchEvent(new Event('visibilitychange'))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((ok) => { resolve = ok })
  return { promise, resolve }
}

async function chooseOption(user: ReturnType<typeof userEvent.setup>, label: RegExp | string, name: RegExp | string) {
  await user.click(screen.getByRole('combobox', { name: label }))
  await user.click(await screen.findByRole('option', { name, hidden: true }))
}

async function selectCountry(user: ReturnType<typeof userEvent.setup>, name = 'Kuwait') {
  await chooseOption(user, /country/i, name)
}

const browserFetch = vi.fn()
const originalLanguage = document.documentElement.getAttribute('lang')
const originalDirection = document.documentElement.getAttribute('dir')
const originalTheme = document.documentElement.getAttribute('data-theme')

beforeAll(() => {
  // jsdom lacks the Web Animations API and performance entries ui-sdk reads for its select popup.
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = () => {}
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (!global.performance.getEntriesByType) {
    global.performance.getEntriesByType = () => []
  }
})

beforeEach(() => {
  vi.resetAllMocks()
  setDeviceLocale('en-US')
  api.configuration.mockResolvedValue({ configured: true })
  api.status.mockResolvedValue({ authenticated: false })
  api.login.mockResolvedValue({ authenticated: true })
  api.logout.mockResolvedValue({ authenticated: false })
  device.cameraPermission.mockResolvedValue({ granted: false })
  account.pendingLink.mockResolvedValue({ kind: 'none' })
  account.context.mockResolvedValue(contextFor({}))
  account.account.mockResolvedValue({ success: true })
  browserFetch.mockImplementation(() => { throw new Error('Account requests must use the native bridge') })
  vi.stubGlobal('fetch', browserFetch)
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {
    throw new Error('Account requests must use the native bridge')
  })
})

afterEach(() => {
  cleanup()
  delete (document as { visibilityState?: unknown }).visibilityState
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const [name, value] of [['lang', originalLanguage], ['dir', originalDirection], ['data-theme', originalTheme]] as const) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
})

describe('registration and back navigation', () => {
  it('registers an email-only demo account and returns to sign in with the confirmation', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(await screen.findByRole('button', { name: 'Create a demo account' }))
    expect(await screen.findByRole('heading', { name: 'Create a demo account' })).toBeInstanceOf(HTMLElement)

    await user.type(screen.getByLabelText('Full name'), 'New Owner')
    await user.type(screen.getByLabelText(/^Email$/i), 'owner@example.test')
    await user.type(screen.getByLabelText(/^Password$/i), password)
    await user.type(screen.getByLabelText('Confirm password'), 'Mismatch-Pass-037')
    await selectCountry(user)
    await user.click(screen.getByRole('checkbox', { name: /beta only for testing/i }))
    await user.click(screen.getByRole('button', { name: 'Create a demo account' }))

    expect(await screen.findByText('The passwords do not match.')).toBeInstanceOf(HTMLElement)
    expect(account.account).not.toHaveBeenCalled()

    await user.clear(screen.getByLabelText('Confirm password'))
    await user.type(screen.getByLabelText('Confirm password'), confirm)
    await user.click(screen.getByRole('button', { name: 'Create a demo account' }))

    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version,
      action: 'register',
      input: expect.objectContaining({
        fullName: 'New Owner', email: 'owner@example.test', password, country: 'KW',
        tosAcceptedAt: expect.any(String),
      }),
    }))
    expect(account.account.mock.calls[0][0].input).not.toHaveProperty('phone')
    expect(await screen.findByText('Your demo account was created. Sign in with the details you just entered.')).toBeInstanceOf(HTMLElement)
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInstanceOf(HTMLElement)
  })

  it('returns from the registration and recovery screens to sign in', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.click(await screen.findByRole('button', { name: 'Create a demo account' }))
    await user.click(await screen.findByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInstanceOf(HTMLElement)

    await user.click(screen.getByRole('button', { name: 'Forgot password?' }))
    expect(await screen.findByRole('heading', { name: 'Recover your demo account' })).toBeInstanceOf(HTMLElement)
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInstanceOf(HTMLElement)
  })
})

describe('native link onboarding', () => {
  it('resets the demo password from an approved reset link without receiving the raw token in the UI', async () => {
    account.pendingLink.mockResolvedValue({ kind: 'reset' })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Reset demo password' })).toBeInstanceOf(HTMLElement)
    await user.type(screen.getByLabelText(/^Password$/i), password)
    await user.type(screen.getByLabelText('Confirm password'), confirm)
    await user.click(screen.getByRole('button', { name: 'Reset demo password' }))

    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version, action: 'reset-password', input: { newPassword: password },
    }))
    expect(account.account.mock.calls[0][0].input).not.toHaveProperty('token')
    expect(await screen.findByText('Password updated. Sign in with your new password.')).toBeInstanceOf(HTMLElement)
  })

  it.each([
    { type: 'new', expectFullName: true },
    { type: 'existing', expectFullName: false },
  ])('accepts an invitation as a $type invitee', async ({ type, expectFullName }) => {
    account.pendingLink.mockResolvedValue({ kind: 'invite' })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: 'Accept demo invitation' })).toBeInstanceOf(HTMLElement)
    if (type === 'new') {
      await user.click(screen.getByRole('radio', { name: 'New account' }))
      await user.type(screen.getByLabelText('Full name'), 'New Invitee')
      await user.type(screen.getByLabelText('Confirm password'), confirm)
    }
    await user.type(screen.getByLabelText(/^Password$/i), password)
    await user.click(screen.getByRole('button', { name: 'Accept demo invitation' }))

    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version,
      action: 'accept-invite',
      input: expectFullName
        ? { password, fullName: 'New Invitee', confirmPassword: confirm }
        : { password },
    }))
    expect(account.account.mock.calls[0][0].input).not.toHaveProperty('token')
    expect(await screen.findByText('Invitation accepted. Sign in to open your assigned workspace.')).toBeInstanceOf(HTMLElement)
  })
})

describe('role landing and context', () => {
  it.each([
    { landing: 'pos', title: 'Point of sale', role: 'cashier', canManageUsers: false },
    { landing: 'summary', title: 'Management overview', role: 'owner', canManageUsers: true },
    { landing: 'workspace', title: 'Your workspace', role: 'technician', canManageUsers: false },
  ] as const)('lands $role on the $landing destination', async ({ landing, title, role, canManageUsers }) => {
    account.context.mockResolvedValue(contextFor({ landing, canManageUsers, companies: [
      { id: TENANT, name: 'Alpha Fixture', role, branches: [{ id: BRANCH, name: 'Alpha Main' }] },
    ] }))
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: title })).toBeInstanceOf(HTMLElement)
    if (canManageUsers) {
      expect(screen.getByRole('button', { name: 'Manage team invitations' })).toBeInstanceOf(HTMLElement)
    } else {
      expect(screen.queryByRole('button', { name: 'Manage team invitations' })).toBeNull()
    }
  })

  it('lands an account with no company on account only and offers company creation', async () => {
    account.context.mockResolvedValue(contextFor({
      companies: [], tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
    }))
    account.account.mockImplementation(async (request) => {
      if (request.action === 'eligibility') return { canCreateCompany: true, reason: 'none', nextCompanyFlow: 'trial' }
      return { success: true }
    })
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Your demo account' })).toBeInstanceOf(HTMLElement)
    expect(await screen.findByRole('button', { name: 'Create a demo company' })).toBeInstanceOf(HTMLElement)
    expect(account.account).toHaveBeenCalledWith({ ...version, action: 'eligibility', input: {} })
  })

  it('lets an owner choose among multiple companies and branches only from current options', async () => {
    const companies = [
      { id: TENANT, name: 'Alpha Fixture', role: 'owner', branches: [{ id: BRANCH, name: 'Alpha Main' }] },
      { id: OTHER_TENANT, name: 'Beta Fixture', role: 'owner', branches: [{ id: OTHER_BRANCH, name: 'Beta Main' }] },
    ]
    account.context.mockResolvedValue(contextFor({
      companies, tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
    }))
    account.selectContext.mockImplementation(async (input) => {
      const company = companies.find((item) => item.id === input.tenantId)!
      return contextFor({
        companies, tenantId: company.id, branchId: input.branchId ?? company.branches[0].id,
        landing: 'summary', canManageUsers: true,
      })
    })
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Your demo account' })).toBeInstanceOf(HTMLElement)
    await chooseOption(user, 'Company', 'Beta Fixture')

    await waitFor(() => expect(account.selectContext).toHaveBeenCalledWith({ ...version, tenantId: OTHER_TENANT }))
    expect(await screen.findByRole('heading', { name: 'Management overview' })).toBeInstanceOf(HTMLElement)
    expect(screen.getAllByText('Beta Fixture').length).toBeGreaterThan(0)
  })
})

describe('company creation eligibility', () => {
  it('shows the eligibility refusal and no creation form for an ineligible account', async () => {
    account.context.mockResolvedValue(contextFor({
      companies: [], tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
    }))
    account.account.mockImplementation(async (request) => {
      if (request.action === 'eligibility') return { canCreateCompany: false, reason: 'upgrade_required', nextCompanyFlow: null }
      return { success: true }
    })
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByText('A demo company cannot be created for this account right now.')).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('button', { name: 'Create a demo company' })).toBeNull()
  })

  it('creates an eligible first company and reloads the context to its landing', async () => {
    account.context
      .mockResolvedValueOnce(contextFor({ companies: [], tenantId: null, branchId: null, landing: 'account', canManageUsers: false }))
      .mockResolvedValue(contextFor({ landing: 'summary', canManageUsers: true, companies: [
        { id: TENANT, name: 'Mobile Fixture Company', role: 'owner', branches: [{ id: BRANCH, name: 'Main' }] },
      ] }))
    account.account.mockImplementation(async (request) => {
      if (request.action === 'eligibility') return { canCreateCompany: true, reason: 'none', nextCompanyFlow: 'trial' }
      if (request.action === 'create-company') return { success: true, pending: false }
      return { success: true }
    })
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    await user.type(await screen.findByLabelText('Company name'), 'Mobile Fixture Company')
    await user.type(screen.getByLabelText('Company identifier'), 'mobile-fixture')
    await user.click(screen.getByRole('button', { name: 'Create a demo company' }))

    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version,
      action: 'create-company',
      input: expect.objectContaining({
        name: 'Mobile Fixture Company', slug: 'mobile-fixture', businessType: 'retail', country: 'KW',
        dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
      }),
    }))
    expect(await screen.findByRole('heading', { name: 'Management overview' })).toBeInstanceOf(HTMLElement)
    expect(await screen.findByText('Your demo company was created.')).toBeInstanceOf(HTMLElement)
  })
})

describe('device and account locale precedence', () => {
  it('uses the device locale before sign-in, the saved account language after sign-in and restores the device choice on sign-out', async () => {
    setDeviceLocale('ar-KW')
    account.context.mockResolvedValue(contextFor({ language: 'en' }))
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByRole('heading', { name: /تسجيل الدخول/ })).toBeInstanceOf(HTMLElement)
    expect(document.documentElement.getAttribute('dir')).toBe('rtl')

    await user.type(await screen.findByLabelText(/البريد الإلكتروني/), 'cashier@example.test')
    await user.type(screen.getByLabelText(/كلمة المرور/), password)
    api.status.mockResolvedValue({ authenticated: true })
    await user.click(screen.getByRole('button', { name: /تسجيل الدخول/ }))

    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)
    expect(document.documentElement.getAttribute('dir')).toBe('ltr')

    account.account.mockResolvedValue({ success: true })
    await user.click(screen.getByRole('radio', { name: 'العربية' }))
    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version, action: 'preferences', input: { language: 'ar' },
    }))
    expect(await screen.findByRole('heading', { name: 'نقطة البيع' })).toBeInstanceOf(HTMLElement)

    await user.click(screen.getByRole('button', { name: 'تسجيل الخروج' }))
    expect(await screen.findByRole('heading', { name: /تسجيل الدخول/ })).toBeInstanceOf(HTMLElement)
    expect(account.account.mock.calls.filter(([request]) => request.action === 'preferences')).toHaveLength(1)
  })
})

describe('resume clears the previous context (T016)', () => {
  it('re-fetches the context on resume and shows only the fresh workspace', async () => {
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)
    expect(account.context).toHaveBeenCalledTimes(1)

    account.context.mockResolvedValue(contextFor({
      companies: [], tenantId: null, branchId: null, landing: 'account', canManageUsers: false,
    }))
    act(() => {
      setVisibilityState('hidden')
      setVisibilityState('visible')
    })

    expect(await screen.findByRole('heading', { name: 'Your demo account' })).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull()
    expect(account.context).toHaveBeenCalledTimes(2)
  })

  it('shows no previous-context UI while the context is re-fetched after resume', async () => {
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)

    const resumed = deferred<unknown>()
    account.context.mockReturnValueOnce(resumed.promise)
    act(() => {
      setVisibilityState('hidden')
      setVisibilityState('visible')
    })

    await waitFor(() => expect(account.context).toHaveBeenCalledTimes(2))
    // While the fresh context is still loading, the previous workspace is not visible.
    expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull()
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull()

    resumed.resolve(contextFor({ language: 'en' }))
    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)
  })

  it('discards a context response that resolves after the app was suspended', async () => {
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)

    const stale = deferred<unknown>()
    account.context.mockReturnValueOnce(stale.promise)
    act(() => {
      setVisibilityState('hidden')
      setVisibilityState('visible')
    })
    await waitFor(() => expect(account.context).toHaveBeenCalledTimes(2))

    act(() => { setVisibilityState('hidden') })
    await act(async () => {
      stale.resolve(contextFor({}))
      await stale.promise
    })

    // While suspended the stale response must not render the previous workspace.
    expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull()
    expect(screen.queryByRole('button', { name: /sign out/i })).toBeNull()
  })

  it('replaces the workspace with the error screen when the context is denied on resume', async () => {
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    expect(await screen.findByRole('heading', { name: 'Point of sale' })).toBeInstanceOf(HTMLElement)

    account.context.mockRejectedValue({ code: 'BRANCH_DENIED' })
    act(() => {
      setVisibilityState('hidden')
      setVisibilityState('visible')
    })

    expect(await screen.findByText('This action is not available in your current demo workspace.')).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('heading', { name: 'Point of sale' })).toBeNull()
  })
})

describe('staff contact editing (T014/T016)', () => {
  it('edits a staff row through the account bridge: invalid phone refused, save and clear update the row', async () => {
    const staffId = '37000000-0000-4000-8000-000000000051'
    account.context.mockResolvedValue(contextFor({ landing: 'summary', canManageUsers: true, companies: [
      { id: TENANT, name: 'Alpha Fixture', role: 'owner', branches: [{ id: BRANCH, name: 'Alpha Main' }] },
    ] }))
    account.account.mockImplementation(async (request) => {
      if (request.action === 'roles') {
        return { roles: [{ role: 'cashier', permissions: ['createSales'] }], staff: [{ id: staffId, fullName: 'Sara Fixture', phone: null }] }
      }
      return { success: true }
    })
    const user = userEvent.setup()
    render(<App />)

    await signIn(user)
    await user.click(await screen.findByRole('button', { name: 'Manage team invitations' }))
    expect(await screen.findByText('Sara Fixture')).toBeInstanceOf(HTMLElement)
    expect(screen.getByText('No contact')).toBeInstanceOf(HTMLElement)

    await user.click(screen.getByRole('button', { name: 'Edit contact' }))
    const input = await screen.findByLabelText('Contact phone')
    await user.type(input, '123')
    await user.click(screen.getByRole('button', { name: 'Save contact' }))
    expect(await screen.findByText('Enter a phone with 7 to 15 digits, using only digits and + ( ) - .')).toBeInstanceOf(HTMLElement)
    expect(account.account.mock.calls.filter(([request]) => request.action === 'contact')).toHaveLength(0)

    await user.clear(input)
    await user.type(input, '+965 5000 1234')
    await user.click(screen.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version, action: 'contact', input: { tenantId: TENANT, userId: staffId, phone: '+965 5000 1234' },
    }))
    expect(await screen.findByText('The contact phone was updated.')).toBeInstanceOf(HTMLElement)
    expect(screen.getByText('+965 5000 1234')).toBeInstanceOf(HTMLElement)
    expect(screen.queryByText('No contact')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Edit contact' }))
    const clearing = await screen.findByLabelText('Contact phone')
    expect(clearing).toHaveProperty('value', '+965 5000 1234')
    await user.clear(clearing)
    await user.click(screen.getByRole('button', { name: 'Save contact' }))
    await waitFor(() => expect(account.account).toHaveBeenCalledWith({
      ...version, action: 'contact', input: { tenantId: TENANT, userId: staffId, phone: null },
    }))
    expect(await screen.findByText('The contact phone was removed.')).toBeInstanceOf(HTMLElement)
    expect(screen.getByText('No contact')).toBeInstanceOf(HTMLElement)
    expect(screen.queryByText('+965 5000 1234')).toBeNull()
  })
})

describe('system and manual theme (T016)', () => {
  it('defaults to the system theme and applies manual light and dark choices', async () => {
    const user = userEvent.setup()
    render(<App />)

    await screen.findByRole('button', { name: /sign in/i })
    expect(document.documentElement.getAttribute('data-theme')).toBeNull()

    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    await user.click(screen.getByRole('radio', { name: 'Light' }))
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')

    await user.click(screen.getByRole('radio', { name: 'System' }))
    expect(document.documentElement.getAttribute('data-theme')).toBeNull()
  })
})
