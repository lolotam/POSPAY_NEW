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
 *
 * A change of the context of the shell (the scope was narrowed) does not
 * throw the refreshes away: they wait for the new scope and are asked once
 * more, so a change that arrived before the change of the scope is not lost.
 */

/** A listener that refreshes one surface. */
export type RealtimeRefreshListener = (context: { fresh: boolean; since: number }) => void

/** How a listener reads under the scope of the person. */
export interface RealtimeRefreshOptions {
  /** The window the events of one key are gathered in. */
  windowMs?: number
  /**
   * True when the endpoint of the listener needs the company scope.
   *
   * The server refuses a company-only read to a branch-limited person, so
   * the refresh of such a listener is dropped when the scope is narrowed.
   * A listener of an endpoint that stays readable under a narrowed scope
   * (the chat of the conversations of the person) says that it does not,
   * and its refresh is asked once more instead of being dropped.
   *
   * A listener that says nothing is read as a company-only one: the
   * coalescer does not know the endpoint of the listener, so it fails
   * closed.
   */
  requiresCompanyScope?: boolean
}

/** The window the events of one key are gathered in. */
export const REALTIME_REFRESH_WINDOW_MS = 300

interface CoalesceState {
  /** The timer of the window, if one is open. */
  timer: ReturnType<typeof setTimeout> | null
  /**
   * The listeners of the key that wait for the window to close, with the
   * scope each of them needs.
   */
  listeners: Map<RealtimeRefreshListener, boolean>
  /** The moment the last event of the window happened. */
  since: number
  /**
   * True when the window was put off because the context of the shell
   * changed. The listeners are asked once more when the new context is
   * known.
   */
  postponed: boolean
}

const states = new Map<string, CoalesceState>()

function ensureState(key: string, since: number): CoalesceState {
  let state = states.get(key)
  if (!state) {
    state = { timer: null, listeners: new Map(), since, postponed: false }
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
  options: RealtimeRefreshOptions = {},
): void {
  const windowMs = options.windowMs ?? REALTIME_REFRESH_WINDOW_MS
  const requiresCompanyScope = options.requiresCompanyScope ?? true
  const state = ensureState(key, since)
  state.listeners.set(listener, requiresCompanyScope)
  state.since = Math.max(state.since, since)
  state.postponed = false

  if (state.timer) clearTimeout(state.timer)
  state.timer = setTimeout(() => {
    const current = states.get(key)
    if (!current) return
    current.timer = null
    current.postponed = false
    const listeners = Array.from(current.listeners.keys())
    current.listeners.clear()
    // The state of a key nobody listens to any more is dropped, so the map
    // does not grow with every conversation of the session.
    if (current.listeners.size === 0) states.delete(key)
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
  if (state.listeners.size === 0) {
    if (state.timer) clearTimeout(state.timer)
    states.delete(key)
  }
}

/**
 * Puts every open window off.
 *
 * The context of the shell changed (the scope was narrowed): a refresh that
 * was waiting for its window would read the data of the old context, so it
 * waits for the new one instead of being dropped. The listeners are kept, and
 * they are asked once more when the new context is known.
 */
export function postponeAllRealtimeRefreshes(): void {
  for (const state of states.values()) {
    if (state.timer) clearTimeout(state.timer)
    state.timer = null
    if (state.listeners.size > 0) state.postponed = true
  }
}

/**
 * Asks the refreshes that waited for a new context once more, and throws the
 * ones that may not read under it away.
 *
 * Called when the new scope is known and it is not the company scope: a
 * listener of a company-only endpoint may not read any more (the server
 * refuses the read), so it is dropped. A listener of an endpoint that stays
 * readable under the narrowed scope (the chat of the conversations of the
 * person) is asked once more, so the change it carries is not lost.
 */
export function dropCompanyScopedRealtimeRefreshes(): void {
  for (const [key, state] of [...states]) {
    if (!state.postponed) continue
    state.postponed = false
    const asked: RealtimeRefreshListener[] = []
    for (const [listener, requiresCompanyScope] of state.listeners) {
      if (requiresCompanyScope) continue
      asked.push(listener)
    }
    state.listeners.clear()
    if (state.timer) {
      clearTimeout(state.timer)
      state.timer = null
    }
    // The key nobody listens to any more is dropped.
    states.delete(key)
    for (const registered of asked) {
      registered({ fresh: true, since: state.since })
    }
  }
}

/**
 * Asks the refreshes that waited for a new context once more.
 *
 * Called when the new scope is known: every surface that was waiting for its
 * window reads again under the new scope, so the change that arrived before
 * the change of the scope is not lost.
 */
export function flushPostponedRealtimeRefreshes(): void {
  for (const [key, state] of [...states]) {
    if (!state.postponed) continue
    state.postponed = false
    const listeners = Array.from(state.listeners.keys())
    state.listeners.clear()
    states.delete(key)
    for (const registered of listeners) {
      registered({ fresh: true, since: state.since })
    }
  }
}

/** Test-only: the number of the keys the coalescer keeps in memory. */
export function getRealtimeRefreshStateCount(): number {
  return states.size
}

/** Test-only: forget every open window. */
export function __resetRealtimeRefreshForTests(): void {
  for (const state of states.values()) {
    if (state.timer) clearTimeout(state.timer)
  }
  states.clear()
}
