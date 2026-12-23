/** Walks an error and its cause chain for a PostgreSQL error descriptor. */
export interface PgErrorInfo {
  code?: string
  constraint?: string
  message?: string
}

export function findPgError(error: unknown): PgErrorInfo | null {
  let current: unknown = error
  const seen = new Set<unknown>()
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const candidate = current as { code?: unknown; constraint?: unknown; message?: unknown; cause?: unknown }
    if (typeof candidate.code === 'string' && candidate.code.length === 5) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
        message: typeof candidate.message === 'string' ? candidate.message : undefined,
      }
    }
    current = candidate.cause
  }
  return null
}
