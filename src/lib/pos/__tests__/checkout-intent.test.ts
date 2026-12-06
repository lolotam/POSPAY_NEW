import {
  beginIntent,
  CHECKOUT_ATTEMPT_TTL_MS,
  checkoutStorageKey,
  classifyResponse,
  clearIntent,
  getPendingAttempt,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
  persistAttempt,
  recordOutcome,
  resolveSubmitAttempt,
  submitCheckout,
  type CheckoutClock,
  type CheckoutScope,
  type CheckoutStorage,
} from '../checkout-intent'

function createMemoryStorage(): CheckoutStorage & { dump: () => Record<string, string> } {
  const map = new Map<string, string>()
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
    dump: () => Object.fromEntries(map.entries()),
  }
}

function createClock(initialMs: number): CheckoutClock & { advance: (ms: number) => void } {
  let current = initialMs
  return {
    now: () => current,
    advance: (ms) => {
      current += ms
    },
  }
}

const SCOPE_USER_A: CheckoutScope = {
  tenantId: 'tenant-1',
  userId: 'user-a',
  kind: 'sale',
}

const SCOPE_USER_B: CheckoutScope = {
  tenantId: 'tenant-1',
  userId: 'user-b',
  kind: 'sale',
}

describe('POS checkout intent', () => {
  it('mints a UUID key at beginIntent and reuses the same key while an attempt is pending', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)

    const initialKey = beginIntent(SCOPE_USER_A, { storage, clock })
    expect(initialKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

    const saved = persistAttempt(
      { ...SCOPE_USER_A, key: initialKey },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )
    expect(saved).toBe(true)

    expect(beginIntent(SCOPE_USER_A, { storage, clock })).toBe(initialKey)
  })

  it('reports storage failure before send so a request without a persisted attempt is not sent', () => {
    const failingStorage: CheckoutStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {},
    }
    const clock = createClock(1_000_000)

    expect(
      persistAttempt(
        { ...SCOPE_USER_A, key: 'key-1' },
        { endpoint: '/api/sales', body: { total: 10 } },
        { storage: failingStorage, clock },
      ),
    ).toBe(false)

    const resolved = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 10 },
        intentKey: 'key-1',
      },
      { storage: failingStorage, clock },
    )
    expect(resolved.stored).toBe(false)

    const missingStorageResolved = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 10 },
        intentKey: 'key-1',
      },
      { storage: null, clock },
    )
    expect(missingStorageResolved.stored).toBe(false)
  })

  test.each([
    [undefined, 'retry-same'],
    [null, 'retry-same'],
    [200, 'done'],
    [201, 'done'],
    [422, 'conflict'],
    [500, 'retry-same'],
    [502, 'retry-same'],
    [503, 'retry-same'],
    [400, 'rejected'],
    [403, 'rejected'],
    [409, 'rejected'],
  ] as const)('classifyResponse(%s) -> %s', (status, expected) => {
    expect(classifyResponse(status)).toBe(expected)
  })

  it('persists and resends the exact stored body and key after an unknown outcome or reload', async () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const originalBody = { cartItems: [{ itemId: 'i1', quantity: 1 }], total: 10 }
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock })

    const firstResolved = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: originalBody,
        intentKey,
      },
      { storage, clock },
    )
    expect(firstResolved.stored).toBe(true)
    expect(firstResolved.attempt.key).toBe(intentKey)

    const fetchFail = jest.fn(async () => {
      throw new Error('Network down')
    })
    const failedOutcome = await submitCheckout({
      fetchImpl: fetchFail,
      attempt: firstResolved.attempt,
    })
    expect(failedOutcome).toEqual({
      networkError: true,
      status: undefined,
      json: undefined,
      replay: false,
    })
    expect(classifyResponse(failedOutcome.status)).toBe('retry-same')

    // After reload, recover the pending attempt and resend the stored body with the same key.
    const recovered = getPendingAttempt(SCOPE_USER_A, { storage, clock })
    expect(recovered).not.toBeNull()
    expect(recovered?.key).toBe(intentKey)
    expect(recovered?.body).toEqual(originalBody)

    const fetchReplay = jest.fn(async () => ({
      status: 200,
      headers: {
        get: (name: string) => (name === IDEMPOTENT_REPLAY_HEADER ? 'true' : null),
      },
      json: async () => ({ id: 'sale-1', invoiceNo: 'INV-000001' }),
    }))
    const replayResult = await submitCheckout({
      fetchImpl: fetchReplay,
      attempt: recovered!,
    })

    expect(fetchReplay).toHaveBeenCalledWith('/api/sales', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [IDEMPOTENCY_KEY_HEADER]: intentKey,
      },
      body: JSON.stringify(originalBody),
    })
    expect(replayResult).toEqual({
      networkError: false,
      status: 200,
      json: { id: 'sale-1', invoiceNo: 'INV-000001' },
      replay: true,
    })
    expect(classifyResponse(replayResult.status)).toBe('done')

    // Also re-submitting with equivalent body (different key order) reuses the pending key.
    const sameBodyDiffKeyOrder = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 10, cartItems: [{ quantity: 1, itemId: 'i1' }] },
      },
      { storage, clock },
    )
    expect(sameBodyDiffKeyOrder.reusedKey).toBe(true)
    expect(sameBodyDiffKeyOrder.attempt.key).toBe(intentKey)
  })

  it('keeps the pending key on 422 conflict without clearing or minting a new key automatically', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock })

    persistAttempt(
      { ...SCOPE_USER_A, key: intentKey },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )

    expect(classifyResponse(422)).toBe('conflict')
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })?.key).toBe(intentKey)
    expect(beginIntent(SCOPE_USER_A, { storage, clock })).toBe(intentKey)
  })

  it('mints a new key when the request body changes after a rejected 4xx response', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const firstKey = beginIntent(SCOPE_USER_A, { storage, clock })

    const first = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 10, quantity: 5 },
        intentKey: firstKey,
      },
      { storage, clock },
    )
    expect(first.attempt.key).toBe(firstKey)
    expect(classifyResponse(400)).toBe('rejected')

    // A rejected request certainly did not commit: the attempt is dropped, so the next
    // checkout may mint a new key.
    recordOutcome(SCOPE_USER_A, classifyResponse(400), { storage, clock })
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()

    const next = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 4, quantity: 2 },
        intentKey: firstKey,
      },
      { storage, clock },
    )
    expect(next.stored).toBe(true)
    expect(next.reusedKey).toBe(false)
    expect(next.attempt.key).not.toBe(firstKey)
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })?.key).toBe(next.attempt.key)
  })

  it('ignores attempts stored by another user or tenant', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const keyA = beginIntent(SCOPE_USER_A, { storage, clock })

    persistAttempt(
      { ...SCOPE_USER_A, key: keyA },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )

    expect(getPendingAttempt(SCOPE_USER_B, { storage, clock })).toBeNull()
    expect(beginIntent(SCOPE_USER_B, { storage, clock })).not.toBe(keyA)

    // Even if another user's record sits under user B's storage key, it is rejected and removed.
    const keyForB = checkoutStorageKey(SCOPE_USER_B)
    storage.setItem(
      keyForB,
      JSON.stringify({
        key: keyA,
        tenantId: SCOPE_USER_A.tenantId,
        userId: SCOPE_USER_A.userId,
        kind: 'sale',
        endpoint: '/api/sales',
        body: { total: 10 },
        startedAt: clock.now(),
      }),
    )
    expect(getPendingAttempt(SCOPE_USER_B, { storage, clock })).toBeNull()
    expect(storage.getItem(keyForB)).toBeNull()
  })

  it('expires pending attempts after 24 hours', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const key = beginIntent(SCOPE_USER_A, { storage, clock })

    persistAttempt(
      { ...SCOPE_USER_A, key },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )

    clock.advance(CHECKOUT_ATTEMPT_TTL_MS)
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })?.key).toBe(key)

    clock.advance(1)
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()
    expect(storage.getItem(checkoutStorageKey(SCOPE_USER_A))).toBeNull()
    expect(beginIntent(SCOPE_USER_A, { storage, clock })).not.toBe(key)
  })

  it('clears the stored attempt on done or cancel so the next checkout gets a fresh key', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const key = beginIntent(SCOPE_USER_A, { storage, clock })

    persistAttempt(
      { ...SCOPE_USER_A, key },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).not.toBeNull()

    clearIntent(SCOPE_USER_A, { storage, clock })
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()
    expect(beginIntent(SCOPE_USER_A, { storage, clock })).not.toBe(key)
  })
})
