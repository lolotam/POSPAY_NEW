import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * A side effect that runs after the write that produced it is committed.
 *
 * The effect is a plain function: the broadcast helper queues the work it would
 * have done right away, and the route runs the queue once the transaction is over.
 */
export type DeferredEffect = () => void

const scope = new AsyncLocalStorage<DeferredEffect[]>()

/**
 * Run `fn` with a fresh queue of effects.
 *
 * Everything the code inside `fn` defers lands in the returned array. When `fn`
 * throws, the queue is dropped: the write it belongs to did not happen, so its
 * effects must not run either.
 */
export async function withDeferredEffects<T>(
  fn: () => Promise<T>
): Promise<{ value: T; effects: DeferredEffect[] }> {
  const effects: DeferredEffect[] = []

  try {
    const value = await scope.run(effects, fn)
    return { value, effects }
  } catch (error) {
    // The write failed: its effects are not wanted.
    effects.length = 0
    throw error
  }
}

/**
 * Queue an effect when a scope is active.
 *
 * Returns true when the effect was queued (the caller must not run it) and false
 * when no scope is active (the caller runs it right away, as it always did).
 */
export function deferIfCollecting(effect: DeferredEffect): boolean {
  const effects = scope.getStore()
  if (!effects) return false

  effects.push(effect)
  return true
}

/**
 * Run the queued effects, once each.
 *
 * A failing effect is logged and does not stop the other ones: a broadcast that
 * cannot be delivered must not break the write that was already committed.
 */
export function flushEffects(effects: DeferredEffect[]): void {
  // The queue is emptied before the effects run: an effect that queues another effect
  // must not be picked up by the same flush.
  const queue = effects.splice(0, effects.length)

  for (const effect of queue) {
    try {
      effect()
    } catch (error) {
      console.error('[Effects] Deferred effect failed:', error)
    }
  }
}
