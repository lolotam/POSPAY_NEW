import {
  isSplitAttempt,
  attemptMatchesCheckout,
  attemptUnitIdentityChanged,
  beginIntent,
  CHECKOUT_ATTEMPT_TTL_MS,
  checkoutStorageKey,
  classifyResponse,
  clearIntent,
  getPendingAttempt,
  hasUnitCheckoutIdentity,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
  kitchenOutcome,
  markAttemptUnknown,
  persistAttempt,
  recordOutcome,
  resolveSubmitAttempt,
  sameUnitCheckoutBinding,
  submitCheckout,
  unitCheckoutBinding,
  unitCheckoutBindingKey,
  type CheckoutAttempt,
  type CheckoutClock,
  type CheckoutScope,
  type CheckoutStorage,
  type UnitCheckoutBinding,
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

    const initialIntent = beginIntent(SCOPE_USER_A, { storage, clock })
    const initialKey = initialIntent.key
    expect(initialKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)

    const saved = persistAttempt(
      initialIntent,
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )
    expect(saved).toBe(true)

    expect(beginIntent(SCOPE_USER_A, { storage, clock }).key).toBe(initialKey)
  })

  it('stores checkoutId on persisted and recovered attempts and mints a fresh checkoutId per checkout (R1)', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)

    const firstIntent = beginIntent(SCOPE_USER_A, { storage, clock })
    expect(firstIntent.checkoutId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )

    const firstResolved = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: { total: 10 },
        intentKey: firstIntent.key,
        checkoutId: firstIntent.checkoutId,
      },
      { storage, clock },
    )
    expect(firstResolved.stored).toBe(true)
    expect(firstResolved.attempt.checkoutId).toBe(firstIntent.checkoutId)

    const recovered = getPendingAttempt(SCOPE_USER_A, { storage, clock })
    expect(recovered?.checkoutId).toBe(firstIntent.checkoutId)

    // Starting a new checkout while an earlier attempt is still pending mints a new checkoutId.
    const nextIntent = beginIntent(SCOPE_USER_A, { storage, clock })
    expect(nextIntent.key).toBe(firstIntent.key)
    expect(nextIntent.checkoutId).not.toBe(firstIntent.checkoutId)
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
        { ...SCOPE_USER_A, key: 'key-1', checkoutId: 'checkout-1' },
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
    // F4: an expired session (401) or a refused request (403) does not settle the
    // outcome: the server answers before it looks at the idempotency key.
    [401, 'retry-same'],
    [403, 'retry-same'],
    [409, 'rejected'],
  ] as const)('classifyResponse(%s) -> %s', (status, expected) => {
    expect(classifyResponse(status)).toBe(expected)
  })

  it('persists and resends the exact stored body and key after an unknown outcome or reload', async () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const originalBody = { cartItems: [{ itemId: 'i1', quantity: 1 }], total: 10 }
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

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

  it('keeps the stored request and key after an unknown outcome even when the cart body changes', async () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const originalBody = { cartItems: [{ itemId: 'i1', quantity: 1 }], total: 10 }
    const changedBody = { cartItems: [{ itemId: 'i1', quantity: 2 }], total: 20 }
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

    const first = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: originalBody,
        intentKey,
      },
      { storage, clock },
    )
    expect(first.attempt.state).toBe('sending')

    recordOutcome(SCOPE_USER_A, classifyResponse(503), { storage, clock })

    const afterUnknown = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: changedBody,
        intentKey,
      },
      { storage, clock },
    )
    expect(afterUnknown.stored).toBe(true)
    expect(afterUnknown.reusedKey).toBe(true)
    expect(afterUnknown.cartChanged).toBe(true)
    expect(afterUnknown.conflict).toBe(false)
    expect(afterUnknown.attempt.key).toBe(intentKey)
    expect(afterUnknown.attempt.body).toEqual(originalBody)
    expect(afterUnknown.attempt.state).toBe('unknown')

    const fetchResend = jest.fn(async () => ({
      status: 200,
      headers: { get: () => 'true' },
      json: async () => ({ id: 'sale-1' }),
    }))
    await submitCheckout({ fetchImpl: fetchResend, attempt: afterUnknown.attempt })
    expect(fetchResend).toHaveBeenCalledWith('/api/sales', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [IDEMPOTENCY_KEY_HEADER]: intentKey,
      },
      body: JSON.stringify(originalBody),
    })

    // Also when a page reloads while still in 'sending', a changed cart does not mint a new key.
    clearIntent(SCOPE_USER_A, { storage, clock })
    const secondKey = beginIntent(SCOPE_USER_A, { storage, clock }).key
    persistAttempt(
      { ...SCOPE_USER_A, key: secondKey, checkoutId: 'checkout-2' },
      { endpoint: '/api/sales', body: originalBody },
      { storage, clock },
    )
    const afterReload = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: changedBody,
        intentKey: secondKey,
      },
      { storage, clock },
    )
    expect(afterReload.reusedKey).toBe(true)
    expect(afterReload.cartChanged).toBe(true)
    expect(afterReload.attempt.key).toBe(secondKey)
    expect(afterReload.attempt.body).toEqual(originalBody)
    expect(afterReload.attempt.state).toBe('unknown')
  })

  it('keeps the pending key on 422 conflict until the cashier explicitly confirms or discards', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const originalBody = { total: 10 }
    const changedBody = { total: 25 }
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

    resolveSubmitAttempt(
      { ...SCOPE_USER_A, endpoint: '/api/sales', body: originalBody, intentKey },
      { storage, clock },
    )
    expect(classifyResponse(422)).toBe('conflict')
    recordOutcome(SCOPE_USER_A, 'conflict', { storage, clock })

    const blocked = resolveSubmitAttempt(
      { ...SCOPE_USER_A, endpoint: '/api/sales', body: changedBody, intentKey },
      { storage, clock },
    )
    expect(blocked.conflict).toBe(true)
    expect(blocked.reusedKey).toBe(true)
    expect(blocked.attempt.key).toBe(intentKey)
    expect(blocked.attempt.state).toBe('conflict')
    expect(beginIntent(SCOPE_USER_A, { storage, clock }).key).toBe(intentKey)

    // Only after explicit confirm/discard (clearIntent) is a new key minted.
    clearIntent(SCOPE_USER_A, { storage, clock })
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()

    const fresh = resolveSubmitAttempt(
      { ...SCOPE_USER_A, endpoint: '/api/sales', body: changedBody, intentKey },
      { storage, clock },
    )
    expect(fresh.reusedKey).toBe(false)
    expect(fresh.conflict).toBe(false)
    expect(fresh.attempt.key).not.toBe(intentKey)
  })

  it('mints a new key when the request body changes after a rejected 4xx response', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const firstKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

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
    const keyA = beginIntent(SCOPE_USER_A, { storage, clock }).key

    persistAttempt(
      { ...SCOPE_USER_A, key: keyA, checkoutId: 'checkout-1' },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )

    expect(getPendingAttempt(SCOPE_USER_B, { storage, clock })).toBeNull()
    expect(beginIntent(SCOPE_USER_B, { storage, clock }).key).not.toBe(keyA)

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
    const key = beginIntent(SCOPE_USER_A, { storage, clock }).key

    persistAttempt(
      { ...SCOPE_USER_A, key, checkoutId: 'checkout-1' },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )

    clock.advance(CHECKOUT_ATTEMPT_TTL_MS)
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })?.key).toBe(key)

    clock.advance(1)
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()
    expect(storage.getItem(checkoutStorageKey(SCOPE_USER_A))).toBeNull()
    expect(beginIntent(SCOPE_USER_A, { storage, clock }).key).not.toBe(key)
  })

  test.each([
    {
      label: 'older than 24 h',
      resendScope: SCOPE_USER_A,
      advanceMs: CHECKOUT_ATTEMPT_TTL_MS + 1,
      poisonOwnKey: false,
    },
    {
      label: 'another user in the same tenant',
      resendScope: SCOPE_USER_B,
      advanceMs: 0,
      poisonOwnKey: true,
    },
    {
      label: 'another tenant with the same user id',
      resendScope: { tenantId: 'tenant-2', userId: SCOPE_USER_A.userId, kind: 'sale' as const },
      advanceMs: 0,
      poisonOwnKey: true,
    },
  ])('does not resend an attempt that is $label', async ({ resendScope, advanceMs, poisonOwnKey }) => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const key = beginIntent(SCOPE_USER_A, { storage, clock }).key

    persistAttempt(
      { ...SCOPE_USER_A, key, checkoutId: 'checkout-1' },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )
    recordOutcome(SCOPE_USER_A, 'retry-same', { storage, clock })

    if (poisonOwnKey) {
      storage.setItem(
        checkoutStorageKey(resendScope),
        storage.getItem(checkoutStorageKey(SCOPE_USER_A))!,
      )
      expect(markAttemptUnknown(resendScope, { storage, clock })).toBeNull()
    }
    if (advanceMs > 0) {
      clock.advance(advanceMs)
    }

    const fetchImpl = jest.fn()
    const stored = getPendingAttempt(resendScope, { storage, clock })
    if (stored) {
      await submitCheckout({ fetchImpl, attempt: stored })
    }

    expect(stored).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(storage.getItem(checkoutStorageKey(resendScope))).toBeNull()
  })

  it('clears the stored attempt on done or cancel so the next checkout gets a fresh key', () => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const key = beginIntent(SCOPE_USER_A, { storage, clock }).key

    persistAttempt(
      { ...SCOPE_USER_A, key, checkoutId: 'checkout-1' },
      { endpoint: '/api/sales', body: { total: 10 } },
      { storage, clock },
    )
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).not.toBeNull()

    clearIntent(SCOPE_USER_A, { storage, clock })
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()
    expect(beginIntent(SCOPE_USER_A, { storage, clock }).key).not.toBe(key)
  })

  test.each([
    {
      label: 'unreadable JSON body',
      status: 200,
      readJson: async () => {
        throw new SyntaxError('Unexpected end of JSON input')
      },
    },
    {
      label: 'missing sale id',
      status: 200,
      readJson: async () => ({ invoiceNo: 'INV-000001' }),
    },
    {
      label: 'empty sale id on 201',
      status: 201,
      readJson: async () => ({ id: '' }),
    },
  ])('keeps the attempt unknown with the same key on 2xx with $label (F3)', async ({ status, readJson }) => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const body = { cartItems: [{ itemId: 'i1', quantity: 1 }], total: 10 }
    const intentKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

    const resolved = resolveSubmitAttempt(
      { ...SCOPE_USER_A, endpoint: '/api/sales', body, intentKey },
      { storage, clock },
    )
    const result = await submitCheckout({
      fetchImpl: jest.fn(async () => ({
        status,
        headers: { get: () => null },
        json: readJson,
      })),
      attempt: resolved.attempt,
    })

    const outcome = result.networkError
      ? 'retry-same'
      : classifyResponse(result.status, { body: result.json })
    expect(outcome).toBe('retry-same')

    recordOutcome(SCOPE_USER_A, outcome, { storage, clock })
    const pending = getPendingAttempt(SCOPE_USER_A, { storage, clock })
    expect(pending).not.toBeNull()
    expect(pending?.state).toBe('unknown')
    expect(pending?.key).toBe(intentKey)
    expect(pending?.body).toEqual(body)
    expect(beginIntent(SCOPE_USER_A, { storage, clock }).key).toBe(intentKey)

    const replay = await submitCheckout({
      fetchImpl: jest.fn(async () => ({
        status: 200,
        headers: { get: () => 'true' },
        json: async () => ({ id: 'sale-1', invoiceNo: 'INV-000001' }),
      })),
      attempt: pending!,
    })
    const replayOutcome = replay.networkError
      ? 'retry-same'
      : classifyResponse(replay.status, { body: replay.json })
    expect(replayOutcome).toBe('done')

    recordOutcome(SCOPE_USER_A, replayOutcome, { storage, clock })
    expect(getPendingAttempt(SCOPE_USER_A, { storage, clock })).toBeNull()
  })

  test.each([401, 403] as const)(
    'keeps the attempt unknown with the same key on %s so sign-in can resume it (F4)',
    async (status) => {
      const storage = createMemoryStorage()
      const clock = createClock(1_000_000)
      const body = { cartItems: [{ itemId: 'i1', quantity: 2 }], total: 20 }
      const intentKey = beginIntent(SCOPE_USER_A, { storage, clock }).key

      const resolved = resolveSubmitAttempt(
        { ...SCOPE_USER_A, endpoint: '/api/sales', body, intentKey },
        { storage, clock },
      )
      const result = await submitCheckout({
        fetchImpl: jest.fn(async () => ({
          status,
          headers: { get: () => null },
          json: async () => ({ error: 'Unauthorized' }),
        })),
        attempt: resolved.attempt,
      })

      const outcome = result.networkError
        ? 'retry-same'
        : classifyResponse(result.status, { body: result.json })
      expect(outcome).toBe('retry-same')

      recordOutcome(SCOPE_USER_A, outcome, { storage, clock })
      const pending = getPendingAttempt(SCOPE_USER_A, { storage, clock })
      expect(pending).not.toBeNull()
      expect(pending?.state).toBe('unknown')
      expect(pending?.key).toBe(intentKey)
      expect(pending?.body).toEqual(body)

      const nextResolved = resolveSubmitAttempt(
        { ...SCOPE_USER_A, endpoint: '/api/sales', body, intentKey },
        { storage, clock },
      )
      expect(nextResolved.reusedKey).toBe(true)
      expect(nextResolved.attempt.key).toBe(intentKey)
    },
  )

  describe('attemptMatchesCheckout (F1, F9)', () => {
    // F9: the stored attempt is compared with the request the cart would send now, not
    // with a derived list of items and quantities. The body of the request carries the
    // price, the serial numbers and the modifiers of the lines, so they count.
    const saleBody = {
      customerId: 'cust-1',
      vehicleId: 'veh-1',
      heldSaleId: 'hold-1',
      restaurantOrderId: 'order-1',
      paymentMethod: 'cash',
      cartItems: [
        {
          itemId: 'item-a',
          quantity: 2,
          unitPrice: '5.000',
          batchId: 'batch-1',
          serialNumberIds: ['serial-1'],
          modifiers: [{ id: 'modifier-1', price: '0.500' }],
        },
        { itemId: 'item-b', quantity: 1, unitPrice: '2.000' },
      ],
    }

    const baseAttempt: CheckoutAttempt = {
      key: 'key-1',
      tenantId: 'tenant-1',
      userId: 'user-a',
      kind: 'sale',
      endpoint: '/api/sales',
      startedAt: 1_000_000,
      state: 'unknown',
      body: saleBody,
    }

    test.each<{
      label: string
      attempt?: CheckoutAttempt
      current: { kind: 'sale' | 'return'; body: unknown; checkoutId?: string }
      expected: boolean
    }>([
      { label: 'the same request', current: { kind: 'sale', body: saleBody }, expected: true },
      {
        label: 'the same request with the keys of the body in another order',
        current: {
          kind: 'sale',
          body: {
            restaurantOrderId: 'order-1',
            heldSaleId: 'hold-1',
            paymentMethod: 'cash',
            vehicleId: 'veh-1',
            customerId: 'cust-1',
            cartItems: saleBody.cartItems,
          },
        },
        expected: true,
      },
      {
        label: 'the same request with nested line keys in another order and undefined omitted',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            notes: undefined,
            cartItems: [
              {
                modifiers: [{ price: '0.500', id: 'modifier-1' }],
                serialNumberIds: ['serial-1'],
                batchId: 'batch-1',
                unitPrice: '5.000',
                quantity: 2,
                itemId: 'item-a',
              },
              { unitPrice: '2.000', quantity: 1, itemId: 'item-b' },
            ],
          },
        },
        expected: true,
      },
      { label: 'different kind', current: { kind: 'return', body: saleBody }, expected: false },
      { label: 'different customerId', current: { kind: 'sale', body: { ...saleBody, customerId: 'cust-2' } }, expected: false },
      { label: 'different vehicleId', current: { kind: 'sale', body: { ...saleBody, vehicleId: 'veh-2' } }, expected: false },
      { label: 'different heldSaleId', current: { kind: 'sale', body: { ...saleBody, heldSaleId: 'hold-2' } }, expected: false },
      { label: 'different restaurantOrderId', current: { kind: 'sale', body: { ...saleBody, restaurantOrderId: 'order-2' } }, expected: false },
      { label: 'different paymentMethod', current: { kind: 'sale', body: { ...saleBody, paymentMethod: 'card' } }, expected: false },
      {
        label: 'different returnAgainst on a return',
        attempt: { ...baseAttempt, kind: 'return', body: { ...saleBody, returnAgainst: 'orig-1' } },
        current: { kind: 'return', body: { ...saleBody, returnAgainst: 'orig-2' } },
        expected: false,
      },
      {
        label: 'different cart quantity',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              { ...saleBody.cartItems[0], quantity: 3 },
              saleBody.cartItems[1],
            ],
          },
        },
        expected: false,
      },
      {
        label: 'a different price on a line',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              { ...saleBody.cartItems[0], unitPrice: '3.000' },
              saleBody.cartItems[1],
            ],
          },
        },
        expected: false,
      },
      {
        label: 'a different serial number on a line',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              { ...saleBody.cartItems[0], serialNumberIds: ['serial-2'] },
              saleBody.cartItems[1],
            ],
          },
        },
        expected: false,
      },
      {
        label: 'a different modifier on a line',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              { ...saleBody.cartItems[0], modifiers: [{ id: 'modifier-2', price: '0.500' }] },
              saleBody.cartItems[1],
            ],
          },
        },
        expected: false,
      },
      {
        label: 'a different batch on a line',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              { ...saleBody.cartItems[0], batchId: 'batch-2' },
              saleBody.cartItems[1],
            ],
          },
        },
        expected: false,
      },
      {
        // The server hashes the body in the order of the lines, so another order is
        // another request.
        label: 'the lines of the cart in another order',
        current: {
          kind: 'sale',
          body: {
            ...saleBody,
            cartItems: [
              saleBody.cartItems[1],
              saleBody.cartItems[0],
            ],
          },
        },
        expected: false,
      },
      {
        label: 'same checkoutId matches even when payment fields differ (R1)',
        attempt: {
          ...baseAttempt,
          checkoutId: 'checkout-1',
          body: { ...saleBody, paymentMethod: 'cash', amountPaid: 12, creditAmount: 0 },
        },
        current: {
          kind: 'sale',
          checkoutId: 'checkout-1',
          body: { ...saleBody, paymentMethod: 'card', amountPaid: 0, creditAmount: 12 },
        },
        expected: true,
      },
      {
        label: 'different checkoutId does not match even when body is identical (R1)',
        attempt: { ...baseAttempt, checkoutId: 'checkout-1' },
        current: { kind: 'sale', checkoutId: 'checkout-2', body: saleBody },
        expected: false,
      },
      {
        label: 'recovered attempt with checkoutId falls back to body when current has no checkoutId (R1)',
        attempt: { ...baseAttempt, checkoutId: 'checkout-1' },
        current: { kind: 'sale', body: { ...saleBody, paymentMethod: 'card' } },
        expected: false,
      },
    ])('$label -> $expected', ({ attempt, current, expected }) => {
      expect(attemptMatchesCheckout(attempt ?? baseAttempt, current)).toBe(expected)
    })
  })
})

