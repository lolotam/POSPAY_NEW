// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'

type Version = { version: 1 }
type Authentication = { authenticated: boolean }
type Permission = { granted: boolean }

const { api, device, platformState } = vi.hoisted(() => ({
  api: {
    configuration: vi.fn<(input: Version) => Promise<unknown>>(),
    login: vi.fn<(input: Version & { email: string; password: string }) => Promise<unknown>>(),
    status: vi.fn<(input: Version) => Promise<unknown>>(),
    readBranch: vi.fn<(input: Version & { tenantId: string; branchId: string }) => Promise<unknown>>(),
    logout: vi.fn<(input: Version) => Promise<unknown>>(),
  },
  device: {
    cameraPermission: vi.fn<(input: Version) => Promise<Permission>>(),
  },
  platformState: {
    native: true,
    availablePlugins: new Set<string>(['PosPayApi', 'PosPayDevice', 'PosPayAccount']),
  },
}))

// Keep testing the foundation camera and session lifecycle with its original protected screen.
vi.mock('../src/features/account/AccountHome', async () => ({
  AccountHome: (await import('../src/features/verification/VerificationScreen')).VerificationScreen,
}))

vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>()
  return {
    ...core,
    Capacitor: {
      ...core.Capacitor,
      getPlatform: () => (platformState.native ? 'android' : 'web'),
      isNativePlatform: () => platformState.native,
      isPluginAvailable: (name: string) =>
        platformState.native && platformState.availablePlugins.has(name),
    },
    registerPlugin(name: string) {
      if (name === 'PosPayApi') return api
      if (name === 'PosPayAccount') return { pendingLink: async () => ({ kind: 'none' }) }
      if (name === 'PosPayDevice') return device
      return core.registerPlugin(name)
    },
  }
})

const version = { version: 1 } as const
const cashierA = 'cashier-a@example.test'
const cashierB = 'cashier-b@example.test'
const password = 'synthetic-test-input-037'

const english = {
  email: /^email(?: address)?$/i,
  password: /^password$/i,
  signIn: /sign[ -]?in|log[ -]?in/i,
  signOut: /sign[ -]?out|log[ -]?out/i,
  camera: /camera/i,
  barcode: /barcode/i,
  setupOrUnavailable:
    /setup|not configured|configuration required|configure|unconfigured|installed app|unavailable/i,
  cameraDenied:
    /(?:camera|permission|access).*(?:denied|refused|unavailable|not granted|not allowed|disabled)|(?:no|denied).*(?:camera|permission)/i,
}

function setDeviceLocale(locale: string) {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([locale])
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  document.dispatchEvent(new Event('visibilitychange'))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

async function signInAs(user: ReturnType<typeof userEvent.setup>, email: string) {
  const emailField = await screen.findByLabelText<HTMLInputElement>(english.email)
  const passwordField = screen.getByLabelText<HTMLInputElement>(english.password)
  await user.clear(emailField)
  await user.type(emailField, email)
  await user.clear(passwordField)
  await user.type(passwordField, password)
  api.status.mockResolvedValue({ authenticated: true })
  await user.click(screen.getByRole('button', { name: english.signIn }))
  return screen.findByRole('button', { name: english.signOut })
}

const browserFetch = vi.fn()
const originalLanguage = document.documentElement.getAttribute('lang')
const originalDirection = document.documentElement.getAttribute('dir')

beforeEach(() => {
  vi.resetAllMocks()
  platformState.native = true
  platformState.availablePlugins = new Set(['PosPayApi', 'PosPayDevice', 'PosPayAccount'])
  setDeviceLocale('en-US')
  api.configuration.mockResolvedValue({ configured: true })
  api.status.mockResolvedValue({ authenticated: false })
  api.login.mockResolvedValue({ authenticated: true })
  api.logout.mockResolvedValue({ authenticated: false })
  device.cameraPermission.mockResolvedValue({ granted: false })
  browserFetch.mockImplementation(() => {
    throw new Error('Foundation requests must use the native bridge')
  })
  vi.stubGlobal('fetch', browserFetch)
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {
    throw new Error('Foundation requests must use the native bridge')
  })
})

afterEach(() => {
  cleanup()
  delete (document as { visibilityState?: unknown }).visibilityState
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const [name, value] of [['lang', originalLanguage], ['dir', originalDirection]] as const) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
})

