/** @jest-environment node */

/**
 * Station 4.6, T030 (shared part): the contract of the shared conditional
 * posting decision of the layaway specification R05, which every settlement of
 * station 4.6 consumes (spec.md Q5 B and FR-030, research.md R07).
 *
 * The module does not exist yet: `src/lib/accounting/post-if-enabled.ts` is
 * supplied by the first station that lands it (tasks.md T034). It is resolved
 * at run time, so this suite fails with the name of the missing module and the
 * type check of the repository stays green meanwhile.
 *
 * The ratified contract this suite binds to (PM, 2026-12-12):
 *
 *   export class PostingRequiredError extends Error {}
 *   export async function postIfEnabled<T>(
 *     settings: { autoPostSales: boolean } | null,
 *     post: () => Promise<T>,
 *   ): Promise<{ autoPostSales: boolean; result: T | null }>
 *
 *   - null settings or autoPostSales false gives { autoPostSales: false,
 *     result: null } without calling post.
 *   - true awaits post; a throw propagates; a null/undefined result throws
 *     PostingRequiredError, so the transaction of the caller rolls back.
 *   - Callers do not null-check the result, and the helper never reads the
 *     settings again.
 */

type PostIfEnabled = <T>(
  settings: { autoPostSales: boolean } | null,
  post: () => Promise<T>,
) => Promise<{ autoPostSales: boolean; result: T | null }>

interface SharedPostingModule {
  postIfEnabled: PostIfEnabled
  PostingRequiredError: new (message?: string) => Error
}

const MODULE = '@/lib/accounting/post-if-enabled'

/** Resolves the shared helper; a module that does not exist fails the test that needs it. */
async function loadShared(specifier: string): Promise<SharedPostingModule> {
  let loaded: Record<string, unknown>
  try {
    loaded = (await import(specifier)) as Record<string, unknown>
  } catch (error) {
    throw new Error(
      `The shared posting decision ${specifier} does not exist yet (tasks.md T034): ${String(error)}`,
    )
  }

  const postIfEnabled = loaded.postIfEnabled
  if (typeof postIfEnabled !== 'function') {
    throw new Error(`${specifier} exports no postIfEnabled function (tasks.md T034)`)
  }

  const PostingRequiredError = loaded.PostingRequiredError
  if (typeof PostingRequiredError !== 'function') {
    throw new Error(`${specifier} exports no PostingRequiredError class (tasks.md T034)`)
  }

  return {
    postIfEnabled: postIfEnabled as PostIfEnabled,
    PostingRequiredError: PostingRequiredError as new (message?: string) => Error,
  }
}

describe('station 4.6 T030: the shared conditional posting decision (postIfEnabled)', () => {
  it('skips the callback and answers OFF when auto-post is off', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const post = jest.fn(async () => 'voucher-1')

    const answer = await postIfEnabled({ autoPostSales: false }, post)

    expect(answer).toEqual({ autoPostSales: false, result: null })
    expect(post).not.toHaveBeenCalled()
  })

  it('skips the callback and answers OFF when the settings are absent', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const post = jest.fn(async () => 'voucher-1')

    const answer = await postIfEnabled(null, post)

    expect(answer).toEqual({ autoPostSales: false, result: null })
    expect(post).not.toHaveBeenCalled()
  })

  it('awaits the callback and returns its result when auto-post is on', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const voucher = { type: 'commission_payout', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }
    const post = jest.fn(async () => voucher)

    const answer = await postIfEnabled({ autoPostSales: true }, post)

    expect(answer.autoPostSales).toBe(true)
    // The very value the callback resolved, so a caller never unwraps a promise.
    expect(answer.result).toBe(voucher)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('propagates what an ON callback throws, unchanged', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const failure = new Error('the voucher could not be written')
    const post = jest.fn(async () => {
      throw failure
    })

    await expect(postIfEnabled({ autoPostSales: true }, post)).rejects.toBe(failure)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('throws PostingRequiredError when an ON callback resolves null', async () => {
    const { postIfEnabled, PostingRequiredError } = await loadShared(MODULE)
    const post = jest.fn(async () => null)

    const refusal = await postIfEnabled({ autoPostSales: true }, post).then(
      () => null,
      (error: unknown) => error,
    )

    // A null result is not a silent skip: the settlement has to roll back.
    expect(refusal).toBeInstanceOf(PostingRequiredError)
    expect(refusal).toBeInstanceOf(Error)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('throws PostingRequiredError when an ON callback resolves undefined', async () => {
    const { postIfEnabled, PostingRequiredError } = await loadShared(MODULE)
    const post = jest.fn(async () => undefined)

    const refusal = await postIfEnabled({ autoPostSales: true }, post).then(
      () => null,
      (error: unknown) => error,
    )

    expect(refusal).toBeInstanceOf(PostingRequiredError)
    expect(refusal).toBeInstanceOf(Error)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it('decides once from the snapshot it was given, and calls the callback with no argument', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const settings = { autoPostSales: true }
    const post = jest.fn(async () => {
      // A switch flipped while the voucher is written must not change the
      // decision that was already taken (R07, points 7 and 11).
      settings.autoPostSales = false
      return 'voucher-1'
    })

    const answer = await postIfEnabled(settings, post)

    expect(answer).toEqual({ autoPostSales: true, result: 'voucher-1' })
    expect(post).toHaveBeenCalledTimes(1)
    expect(post.mock.calls[0]).toEqual([])
  })

  it('skips a callback that would have thrown, so an OFF settlement never posts', async () => {
    const { postIfEnabled } = await loadShared(MODULE)
    const post = jest.fn(async () => {
      throw new Error('the voucher could not be written')
    })

    await expect(postIfEnabled({ autoPostSales: false }, post)).resolves.toEqual({
      autoPostSales: false,
      result: null,
    })
    expect(post).not.toHaveBeenCalled()
  })
})
