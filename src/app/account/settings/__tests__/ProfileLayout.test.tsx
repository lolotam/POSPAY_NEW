/**
 * @jest-environment jsdom
 *
 * The profile fields stay labelled for assistive technology and usable in
 * both languages. The visible label of each field is the accessible name of
 * its input, and the identifier fields keep their left-to-right direction in
 * Arabic.
 */

import { useState } from 'react'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import enAccount from '../../../../../messages/en/account.json'
import arAccount from '../../../../../messages/ar/account.json'
import enUi from '../../../../../messages/en/ui.json'
import arUi from '../../../../../messages/ar/ui.json'
import { ProfileTab } from '../_components/ProfileTab'
import SettingsPage from '../page'

const mockToastSuccess = jest.fn()
const mockToastError = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn(), refresh: jest.fn() }),
}))

jest.mock('@/components/providers/ThemeProvider', () => ({
  useTheme: () => ({ theme: 'light', setTheme: jest.fn() }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

// The hooks barrel pulls the session hook in; it is not what the settings need.
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/lib/auth/roles', () => ({
  hasPermission: () => true,
  ROLE_PERMISSIONS: {},
}))

const PROFILE = {
  fullName: 'Test Owner',
  email: 'owner@example.test',
  phone: '+96550000000',
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
  } as unknown as Response
}

function ProfileHarness({ initial = PROFILE }: { initial?: typeof PROFILE }) {
  const [profile, setProfile] = useState(initial)
  return <ProfileTab profile={profile} onProfileChange={setProfile} />
}

describe('the account profile field layout', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    mockToastSuccess.mockReset()
    mockToastError.mockReset()
    global.fetch = jest.fn(async () => jsonResponse({})) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('connects the English labels to the name, email and phone inputs', () => {
    renderWithIntl(<ProfileHarness />, { locale: 'en' })

    const fullName = screen.getByLabelText(enAccount.common.fullName)
    expect(fullName).toHaveValue(PROFILE.fullName)
    expect(fullName).toBeEnabled()
    expect(fullName).toHaveAttribute('type', 'text')

    const email = screen.getByLabelText(enAccount.common.emailAddress)
    expect(email).toHaveValue(PROFILE.email)
    expect(email).toBeDisabled()
    expect(email).toHaveAttribute('type', 'email')

    const phone = screen.getByLabelText(enAccount.common.phoneNumber)
    expect(phone).toHaveValue(PROFILE.phone)
    expect(phone).toHaveAttribute('type', 'tel')

    expect(screen.getByText(enAccount.common.emailCannotBeChanged)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: enAccount.common.profileInformation })).toBeInTheDocument()
  })

  it('edits the name and phone through their connected labels', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<ProfileHarness />, { locale: 'en' })

    const fullName = screen.getByLabelText(enAccount.common.fullName)
    await user.clear(fullName)
    await user.type(fullName, 'New Test Owner')
    expect(fullName).toHaveValue('New Test Owner')

    const phone = screen.getByLabelText(enAccount.common.phoneNumber)
    await user.clear(phone)
    await user.type(phone, '+96551111111')
    expect(phone).toHaveValue('+96551111111')
  })

  it('saves the edited name and phone and shows the saved state', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({}))
    global.fetch = fetchMock as unknown as typeof fetch
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<ProfileHarness />, { locale: 'en' })

    await user.clear(screen.getByLabelText(enAccount.common.fullName))
    await user.type(screen.getByLabelText(enAccount.common.fullName), 'New Test Owner')
    await user.clear(screen.getByLabelText(enAccount.common.phoneNumber))
    await user.type(screen.getByLabelText(enAccount.common.phoneNumber), '+96551111111')

    await user.click(screen.getByRole('button', { name: enUi.grid.saveChanges }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/account')
    expect(init?.method).toBe('PUT')
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({
      fullName: 'New Test Owner',
      phone: '+96551111111',
    })

    expect(await screen.findByRole('button', { name: enAccount.common.saved })).toBeInTheDocument()
    expect(mockToastSuccess).toHaveBeenCalledWith(enAccount.settings.profile.updated)
  })

  it('does not send an empty phone when saving', async () => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => jsonResponse({}))
    global.fetch = fetchMock as unknown as typeof fetch
    const user = userEvent.setup({ delay: null })
    renderWithIntl(<ProfileHarness initial={{ ...PROFILE, phone: '' }} />, { locale: 'en' })

    await user.click(screen.getByRole('button', { name: enUi.grid.saveChanges }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [, init] = fetchMock.mock.calls[0]
    expect(JSON.parse(String(init?.body))).toEqual({ fullName: PROFILE.fullName })
  })

  it('connects the Arabic labels and keeps the email and phone left-to-right', () => {
    renderWithIntl(<ProfileHarness />, { locale: 'ar' })

    const fullName = screen.getByLabelText(arAccount.common.fullName)
    expect(fullName).toHaveValue(PROFILE.fullName)

    const email = screen.getByLabelText(arAccount.common.emailAddress)
    expect(email).toHaveValue(PROFILE.email)
    expect(email).toBeDisabled()
    expect(email).toHaveAttribute('dir', 'ltr')

    const phone = screen.getByLabelText(arAccount.common.phoneNumber)
    expect(phone).toHaveValue(PROFILE.phone)
    expect(phone).toHaveAttribute('dir', 'ltr')

    expect(screen.getByText(arAccount.common.emailCannotBeChanged)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: arUi.grid.saveChanges })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: arAccount.common.profileInformation })).toBeInTheDocument()
  })

  it('keeps the five Arabic tabs and the accessible profile fields in the page', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/account/preferences')) {
        return jsonResponse({ language: 'ar', timezone: 'Asia/Kuwait', dateFormat: 'DD/MM/YYYY', currency: 'KWD' })
      }
      if (url.startsWith('/api/account')) {
        return jsonResponse(PROFILE)
      }
      return jsonResponse({})
    }) as unknown as typeof fetch

    renderWithIntl(<SettingsPage />, { locale: 'ar' })

    expect(await screen.findByRole('tab', { name: arAccount.settings.tabs.profile })).toBeInTheDocument()
    expect(screen.getByRole('tablist', { name: arAccount.settings.tabsLabel })).toBeInTheDocument()
    expect(screen.getAllByRole('tab')).toHaveLength(5)
    for (const key of ['profile', 'security', 'sessions', 'notifications', 'preferences'] as const) {
      expect(screen.getByRole('tab', { name: arAccount.settings.tabs[key] })).toBeInTheDocument()
    }

    const fullName = await screen.findByLabelText(arAccount.common.fullName)
    expect(fullName).toHaveValue(PROFILE.fullName)
    const email = screen.getByLabelText(arAccount.common.emailAddress)
    expect(email).toBeDisabled()
    expect(email).toHaveAttribute('dir', 'ltr')
    const phone = screen.getByLabelText(arAccount.common.phoneNumber)
    expect(phone).toHaveAttribute('dir', 'ltr')
  })
})
