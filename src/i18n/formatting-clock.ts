/**
 * The clock of a request (station 2.7).
 *
 * Every relative time of one rendering is measured from the same instant, so
 * a list never shows two different "three minutes ago" at the minute
 * boundary, and the server and the client read the same value.
 *
 * The scope of the clock is the request: React's cache gives every request
 * its own state, so the epoch is created once per request and renewed when a
 * new rendering starts. Outside a React request (a script, a test) the
 * process keeps one state, which the tests renew explicitly.
 *
 * The module is server side: the client reads the epoch of the screen from
 * the formatting clock provider.
 */

import { cache } from 'react'

/** The state of the clock of one scope. */
interface ClockState {
  /** The instant every relative time of this rendering is measured from. */
  epoch: Date
}

/**
 * The state of the request. React's cache keeps it for the request, so two
 * calls in one request hand back the same object.
 */
const requestState = cache(async (): Promise<ClockState> => ({ epoch: new Date() }))

/** The state used outside a React request. */
let processState: ClockState | null = null

/**
 * The state of the current scope.
 *
 * React's cache memoizes per request. When it does not memoize (no React
 * request is in flight), the two calls hand back two different objects and
 * the process state is used instead.
 */
async function stateOf(): Promise<ClockState> {
  const first = await requestState()
  const second = await requestState()
  if (first === second) return first

  if (!processState) processState = { epoch: new Date() }
  return processState
}

/**
 * The epoch of the current request: the instant every relative time of this
 * rendering is measured from.
 */
export async function getRequestClock(): Promise<Date> {
  const state = await stateOf()
  return state.epoch
}

/**
 * A new epoch for the current request.
 *
 * The provider of the screen calls it when a rendering starts, so the epoch
 * of the screen and the epoch of the server adapter are the same instant.
 */
export async function renewRequestClock(): Promise<Date> {
  const state = await stateOf()
  state.epoch = new Date()
  return state.epoch
}

/**
 * Forget the epoch of the scope. Only the tests use it: a test that needs a
 * known epoch starts from a clean one.
 */
export function resetRequestClock(): void {
  processState = null
}
