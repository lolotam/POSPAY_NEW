/**
 * @jest-environment jsdom
 *
 * The account design picker switches the whole account wrapper between five
 * named designs. The choice belongs to the signed-in account in browser
 * storage only; it never changes the saved preferences payload.
 */

import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { AccountDesignProvider } from '@/app/account/AccountDesignProvider'
import { PreferencesTab } from '../_components/PreferencesTab'
import enAccount from '../../../../../messages/en/account.json'
import arAccount from '../../../../../messages/ar/account.json'
import enUi from '../../../../../messages/en/ui.json'

const mockSetTheme = jest.fn()
let mockTheme: 'light' | 'dark' | 'system' = 'light'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: mockTheme, setTheme: mockSetTheme }),
}))

const mockToastSuccess = jest.fn()
const mockToastError = jest.fn()

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

const STORAGE_PREFIX = 'pospay:account-design:'
const storageKey = (accountId: string) => `${STORAGE_PREFIX}${accountId}`

/** The exact brand labels and ids, in the order the picker shows them. */
const DESIGNS = [
  { id: 'executive', label: 'PosPay Executive' },
  { id: 'obsidian', label: 'Obsidian Vault' },
  { id: 'glass', label: 'Aura Glass' },
  { id: 'zest', label: 'Zest Studio' },
  { id: 'ledger', label: 'Ledger Pro' },
] as const

const PREFERENCES = {
  language: 'en',
  timezone: 'Asia/Kuwait',
  dateFormat: 'DD/MM/YYYY',
  currency: 'KWD',
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  } as unknown as Response
}

/** The localized title of the dashboard design group. */
function dashboardDesignTitle(messages: unknown): string {
  const value = messages as {
    settings?: { preferences?: { dashboardDesign?: { title?: unknown } } }
  }
  const title = value.settings?.preferences?.dashboardDesign?.title
  return typeof title === 'string' ? title : ''
}

function getDesignGroup(messages: unknown): HTMLElement {
  const title = dashboardDesignTitle(messages)
  if (!title) {
    throw new Error('account.settings.preferences.dashboardDesign.title is missing from the messages')
  }
  return screen.getByRole('radiogroup', { name: title })
}

function designRadios(group: HTMLElement): HTMLElement[] {
  return within(group).getAllByRole('radio')
}

function designValues(group: HTMLElement): string[] {
  return Array.from(group.querySelectorAll<HTMLInputElement>('input[type="radio"]')).map(
    (input) => input.value,
  )
}

function checkedDesignId(group: HTMLElement): string {
  const radios = designRadios(group)
  const values = designValues(group)
  const index = radios.findIndex((radio) => radio.getAttribute('aria-checked') === 'true')
  return index >= 0 ? values[index] : ''
}

function accessibleName(element: HTMLElement): string {
  const labelledBy = element.getAttribute('aria-labelledby')
  const labelled = labelledBy
    ? labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ')
    : ''
  const raw =
    element.getAttribute('aria-label') ??
    (labelled || element.closest('label')?.textContent || element.textContent || '')
  return raw.replace(/\s+/g, ' ').trim()
}

function designWrapper(): HTMLElement {
  const wrapper = document.querySelector<HTMLElement>('[data-account-design]')
  if (!wrapper) {
    throw new Error('AccountDesignProvider did not render a [data-account-design] wrapper')
  }
  return wrapper
}

function DesignPreferences({ accountId }: { accountId?: string | null }) {
  return (
    <AccountDesignProvider accountId={accountId}>
      <PreferencesTab preferences={PREFERENCES} onPreferencesChange={jest.fn()} />
    </AccountDesignProvider>
  )
}

function renderDesignPicker(accountId: string | null | undefined, locale: 'en' | 'ar' = 'en') {
  return renderWithIntl(<DesignPreferences accountId={accountId} />, { locale })
}

