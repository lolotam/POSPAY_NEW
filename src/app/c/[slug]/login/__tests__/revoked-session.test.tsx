/**
 * POSPAY #6b, round 1 (S-08): a company session that was revoked must not be
 * replaced by a new company session without the user.
 *
 * The login page of a company opens a company session from the account session
 * of the browser, so that a person who signed in to the account portal does not
 * have to type a password again. After a revoke the page is reached with
 * `?reason=revoked`, and it must not do that: the person signs in again.
 */

import * as React from 'react'
import { Suspense } from 'react'
import { fireEvent, render, waitFor } from '@testing-library/react'

const mockSignIn = jest.fn()
const mockPush = jest.fn()
let mockSearchParams = new URLSearchParams()

jest.mock('next-intl', () => {
  const path = jest.requireActual<typeof import('node:path')>('node:path')
  const messages = jest.requireActual(path.join(process.cwd(), 'messages', 'en', 'auth.json'))

  return {
    useTranslations: (_namespace: string) => (key: string) => {
      const value = key
        .split('.')
        .reduce<unknown>(
          (acc, part) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined),
          messages,
        )
      return typeof value === 'string' ? value : key
    },
    useLocale: () => 'en',
  }
})

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => '/c/acme/login',
}))

jest.mock('next-auth/react', () => ({
  signIn: (...args: unknown[]) => mockSignIn(...args),
}))

jest.mock('@/lib/auth/events', () => ({
  broadcastAuthEvent: jest.fn(),
}))

jest.mock('next/image', () => ({
  __esModule: true,
  default: () => null,
}))

jest.mock('@/components/ui/logo', () => ({
  Logo: () => <div data-testid="logo" />,
}))

jest.mock('@/components/i18n/LanguageSwitch', () => ({
  LanguageSwitch: () => <div data-testid="language-switch" />,
}))

jest.mock('@/components/ui/install-prompt-popup', () => ({
  InstallPromptPopup: () => null,
}))

import CompanyLoginPage from '@/app/c/[slug]/login/page'

/** An answer of the server, with the body it carries. */
function answer(status: number, body?: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body ?? {},
  } as unknown as Response
}

let fetchMock: jest.Mock

function installFetch(routes: Record<string, () => Response>): void {
  fetchMock = jest.fn(async (input: unknown) => {
    const url = String(input)
    for (const [path, next] of Object.entries(routes)) {
      if (url.includes(path)) return next()
    }
    return answer(200, {})
  })
  global.fetch = fetchMock as unknown as typeof fetch
}

function callsTo(path: string): unknown[][] {
  return fetchMock.mock.calls.filter((call) => String(call[0]).includes(path))
}

/** The params of the page, already resolved: `use()` reads them without suspending. */
function resolvedParams(slug: string): Promise<{ slug: string }> {
  const value = { slug }
  return {
    status: 'fulfilled',
    value,
    then: (onFulfilled: (resolved: typeof value) => unknown) => Promise.resolve(onFulfilled(value)),
  } as unknown as Promise<{ slug: string }>
}

