/**
 * The language of a message is chosen by the recipient, never by the screen
 * of the sender. These tests pin the order of decision D3:
 * the verified saved preference, then the language of the flow, then Arabic.
 */

let mockSelectResults: Array<Array<Record<string, unknown>>> = []
let mockSelectError: Error | null = null

/**
 * The chain of a select that answers with the queued rows. The tenant
 * transaction and the unscoped connection share it, so the rows of a test
 * are read in the order they were queued.
 */
function mockSelectChain() {
  return {
    from: jest.fn(() => ({
      where: jest.fn(() => ({
        limit: jest.fn(async () => {
          if (mockSelectError) throw mockSelectError
          return mockSelectResults.shift() ?? []
        }),
      })),
    })),
  }
}

jest.mock('@/lib/db', () => ({
  db: {
    select: jest.fn(() => mockSelectChain()),
  },
  // The row of a staff member is read inside a tenant transaction, so the
  // read of the test runs on the tenant client.
  withTenant: jest.fn(
    async (_context: unknown, callback: (db: unknown) => Promise<unknown>) =>
      callback({ select: jest.fn(() => mockSelectChain()) }),
  ),
}))

import {
  flowLocaleOf,
  recipientLocaleOf,
  resolveRecipientLocale,
  savedLocaleOfAccountEmail,
  savedLocaleOfLinkedAccount,
  savedLocaleOfRecipient,
} from '@/lib/notifications/recipient-locale'

const session = { user: { id: 'sender-1', tenantId: 'tenant-1' } }