it('separates two bill attempts and keeps exact method and key',async()=>{
 const api=await import('../checkout-intent')
 for(const billId of ['one','two']){
   const scope={tenantId:'a',userId:'u',kind:'sale' as const,billId}
   const intent=api.beginIntent(scope)
   expect(api.persistAttempt(intent,{method:'DELETE',endpoint:'/api/'+billId,body:{billId}})).toBe(true)
 }
 for(const billId of ['one','two']){
   const scope={tenantId:'a',userId:'u',kind:'sale' as const,billId}
   expect(api.getPendingAttempt(scope)).toMatchObject({method:'DELETE',body:{billId}})
   api.clearIntent(scope)
 }
})

import {restaurantAttempts} from '../checkout-intent'
it('retains legacy restaurant payments for protected import before the ordinary clock expires them',()=>{
 const storage=createMemoryStorage(),clock=createClock(60)
 const scope={tenantId:'tenant',userId:'cashier',kind:'sale' as const,billId:'order'}
 const intent=beginIntent(scope,{storage,clock})
 const body={restaurantOrderId:'order',total:'4.750'}
 expect(persistAttempt(intent,{endpoint:'/api/sales',body},{storage,clock})).toBe(true)
 clock.advance(CHECKOUT_ATTEMPT_TTL_MS*30)
 expect(restaurantAttempts(scope,storage,['order'])).toEqual([{...intent,startedAt:60,method:'POST',state:'sending',endpoint:'/api/sales',body}])
 expect(getPendingAttempt(scope,{storage,clock})?.key).toBe(intent.key)
 expect(restaurantAttempts({...scope,userId:'different'},storage,['order'])).toEqual([])
 const retry=resolveSubmitAttempt({...scope,endpoint:'/api/sales',body:{...body,total:'9.500'}},{storage,clock})
 expect(retry.cartChanged).toBe(true)
 expect(retry.attempt.key).toBe(intent.key)
})

