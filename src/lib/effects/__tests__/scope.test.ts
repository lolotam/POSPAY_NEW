/** @jest-environment node */

jest.mock('@/lib/utils/activity-log', () => ({
  logActivity: jest.fn(async () => {}),
}))

import { logActivity } from '@/lib/utils/activity-log'
import { flushEffects, withDeferredEffects } from '@/lib/effects/scope'
import { broadcastChange, logAndBroadcast } from '@/lib/websocket/broadcast'

const mockLogActivity = logActivity as jest.Mock

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
}

describe('deferred effects scope', () => {
  const originalFetch = globalThis.fetch
  let fetchMock: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    globalThis.__broadcastProcessor = undefined
    fetchMock = jest.fn(async () => ({ ok: true }))
    globalThis.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    globalThis.__broadcastProcessor = undefined
    globalThis.fetch = originalFetch
  })

  it('queues broadcastChange and logAndBroadcast inside withDeferredEffects without firing transport until flushed', async () => {
    const { value, effects } = await withDeferredEffects(async () => {
      broadcastChange('tenant-1', 'sale', 'created', 'sale-1')
      logAndBroadcast('tenant-1', 'item', 'updated', 'item-1', { userId: 'user-1' })
      return 'done'
    })

    expect(value).toBe('done')
    expect(effects).toHaveLength(2)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockLogActivity).not.toHaveBeenCalled()

    flushEffects(effects)
    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(mockLogActivity).toHaveBeenCalledTimes(1)
    expect(mockLogActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        userId: 'user-1',
        action: 'update',
        entityType: 'item',
        entityId: 'item-1',
      }),
    )

    // Flushing again does not re-run already-flushed effects.
    flushEffects(effects)
    await flushMicrotasks()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(mockLogActivity).toHaveBeenCalledTimes(1)
  })

  it('discards queued effects when the scoped callback throws', async () => {
    let capturedScopeError: unknown
    try {
      await withDeferredEffects(async () => {
        broadcastChange('tenant-1', 'sale', 'created', 'sale-2')
        logAndBroadcast('tenant-1', 'warehouse-stock', 'updated', 'wh-1')
        throw new Error('rollback')
      })
    } catch (err) {
      capturedScopeError = err
    }

    expect(capturedScopeError).toBeInstanceOf(Error)
    await flushMicrotasks()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockLogActivity).not.toHaveBeenCalled()
  })

  it('fires broadcastChange and logAndBroadcast immediately outside an active scope', async () => {
    broadcastChange('tenant-1', 'sale', 'created', 'sale-3')
    logAndBroadcast('tenant-1', 'item', 'updated', 'item-3', { userId: 'user-3' })
    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(mockLogActivity).toHaveBeenCalledTimes(1)
  })

  it('flushEffects runs each effect once and continues after one throws', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const ran: string[] = []
    const effects = [
      () => {
        ran.push('first')
      },
      () => {
        ran.push('boom')
        throw new Error('effect failed')
      },
      () => {
        ran.push('third')
      },
    ]

    try {
      flushEffects(effects)
      expect(ran).toEqual(['first', 'boom', 'third'])
      expect(effects).toHaveLength(0)

      flushEffects(effects)
      expect(ran).toEqual(['first', 'boom', 'third'])
    } finally {
      errorSpy.mockRestore()
    }
  })
})
