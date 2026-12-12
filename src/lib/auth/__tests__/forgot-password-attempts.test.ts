/** @jest-environment node */
/**
 * The allowance of the public recovery routes.
 *
 * The counter is the protection against a flood of recovery messages, and it
 * is also the one thing that must never turn into a hint about the address:
 * the decision it makes is the same for everybody.
 */

import {
  FORGOT_PASSWORD_CLEANUP_INTERVAL_MS,
  FORGOT_PASSWORD_LIMIT,
  FORGOT_PASSWORD_WINDOW_MS,
  createForgotPasswordAttempts,
} from '@/lib/auth/forgot-password-attempts'

const HOUR = 60 * 60 * 1000

describe('the allowance of the recovery requests', () => {
  describe('the reservation of an attempt', () => {
    test('the first three attempts of an identity are allowed', () => {
      const attempts = createForgotPasswordAttempts()

      expect(attempts.reserve('a@example.com', 0).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', 1).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', 2).allowed).toBe(true)
    })

    test('the fourth attempt of an identity is refused', () => {
      const attempts = createForgotPasswordAttempts()

      attempts.reserve('a@example.com', 0)
      attempts.reserve('a@example.com', 1)
      attempts.reserve('a@example.com', 2)

      expect(attempts.reserve('a@example.com', 3).allowed).toBe(false)
    })

    test('a refused attempt neither counts another attempt nor moves the end of the window', () => {
      const attempts = createForgotPasswordAttempts()

      attempts.reserve('a@example.com', 0)
      attempts.reserve('a@example.com', 1)
      attempts.reserve('a@example.com', 2)

      // A refused attempt at the end of the window must not push the window
      // away: the allowance must come back when the window ends.
      expect(attempts.reserve('a@example.com', HOUR - 1).allowed).toBe(false)
      expect(attempts.reserve('a@example.com', HOUR).allowed).toBe(true)
    })

    test('ten concurrent reservations of one identity allow exactly three of them', () => {
      const attempts = createForgotPasswordAttempts()

      const decisions = Array.from({ length: 10 }, () =>
        attempts.reserve('a@example.com', 0),
      )

      expect(decisions.filter((decision) => decision.allowed)).toHaveLength(3)
      expect(decisions.filter((decision) => !decision.allowed)).toHaveLength(7)
    })

    test('the identities do not share a counter', () => {
      const attempts = createForgotPasswordAttempts()

      for (let i = 0; i < FORGOT_PASSWORD_LIMIT; i++) {
        expect(attempts.reserve('a@example.com', 0).allowed).toBe(true)
      }

      expect(attempts.reserve('a@example.com', 0).allowed).toBe(false)
      expect(attempts.reserve('b@example.com', 0).allowed).toBe(true)
      expect(attempts.reserve('a@example.com:shop', 0).allowed).toBe(true)
    })

    test('the window of an identity ends exactly one hour after its first attempt', () => {
      const attempts = createForgotPasswordAttempts()

      expect(attempts.reserve('a@example.com', 0).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS - 1).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS - 1).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS - 1).allowed).toBe(false)

      // The window ended: the allowance of the identity starts again.
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS).allowed).toBe(true)
      expect(attempts.reserve('a@example.com', FORGOT_PASSWORD_WINDOW_MS).allowed).toBe(false)
    })

    test('the window of an identity ends one hour after the attempt that opened it', () => {
      const attempts = createForgotPasswordAttempts()

      attempts.reserve('a@example.com', 0)
      attempts.reserve('a@example.com', 10 * 60 * 1000)
      attempts.reserve('a@example.com', 20 * 60 * 1000)

      // The window is the one of the first attempt, not of the last one.
      expect(attempts.reserve('a@example.com', HOUR - 1).allowed).toBe(false)
      expect(attempts.reserve('a@example.com', HOUR).allowed).toBe(true)
    })
  })

  describe('the sweep of the expired entries', () => {
    test('the sweep waits a full interval before it runs', () => {
      const attempts = createForgotPasswordAttempts({ now: 0 })

      attempts.reserve('a@example.com', 0)

      attempts.cleanup(FORGOT_PASSWORD_CLEANUP_INTERVAL_MS)
      expect(attempts.size()).toBe(1)

      attempts.cleanup(FORGOT_PASSWORD_CLEANUP_INTERVAL_MS + 1)
      expect(attempts.size()).toBe(1)
    })

    test('the sweep removes an entry whose window ended and keeps an open one', () => {
      const attempts = createForgotPasswordAttempts({ now: 0 })

      attempts.reserve('first@example.com', 0)
      attempts.reserve('second@example.com', 0)

      const now = FORGOT_PASSWORD_CLEANUP_INTERVAL_MS + 1
      attempts.reserve('fresh@example.com', now)

      // The window of the first two identities ended, the window of the last
      // one is still open.
      attempts.cleanup(now + HOUR)

      expect(attempts.size()).toBe(1)
    })

    test('the sweep never removes an entry whose window is still open', () => {
      const attempts = createForgotPasswordAttempts({ now: 0 })

      attempts.reserve('a@example.com', 0)
      attempts.cleanup(FORGOT_PASSWORD_CLEANUP_INTERVAL_MS + 1)

      expect(attempts.size()).toBe(1)
      expect(attempts.reserve('a@example.com', 1).allowed).toBe(true)
    })
  })

  describe('the shape of the instance', () => {
    test('the allowance of the public routes is three requests per hour', () => {
      expect(FORGOT_PASSWORD_LIMIT).toBe(3)
      expect(FORGOT_PASSWORD_WINDOW_MS).toBe(HOUR)
    })

    test('an instance owns its own map', () => {
      const first = createForgotPasswordAttempts()
      const second = createForgotPasswordAttempts()

      first.reserve('a@example.com', 0)

      expect(first.size()).toBe(1)
      expect(second.size()).toBe(0)
      expect(second.reserve('a@example.com', 0).allowed).toBe(true)
    })
  })
})