it('protects a conflicting restaurant collection from generic discard until an authoritative outcome',async()=>{
 const api=await import('../checkout-intent')
 const storage=createMemoryStorage(),clock=createClock(120)
 const options={storage,clock}
 const scope={tenantId:'tenant',userId:'cashier',kind:'sale' as const,billId:'restaurant'}
 const body={restaurantOrderId:scope.billId,total:'4.750'}
 const intent=api.resolveSubmitAttempt({...scope,endpoint:'/api/sales',body},options).attempt
 for(const outcome of ['retry-same','conflict'] as const){
   api.recordOutcome(scope,outcome,options)
   api.clearIntent(scope,options)
   expect(api.getPendingAttempt(scope,options)).toMatchObject({key:intent.key,body})
 }
 api.recordOutcome(scope,'done',options)
 expect(api.getPendingAttempt(scope,options)).toBeNull()
})


it('releases an ordinary terminal attempt of a restaurant order the terminal refused',()=>{
  const storage=createMemoryStorage(),clock=createClock(120)
  const options={storage,clock}
  const scope={tenantId:'tenant',userId:'cashier',kind:'sale' as const,billId:'order-1'}
  // An ordinary (non-split) attempt of a restaurant order that is paid with a
  // terminal: the server holds its state, so the cashier may drop the client
  // evidence when the terminal refused the charge.
  const body={restaurantOrderId:'order-1',total:'4.750',terminalProtection:true}
  resolveSubmitAttempt({...scope,endpoint:'/api/sales',body},options)
  recordOutcome(scope,'retry-same',options)
  clearIntent(scope,options)
  expect(getPendingAttempt(scope,options)).toBeNull()
})

