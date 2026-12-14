/**
 * @jest-environment jsdom
 *
 * A saved timezone that is not on the list (a legacy value such as
 * `Asia/Colombo`) has to be shown in the field. Otherwise the field shows
 * the first entry of the list, UTC, while the form still holds the old value.
 */

import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { toast } from '@/components/ui/toast'
import enMessages from '../../../../../../messages/en/account.json'
import enUiMessages from '../../../../../../messages/en/ui.json'
import arMessages from '../../../../../../messages/ar/account.json'
import arUiMessages from '../../../../../../messages/ar/ui.json'

import { PreferencesTab } from '../PreferencesTab'
import { withSavedTimezone } from '../timezone-options'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn() }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn() },
}))

const preferences = {
  language: 'en',
  timezone: 'Asia/Colombo',
  dateFormat: 'DD/MM/YYYY',
  currency: 'KWD',
}

describe('the timezone options of the preferences', () => {
  it('adds a saved timezone that is not on the list', () => {
    const options = withSavedTimezone(
      [
        { value: 'UTC', label: 'UTC' },
        { value: 'Asia/Kuwait', label: 'Kuwait' },
      ],
      'Asia/Colombo',
    )

    expect(options).toEqual([
      { value: 'UTC', label: 'UTC' },
      { value: 'Asia/Kuwait', label: 'Kuwait' },
      { value: 'Asia/Colombo', label: 'Asia/Colombo' },
    ])
  })

  it('leaves the list alone when the saved timezone is on it', () => {
    const list = [
      { value: 'UTC', label: 'UTC' },
      { value: 'Asia/Kuwait', label: 'Kuwait' },
    ]

    expect(withSavedTimezone(list, 'Asia/Kuwait')).toBe(list)
    expect(withSavedTimezone(list, '')).toBe(list)
  })
})

describe('the timezone field of the preferences', () => {
  it('shows the saved timezone that is not on the list', () => {
    renderWithIntl(<PreferencesTab preferences={preferences} onPreferencesChange={jest.fn()} />)

    expect(screen.getByRole('option', { name: 'Asia/Colombo' })).toBeInTheDocument()
    expect(screen.getByDisplayValue('Asia/Colombo')).toBeInTheDocument()
  })

  it('keeps a timezone that is on the list as the only entry for that value', () => {
    renderWithIntl(
      <PreferencesTab
        preferences={{ ...preferences, timezone: 'Asia/Kuwait' }}
        onPreferencesChange={jest.fn()}
      />,
    )

    expect(screen.getByDisplayValue('Kuwait')).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Asia/Kuwait' })).toBeNull()
  })

  it('names the heading in Arabic', () => {
    renderWithIntl(
      <PreferencesTab preferences={preferences} onPreferencesChange={jest.fn()} />,
      { locale: 'ar' },
    )

    expect(screen.getByRole('heading', { name: 'تفضيلات العرض' })).toBeInTheDocument()
  })
})

describe('the preferences tab in its language', () => {
  const originalFetch = global.fetch
  const toastSuccess = toast.success as unknown as jest.Mock

  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
    })) as jest.Mock
    document.cookie = 'pp_locale=; path=/; max-age=0'
  })

  afterEach(() => {
    global.fetch = originalFetch
    document.cookie = 'pp_locale=; path=/; max-age=0'
    toastSuccess.mockClear()
  })

  it('names the theme, the language, the timezone, the date format and the currency in English', () => {
    renderWithIntl(
      <PreferencesTab preferences={preferences} onPreferencesChange={jest.fn()} />,
      { locale: 'en' },
    )

    expect(
      screen.getByRole('radiogroup', { name: enMessages.settings.preferences.theme }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: enUiMessages.theme.light }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: enUiMessages.theme.dark }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: enUiMessages.theme.system }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.settings.preferences.language)).toBeInTheDocument()
    expect(screen.getByText(enMessages.settings.preferences.timezone)).toBeInTheDocument()
    expect(screen.getByText(enMessages.settings.preferences.dateFormat)).toBeInTheDocument()
    expect(screen.getByText(enMessages.settings.preferences.currency)).toBeInTheDocument()
    expect(screen.getByText(enMessages.settings.preferences.currencyHint)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Kuwaiti Dinar (KWD)' })).toBeInTheDocument()
  })

  it('names the theme, the language, the timezone, the date format and the currency in Arabic', () => {
    renderWithIntl(
      <PreferencesTab preferences={preferences} onPreferencesChange={jest.fn()} />,
      { locale: 'ar' },
    )

    expect(
      screen.getByRole('radiogroup', { name: arMessages.settings.preferences.theme }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: arUiMessages.theme.light }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: arUiMessages.theme.dark }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: arUiMessages.theme.system }),
    ).toBeInTheDocument()
    expect(screen.getByText(arMessages.settings.preferences.language)).toBeInTheDocument()
    expect(screen.getByText(arMessages.settings.preferences.timezone)).toBeInTheDocument()
    expect(screen.getByText(arMessages.settings.preferences.dateFormat)).toBeInTheDocument()
    expect(screen.getByText(arMessages.settings.preferences.currency)).toBeInTheDocument()
    expect(screen.getByText(arMessages.settings.preferences.currencyHint)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Kuwaiti Dinar (د.ك)' })).toBeInTheDocument()
  })

  it('saves the preferences and tells it in English', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <PreferencesTab preferences={preferences} onPreferencesChange={jest.fn()} />,
      { locale: 'en' },
    )

    await user.click(
      screen.getByRole('button', { name: enMessages.settings.savePreferences }),
    )

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(enMessages.settings.preferences.saved),
    )
    expect(
      screen.getByRole('button', { name: enMessages.common.saved }),
    ).toBeInTheDocument()
    const call = (global.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(call?.[0]).toBe('/api/account/preferences')
    expect(JSON.parse(String(call?.[1].body))).toEqual(preferences)
  })

  it('saves the preferences and tells it in Arabic', async () => {
    const user = userEvent.setup({ delay: null })
    const arabic = { ...preferences, language: 'ar' }
    renderWithIntl(
      <PreferencesTab preferences={arabic} onPreferencesChange={jest.fn()} />,
      { locale: 'ar' },
    )

    await user.click(
      screen.getByRole('button', { name: arMessages.settings.savePreferences }),
    )

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith(arMessages.settings.preferences.saved),
    )
    expect(
      screen.getByRole('button', { name: arMessages.common.saved }),
    ).toBeInTheDocument()
    const call = (global.fetch as jest.Mock).mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(call?.[0]).toBe('/api/account/preferences')
    expect(JSON.parse(String(call?.[1].body))).toEqual(arabic)
  })
})
