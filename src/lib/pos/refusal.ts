/**
 * The stable machine code of a refusal the server answered with.
 *
 * A refusal carries a code (`code`) or a reason (`reason`) that never changes
 * with the language of the server, and an English sentence (`error`) that is
 * the text of the server and not the text of a screen.
 *
 * A screen answers with its own words: the sentence of the server is never
 * shown (fix round 2, P2-11). An unknown code falls back to a translated
 * generic message instead of the sentence of the server.
 */

/** The refusals of a shift the register knows how to answer. */
export const SHIFT_REFUSAL_CODES = ['OPEN_SHIFT_REQUIRED', 'SHIFT_NOT_OPEN'] as const

export type ShiftRefusalCode = (typeof SHIFT_REFUSAL_CODES)[number]

/** The machine code of a refusal, or null when the answer carries none. */
export function readRefusalCode(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const { code, reason } = payload as { code?: unknown; reason?: unknown }
  if (typeof code === 'string' && code) return code
  if (typeof reason === 'string' && reason) return reason
  return null
}

/** Whether a refusal is one of the refusals of a shift the register knows. */
export function isShiftRefusalCode(code: string | null): code is ShiftRefusalCode {
  return code !== null && (SHIFT_REFUSAL_CODES as readonly string[]).includes(code)
}
