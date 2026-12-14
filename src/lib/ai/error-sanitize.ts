/**
 * SEC-AILOG: the text of an error is cut down before it is stored in
 * ai_error_logs or sent to an AI provider.
 *
 * A database error carries the SQL it ran and the values bound to it (a
 * DrizzleQueryError's message is "Failed query: <sql>\nparams: <values>", and
 * a Postgres error's `detail` repeats key values such as an email). None of
 * that may leave the process. What stays is what a developer needs to find
 * the fault: the error class, the Postgres code, and the names of the
 * constraint, table and column, plus the stack frames.
 */

export interface SanitizedError {
  message: string
  stack?: string
}

/** Fields of a Postgres error (node-postgres DatabaseError) that name schema objects only. */
const SAFE_PG_FIELDS = ['code', 'constraint', 'table', 'column', 'schema', 'routine'] as const

const FAILED_QUERY = /Failed query:[\s\S]*/i
const SQL_STATEMENT = /\b(select|insert\s+into|update|delete\s+from|with)\b[\s\S]*\b(from|set|values|returning|where)\b[\s\S]*/i

/** Removes SQL text and bound values from a free-text message. */
export function sanitizeErrorMessage(message: string): string {
  let text = message
  if (FAILED_QUERY.test(text)) text = text.replace(FAILED_QUERY, 'Failed query (SQL and parameters withheld)')
  text = text.replace(/^\s*params:.*$/gim, '')
  if (SQL_STATEMENT.test(text)) text = text.replace(SQL_STATEMENT, '(SQL withheld)')
  // Postgres repeats key values in its detail text: "Key (email)=(a@b.c) already exists."
  text = text.replace(/Key \(([^)]*)\)=\([^)]*\)/g, 'Key ($1)=(withheld)')
  return text.replace(/\n{2,}/g, '\n').trim()
}

function pgSummary(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const parts: string[] = []
  for (const field of SAFE_PG_FIELDS) {
    const fieldValue = record[field]
    if (typeof fieldValue === 'string' && fieldValue) parts.push(`${field}=${fieldValue}`)
  }
  return parts.length > 0 ? parts.join(' ') : null
}

/** Keeps only the frame lines of a stack, under the sanitized first line. */
function sanitizeStack(stack: string | undefined, headline: string): string | undefined {
  if (!stack) return undefined
  const frames = stack.split('\n').filter((line) => /^\s+at\s/.test(line))
  return [headline, ...frames].join('\n')
}

/** Sanitizes a thrown value into the message and stack that may be stored and analysed. */
export function sanitizeError(error: unknown): SanitizedError {
  if (!(error instanceof Error)) return { message: sanitizeErrorMessage(String(error)) }

  const cause = (error as { cause?: unknown }).cause
  const summary = pgSummary(error) ?? pgSummary(cause)
  let message = sanitizeErrorMessage(error.message)
  if (summary) message = `${message} [${summary}]`
  const headline = `${error.name}: ${message}`

  return { message, stack: sanitizeStack(error.stack, headline) }
}
