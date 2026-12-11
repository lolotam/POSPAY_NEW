import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import SettingsPage from '../page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn() }),
}))

// The hooks barrel pulls the session hook in; it is not what this page needs.
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/lib/auth/roles', () => ({
  hasPermission: () => true,
  ROLE_PERMISSIONS: {},
}))

/**
 * The account settings page follows the product default, Arabic, until the
 * account holds a supported language of its own.
 */
function mockApi(preferences: Record<string, unknown> | null, failPreferences = false) {
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response
    if (url.startsWith('/api/account/preferences')) {
      if (failPreferences) throw new Error('network down')
      return json(preferences ?? {})
    }
    if (url.startsWith('/api/account')) {
      return json({ fullName: 'Waleed', email: 'waleed@example.com', phone: '+96550000001' })
    }
    return json({})
  }) as jest.Mock
}

/** The language select of the preferences tab. */
function languageSelect(): HTMLSelectElement {
  return screen.getAllByRole('combobox')[0] as HTMLSelectElement
}

/** The preferences tab of the page. */
async function openPreferencesTab() {
  renderWithIntl(<SettingsPage />)
  const tab = await screen.findByRole('tab', { name: 'Preferences' })
  fireEvent.click(tab)
  await waitFor(() => expect(screen.getByText('Display Preferences')).toBeInTheDocument())
}

/** The page warns about leaving only when the form differs from the saved one. */
function hasUnsavedChanges(): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

describe('account settings: the language of the account', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows Arabic when the account has no saved language', async () => {
    mockApi({ language: null })
    await openPreferencesTab()

    expect(languageSelect().value).toBe('ar')
    expect(hasUnsavedChanges()).toBe(false)
  })

  it('shows Arabic when the saved language is not supported', async () => {
    mockApi({ language: 'fr' })
    await openPreferencesTab()

    expect(languageSelect().value).toBe('ar')
    expect(hasUnsavedChanges()).toBe(false)
  })

  it('shows Arabic when the preferences cannot be read', async () => {
    mockApi(null, true)
    await openPreferencesTab()

    expect(languageSelect().value).toBe('ar')
    expect(hasUnsavedChanges()).toBe(false)
  })

  it('keeps a saved English account in English', async () => {
    mockApi({ language: 'en' })
    await openPreferencesTab()

    expect(languageSelect().value).toBe('en')
    expect(hasUnsavedChanges()).toBe(false)
  })

  it('offers Arabic and English only', async () => {
    mockApi({ language: 'ar' })
    await openPreferencesTab()

    const options = Array.from(languageSelect().options).map((option) => option.value)
    expect(options).toEqual(['ar', 'en'])
  })
})
