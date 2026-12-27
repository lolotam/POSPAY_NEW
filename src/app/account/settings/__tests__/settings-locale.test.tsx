import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { AccountDesignProvider } from '@/app/account/AccountDesignProvider'
import enMessages from '../../../../../messages/en/account.json'
import arMessages from '../../../../../messages/ar/account.json'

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

  it('names the tabs and the heading in Arabic', async () => {
    mockApi({ language: 'ar' })
    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    const tab = await screen.findByRole('tab', { name: 'التفضيلات' })
    fireEvent.click(tab)
    await waitFor(() => expect(screen.getByText('تفضيلات العرض')).toBeInTheDocument())
  })
})

describe('the account settings page in its language', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  /** The tab of the page and the section it opens, in the order of the page. */
  const TABS = [
    { tab: 'profile', section: 'profile' },
    { tab: 'security', section: 'security' },
    { tab: 'sessions', section: 'sessions' },
    { tab: 'notifications', section: 'notifications' },
    { tab: 'preferences', section: 'preferences' },
  ] as const

  /** The heading of every section, in the language of the test. */
  const SECTION_HEADINGS: Record<'en' | 'ar', Record<string, string>> = {
    en: {
      profile: enMessages.common.profileInformation,
      security: enMessages.settings.security.title,
      sessions: enMessages.settings.sessions.title,
      notifications: enMessages.settings.notifications.title,
      preferences: enMessages.settings.preferences.title,
    },
    ar: {
      profile: arMessages.common.profileInformation,
      security: arMessages.settings.security.title,
      sessions: arMessages.settings.sessions.title,
      notifications: arMessages.settings.notifications.title,
      preferences: arMessages.settings.preferences.title,
    },
  }

  it('names the tabs and the heading in English', async () => {
    mockApi({ language: 'en' })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    expect(await screen.findByRole('tab', { name: enMessages.settings.tabs.profile })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: enMessages.settings.title })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: enMessages.settings.tabsLabel })).toBeInTheDocument()
    for (const { tab } of TABS) {
      expect(screen.getByRole('tab', { name: enMessages.settings.tabs[tab] })).toBeInTheDocument()
    }
  })

  it('names the tabs and the heading in Arabic', async () => {
    mockApi({ language: 'ar' })
    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    expect(await screen.findByRole('tab', { name: arMessages.settings.tabs.profile })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: arMessages.settings.title })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: arMessages.settings.tabsLabel })).toBeInTheDocument()
    for (const { tab } of TABS) {
      expect(screen.getByRole('tab', { name: arMessages.settings.tabs[tab] })).toBeInTheDocument()
    }
  })

  it('shows the section title of every tab in English', async () => {
    mockApi({ language: 'en' })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'en' })

    for (const { tab, section } of TABS) {
      await user.click(await screen.findByRole('tab', { name: enMessages.settings.tabs[tab] }))
      expect(
        await screen.findByRole('heading', { name: SECTION_HEADINGS.en[section] }),
      ).toBeInTheDocument()
    }
  })

  it('shows the section title of every tab in Arabic', async () => {
    mockApi({ language: 'ar' })
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    for (const { tab, section } of TABS) {
      await user.click(await screen.findByRole('tab', { name: arMessages.settings.tabs[tab] }))
      expect(
        await screen.findByRole('heading', { name: SECTION_HEADINGS.ar[section] }),
      ).toBeInTheDocument()
    }
  })

  it('navigates all five tabs from the actual page and selects a preference dashboard design', async () => {
    mockApi({ language: 'en' })
    const user = userEvent.setup({ delay: null })
    const accountId = 'acc-settings-navigation'
    const designKey = `pospay:account-design:${accountId}`
    window.localStorage.removeItem(designKey)

    const { container } = renderWithIntl(
      <AccountDesignProvider accountId={accountId}>
        <SettingsPage />
      </AccountDesignProvider>,
      { locale: 'en' },
    )

    const tabControl = (tab: (typeof TABS)[number]['tab']) =>
      screen.getByRole('tab', { name: enMessages.settings.tabs[tab] })
    const connectedPanel = (control: HTMLElement): HTMLElement => {
      const controls = control.getAttribute('aria-controls')
      expect(controls).toBeTruthy()
      const panel = controls ? document.getElementById(controls) : null
      expect(panel).not.toBeNull()
      const target = panel as HTMLElement
      expect(target).toHaveAttribute('role', 'tabpanel')
      return target
    }

    await screen.findByRole('tab', { name: enMessages.settings.tabs.profile })
    const mountedPanels = TABS.map(({ tab }) => connectedPanel(tabControl(tab)))
    expect(new Set(mountedPanels.map((panel) => panel.id)).size).toBe(TABS.length)
    expect(document.querySelectorAll('[role="tabpanel"]')).toHaveLength(TABS.length)

    for (const { tab, section } of TABS) {
      const control = tabControl(tab)
      await user.click(control)
      expect(control).toHaveAttribute('aria-selected', 'true')
      const activePanel = connectedPanel(control)
      expect(
        await within(activePanel).findByRole('heading', { name: SECTION_HEADINGS.en[section] }),
      ).toBeInTheDocument()

      for (const { tab: otherTab } of TABS) {
        const otherPanel = connectedPanel(tabControl(otherTab))
        expect(otherPanel).toBeInTheDocument()
        if (otherPanel !== activePanel) {
          expect(otherPanel.textContent?.trim()).toBe('')
          expect(within(otherPanel).queryByRole('heading')).not.toBeInTheDocument()
        }
      }
      expect(document.querySelectorAll('[role="tabpanel"]')).toHaveLength(TABS.length)
    }

    const designSection = enMessages.settings.preferences.dashboardDesign
    const designGroup = await screen.findByRole('radiogroup', { name: designSection.title })
    const designNames = [
      designSection.options.executive.name,
      designSection.options.obsidian.name,
      designSection.options.glass.name,
      designSection.options.zest.name,
      designSection.options.ledger.name,
    ]
    expect(within(designGroup).getAllByRole('radio')).toHaveLength(designNames.length)
    for (const name of designNames) {
      expect(within(designGroup).getByRole('radio', { name: new RegExp(name) })).toBeInTheDocument()
    }
    expect(
      within(designGroup).getByRole('radio', { name: new RegExp(designSection.options.executive.name) }),
    ).toHaveAttribute('aria-checked', 'true')

    await user.click(
      within(designGroup).getByRole('radio', { name: new RegExp(designSection.options.ledger.name) }),
    )
    expect(
      within(designGroup).getByRole('radio', { name: new RegExp(designSection.options.ledger.name) }),
    ).toHaveAttribute('aria-checked', 'true')
    expect(
      within(designGroup).getByRole('radio', { name: new RegExp(designSection.options.executive.name) }),
    ).toHaveAttribute('aria-checked', 'false')
    expect(container.querySelector('[data-account-design]')).toHaveAttribute('data-account-design', 'ledger')
    expect(window.localStorage.getItem(designKey)).toBe('ledger')
    window.localStorage.removeItem(designKey)
  })
})
