/**
 * POSPAY #6b, round 3 (item A): the notice that closes the live connections of
 * the people whose sessions ended runs AFTER the commit of the write that
 * raised the version of the sessions.
 *
 * A notice that cannot be delivered must never turn a committed write into a
 * failed request: the caller would be told that the password did not change,
 * although the password did change. The sweep of the realtime server closes
 * the connections the notice did not reach.
 */

const mockNotify = jest.fn()

jest.mock('@/lib/websocket/broadcast', () => ({
  notifyUserScopeChanged: (...args: unknown[]) => mockNotify(...args),
}))

/** The people whose sessions the write ended. */
const ENDED = [
  { tenantId: 'tenant-1', userId: 'user-1' },
  { tenantId: 'tenant-2', userId: 'user-1' },
]

/**
 * A transaction that answers the two statements of setAccountPassword: the
 * update of the account (one row) and the update of the linked rows (the
 * people whose sessions ended).
 */
const mockTx = {
  update: jest.fn(() => ({
    set: () => ({
      where: () => ({
        returning: async () =>
          mockTx.update.mock.calls.length === 1 ? [{ id: 'account-1' }] : ENDED,
      }),
    }),
  })),
}

jest.mock('@/lib/db', () => ({
  withoutTenant: async (cb: (tx: unknown) => Promise<unknown>) => cb(mockTx),
}))

import { setAccountPassword } from '@/lib/auth/sync-account-password'

describe('the notice of the ended sessions runs after the commit and never fails the write', () => {
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('a notice that cannot be delivered does not fail the committed password change', async () => {
    mockNotify.mockImplementation(() => {
      throw new Error('the notice channel is down')
    })

    await expect(
      setAccountPassword('account-1', 'new-hash', new Date()),
    ).resolves.toBe(true)

    // It was tried for every person whose sessions ended, and it was logged.
    expect(mockNotify).toHaveBeenCalledTimes(ENDED.length)
    expect(errorSpy).toHaveBeenCalled()
  })

  it('the notice reaches every person whose sessions ended', async () => {
    mockNotify.mockImplementation(() => {})

    await expect(
      setAccountPassword('account-1', 'new-hash', new Date()),
    ).resolves.toBe(true)

    expect(mockNotify.mock.calls).toEqual([
      ['tenant-1', 'user-1', 'disconnect'],
      ['tenant-2', 'user-1', 'disconnect'],
    ])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('a notice that cannot be delivered does not fail the Google link that dropped the password', async () => {
    mockNotify.mockImplementation(() => {
      throw new Error('the notice channel is down')
    })

    const { linkGoogleAndClearPassword } = await import('@/lib/auth/sync-account-password')
    await expect(
      linkGoogleAndClearPassword('account-1', 'google-1', new Date()),
    ).resolves.toBeUndefined()

    expect(mockNotify).toHaveBeenCalledTimes(ENDED.length)
  })
})