describe('no login on missing or invalid native plugin', () => {
  it('shows setup state and collects no credentials outside a native Capacitor platform', async () => {
    platformState.native = false

    const { container } = render(<App />)

    const [notice] = await screen.findAllByText(english.setupOrUnavailable)
    expect(notice).toBeInstanceOf(HTMLElement)
    expect(container.querySelector('input[type="email"], input[type="password"]')).toBeNull()
    expect(screen.queryByLabelText(english.email)).toBeNull()
    expect(screen.queryByLabelText(english.password)).toBeNull()
    expect(screen.queryByRole('button', { name: english.signIn })).toBeNull()
    expect(api.configuration).not.toHaveBeenCalled()
    expect(api.status).not.toHaveBeenCalled()
    expect(api.login).not.toHaveBeenCalled()
    expect(api.readBranch).not.toHaveBeenCalled()
    expect(device.cameraPermission).not.toHaveBeenCalled()
    expect(browserFetch).not.toHaveBeenCalled()
    expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled()
  })

  it('shows setup state and collects no credentials when PosPayApi plugin is missing', async () => {
    platformState.availablePlugins = new Set(['PosPayDevice'])

    const { container } = render(<App />)

    const [notice] = await screen.findAllByText(english.setupOrUnavailable)
    expect(notice).toBeInstanceOf(HTMLElement)
    expect(container.querySelector('input[type="email"], input[type="password"]')).toBeNull()
    expect(screen.queryByRole('button', { name: english.signIn })).toBeNull()
    expect(api.configuration).not.toHaveBeenCalled()
    expect(api.status).not.toHaveBeenCalled()
    expect(api.login).not.toHaveBeenCalled()
    expect(browserFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['rejected configuration', () => api.configuration.mockRejectedValue(Object.assign(new Error('RAW_PLUGIN_FAULT_037'), { code: 'UNIMPLEMENTED' }))],
    ['malformed configuration payload', () => api.configuration.mockResolvedValue({ configured: 'true' })],
  ])('fails closed to setup without login on %s', async (_label, setupMock) => {
    setupMock()

    const { container } = render(<App />)

    const [notice] = await screen.findAllByText(english.setupOrUnavailable)
    expect(notice).toBeInstanceOf(HTMLElement)
    expect(screen.queryByText('RAW_PLUGIN_FAULT_037')).toBeNull()
    expect(container.querySelector('input[type="email"], input[type="password"]')).toBeNull()
    expect(screen.queryByRole('button', { name: english.signIn })).toBeNull()
    expect(api.status).not.toHaveBeenCalled()
    expect(api.login).not.toHaveBeenCalled()
    expect(browserFetch).not.toHaveBeenCalled()
  })
})

describe('session failure and expiry', () => {
  it('keeps protected controls closed and hides raw errors when login fails or returns unauthenticated', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const setCookie = vi.spyOn(document, 'cookie', 'set')
    const user = userEvent.setup()
    api.login.mockRejectedValueOnce(new Error('RAW_BACKEND_401_SECRET_TRACE'))
    render(<App />)

    await user.type(await screen.findByLabelText(english.email), cashierA)
    await user.type(screen.getByLabelText(english.password), password)
    await user.click(screen.getByRole('button', { name: english.signIn }))

    await waitFor(() => expect(api.login).toHaveBeenCalledWith({ ...version, email: cashierA, password }))
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(english.password)).toHaveProperty('value', ''))
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
    expect(screen.queryByText('RAW_BACKEND_401_SECRET_TRACE')).toBeNull()
    expect(screen.getByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)

    const emailField = screen.getByLabelText<HTMLInputElement>(english.email)
    const passwordField = screen.getByLabelText<HTMLInputElement>(english.password)
    await user.clear(emailField)
    await user.type(emailField, cashierA)
    await user.type(passwordField, password)
    api.login.mockResolvedValueOnce({ authenticated: false })
    await user.click(screen.getByRole('button', { name: english.signIn }))

    await waitFor(() => expect(api.login).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(english.password)).toHaveProperty('value', ''))
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
    expect(setItem).not.toHaveBeenCalled()
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('rejects a malformed login response without opening protected controls', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const setCookie = vi.spyOn(document, 'cookie', 'set')
    const user = userEvent.setup()
    api.login.mockResolvedValueOnce({ authenticated: 'true' })
    render(<App />)

    await user.type(await screen.findByLabelText(english.email), cashierA)
    await user.type(screen.getByLabelText(english.password), password)
    await user.click(screen.getByRole('button', { name: english.signIn }))

    await waitFor(() => expect(api.login).toHaveBeenCalledWith({ ...version, email: cashierA, password }))
    await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>(english.password)).toHaveProperty('value', ''))
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
    expect(screen.getByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)
    expect(setItem).not.toHaveBeenCalled()
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('revokes protected UI when an active session expires on app resume', async () => {
    api.status.mockResolvedValueOnce({ authenticated: true })
    const user = userEvent.setup()
    render(<App />)

    const barcode = await screen.findByRole<HTMLInputElement>('textbox', { name: english.barcode })
    await user.type(barcode, '037-EXPIRING-ITEM')
    expect(barcode.value).toBe('037-EXPIRING-ITEM')

    api.status.mockResolvedValueOnce({ authenticated: false })
    act(() => {
      setVisibilityState('hidden')
      setVisibilityState('visible')
    })

    await waitFor(() => expect(api.status).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
    expect(screen.queryByDisplayValue('037-EXPIRING-ITEM')).toBeNull()
  })

  it('fails closed on transport error during reconnect revalidation without leaking raw error details', async () => {
    api.status.mockResolvedValueOnce({ authenticated: true })
    const user = userEvent.setup()
    render(<App />)

    const barcode = await screen.findByRole<HTMLInputElement>('textbox', { name: english.barcode })
    await user.type(barcode, '037-RECONNECT-ITEM')

    api.status.mockRejectedValueOnce(new Error('SYNTHETIC_503_RAW_STACK_037'))
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    await waitFor(() => expect(api.status).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
    expect(screen.queryByText('SYNTHETIC_503_RAW_STACK_037')).toBeNull()
  })
})