it('keeps the evidence of a split part and of a restaurant payment that was sent',()=>{
  const storage=createMemoryStorage(),clock=createClock(120)
  const options={storage,clock}
  // A split part is released through the flow of the bill, never here. The
  // split panel stores its attempt with the method of its request.
  const splitScope={tenantId:'tenant',userId:'cashier',kind:'sale' as const,billId:'split:order-1'}
  const splitBody={restaurantOrderId:'order-1',restaurantBillPartId:'part-1',total:'4.750'}
  const splitIntent=beginIntent(splitScope,options)
  persistAttempt(splitIntent,{method:'POST',endpoint:'/api/sales',body:splitBody},options)
  clearIntent(splitScope,options)
  expect(getPendingAttempt(splitScope,options)).not.toBeNull()
  // A restaurant payment that was sent may have committed: its evidence stays.
  const sentScope={tenantId:'tenant',userId:'cashier',kind:'sale' as const,billId:'order-2'}
  resolveSubmitAttempt({...sentScope,endpoint:'/api/sales',body:{restaurantOrderId:'order-2',total:'4.750'}},options)
  clearIntent(sentScope,options)
  expect(getPendingAttempt(sentScope,options)).not.toBeNull()
})

it('retains an uncertain later collection separately from whole-bill checkout',()=>{
  const storage=createMemoryStorage()
  const clock=createClock(1000)
  const scope={...SCOPE_USER_A,billId:'split:t7'}
  const intent=beginIntent(scope,{storage,clock})
  const endpoint='/api/sales/90000000-0000-4000-8000-000000000001/payments'
  const body={method:'cash',amount:'0.250'}
  expect(persistAttempt(intent,{method:'POST',body,endpoint},{storage,clock})).toBe(true)
  clock.advance(CHECKOUT_ATTEMPT_TTL_MS+1)
  clearIntent(scope,{storage,clock})
  expect(getPendingAttempt({...scope,billId:'t7'},{storage,clock})).toBeNull()
  expect(getPendingAttempt(scope,{storage,clock})).toMatchObject({key:intent.key,body,endpoint})
  recordOutcome(scope,'done',{storage,clock})
  expect(getPendingAttempt(scope,{storage,clock})).toBeNull()
})