describe('the language of a recipient', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSelectResults = []
    mockSelectError = null
    jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe('the order of the decision', () => {
    test('the saved preference of a verified recipient wins over the language of the flow', () => {
      expect(resolveRecipientLocale({ saved: 'en', flow: 'ar' })).toBe('en')
      expect(resolveRecipientLocale({ saved: 'ar', flow: 'en' })).toBe('ar')
    })

    test('the language of the flow decides when the recipient has no saved preference', () => {
      expect(resolveRecipientLocale({ saved: null, flow: 'en' })).toBe('en')
      expect(resolveRecipientLocale({ flow: 'ar' })).toBe('ar')
    })

    test('Arabic is the last resort', () => {
      expect(resolveRecipientLocale({ saved: null, flow: null })).toBe('ar')
      expect(resolveRecipientLocale({})).toBe('ar')
    })
  })

  describe('the value that names a language', () => {
    test('a supported language is kept', () => {
      expect(recipientLocaleOf('en')).toBe('en')
      expect(recipientLocaleOf('ar')).toBe('ar')
    })

    test('an unsupported language names no language', () => {
      expect(recipientLocaleOf('fr')).toBeNull()
      expect(recipientLocaleOf('')).toBeNull()
      expect(recipientLocaleOf(null)).toBeNull()
      expect(recipientLocaleOf(undefined)).toBeNull()
      expect(recipientLocaleOf(42)).toBeNull()
    })

    test('the language of a flow is only the supported ones', () => {
      expect(flowLocaleOf('en')).toBe('en')
      expect(flowLocaleOf('de')).toBeNull()
    })
  })

  describe('the saved preference of an account', () => {
    test('the preference of the account that owns the address is the language of the message', async () => {
      mockSelectResults = [[{ language: 'en' }]]

      await expect(savedLocaleOfAccountEmail('Owner@Example.com')).resolves.toBe('en')
    })

    test('an account with no supported preference names no language', async () => {
      mockSelectResults = [[{ language: 'fr' }]]

      await expect(savedLocaleOfAccountEmail('owner@example.com')).resolves.toBeNull()
    })

    test('an address that owns no account names no language', async () => {
      mockSelectResults = [[]]

      await expect(savedLocaleOfAccountEmail('nobody@example.com')).resolves.toBeNull()
    })

    test('an empty address names no language and asks the database nothing', async () => {
      const { db } = jest.requireMock('@/lib/db') as { db: { select: jest.Mock } }

      await expect(savedLocaleOfAccountEmail('   ')).resolves.toBeNull()
      expect(db.select).not.toHaveBeenCalled()
    })

    test('a database that cannot answer leaves the message in Arabic instead of failing the send', async () => {
      mockSelectError = new Error('the database is gone')

      await expect(savedLocaleOfAccountEmail('owner@example.com')).resolves.toBeNull()
    })
  })

  describe('the saved preference of a linked account', () => {
    test('the preference is used when the account really owns the destination', async () => {
      mockSelectResults = [[{ email: 'linked@example.com', language: 'en' }]]

      await expect(savedLocaleOfLinkedAccount('acc-1', 'Linked@Example.com')).resolves.toBe('en')
    })

    test('a link that names another address gives no language', async () => {
      mockSelectResults = [[{ email: 'other@example.com', language: 'en' }]]

      await expect(savedLocaleOfLinkedAccount('acc-1', 'linked@example.com')).resolves.toBeNull()
    })

    test('a link to no account gives no language', async () => {
      mockSelectResults = [[]]

      await expect(savedLocaleOfLinkedAccount('acc-1', 'linked@example.com')).resolves.toBeNull()
    })

    test('a staff member without an account gives no language', async () => {
      await expect(savedLocaleOfLinkedAccount(null, 'linked@example.com')).resolves.toBeNull()
    })
  })

  describe('the saved preference of a recipient of the company', () => {
    test('a staff member of the company whose row carries the destination keeps the language of its account', async () => {
      mockSelectResults = [
        [{ email: 'staff@example.com', accountId: 'acc-1' }],
        [{ email: 'staff@example.com', language: 'en' }],
      ]

      await expect(
        savedLocaleOfRecipient({
          session,
          type: 'staff',
          id: 'user-1',
          contact: 'Staff@Example.com',
        }),
      ).resolves.toBe('en')
    })

    test('a staff member whose row carries another destination gives no language', async () => {
      mockSelectResults = [[{ email: 'other@example.com', accountId: 'acc-1' }]]

      await expect(
        savedLocaleOfRecipient({
          session,
          type: 'staff',
          id: 'user-1',
          contact: 'staff@example.com',
        }),
      ).resolves.toBeNull()
    })

    test('a customer has no account of their own, so no saved language', async () => {
      await expect(
        savedLocaleOfRecipient({
          session,
          type: 'customer',
          id: 'cus-1',
          contact: 'customer@example.com',
        }),
      ).resolves.toBeNull()
    })

    test('a manual address has no row of the company, so no saved language', async () => {
      await expect(
        savedLocaleOfRecipient({
          session,
          type: 'manual',
          contact: 'someone@example.com',
        }),
      ).resolves.toBeNull()
    })

    test('the row of the staff member is read inside a tenant transaction', async () => {
      const { withTenant } = jest.requireMock('@/lib/db') as { withTenant: jest.Mock }
      mockSelectResults = [[{ email: 'staff@example.com', accountId: 'acc-1' }]]

      await savedLocaleOfRecipient({
        session,
        type: 'staff',
        id: 'user-1',
        contact: 'staff@example.com',
      })

      // The row is a row of the company, so it is read under the policy
      // of the table and not with the unscoped connection.
      expect(withTenant).toHaveBeenCalledWith(
        session,
        expect.any(Function),
      )
    })

    test('a row of another company is not read', async () => {
      await expect(
        savedLocaleOfRecipient({
          session,
          type: 'staff',
          id: 'user-of-another-company',
          contact: 'staff@example.com',
        }),
      ).resolves.toBeNull()
    })
  })
})

test('a manual address and an invalid flow still use Arabic outside a request', async () => {
  const saved = await savedLocaleOfRecipient({ session, type: 'manual', contact: 'staff@example.com' })
  expect(resolveRecipientLocale({ saved, flow: flowLocaleOf('en-US') })).toBe('ar')
})

test('only the verified destination can override its validated self-service language', async () => {
  mockSelectResults = [
    [{ email: 'staff@example.com', accountId: 'acc-1' }],
    [{ email: 'staff@example.com', language: 'en' }],
  ]
  const saved = await savedLocaleOfRecipient({
    session, type: 'staff', id: 'user-1', contact: 'staff@example.com',
  })
  expect(resolveRecipientLocale({ saved, flow: flowLocaleOf('ar') })).toBe('en')
})
