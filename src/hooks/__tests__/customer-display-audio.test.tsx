/**
 * Station 021 Slice 5 Batch 5B (T086) — customer-display audio hook contract
 * (AC-012, AC-065, AC-066, AC-071, AC-112, AC-113, AC-114, AC-115, AC-118).
 *
 * Runs in the default jsdom test environment with fake timers so queue
 * spacing, stale-drop rules, error classification and independent browser
 * instances are exercised without real audio hardware.
 */
import { act, cleanup, renderHook } from '@testing-library/react'
import type { CustomerDisplayPhase } from '@/hooks/useCustomerDisplaySnapshot'
import {
  CHIME_SPACING_MS,
  MAX_AUDIO_QUEUE,
  useCustomerDisplayAudio,
  type UseCustomerDisplayAudioOptions,
} from '@/hooks/useCustomerDisplayAudio'

const CURSOR = `cursor_audio_${'a'.repeat(40)}`

type BoardPhase = Extract<CustomerDisplayPhase, { kind: 'board' }>

function boardPhase(overrides: Partial<BoardPhase> = {}): BoardPhase {
  return {
    kind: 'board',
    preparing: [],
    ready: [],
    announcements: [],
    cursor: CURSOR,
    warning: false,
    confirmedAt: 0,
    snapshotVersion: 1,
    authorizationGeneration: 0,
    ...overrides,
  }
}

function pairingPhase(authorizationGeneration = 0, revoked = false): CustomerDisplayPhase {
  return { kind: 'pairing', revoked, authorizationGeneration }
}

function notAllowedError(): Error {
  const error = new Error('Audio playback blocked')
  error.name = 'NotAllowedError'
  return error
}

async function flushPromises(turns = 12): Promise<void> {
  await act(async () => {
    for (let index = 0; index < turns; index += 1) {
      await Promise.resolve()
    }
  })
}

function renderAudio(
  initialPhase: CustomerDisplayPhase,
  playChime: jest.Mock,
  extraOptions: Omit<UseCustomerDisplayAudioOptions, 'playChime'> = {},
) {
  return renderHook(
    ({ phase }: { phase: CustomerDisplayPhase }) =>
      useCustomerDisplayAudio(phase, { playChime, ...extraOptions }),
    { initialProps: { phase: initialPhase } },
  )
}

