/**
 * The coalescer of the realtime refetches.
 *
 * A burst of events (ten alerts in a second) must not produce ten reads, and
 * two surfaces that listen to the same events must not produce two reads
 * either. The coalescer gathers the events of one key into a single window of
 * 300 ms and calls every listener of that key once, at the end of the window.
 *
 * The listeners are called with the moment the last event of the window
 * happened: a read that started after that moment already carries the change,
 * so it is shared; a read that started before it is followed by one more read.
 */

/** A listener that refreshes one surface. */
export type RealtimeRefreshListener = (context: { fresh: boolean; since: number }) => void

/** The window the events of one key are gathered in. */
export const REALTIME_REFRESH_WINDOW_MS = 300

interface CoalesceState {
  /** The timer of the window, if one is open. */
  timer: ReturnType<typeof setTimeout> | null
  /** The listeners of the key that wait for the window to close. */
  listeners: Set<RealtimeRefreshListener>
  /** The moment the last event of the window happened. */
  since: number
}

const states = new Map<string, CoalesceState>()

function ensureState(key: string, since: number): CoalesceState {
  let state = states.get(key)
  if (!state) {
    state = { timer: null, listeners: new Set(), since }
    states.set(key, state)
  }
  return state
}

/**
 * Asks for a refresh of one key.
 *
 * The window is opened again on every event, so a burst of events ends with
 * one refresh, and every listener of the key is called once.
 */
export function scheduleRealtimeRefresh(
  key: string,
  listener: RealtimeRefreshListener,
  since: number = Date.now(),
  windowMs: number = REALTIME_REFRESH_WINDOW_MS,
): void {
  const state = ensureState(key, since)
  state.listeners.add(listener)
  state.since = Math.max(state.since, since)

  if (state.timer) clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    const current = states.get(key)
    if (!current) return
    current.timer = null
    const listeners = Array.from(current.listeners)
    current.listeners.clear()
    for (const registered of listeners) {
      registered({ fresh: true, since: current.since })
    }
  }, windowMs)
}

/** Forgets the listener of one key: its surface is gone. */
export function cancelRealtimeRefresh(key: string, listener: RealtimeRefreshListener): void {
  const state = states.get(key)
  if (!state) return
  state.listeners.delete(listener)
  if (state.listeners.size === 0 && state.timer) {
    clearTimeout(state.timer)
    state.timer = null
    states.delete(key)
  }
}

/**
 * Forgets every open window.
 *
 * The context of the shell changed (the scope was narrowed): a refresh that
 * was waiting for its window would read data of the old context, so it is
 * dropped.
 */
export function cancelAllRealtimeRefreshes(): void {
  for (const state of states.values()) {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    state.listeners.clear()
  }
  states.clear()
}

/** Test-only: forget every open window. */
export function __resetRealtimeRefreshForTests(): void {
  for (const state of states.values()) {
    if (state.timer) clearTimeout(state.timer)
  }
  states.clear()
}
