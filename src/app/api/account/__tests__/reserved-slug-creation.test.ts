/** @jest-environment node */

/**
 * The business code of a company.
 *
 * The business code is the name of the company in the bucket: the objects of a
 * company live under `{slug}/`, `private/{slug}/` and `thumbnails/{slug}/`.
 * A business code that is the name of a top-level folder of the bucket
 * (`private`, `thumbnails`, `logos`, `items`, `avatars`) makes the
 * deletion of the company read the folder of every company, so every path
 * that writes a business code refuses it.
 */

import { NextRequest } from 'next/server'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: jest.fn(async () => ({ user: { id: ACCOUNT_ID, accountId: ACCOUNT_ID } })),
}))

// The database is never reached: a reserved business code is refused before
// the first row is read. A transaction that is asked for anything throws, so
// a test that reads the database fails loudly.
jest.mock('@/lib/db', () => {
  const state = {
    account: {
      id: ACCOUNT_ID,
      email: 'owner@example.com',
      isSuperAdmin: false,
      trialUsedAt: null,
    },
  }
  const unreadable = new Proxy(
    {},
    {
      get() {
        throw new Error('the database was read before the business code was refused')
      },
    },
  )
  return {
    __state: state,
    db: {
      query: { accounts: { findFirst: jest.fn(async () => state.account) } },
      select: jest.fn(() => ({
        from: jest.fn(() => ({ where: jest.fn(() => ({ limit: jest.fn(async () => []) })) })),
      })),
      insert: jest.fn(() => ({ values: jest.fn(async () => [{ id: 'pending-id' }]) })),
      transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(unreadable)),
    },
  }
})

jest.mock('@/lib/files/storage', () => ({
  collectTenantFileKeys: jest.fn(async () => []),
  deleteTenantFileKeys: jest.fn(async () => 0),
}))

jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
  broadcastChange: jest.fn(),
  logAndBroadcast: jest.fn(),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
  logWarning: jest.fn(),
  logInfo: jest.fn(),
}))

import { POST as createCompany } from '@/app/api/account/companies/route'
import { POST as createPendingCompany } from '@/app/api/account/pending-companies/route'
import { GET as checkSlug } from '@/app/api/account/companies/check-slug/route'
import { activateCompanyFromPending } from '@/lib/billing/activate-company'
import { RESERVED_SLUGS } from '@/lib/utils/reserved-slugs'

/** The top-level folders of the bucket: every one of them is a reserved code. */
const BUCKET_FOLDERS = [
  'private',
  'thumbnails',
  'logos',
  'items',
  'avatars',
  'public',
  'staff-documents',
]

function companyBody(slug: string) {
  return {
    name: 'The Company',
    slug,
    businessType: 'retail',
    country: 'KW',
    dateFormat: 'yyyy-MM-dd',
    timeFormat: 'hh:mm a',
  }
}

function postRequest(url: string, body: unknown) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('the business code of a company', () => {
  it('refuses every reserved business code when a company is created', async () => {
    for (const slug of BUCKET_FOLDERS) {
      const response = await createCompany(
        postRequest('http://localhost/api/account/companies', companyBody(slug)),
      )

      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatch(/reserved/i)
    }
  })

  it('refuses every reserved business code when a pending company is created', async () => {
    for (const slug of BUCKET_FOLDERS) {
      const response = await createPendingCompany(
        postRequest('http://localhost/api/account/pending-companies', companyBody(slug)),
      )

      expect(response.status).toBe(400)
      expect((await response.json()).error).toMatch(/reserved/i)
    }
  })

  it('refuses every reserved business code when the code is checked', async () => {
    for (const slug of BUCKET_FOLDERS) {
      const response = await checkSlug(
        new NextRequest(`http://localhost/api/account/companies/check-slug?slug=${slug}`),
      )

      expect((await response.json()).available).toBe(false)
    }
  })

  it('refuses every reserved business code of the list, not only the folders of the bucket', async () => {
    for (const slug of RESERVED_SLUGS) {
      const response = await checkSlug(
        new NextRequest(`http://localhost/api/account/companies/check-slug?slug=${slug}`),
      )

      expect((await response.json()).available).toBe(false)
    }
  })

  it('refuses a reserved business code when a pending company is activated', async () => {
    await expect(
      activateCompanyFromPending({
        id: '22222222-2222-4222-8222-222222222222',
        accountId: ACCOUNT_ID,
        name: 'The Company',
        slug: 'private',
        email: 'owner@example.com',
        phone: null,
        address: null,
        businessType: 'retail',
        country: 'KW',
        dateFormat: 'yyyy-MM-dd',
        timeFormat: 'hh:mm a',
      }),
    ).rejects.toMatchObject({ code: 'SLUG_RESERVED' })
  })
})