it.each(['POST','PUT'] as const)('keeps ten interrupted %s commands tied to their order',method=>{
  const storage=createMemoryStorage()
  for(let i=0;i<10;i++){
    const scope={...SCOPE_USER_A,billId:'split:order-'+i}
    const intent=beginIntent(scope,{storage})
    const endpoint='/api/restaurant-orders/order-'+i+(method==='POST'?'/split':'')
    const body={expectedUpdatedAt:String(i),restaurantBillPartId:'part-'+i}
    expect(persistAttempt(intent,{method,endpoint,body},{storage})).toBe(true)
    markAttemptUnknown(scope,{storage})
    const saved=getPendingAttempt(scope,{storage})!
    expect(isSplitAttempt(saved)).toBe(true)
    expect(isSplitAttempt({...saved,billId:'split:another'})).toBe(false)
    expect(saved).toMatchObject({body,endpoint,key:intent.key,state:'unknown'})
    recordOutcome(scope,'done',{storage})
    expect(getPendingAttempt(scope,{storage})).toBeNull()
  }
})

describe('unit checkout binding and identity (018 Slice 2P)', () => {
  const WAREHOUSE_ID = '11111111-1111-4111-8111-111111111111'
  const ITEM_ID = '22222222-2222-4222-8222-222222222222'
  const ITEM_UNIT_ID = '33333333-3333-4333-8333-333333333333'
  const OTHER_ITEM_UNIT_ID = '44444444-4444-4444-8444-444444444444'
  const TAX_TEMPLATE_ID = '55555555-5555-4555-8555-555555555555'
  const HELD_SALE_ID = '66666666-6666-4666-8666-666666666666'
  const SERIAL_A = '77777777-7777-4777-8777-777777777777'
  const SERIAL_B = '88888888-8888-4888-8888-888888888888'
  const MOD_A = '99999999-9999-4999-8999-999999999999'
  const MOD_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const PERF_A = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const PERF_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

  function makeV1CartonBody() {
    return {
      uomContractVersion: 1,
      isReturn: false,
      warehouseId: WAREHOUSE_ID,
      heldSaleId: HELD_SALE_ID,
      heldSaleRevision: '1',
      subtotal: '8.400',
      total: '8.400',
      cartItems: [
        {
          itemId: ITEM_ID,
          itemUnitId: ITEM_UNIT_ID,
          unitVersion: 1,
          conversionFactor: '24',
          baseQuantity: '24',
          quantity: '1',
          unitPrice: '8.400',
          total: '8.400',
          discount: '0',
          discountType: 'fixed',
          taxTemplateId: TAX_TEMPLATE_ID,
          taxRate: '0',
          taxInclusive: false,
          serialNumberIds: [SERIAL_A, SERIAL_B],
          modifiers: [
            { id: MOD_A, name: 'Wrap', price: '0.200' },
            { id: MOD_B, name: 'Label', price: '0.100' },
          ],
          performers: [
            { userId: PERF_A, shareBps: 6000 },
            { userId: PERF_B, shareBps: 4000 },
          ],
        },
      ],
    }
  }

  function makeV1MeasuredBody() {
    return {
      uomContractVersion: 1,
      isReturn: false,
      warehouseId: WAREHOUSE_ID,
      subtotal: '0.840',
      total: '0.840',
      cartItems: [
        {
          itemId: ITEM_ID,
          itemUnitId: ITEM_UNIT_ID,
          unitVersion: 1,
          conversionFactor: '1',
          baseQuantity: '0.350',
          measuredQuantity: '350',
          measurementUnitCode: 'g',
          quantity: '1',
          unitPrice: '0.840',
          total: '0.840',
        },
      ],
    }
  }

  function makeLegacyBody() {
    return {
      warehouseId: WAREHOUSE_ID,
      subtotal: '8.400',
      total: '8.400',
      cartItems: [
        {
          itemId: ITEM_ID,
          quantity: 1,
          unitPrice: '8.400',
          total: '8.400',
        },
      ],
    }
  }

  function makeAttempt(body: unknown, key = 'key-unit-1'): CheckoutAttempt {
    return {
      key,
      checkoutId: 'checkout-unit-1',
      tenantId: SCOPE_USER_A.tenantId,
      userId: SCOPE_USER_A.userId,
      kind: 'sale',
      endpoint: '/api/sales',
      body,
      startedAt: 1_000_000,
      state: 'unknown',
    }
  }

  it('treats legacy bodies as having no unit checkout identity and compares them cleanly', () => {
    const legacyA = makeLegacyBody()
    const legacyB = { ...makeLegacyBody(), total: '12.000' }
    const v1 = makeV1CartonBody()

    expect(hasUnitCheckoutIdentity(legacyA)).toBe(false)
    expect(hasUnitCheckoutIdentity(makeAttempt(legacyA))).toBe(false)
    expect(unitCheckoutBinding(legacyA)).toBeNull()
    expect(sameUnitCheckoutBinding(legacyA, legacyB)).toBe(true)
    expect(sameUnitCheckoutBinding(legacyA, v1)).toBe(false)
    expect(attemptUnitIdentityChanged(makeAttempt(legacyA), legacyB)).toBe(false)
    expect(attemptUnitIdentityChanged(makeAttempt(legacyA), v1)).toBe(true)
  })

  it('preserves verbatim v1 carton and v1 measured 350 g fields across persist, reload, and submitCheckout', async () => {
    const cases = [
      { label: 'v1 carton', body: makeV1CartonBody() },
      { label: 'v1 measured 350 g', body: makeV1MeasuredBody() },
    ]

    for (const testCase of cases) {
      const storage = createMemoryStorage()
      const clock = createClock(1_000_000)
      const intent = beginIntent(SCOPE_USER_A, { storage, clock })

      expect(hasUnitCheckoutIdentity(testCase.body)).toBe(true)
      const binding: UnitCheckoutBinding | null = unitCheckoutBinding(testCase.body)
      expect(binding).not.toBeNull()
      expect(binding?.uomContractVersion).toBe(1)
      expect(binding?.isReturn).toBe(false)
      expect(binding?.warehouseId).toBe(WAREHOUSE_ID)
      expect(binding?.lines).toHaveLength(1)

      expect(
        persistAttempt(
          intent,
          { endpoint: '/api/sales', body: testCase.body },
          { storage, clock },
        ),
      ).toBe(true)

      const reloaded = getPendingAttempt(SCOPE_USER_A, { storage, clock })
      expect(reloaded).not.toBeNull()
      expect(hasUnitCheckoutIdentity(reloaded)).toBe(true)
      expect(reloaded?.body).toEqual(testCase.body)

      let capturedBody = ''
      const fetchImpl = jest.fn(async (_url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
        capturedBody = init.body
        return {
          status: 200,
          headers: { get: () => null },
          json: async () => ({ id: 'sale-uom-1' }),
        }
      })

      const result = await submitCheckout({ fetchImpl, attempt: reloaded! })
      expect(result.status).toBe(200)
      expect(JSON.parse(capturedBody)).toEqual(testCase.body)
    }
  })

  test.each<{
    label: string
    base?: () => Record<string, unknown>
    mutate: (body: Record<string, unknown>) => unknown
  }>([
    {
      label: 'itemUnitId',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], itemUnitId: OTHER_ITEM_UNIT_ID }],
      }),
    },
    {
      label: 'unitVersion',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], unitVersion: 2 }],
      }),
    },
    {
      label: 'conversionFactor',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], conversionFactor: '12' }],
      }),
    },
    {
      label: 'baseQuantity',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], baseQuantity: '12' }],
      }),
    },
    {
      label: 'measuredQuantity',
      base: makeV1MeasuredBody,
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], measuredQuantity: '400' }],
      }),
    },
    {
      label: 'measurementUnitCode',
      base: makeV1MeasuredBody,
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], measurementUnitCode: 'kg' }],
      }),
    },
    {
      label: 'dropping uomContractVersion',
      mutate: (body) => {
        const { uomContractVersion: _dropped, ...rest } = body
        void _dropped
        return rest
      },
    },
    {
      label: 'unitPrice',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], unitPrice: '7.800' }],
      }),
    },
    {
      label: 'serialNumberIds',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], serialNumberIds: [SERIAL_A] }],
      }),
    },
    {
      label: 'modifiers',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], modifiers: [{ id: MOD_A, name: 'Wrap', price: '0.250' }] }],
      }),
    },
    {
      label: 'performers',
      mutate: (body) => ({
        ...body,
        cartItems: [{ ...(body.cartItems as Record<string, unknown>[])[0], performers: [{ userId: PERF_A, shareBps: 10000 }] }],
      }),
    },
  ])('detects unit identity change when $label changes and keeps the stored attempt', ({ base, mutate }) => {
    const storage = createMemoryStorage()
    const clock = createClock(1_000_000)
    const buildBase = base ?? makeV1CartonBody
    const originalBody = buildBase()
    const mutatedBody = mutate(buildBase())
    const intent = beginIntent(SCOPE_USER_A, { storage, clock })

    const first = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: originalBody,
        intentKey: intent.key,
        checkoutId: intent.checkoutId,
      },
      { storage, clock },
    )
    expect(first.stored).toBe(true)

    expect(sameUnitCheckoutBinding(originalBody, mutatedBody)).toBe(false)
    expect(attemptUnitIdentityChanged(first.attempt, mutatedBody)).toBe(true)

    const retry = resolveSubmitAttempt(
      {
        ...SCOPE_USER_A,
        endpoint: '/api/sales',
        body: mutatedBody,
        intentKey: intent.key,
        checkoutId: intent.checkoutId,
      },
      { storage, clock },
    )
    expect(retry.cartChanged).toBe(true)
    expect(retry.reusedKey).toBe(true)
    expect(retry.attempt.key).toBe(intent.key)
    expect(retry.attempt.body).toEqual(originalBody)
  })

  it('normalizes equivalent decimal strings, UUID casing, and shuffled collections to the same binding key', () => {
    const baseBody = makeV1CartonBody()
    const equivalentBody = {
      ...makeV1CartonBody(),
      warehouseId: WAREHOUSE_ID.toUpperCase(),
      heldSaleId: HELD_SALE_ID.toUpperCase(),
      subtotal: '7.8',
      total: '7.8',
      cartItems: [
        {
          ...baseBody.cartItems[0],
          itemId: ITEM_ID.toUpperCase(),
          itemUnitId: ITEM_UNIT_ID.toUpperCase(),
          taxTemplateId: TAX_TEMPLATE_ID.toUpperCase(),
          conversionFactor: '24.000000000',
          baseQuantity: '24.000000000',
          unitPrice: '7.8',
          total: '7.8',
          serialNumberIds: [SERIAL_B.toUpperCase(), SERIAL_A.toUpperCase()],
          modifiers: [
            { id: MOD_B.toUpperCase(), name: 'Label', price: '0.1' },
            { id: MOD_A.toUpperCase(), name: 'Wrap', price: '0.2' },
          ],
          performers: [
            { userId: PERF_B.toUpperCase(), shareBps: 4000 },
            { userId: PERF_A.toUpperCase(), shareBps: 6000 },
          ],
        },
      ],
    }

    const normalizedBase = {
      ...baseBody,
      subtotal: '7.800',
      total: '7.800',
      cartItems: [
        {
          ...baseBody.cartItems[0],
          unitPrice: '7.800',
          total: '7.800',
        },
      ],
    }

    const bindingA = unitCheckoutBinding(normalizedBase)
    const bindingB = unitCheckoutBinding(equivalentBody)
    expect(bindingA).not.toBeNull()
    expect(bindingB).not.toBeNull()
    expect(unitCheckoutBindingKey(bindingA!)).toBe(unitCheckoutBindingKey(bindingB!))
    expect(sameUnitCheckoutBinding(normalizedBase, equivalentBody)).toBe(true)
    expect(attemptUnitIdentityChanged(makeAttempt(normalizedBase), equivalentBody)).toBe(false)
  })

  it('keeps kitchenOutcome intact across complete, partial, failed, skipped, and unknown results', () => {
    const orderId = 'order-kitchen-1'

    expect(
      kitchenOutcome(
        {
          id: orderId,
          outcome: 'complete',
          items: [{ id: 'l1', quantity: 1, status: 'ready' }],
          results: [{ id: 'l1', itemId: 'l1', quantity: 1, status: 'ready', outcome: 'updated' }],
        },
        orderId,
        'all_ready',
      ),
    ).toBe('complete')

    expect(
      kitchenOutcome(
        {
          id: orderId,
          outcome: 'partial',
          items: [
            { id: 'l1', quantity: 1, status: 'ready' },
            { id: 'l2', quantity: 1, status: 'pending' },
          ],
          results: [
            { id: 'l1', itemId: 'l1', quantity: 1, status: 'ready', outcome: 'updated' },
            { id: 'l2', itemId: 'l2', quantity: 1, status: 'pending', outcome: 'failed', code: 'BUSY' },
          ],
        },
        orderId,
        'all_ready',
      ),
    ).toBe('partial')

    expect(
      kitchenOutcome(
        {
          id: orderId,
          outcome: 'failed',
          items: [{ id: 'l1', quantity: 1, status: 'pending' }],
          results: [{ id: 'l1', itemId: 'l1', quantity: 1, status: 'pending', outcome: 'failed', code: 'ERR' }],
        },
        orderId,
        'all_ready',
      ),
    ).toBe('failed')

    expect(
      kitchenOutcome(
        {
          id: orderId,
          outcome: 'skipped',
          items: [{ id: 'l1', quantity: 1, status: 'ready' }],
          results: [{ id: 'l1', itemId: 'l1', quantity: 1, status: 'ready', outcome: 'skipped' }],
        },
        orderId,
        'all_ready',
      ),
    ).toBe('skipped')

    expect(
      kitchenOutcome(
        {
          id: orderId,
          outcome: 'complete',
          items: [{ id: 'l1', quantity: 1, status: 'pending' }],
          results: [{ id: 'l1', itemId: 'l1', quantity: 1, status: 'pending', outcome: 'failed', code: 'ERR' }],
        },
        orderId,
        'all_ready',
      ),
    ).toBe('unknown')
  })
})
