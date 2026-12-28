// @vitest-environment jsdom

import { createAgent } from '@ui-sdk/react/agent'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'

type Version = { version: 1 }
type Authentication = { authenticated: boolean }
type Permission = { granted: boolean }

const { api, device } = vi.hoisted(() => ({
  api: {
    configuration: vi.fn<(input: Version) => Promise<{ configured: boolean }>>(),
    login: vi.fn<(input: Version & { email: string; password: string }) => Promise<Authentication>>(),
    status: vi.fn<(input: Version) => Promise<Authentication>>(),
    readBranch: vi.fn<(input: Version & { tenantId: string; branchId: string }) => Promise<{ id: string; name: string }>>(),
    logout: vi.fn<(input: Version) => Promise<Authentication>>(),
  },
  device: { cameraPermission: vi.fn<(input: Version) => Promise<Permission>>() },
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
      getPlatform: () => 'android',
      isNativePlatform: () => true,
      isPluginAvailable: (name: string) => name === 'PosPayAccount' || name === 'PosPayApi' || name === 'PosPayDevice' || core.Capacitor.isPluginAvailable(name),
    },
    registerPlugin(name: string) {
      if (name === 'PosPayApi') return api
      if (name === 'PosPayAccount') return { pendingLink: async () => ({ kind: 'none' }) }
      if (name === 'PosPayDevice') return device
      return core.registerPlugin(name)
    },
  }
})

const agent = createAgent()
const version = { version: 1 } as const
const email = 'cashier@example.test'
const password = 'synthetic-test-input-037'

const english = {
  email: /^email(?: address)?$/i,
  password: /^password$/i,
  signIn: /sign[ -]?in|log[ -]?in/i,
  signOut: /sign[ -]?out|log[ -]?out/i,
  camera: /camera/i,
  barcode: /barcode/i,
  setup: /setup|not configured|configuration required|configure|unconfigured/i,
  cameraDenied: /(?:camera|permission|access).*(?:denied|refused|unavailable|not granted|not allowed|disabled)|(?:no|denied).*(?:camera|permission)/i,
}

const arabic = {
  email: /البريد الإلكتروني/,
  password: /كلمة المرور/,
  signIn: /تسجيل الدخول/,
  setup: /الإعداد|التهيئة|غير مهيأ|غير مهيّأ|أعدّ|إعداد|تكوين|ضبط/,
}

function setDeviceLocale(locale: string) {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale)
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([locale])
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => { resolve = complete })
  return { promise, resolve }
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(english.email), email)
  await user.type(screen.getByLabelText(english.password), password)
  api.status.mockResolvedValue({ authenticated: true })
  await user.click(screen.getByRole('button', { name: english.signIn }))
  return screen.findByRole('button', { name: english.signOut })
}

const browserFetch = vi.fn()
const originalLanguage = document.documentElement.getAttribute('lang')
const originalDirection = document.documentElement.getAttribute('dir')