describe('the account design picker', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    window.localStorage.clear()
    document.cookie = 'pp_locale=; path=/; max-age=0'
    mockSetTheme.mockReset()
    mockTheme = 'light'
    mockToastSuccess.mockReset()
    mockToastError.mockReset()
    global.fetch = jest.fn(async () => jsonResponse({})) as unknown as typeof fetch
  })

  afterEach(() => {
    jest.restoreAllMocks()
    window.localStorage.clear()
    document.cookie = 'pp_locale=; path=/; max-age=0'
    global.fetch = originalFetch
  })

  it('offers the five designs in order with their exact brand labels and ids', () => {
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    const radios = designRadios(group)

    expect(radios).toHaveLength(5)
    expect(designValues(group)).toEqual(DESIGNS.map((design) => design.id))
    radios.forEach((radio, index) => {
      expect(accessibleName(radio)).toContain(DESIGNS[index].label)
      expect(radio).toHaveAttribute('aria-checked', index === 0 ? 'true' : 'false')
    })
    expect(designWrapper()).toHaveAttribute('data-account-design', 'executive')
  })

  it.each(DESIGNS.slice(1))('restores the persisted non-default design $id', ({ id, label }) => {
    window.localStorage.setItem(storageKey('acc-one'), id)
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    const radios = designRadios(group)
    const index = designValues(group).indexOf(id)

    expect(designWrapper()).toHaveAttribute('data-account-design', id)
    expect(checkedDesignId(group)).toBe(id)
    expect(radios[index]).toHaveAttribute('aria-checked', 'true')
    expect(accessibleName(radios[index])).toContain(label)
  })

  it('switches the whole account wrapper and stores each choice per account', async () => {
    const user = userEvent.setup({ delay: null })
    window.localStorage.setItem('unrelated', 'keep')
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    const seen: string[] = []

    for (const design of DESIGNS) {
      const index = designValues(group).indexOf(design.id)
      await user.click(designRadios(group)[index])

      expect(designWrapper()).toHaveAttribute('data-account-design', design.id)
      expect(checkedDesignId(group)).toBe(design.id)
      expect(window.localStorage.getItem(storageKey('acc-one'))).toBe(design.id)
      seen.push(designWrapper().getAttribute('data-account-design') ?? '')
    }

    expect(new Set(seen).size).toBe(5)
    expect(window.localStorage.getItem('unrelated')).toBe('keep')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('applies the choice to the whole account subtree, not only the picker', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <AccountDesignProvider accountId="acc-one">
        <p>Account shell overview</p>
        <PreferencesTab preferences={PREFERENCES} onPreferencesChange={jest.fn()} />
      </AccountDesignProvider>,
      { locale: 'en' },
    )

    const group = getDesignGroup(enAccount)
    await user.click(designRadios(group)[designValues(group).indexOf('obsidian')])

    const wrapper = designWrapper()
    expect(wrapper).toHaveAttribute('data-account-design', 'obsidian')
    expect(within(wrapper).getByText('Account shell overview')).toBeInTheDocument()
  })

  it('keeps the chosen design after a remount for the same account', async () => {
    const user = userEvent.setup({ delay: null })
    const first = renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    await user.click(designRadios(group)[designValues(group).indexOf('obsidian')])
    expect(designWrapper()).toHaveAttribute('data-account-design', 'obsidian')
    expect(window.localStorage.getItem(storageKey('acc-one'))).toBe('obsidian')
    first.unmount()

    renderDesignPicker('acc-one', 'en')
    const restored = getDesignGroup(enAccount)
    expect(designWrapper()).toHaveAttribute('data-account-design', 'obsidian')
    expect(checkedDesignId(restored)).toBe('obsidian')
  })

  it('defaults to executive when no design is stored', () => {
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    expect(designWrapper()).toHaveAttribute('data-account-design', 'executive')
    expect(checkedDesignId(group)).toBe('executive')
  })

  it.each(['not-a-design', '', '{"bad":true}'])(
    'defaults to executive for the invalid stored value %s',
    (value) => {
      window.localStorage.setItem(storageKey('acc-one'), value)
      renderDesignPicker('acc-one', 'en')

      const group = getDesignGroup(enAccount)
      expect(designWrapper()).toHaveAttribute('data-account-design', 'executive')
      expect(checkedDesignId(group)).toBe('executive')
    },
  )

  it('defaults safely and still switches when storage is blocked', async () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    const user = userEvent.setup({ delay: null })
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    expect(designWrapper()).toHaveAttribute('data-account-design', 'executive')

    await user.click(designRadios(group)[designValues(group).indexOf('zest')])
    expect(designWrapper()).toHaveAttribute('data-account-design', 'zest')
    expect(checkedDesignId(group)).toBe('zest')
  })

  it('keeps the design of one account when another account takes over', async () => {
    const user = userEvent.setup({ delay: null })
    window.localStorage.setItem(storageKey('acc-a'), 'ledger')
    window.localStorage.setItem(storageKey('acc-b'), 'obsidian')

    const view = renderWithIntl(<DesignPreferences accountId="acc-a" />, { locale: 'en' })
    expect(designWrapper()).toHaveAttribute('data-account-design', 'ledger')

    view.rerender(
      <IntlTestProvider locale="en">
        <DesignPreferences accountId="acc-b" />
      </IntlTestProvider>,
    )
    await waitFor(() => expect(designWrapper()).toHaveAttribute('data-account-design', 'obsidian'))
    const groupB = getDesignGroup(enAccount)
    expect(checkedDesignId(groupB)).toBe('obsidian')

    await user.click(designRadios(groupB)[designValues(groupB).indexOf('zest')])
    expect(designWrapper()).toHaveAttribute('data-account-design', 'zest')
    expect(window.localStorage.getItem(storageKey('acc-b'))).toBe('zest')
    expect(window.localStorage.getItem(storageKey('acc-a'))).toBe('ledger')

    view.rerender(
      <IntlTestProvider locale="en">
        <DesignPreferences accountId="acc-c" />
      </IntlTestProvider>,
    )
    await waitFor(() => expect(designWrapper()).toHaveAttribute('data-account-design', 'executive'))
    expect(window.localStorage.getItem(storageKey('acc-a'))).toBe('ledger')
    expect(window.localStorage.getItem(storageKey('acc-b'))).toBe('zest')

    view.rerender(
      <IntlTestProvider locale="en">
        <DesignPreferences accountId="acc-a" />
      </IntlTestProvider>,
    )
    await waitFor(() => expect(designWrapper()).toHaveAttribute('data-account-design', 'ledger'))
  })

  it.each([undefined, null, ''])('never reads or writes design storage without an account id (%s)', async (accountId) => {
    const user = userEvent.setup({ delay: null })
    renderDesignPicker(accountId, 'en')

    const group = getDesignGroup(enAccount)
    expect(designWrapper()).toHaveAttribute('data-account-design', 'executive')

    await user.click(designRadios(group)[designValues(group).indexOf('glass')])
    expect(designWrapper()).toHaveAttribute('data-account-design', 'glass')

    const storedKeys = Object.keys(window.localStorage).filter((key) => key.startsWith(STORAGE_PREFIX))
    expect(storedKeys).toEqual([])
  })

  it('names the picker and its five brand choices in Arabic', () => {
    renderDesignPicker('acc-one', 'ar')

    const group = getDesignGroup(arAccount)
    expect(dashboardDesignTitle(arAccount)).not.toBe(dashboardDesignTitle(enAccount))
    expect(designValues(group)).toEqual(DESIGNS.map((design) => design.id))

    const radios = designRadios(group)
    const names = radios.map(accessibleName)
    expect(names).toHaveLength(5)
    expect(new Set(names).size).toBe(5)
    radios.forEach((radio, index) => {
      expect(names[index]).toContain(DESIGNS[index].label)
      expect(radio).toHaveAttribute('aria-checked', index === 0 ? 'true' : 'false')
    })
  })

  it('moves through the designs with the keyboard and persists the focused choice', async () => {
    const user = userEvent.setup({ delay: null })
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    const radios = designRadios(group)
    radios[0].focus()

    await user.keyboard('{ArrowDown}')
    expect(designWrapper()).toHaveAttribute('data-account-design', 'obsidian')
    expect(checkedDesignId(group)).toBe('obsidian')
    expect(designRadios(group)[1]).toHaveFocus()
    expect(accessibleName(designRadios(group)[1])).toContain('Obsidian Vault')
    expect(window.localStorage.getItem(storageKey('acc-one'))).toBe('obsidian')

    await user.keyboard('{ArrowDown}')
    expect(designWrapper()).toHaveAttribute('data-account-design', 'glass')
    expect(window.localStorage.getItem(storageKey('acc-one'))).toBe('glass')

    await user.keyboard('{ArrowUp}')
    expect(designWrapper()).toHaveAttribute('data-account-design', 'obsidian')
    expect(window.localStorage.getItem(storageKey('acc-one'))).toBe('obsidian')
  })

  it('keeps the light, dark and system theme choices independent of the design', async () => {
    mockTheme = 'system'
    window.localStorage.setItem('theme', 'system')
    const user = userEvent.setup({ delay: null })
    renderDesignPicker('acc-one', 'en')

    const themeGroup = screen.getByRole('radiogroup', { name: enAccount.settings.preferences.theme })
    const themeRadios = within(themeGroup).getAllByRole('radio')
    expect(themeRadios.map(accessibleName)).toEqual([
      enUi.theme.light,
      enUi.theme.dark,
      enUi.theme.system,
    ])
    expect(screen.getByRole('radio', { name: enUi.theme.system })).toHaveAttribute('aria-checked', 'true')

    const group = getDesignGroup(enAccount)
    await user.click(designRadios(group)[designValues(group).indexOf('glass')])
    expect(designWrapper()).toHaveAttribute('data-account-design', 'glass')
    expect(mockSetTheme).not.toHaveBeenCalled()
    expect(window.localStorage.getItem('theme')).toBe('system')

    await user.click(screen.getByRole('radio', { name: enUi.theme.dark }))
    expect(mockSetTheme).toHaveBeenCalledWith('dark')
    expect(designWrapper()).toHaveAttribute('data-account-design', 'glass')
  })

  it('renders the five design choices when PreferencesTab is used without a provider', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <PreferencesTab preferences={PREFERENCES} onPreferencesChange={jest.fn()} />,
      { locale: 'en' },
    )

    const group = getDesignGroup(enAccount)
    expect(designRadios(group)).toHaveLength(5)
    expect(designValues(group)).toEqual(DESIGNS.map((design) => design.id))
    expect(checkedDesignId(group)).toBe('executive')

    const ledgerIndex = designValues(group).indexOf('ledger')
    await user.click(designRadios(group)[ledgerIndex])
    expect(designRadios(group)[ledgerIndex]).toHaveAttribute('aria-checked', 'true')
  })

  it('keeps the design out of the saved preferences payload', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({}))
    global.fetch = fetchMock as unknown as typeof fetch
    const user = userEvent.setup({ delay: null })
    renderDesignPicker('acc-one', 'en')

    const group = getDesignGroup(enAccount)
    await user.click(designRadios(group)[designValues(group).indexOf('zest')])
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: enAccount.settings.savePreferences }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/account/preferences')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual(PREFERENCES)
    expect(mockToastSuccess).toHaveBeenCalledWith(enAccount.settings.preferences.saved)
  })
})
