/** @jest-environment node */
// PB10 regression tests: WebSocket verifyToken audience enforcement (via wsManager.addSSEClient)
import jwt from 'jsonwebtoken'

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import { wsManager } from '@/lib/websocket/server'
import {
  COMPANY_TRANSFER_AUDIENCE,
  WS_AUDIENCE,
} from '@/lib/auth/token-audience'

const TEST_SECRET = 'test-only-ws-verify-token-secret'

describe('wsManager token verification audience (PB10)', () => {
  const originalSecret = process.env.NEXTAUTH_SECRET

  beforeAll(() => {
    process.env.NEXTAUTH_SECRET = TEST_SECRET
  })

  afterAll(() => {
    if (originalSecret === undefined) {
      delete process.env.NEXTAUTH_SECRET
    } else {
      process.env.NEXTAUTH_SECRET = originalSecret
    }
  })

  it('accepts a token signed with WS_AUDIENCE', async () => {
    const token = jwt.sign(
      {
        id: 'user-ws-1',
        uid: 'user-ws-1',
        name: 'WS User',
        tenantId: 'tenant-1',
        tenantSlug: 'tenant-slug',
        role: 'owner',
        mode: 'tenant',
      },
      TEST_SECRET,
      { expiresIn: '1h', audience: WS_AUDIENCE }
    )

    const clientId = await wsManager.addSSEClient(token, () => true)
    expect(clientId).toEqual(expect.stringMatching(/^sse-/))
    if (clientId) {
      wsManager.removeSSEClient(clientId)
    }
  })

  test.each([
    { scenario: 'transfer audience token carrying id', audience: COMPANY_TRANSFER_AUDIENCE },
    { scenario: 'token with no audience carrying id', audience: undefined },
  ])('rejects $scenario', async ({ audience }) => {
    const token = jwt.sign(
      {
        id: 'user-ws-2',
        name: 'Non-WS User',
        tenantId: 'tenant-1',
        tenantSlug: 'tenant-slug',
        role: 'owner',
        mode: 'tenant',
      },
      TEST_SECRET,
      audience ? { expiresIn: '1h', audience } : { expiresIn: '1h' }
    )

    const clientId = await wsManager.addSSEClient(token, () => true)
    expect(clientId).toBeNull()
  })
})
