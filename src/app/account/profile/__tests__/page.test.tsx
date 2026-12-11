/**
 * @jest-environment jsdom
 *
 * The profile of the account: the title, the section titles and the field
 * labels are read from the auth namespace, in the language of the screen.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import enMessages from '../../../../../messages/en/account.json'
import enUiMessages from '../../../../../messages/en/ui.json'
import arMessages from '../../../../../messages/ar/account.json'
import arUiMessages from '../../../../../messages/ar/ui.json'
import ProfilePage from '../page'

// The hooks barrel pulls the session hook in; it is not what this page needs.
jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/lib/auth/roles', () => ({
  hasPermission: () => true,
  ROLE_PERMISSIONS: {},
}))

/** The profile the account API returns. */
const PROFILE = {
  id: 'acc-1',
  email: 'waleed@example.com',
  fullName: 'Waleed Mohamed',
  phone: '+96550000001',
  avatarUrl: null,
  emailVerified: true,
  createdAt: '2026-01-15T08:00:00.000Z',
}

describe('the account profile page', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => PROFILE,
    })) as jest.Mock
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the title and the sections in English', async () => {
    renderWithIntl(<ProfilePage />, { locale: 'en' })

    // The avatar section only appears once the profile has loaded.
    expect(
      await screen.findByRole('heading', { name: enMessages.profile.picture.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.profile.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.common.profileInformation }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.profile.password.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: enMessages.profile.account.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(enMessages.profile.subtitle),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.profile.picture.subtitle)).toBeInTheDocument()
    expect(screen.getByText(enMessages.profile.information.subtitle)).toBeInTheDocument()
    expect(screen.getByText(enMessages.profile.password.subtitle)).toBeInTheDocument()
  })

  it('names the title and the sections in Arabic', async () => {
    renderWithIntl(<ProfilePage />, { locale: 'ar' })

    expect(
      await screen.findByRole('heading', { name: arMessages.profile.picture.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: arMessages.profile.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: arMessages.common.profileInformation }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: arMessages.profile.password.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: arMessages.profile.account.title }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(arMessages.profile.subtitle),
    ).toBeInTheDocument()
    expect(screen.getByText(arMessages.profile.picture.subtitle)).toBeInTheDocument()
    expect(screen.getByText(arMessages.profile.information.subtitle)).toBeInTheDocument()
    expect(screen.getByText(arMessages.profile.password.subtitle)).toBeInTheDocument()
  })

  it('names the fields and the actions in English', async () => {
    renderWithIntl(<ProfilePage />, { locale: 'en' })

    expect(
      await screen.findByLabelText(enMessages.common.emailAddress),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(enMessages.common.fullName)).toBeInTheDocument()
    expect(screen.getByLabelText(enMessages.common.phoneNumber)).toBeInTheDocument()
    expect(screen.getByLabelText(enMessages.common.currentPassword)).toBeInTheDocument()
    expect(screen.getByLabelText(enMessages.common.newPassword)).toBeInTheDocument()
    expect(screen.getByLabelText(enMessages.common.confirmNewPassword)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enUiMessages.grid.saveChanges }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: enMessages.common.updatePassword }),
    ).toBeInTheDocument()
    expect(screen.getByText(enMessages.common.emailCannotBeChanged)).toBeInTheDocument()
  })

  it('names the fields and the actions in Arabic', async () => {
    renderWithIntl(<ProfilePage />, { locale: 'ar' })

    expect(
      await screen.findByLabelText(arMessages.common.emailAddress),
    ).toBeInTheDocument()
    expect(screen.getByLabelText(arMessages.common.fullName)).toBeInTheDocument()
    expect(screen.getByLabelText(arMessages.common.phoneNumber)).toBeInTheDocument()
    expect(screen.getByLabelText(arMessages.common.currentPassword)).toBeInTheDocument()
    expect(screen.getByLabelText(arMessages.common.newPassword)).toBeInTheDocument()
    expect(screen.getByLabelText(arMessages.common.confirmNewPassword)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: arUiMessages.grid.saveChanges }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: arMessages.common.updatePassword }),
    ).toBeInTheDocument()
    expect(screen.getByText(arMessages.common.emailCannotBeChanged)).toBeInTheDocument()
  })
})
