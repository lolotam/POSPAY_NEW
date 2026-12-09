/** @jest-environment node */

/**
 * The saved language of the account signed in to the area being shown
 * (src/i18n/account-language.ts). A company page reads only the company
 * session, every other page only the account session, and a session without a
 * linked account has no language to offer.
 */
import { headers } from 'next/headers'
import { auth } from '@/lib/auth'
import { accountAuth } from '@/lib/auth/account-auth'
import { getSignedInAccountLanguage } from '../account-language'

jest.mock('next/headers', () => ({ headers: jest.fn() }))
jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: jest.fn() }))

/** The rows the account query returns. */
let accountRows: Array<{ language: string | null }> = []
/** Set when the account query must fail. */
let accountQueryFails = false

jest.mock('@/lib/db', () => ({
  db: {
    select: jest.fn(() => ({
      from: jest.fn(() => ({
        where: jest.fn(() => ({
          limit: jest.fn(async () => {
            if (accountQueryFails) throw new Error('database is down')
            return accountRows
          }),
        })),
      })),
    })),
  },
}))

const headerStore = headers as unknown as jest.Mock
const companyAuth = auth as unknown as jest.Mock
const accountSession = accountAuth as unknown as jest.Mock

/** The request runs on this path; a company page starts with '/c/'. */
function withPathname(pathname: string) {
  headerStore.mockImplementation(async () => ({ get: () => pathname }))
}

/** A session that may or may not belong to a linked account. */
function withSessions(company: unknown, account: unknown) {
  companyAuth.mockResolvedValue(company)
  accountSession.mockResolvedValue(account)
}

const linkedCompany = { user: { accountId: 'acc-1' } }
const linkedAccount = { user: { accountId: 'acc-1' } }

describe('the saved language of the signed-in account', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    accountRows = []
    accountQueryFails = false
    withPathname('/account')
    withSessions(null, null)
  })

  it('reads the account session on an account page', async () => {
    withSessions(null, linkedAccount)
    accountRows = [{ language: 'en' }]

    await expect(getSignedInAccountLanguage()).resolves.toBe('en')
    expect(accountSession).toHaveBeenCalledTimes(1)
    expect(companyAuth).not.toHaveBeenCalled()
  })

  it('reads the company session on a company page', async () => {
    withPathname('/c/acme/pos')
    withSessions(linkedCompany, linkedAccount)
    accountRows = [{ language: 'ar' }]

    await expect(getSignedInAccountLanguage()).resolves.toBe('ar')
    expect(companyAuth).toHaveBeenCalledTimes(1)
    expect(accountSession).not.toHaveBeenCalled()
  })

  it('has no language when nobody is signed in', async () => {
    await expect(getSignedInAccountLanguage()).resolves.toBeNull()
  })

  it('does not leak the account session language into a signed-out company page', async () => {
    withPathname('/c/acme/login')
    withSessions(null, linkedAccount)
    accountRows = [{ language: 'en' }]

    await expect(getSignedInAccountLanguage()).resolves.toBeNull()
    expect(companyAuth).toHaveBeenCalledTimes(1)
    expect(accountSession).not.toHaveBeenCalled()
  })

  it('has no language when the company user is not linked to an account', async () => {
    withPathname('/c/acme/pos')
    withSessions({ user: { accountId: null } }, linkedAccount)

    await expect(getSignedInAccountLanguage()).resolves.toBeNull()
  })

  it('has no language when the account row is missing', async () => {
    withSessions(null, linkedAccount)
    accountRows = []

    await expect(getSignedInAccountLanguage()).resolves.toBeNull()
  })

  it('has no language when the lookup fails', async () => {
    withSessions(null, linkedAccount)
    accountQueryFails = true

    await expect(getSignedInAccountLanguage()).resolves.toBeNull()
  })

  it('passes an unsupported saved language on, for the caller to reject', async () => {
    withSessions(null, linkedAccount)
    accountRows = [{ language: 'fr' }]

    await expect(getSignedInAccountLanguage()).resolves.toBe('fr')
  })
})
