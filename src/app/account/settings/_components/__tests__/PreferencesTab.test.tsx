/**
 * @jest-environment jsdom
 *
 * A saved timezone that is not on the list (a legacy value such as
 * `Asia/Colombo`) has to be shown in the field. Otherwise the field shows
 * the first entry of the list, UTC, while the form still holds the old value.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { PreferencesTab } from '../PreferencesTab'
import { withSavedTimezone } from '../timezone-options'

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
})