describe('useCustomerDisplayAudio', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    cleanup()
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('stays silent while idle and never replays announcements consumed before enablement (AC-114)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    expect(result.current.status).toBe('idle')
    expect(result.current.pendingCount).toBe(0)
    expect(playChime).not.toHaveBeenCalled()

    rerender({
      phase: boardPhase({
        snapshotVersion: 2,
        ready: ['RO-000042'],
        announcements: ['RO-000042'],
      }),
    })

    expect(result.current.status).toBe('idle')
    expect(result.current.pendingCount).toBe(0)
    expect(playChime).not.toHaveBeenCalled()

    let enabled = false
    await act(async () => {
      enabled = await result.current.enableAudio()
    })

    expect(enabled).toBe(true)
    expect(result.current.status).toBe('enabled')
    expect(playChime).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 4)
    })
    await flushPromises()

    expect(playChime).toHaveBeenCalledTimes(1)
    expect(result.current.pendingCount).toBe(0)
  })

  describe.each(['enableAudio', 'testAudio'] as const)('%s', (method) => {
    it('plays one test chime and becomes enabled only after playback succeeds', async () => {
      const playChime = jest.fn().mockResolvedValue(undefined)
      const { result } = renderAudio(boardPhase(), playChime)

      expect(result.current.status).toBe('idle')
      let succeeded = false
      await act(async () => {
        succeeded = await result.current[method]()
      })

      expect(succeeded).toBe(true)
      expect(result.current.status).toBe('enabled')
      expect(result.current.pendingCount).toBe(0)
      expect(playChime).toHaveBeenCalledTimes(1)
    })

    it('transitions to blocked and never enabled on NotAllowedError', async () => {
      const playChime = jest.fn().mockRejectedValueOnce(notAllowedError())
      const { result } = renderAudio(boardPhase(), playChime)

      let succeeded = true
      await act(async () => {
        succeeded = await result.current[method]()
      })

      expect(succeeded).toBe(false)
      expect(result.current.status).toBe('blocked')
      expect(result.current.status).not.toBe('enabled')
      expect(result.current.pendingCount).toBe(0)
      expect(playChime).toHaveBeenCalledTimes(1)
    })

    it('transitions to failed and never enabled on a generic playback error', async () => {
      const playChime = jest.fn().mockRejectedValueOnce(new Error('audio device unavailable'))
      const { result } = renderAudio(boardPhase(), playChime)

      let succeeded = true
      await act(async () => {
        succeeded = await result.current[method]()
      })

      expect(succeeded).toBe(false)
      expect(result.current.status).toBe('failed')
      expect(result.current.status).not.toBe('enabled')
      expect(result.current.pendingCount).toBe(0)
      expect(playChime).toHaveBeenCalledTimes(1)
    })
  })

  it('moves from enabled to blocked or failed when a later testAudio attempt fails', async () => {
    const playChime = jest.fn().mockResolvedValue(undefined)
    const { result } = renderAudio(boardPhase(), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })
    expect(result.current.status).toBe('enabled')
    expect(playChime).toHaveBeenCalledTimes(1)

    playChime.mockRejectedValueOnce(notAllowedError())
    await act(async () => {
      expect(await result.current.testAudio()).toBe(false)
    })
    expect(result.current.status).toBe('blocked')

    playChime.mockResolvedValueOnce(undefined)
    await act(async () => {
      expect(await result.current.enableAudio()).toBe(true)
    })
    expect(result.current.status).toBe('enabled')

    playChime.mockRejectedValueOnce(new Error('decode failed'))
    await act(async () => {
      expect(await result.current.testAudio()).toBe(false)
    })
    expect(result.current.status).toBe('failed')
    expect(result.current.status).not.toBe('enabled')
  })

  it('chimes once per genuine Ready transition and ignores duplicate versions or empty announcements (AC-066, AC-112, AC-113)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })
    expect(playChime).toHaveBeenCalledTimes(1)

    rerender({
      phase: boardPhase({
        snapshotVersion: 2,
        ready: ['RO-000042'],
        announcements: ['RO-000042'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(0)

    // Duplicate snapshotVersion with the same announcement must stay silent.
    rerender({
      phase: boardPhase({
        snapshotVersion: 2,
        ready: ['RO-000042'],
        announcements: ['RO-000042'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    // Reload/reconnect/policy/rotation refresh with no announcements is silent.
    rerender({
      phase: boardPhase({
        snapshotVersion: 3,
        ready: ['RO-000042'],
        announcements: [],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    rerender({
      phase: boardPhase({
        snapshotVersion: 4,
        ready: ['RO-000042', 'RO-000043'],
        announcements: ['RO-000043'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    await flushPromises()
    expect(playChime).toHaveBeenCalledTimes(3)
  })

  it('announces again when the same order completes a second genuine Ready cycle (AC-012, AC-071)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })
    expect(playChime).toHaveBeenCalledTimes(1)

    rerender({
      phase: boardPhase({
        snapshotVersion: 2,
        ready: ['RO-000042'],
        announcements: ['RO-000042'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    rerender({
      phase: boardPhase({
        snapshotVersion: 3,
        ready: [],
        announcements: [],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    rerender({
      phase: boardPhase({
        snapshotVersion: 4,
        ready: ['RO-000042'],
        announcements: ['RO-000042'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(0)
  })

  it('plays simultaneous Ready announcements sequentially spaced by CHIME_SPACING_MS (AC-065)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })
    expect(playChime).toHaveBeenCalledTimes(1)

    const ready = ['RO-000042', 'RO-000043', 'RO-000044']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })

    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS - 1)
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(1)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS)
    })
    expect(playChime).toHaveBeenCalledTimes(4)
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    expect(playChime).toHaveBeenCalledTimes(4)
  })

  it('honors a custom chimeSpacingMs option', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime, {
      chimeSpacingMs: 120,
    })

    await act(async () => {
      await result.current.enableAudio()
    })

    const ready = ['RO-000042', 'RO-000043']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    act(() => {
      jest.advanceTimersByTime(119)
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(0)
  })

  it('caps the pending queue at MAX_AUDIO_QUEUE (AC-065)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })
    expect(playChime).toHaveBeenCalledTimes(1)

    const orderNos = Array.from(
      { length: MAX_AUDIO_QUEUE + 3 },
      (_value, index) => `RO-${String(index + 1).padStart(6, '0')}`,
    )
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready: orderNos, announcements: orderNos }),
    })

    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(MAX_AUDIO_QUEUE - 1)

    for (let played = 1; played < MAX_AUDIO_QUEUE; played += 1) {
      act(() => {
        jest.advanceTimersByTime(CHIME_SPACING_MS)
      })
    }

    expect(playChime).toHaveBeenCalledTimes(1 + MAX_AUDIO_QUEUE)
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 4)
    })
    expect(playChime).toHaveBeenCalledTimes(1 + MAX_AUDIO_QUEUE)
  })

  it('drops queued sounds whose order leaves ready before playback (AC-019, AC-115)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })

    const ready = ['RO-000042', 'RO-000043', 'RO-000044']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    // RO-000044 leaves ready while RO-000043 is still pending.
    rerender({
      phase: boardPhase({
        snapshotVersion: 3,
        ready: ['RO-000042', 'RO-000043'],
        announcements: [],
      }),
    })

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS)
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(1)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS)
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    expect(playChime).toHaveBeenCalledTimes(3)
  })

  it('clears pending sounds when the display leaves the board phase (AC-019, AC-115)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })

    const ready = ['RO-000042', 'RO-000043', 'RO-000044']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    rerender({ phase: pairingPhase(0, true) })
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    rerender({
      phase: boardPhase({
        snapshotVersion: 3,
        ready,
        announcements: ['RO-000043'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 2)
    })
    expect(playChime).toHaveBeenCalledTimes(2)
  })

  it('drops pending sounds and re-baselines when authorizationGeneration changes (AC-019, AC-115)', async () => {
    const playChime = jest.fn()
    const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

    await act(async () => {
      await result.current.enableAudio()
    })

    const ready = ['RO-000042', 'RO-000043', 'RO-000044']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    rerender({
      phase: boardPhase({
        authorizationGeneration: 1,
        snapshotVersion: 3,
        ready,
        announcements: ['RO-000043'],
      }),
    })
    expect(result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    expect(playChime).toHaveBeenCalledTimes(2)

    rerender({
      phase: boardPhase({
        authorizationGeneration: 1,
        snapshotVersion: 4,
        ready: ['RO-000044'],
        announcements: ['RO-000044'],
      }),
    })
    expect(playChime).toHaveBeenCalledTimes(3)
    expect(result.current.pendingCount).toBe(0)
  })

  it('drops queued sounds on unmount without playing them (AC-019, AC-115)', async () => {
    const playChime = jest.fn()
    const { result, rerender, unmount } = renderAudio(
      boardPhase({ snapshotVersion: 1 }),
      playChime,
    )

    await act(async () => {
      await result.current.enableAudio()
    })

    const ready = ['RO-000042', 'RO-000043', 'RO-000044']
    rerender({
      phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
    })
    expect(playChime).toHaveBeenCalledTimes(2)
    expect(result.current.pendingCount).toBe(2)

    unmount()

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 4)
    })
    expect(playChime).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['blocked', () => notAllowedError()],
    ['failed', () => new Error('decode failed')],
  ] as const)(
    'clears the remaining queue and switches to %s when playback fails mid-queue without replaying later (AC-019, AC-115)',
    async (expectedStatus, makeError) => {
      const playChime = jest.fn().mockResolvedValue(undefined)
      const { result, rerender } = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime)

      await act(async () => {
        await result.current.enableAudio()
      })
      expect(playChime).toHaveBeenCalledTimes(1)
      expect(result.current.status).toBe('enabled')

      playChime.mockRejectedValueOnce(makeError())
      const ready = ['RO-000042', 'RO-000043', 'RO-000044']
      rerender({
        phase: boardPhase({ snapshotVersion: 2, ready, announcements: ready }),
      })
      await flushPromises()

      expect(result.current.status).toBe(expectedStatus)
      expect(result.current.status).not.toBe('enabled')
      expect(result.current.pendingCount).toBe(0)
      expect(playChime).toHaveBeenCalledTimes(2)

      act(() => {
        jest.advanceTimersByTime(CHIME_SPACING_MS * 4)
      })
      await flushPromises()
      expect(playChime).toHaveBeenCalledTimes(2)

      rerender({
        phase: boardPhase({
          snapshotVersion: 3,
          ready: ['RO-000043'],
          announcements: ['RO-000043'],
        }),
      })
      await flushPromises()
      expect(playChime).toHaveBeenCalledTimes(2)

      await act(async () => {
        await result.current.enableAudio()
      })
      expect(result.current.status).toBe('enabled')
      expect(playChime).toHaveBeenCalledTimes(3)

      act(() => {
        jest.advanceTimersByTime(CHIME_SPACING_MS * 4)
      })
      await flushPromises()
      expect(playChime).toHaveBeenCalledTimes(3)
    },
  )

  it('isolates two independent browser hooks when one is revoked (AC-118)', async () => {
    const playChime1 = jest.fn()
    const playChime2 = jest.fn()
    const hook1 = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime1)
    const hook2 = renderAudio(boardPhase({ snapshotVersion: 1 }), playChime2)

    await act(async () => {
      await hook1.result.current.enableAudio()
      await hook2.result.current.enableAudio()
    })

    expect(hook1.result.current.status).toBe('enabled')
    expect(hook2.result.current.status).toBe('enabled')
    expect(playChime1).toHaveBeenCalledTimes(1)
    expect(playChime2).toHaveBeenCalledTimes(1)

    const firstReady = ['RO-000042']
    hook1.rerender({
      phase: boardPhase({ snapshotVersion: 2, ready: firstReady, announcements: firstReady }),
    })
    hook2.rerender({
      phase: boardPhase({ snapshotVersion: 2, ready: firstReady, announcements: firstReady }),
    })
    expect(playChime1).toHaveBeenCalledTimes(2)
    expect(playChime2).toHaveBeenCalledTimes(2)

    const queued = ['RO-000043', 'RO-000044']
    hook1.rerender({
      phase: boardPhase({ snapshotVersion: 3, ready: queued, announcements: queued }),
    })
    hook2.rerender({
      phase: boardPhase({ snapshotVersion: 3, ready: queued, announcements: queued }),
    })
    expect(playChime1).toHaveBeenCalledTimes(3)
    expect(playChime2).toHaveBeenCalledTimes(3)
    expect(hook1.result.current.pendingCount).toBe(1)
    expect(hook2.result.current.pendingCount).toBe(1)

    // Revoking browser 1 clears only its pending queue.
    hook1.rerender({ phase: pairingPhase(1, true) })
    expect(hook1.result.current.pendingCount).toBe(0)
    expect(hook2.result.current.pendingCount).toBe(1)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS)
    })
    expect(playChime1).toHaveBeenCalledTimes(3)
    expect(playChime2).toHaveBeenCalledTimes(4)

    hook2.rerender({
      phase: boardPhase({
        snapshotVersion: 4,
        ready: ['RO-000045'],
        announcements: ['RO-000045'],
      }),
    })
    expect(playChime2).toHaveBeenCalledTimes(5)
    expect(playChime1).toHaveBeenCalledTimes(3)

    // Re-pairing browser 1 on its new generation is a silent baseline.
    hook1.rerender({
      phase: boardPhase({
        authorizationGeneration: 1,
        snapshotVersion: 10,
        ready: ['RO-000046'],
        announcements: ['RO-000046'],
      }),
    })
    expect(playChime1).toHaveBeenCalledTimes(3)
    expect(hook1.result.current.pendingCount).toBe(0)

    act(() => {
      jest.advanceTimersByTime(CHIME_SPACING_MS * 3)
    })
    expect(playChime1).toHaveBeenCalledTimes(3)
    expect(playChime2).toHaveBeenCalledTimes(5)
  })
})