beforeEach(() => {
  vi.resetAllMocks()
  setDeviceLocale('en-US')
  api.configuration.mockResolvedValue({ configured: true })
  api.status.mockResolvedValue({ authenticated: false })
  api.login.mockResolvedValue({ authenticated: true })
  api.logout.mockResolvedValue({ authenticated: false })
  device.cameraPermission.mockResolvedValue({ granted: false })
  browserFetch.mockImplementation(() => { throw new Error('Foundation requests must use the native bridge') })
  vi.stubGlobal('fetch', browserFetch)
  vi.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => {
    throw new Error('Foundation requests must use the native bridge')
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const [name, value] of [['lang', originalLanguage], ['dir', originalDirection]] as const) {
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
})

describe('bundled launch and accessibility', () => {
  it.each([
    { locale: 'en-US', lang: 'en', dir: 'ltr', copy: english },
    { locale: 'ar-KW', lang: 'ar', dir: 'rtl', copy: arabic },
    { locale: 'fr-FR', lang: 'ar', dir: 'rtl', copy: arabic },
  ])('launches offline in $lang/$dir on $locale without collecting credentials', async ({ locale, lang, dir, copy }) => {
    setDeviceLocale(locale)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const configuration = deferred<{ configured: boolean }>()
    api.configuration.mockReturnValue(configuration.promise)

    const { container } = render(<App />)
    expect(container.querySelector('input[type="email"], input[type="password"]')).toBeNull()
    await act(async () => { configuration.resolve({ configured: false }) })

    const [setup] = await screen.findAllByText(copy.setup)
    expect(setup.closest('[lang]')?.getAttribute('lang')).toBe(lang)
    expect(setup.closest('[dir]')?.getAttribute('dir')).toBe(dir)
    expect(screen.queryByLabelText(copy.email)).toBeNull()
    expect(screen.queryByLabelText(copy.password)).toBeNull()
    expect(screen.queryByRole('button', { name: copy.signIn })).toBeNull()
    expect(container.querySelector('input[type="email"], input[type="password"]')).toBeNull()
    expect(api.configuration).toHaveBeenCalledWith(version)
    expect(api.status).not.toHaveBeenCalled()
    expect(api.login).not.toHaveBeenCalled()
    expect(device.cameraPermission).not.toHaveBeenCalled()
    expect(browserFetch).not.toHaveBeenCalled()
    expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled()
  })

  it.each([
    { locale: 'en-US', lang: 'en', dir: 'ltr', copy: english },
    { locale: 'ar-KW', lang: 'ar', dir: 'rtl', copy: arabic },
  ])('names the $lang sign-in fields and button', async ({ locale, lang, dir, copy }) => {
    setDeviceLocale(locale)
    render(<App />)

    const emailField = await screen.findByLabelText(copy.email)
    expect(emailField.closest('[lang]')?.getAttribute('lang')).toBe(lang)
    expect(emailField.closest('[dir]')?.getAttribute('dir')).toBe(dir)
    expect(screen.getByLabelText(copy.password).getAttribute('type')).toBe('password')
    expect(screen.getByRole('button', { name: copy.signIn })).toBeInstanceOf(HTMLElement)
    expect(api.login).not.toHaveBeenCalled()
  })
})

describe('versioned native session and camera controls', () => {
  it('opens an existing session only after the native status resolves as authenticated', async () => {
    const status = deferred<Authentication>()
    api.status.mockReturnValue(status.promise)
    render(<App />)

    await waitFor(() => expect(api.status).toHaveBeenCalledWith(version))
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(api.readBranch).not.toHaveBeenCalled()
    await act(async () => { status.resolve({ authenticated: true }) })

    expect(await screen.findByRole('button', { name: english.signOut })).toBeInstanceOf(HTMLElement)
    expect(api.login).not.toHaveBeenCalled()
  })

  it('keeps protected controls closed when native status fails', async () => {
    api.status.mockRejectedValue(new Error('Synthetic transport failure'))
    render(<App />)

    expect(await screen.findByRole('button', { name: english.signIn })).toBeInstanceOf(HTMLElement)
    expect(api.status).toHaveBeenCalledWith(version)
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByText('Synthetic transport failure')).toBeNull()
    expect(api.readBranch).not.toHaveBeenCalled()
    expect(api.login).not.toHaveBeenCalled()
  })

  it('checks camera only on request and keeps keyboard and agent manual entry usable after denial', async () => {
    api.status.mockResolvedValue({ authenticated: true })
    const user = userEvent.setup()
    render(<App />)

    const camera = await screen.findByRole('button', { name: english.camera })
    expect(device.cameraPermission).not.toHaveBeenCalled()
    expect(screen.getByRole('textbox', { name: english.barcode })).toBeInstanceOf(HTMLInputElement)
    await user.click(camera)

    expect(device.cameraPermission).toHaveBeenCalledExactlyOnceWith(version)
    expect(await screen.findByText(english.cameraDenied)).toBeInstanceOf(HTMLElement)
    const barcode = screen.getByRole<HTMLInputElement>('textbox', { name: english.barcode })
    await user.type(barcode, '037001')
    expect(barcode.value).toBe('037001')

    const controls = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more')
    for (const entry of controls) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
    const field = controls.find((entry) => english.barcode.test(entry.label ?? '') && entry.actions?.includes('setValue'))
    if (!field?.label) throw new Error('The manual barcode field must expose a named ui-sdk setValue action')

    // The bridge waits for React's controlled value to commit before returning.
    const result = await agent.act({ steps: [{ ref: field.label, action: 'setValue', args: ['037002'] }] })
    expect(result.ok, result.error?.message).toBe(true)
    expect(barcode.value).toBe('037002')
  })

  it('ignores camera permission from a session that signed out', async () => {
    api.status.mockResolvedValue({ authenticated: true })
    const permission = deferred<Permission>()
    device.cameraPermission.mockReturnValueOnce(permission.promise)
    const user = userEvent.setup()
    render(<App />)

    const barcode = await screen.findByRole('textbox', { name: english.barcode })
    await user.type(barcode, '037001')
    await user.click(screen.getByRole('button', { name: english.camera }))
    expect(device.cameraPermission).toHaveBeenCalledExactlyOnceWith(version)

    api.status.mockResolvedValue({ authenticated: false })
    await user.click(screen.getByRole('button', { name: english.signOut }))
    expect(api.logout).toHaveBeenCalledExactlyOnceWith(version)
    await screen.findByRole('button', { name: english.signIn })
    expect(screen.queryByRole('textbox', { name: english.barcode })).toBeNull()

    await signIn(user)
    await act(async () => { permission.resolve({ granted: false }) })

    expect(screen.queryByText(english.cameraDenied)).toBeNull()
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: english.barcode }).value).toBe('')
  })

  it('clears private UI on failed online logout and does not persist credentials in web storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const setCookie = vi.spyOn(document, 'cookie', 'set')
    const openDatabase = vi.fn()
    const openCache = vi.fn()
    vi.stubGlobal('indexedDB', { open: openDatabase })
    vi.stubGlobal('caches', { open: openCache })
    const user = userEvent.setup()
    render(<App />)

    const logout = await signIn(user)
    expect(api.login).toHaveBeenCalledExactlyOnceWith({ ...version, email, password })
    expect(screen.queryByLabelText(english.password)).toBeNull()
    await user.type(screen.getByRole('textbox', { name: english.barcode }), '037001')
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    api.status.mockResolvedValue({ authenticated: false })
    api.logout.mockRejectedValue(new Error('Synthetic revocation transport failure'))
    await user.click(logout)

    expect(api.logout).toHaveBeenCalledExactlyOnceWith(version)
    expect(await screen.findByLabelText<HTMLInputElement>(english.password)).toHaveProperty('value', '')
    expect(screen.queryByRole('button', { name: english.signOut })).toBeNull()
    expect(screen.queryByText('Synthetic revocation transport failure')).toBeNull()
    expect(setItem).not.toHaveBeenCalled()
    expect(window.localStorage.length).toBe(0)
    expect(window.sessionStorage.length).toBe(0)
    expect(setCookie).not.toHaveBeenCalled()
    expect(openDatabase).not.toHaveBeenCalled()
    expect(openCache).not.toHaveBeenCalled()
    expect(browserFetch).not.toHaveBeenCalled()
    expect(XMLHttpRequest.prototype.open).not.toHaveBeenCalled()
  })
})