describe('no prior-context leakage', () => {
  it('clears prior session input and device state across sign-out and subsequent sign-in', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const setCookie = vi.spyOn(document, 'cookie', 'set')
    const user = userEvent.setup()
    render(<App />)

    const logoutA = await signInAs(user, cashierA)
    await user.type(screen.getByRole('textbox', { name: english.barcode }), '037-USER-A-PRIVATE')
    await user.click(screen.getByRole('button', { name: english.camera }))
    expect(await screen.findByText(english.cameraDenied)).toBeInstanceOf(HTMLElement)

    api.status.mockResolvedValue({ authenticated: false })
    await user.click(logoutA)
    await screen.findByRole('button', { name: english.signIn })
    expect(screen.queryByDisplayValue('037-USER-A-PRIVATE')).toBeNull()
    expect(screen.queryByText(english.cameraDenied)).toBeNull()

    await signInAs(user, cashierB)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: english.barcode }).value).toBe('')
    expect(screen.queryByText(english.cameraDenied)).toBeNull()
    expect(setItem).not.toHaveBeenCalled()
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('drops an in-flight status revalidation that resolves authenticated after sign-out', async () => {
    api.status.mockResolvedValueOnce({ authenticated: true })
    const staleStatus = deferred<Authentication>()
    render(<App />)

    const logout = await screen.findByRole('button', { name: english.signOut })
    api.status.mockReturnValueOnce(staleStatus.promise)
    // Race the two events before the status screen unmounts private controls.
    act(() => {
      window.dispatchEvent(new Event('online'))
      logout.click()
    })
    expect(api.status).toHaveBeenCalledTimes(2)
    expect(api.logout).toHaveBeenCalledExactlyOnceWith(version)
    await screen.findByRole('button', { name: english.signIn })

    await act(async () => {
      staleStatus.resolve({ authenticated: true })
    })

    expect(screen.getByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()
  })

  it('clears prior private input after session expiry before a fresh login opens', async () => {
    api.status.mockResolvedValueOnce({ authenticated: true })
    const user = userEvent.setup()
    render(<App />)

    await user.type(await screen.findByRole('textbox', { name: english.barcode }), '037-EXPIRED-PRIVATE')

    api.status.mockResolvedValueOnce({ authenticated: false })
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await screen.findByRole('button', { name: english.signIn })

    await signInAs(user, cashierB)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: english.barcode }).value).toBe('')
    expect(browserFetch).not.toHaveBeenCalled()
    expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled()
  })
})