describe('The login page of a company after a revoked session', () => {
  beforeEach(() => {
    mockSignIn.mockReset()
    mockPush.mockReset()
    mockSearchParams = new URLSearchParams()
  })

  it('does not open a company session by itself when the session was revoked (S-08)', async () => {
    mockSearchParams = new URLSearchParams('reason=revoked')
    installFetch({
      '/api/c/acme/public-info': () => answer(200, { name: 'Acme', businessType: 'retail' }),
      '/api/auth/session': () => answer(200, {}),
      '/api/account-auth/session': () =>
        answer(200, { user: { id: 'acc-1', name: 'Owner', email: 'owner@acme.test' } }),
      '/api/account-auth/transfer': () => answer(200, { transferToken: 'tok' }),
    })
    // A transfer that would be attempted answers with an error, so the page stays
    // on the login screen instead of navigating.
    mockSignIn.mockResolvedValue({ error: 'transfer_failed' })

    const { container } = render(
      <Suspense fallback={<p>loading</p>}>
        <CompanyLoginPage params={resolvedParams('acme')} />
      </Suspense>,
    )

    // The page is done deciding when the form of the sign-in is on the screen, or
    // when it asked the account portal for a transfer.
    await waitFor(() => {
      expect(
        container.querySelector('#email') !== null ||
          callsTo('/api/account-auth/transfer').length > 0,
      ).toBe(true)
    })

    // The person signs in again: nothing is opened for them.
    expect(callsTo('/api/account-auth/session')).toHaveLength(0)
    expect(callsTo('/api/account-auth/transfer')).toHaveLength(0)
    expect(mockSignIn).not.toHaveBeenCalled()
    expect(container.querySelector('#email')).toBeTruthy()
  })

  it('signs in with the form when the session was revoked (S-08)', async () => {
    mockSearchParams = new URLSearchParams('reason=revoked')
    installFetch({
      '/api/c/acme/public-info': () => answer(200, { name: 'Acme', businessType: 'retail' }),
      '/api/auth/session': () => answer(200, {}),
    })
    mockSignIn.mockResolvedValue({ error: 'CredentialsSignin' })

    const { container } = render(
      <Suspense fallback={<p>loading</p>}>
        <CompanyLoginPage params={resolvedParams('acme')} />
      </Suspense>,
    )

    await waitFor(() => {
      expect(container.querySelector('#email')).toBeTruthy()
    })

    fireEvent.change(container.querySelector('#email')!, { target: { value: 'owner@acme.test' } })
    fireEvent.change(container.querySelector('#password')!, { target: { value: 'OldPass123!' } })
    fireEvent.submit(container.querySelector('form')!)

    await waitFor(() => {
      expect(mockSignIn).toHaveBeenCalledWith('credentials', {
        email: 'owner@acme.test',
        password: 'OldPass123!',
        tenantSlug: 'acme',
        redirect: false,
      })
    })
  })

  it('does not open a company session by itself when the server ended the session, whatever the address says (S-08)', async () => {
    // No `reason` in the address: the session endpoint answers the shape of a
    // session the server ended (the id of the person is empty).
    installFetch({
      '/api/c/acme/public-info': () => answer(200, { name: 'Acme', businessType: 'retail' }),
      '/api/auth/session': () => answer(200, { user: { id: '', tenantSlug: '', role: '' } }),
      '/api/account-auth/session': () =>
        answer(200, { user: { id: 'acc-1', name: 'Owner', email: 'owner@acme.test' } }),
      '/api/account-auth/transfer': () => answer(200, { transferToken: 'tok' }),
    })
    mockSignIn.mockResolvedValue({ error: 'transfer_failed' })

    const { container } = render(
      <Suspense fallback={<p>loading</p>}>
        <CompanyLoginPage params={resolvedParams('acme')} />
      </Suspense>,
    )

    await waitFor(() => {
      expect(container.querySelector('#email')).toBeTruthy()
    })

    expect(callsTo('/api/account-auth/session')).toHaveLength(0)
    expect(callsTo('/api/account-auth/transfer')).toHaveLength(0)
    expect(mockSignIn).not.toHaveBeenCalled()
  })

  it('opens a company session from the account session when no reason is given (S-08)', async () => {
    installFetch({
      '/api/c/acme/public-info': () => answer(200, { name: 'Acme', businessType: 'retail' }),
      '/api/auth/session': () => answer(200, {}),
      '/api/account-auth/session': () =>
        answer(200, { user: { id: 'acc-1', name: 'Owner', email: 'owner@acme.test' } }),
      '/api/account-auth/transfer': () => answer(200, { transferToken: 'tok' }),
    })
    // The transfer answers with an error, so the page stays on the login screen
    // (no navigation) and falls back to the "Continue as" button.
    mockSignIn.mockResolvedValue({ error: 'transfer_failed' })

    render(
      <Suspense fallback={<p>loading</p>}>
        <CompanyLoginPage params={resolvedParams('acme')} />
      </Suspense>,
    )

    await waitFor(() => {
      expect(callsTo('/api/account-auth/transfer')).toHaveLength(1)
    })
    expect(mockSignIn).toHaveBeenCalledWith('transfer', { transferToken: 'tok', redirect: false })
  })
})
