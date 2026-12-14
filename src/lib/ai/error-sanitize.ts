/**
 * SEC-AILOG: the text of an error is cut down before it is stored in
 * ai_error_logs or sent to an AI provider.
 *
 * A database error is never passed through as free text: its SQL and the
 * values bound to it (a DrizzleQueryError's message), and the values Postgres
 * quotes in its message and detail, may carry customer data. A database error
 * is summarised from trusted fields only: the error class, the Postgres code
 * and the names of the constraint, table, column, schema and routine. Every
 * other error keeps its message, with a few known value-carrying shapes
 * withheld. The stack keeps its frame lines only, read after the end of the
 * original message, so a multi-line message cannot pass as frames.
 *
 * Every scan here is linear and runs on text capped at MAX_TEXT, because a
 * message may carry request input (a webhook reference) before any check.
 */

import crypto from 'crypto'

export interface SanitizedError {
  message: string
  stack?: string
  /**
   * A stable identity for de-duplication: the query text without its values
   * for a database error (only its hash leaves this module), else the
   * sanitized message.
   */
  identity: string
}

const MAX_TEXT = 4000
const MAX_CAUSE_DEPTH = 5
const PG_FIELDS = ['code', 'constraint', 'table', 'column', 'schema', 'routine'] as const
const SQLSTATE = /^[0-9A-Z]{5}$/

type Fields = Partial<Record<(typeof PG_FIELDS)[number], string>>

function cap(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text
}

/** Walks the error and its causes, at most MAX_CAUSE_DEPTH deep. */
function chainOf(error: unknown): unknown[] {
  const chain: unknown[] = []
  let current: unknown = error
  while (current && typeof current === 'object' && chain.length < MAX_CAUSE_DEPTH && !chain.includes(current)) {
    chain.push(current)
    current = (current as { cause?: unknown }).cause
  }
  return chain
}

function isDatabaseError(link: unknown): boolean {
  if (!link || typeof link !== 'object') return false
  const record = link as Record<string, unknown>
  if (typeof record.query === 'string' && Array.isArray(record.params)) return true // DrizzleQueryError
  if (typeof record.code === 'string' && SQLSTATE.test(record.code) && ('severity' in record || 'routine' in record || 'table' in record || 'constraint' in record)) return true // pg DatabaseError
  return record instanceof Error && record.message.startsWith('Failed query:')
}

function databaseFields(chain: unknown[]): Fields {
  const fields: Fields = {}
  for (const link of chain) {
    const record = link as Record<string, unknown>
    for (const field of PG_FIELDS) {
      const value = record[field]
      if (fields[field] !== undefined || typeof value !== 'string' || !value) continue
      if (field === 'code' && !SQLSTATE.test(value)) continue
      fields[field] = value.slice(0, 128)
    }
  }
  return fields
}

function queryText(chain: unknown[]): string | null {
  for (const link of chain) {
    const query = (link as { query?: unknown }).query
    if (typeof query === 'string') return query
    // A wrapped error that kept only the text: the query runs from
    // "Failed query:" to the "params:" line.
    const message = link instanceof Error ? cap(link.message) : ''
    const start = message.indexOf('Failed query:')
    if (start >= 0) {
      const end = message.indexOf('\nparams:', start)
      return message.slice(start + 'Failed query:'.length, end >= 0 ? end : undefined).trim()
    }
  }
  return null
}

/**
 * Withholds the known value-carrying shapes from a free-text message, in one
 * linear pass per shape.
 */
export function sanitizeErrorMessage(message: string): string {
  let text = cap(message)
  const failed = text.indexOf('Failed query:')
  if (failed >= 0) text = text.slice(0, failed) + 'Failed query (SQL and parameters withheld)'
  // "Key (email)=(a@b.c) already exists": the value may run over lines, so
  // everything after the opening of the value is withheld.
  const key = text.indexOf('Key (')
  const eq = key >= 0 ? text.indexOf(')=(', key) : -1
  if (eq >= 0) text = `${text.slice(0, eq)})=(withheld)`
  text = text
    .split('\n')
    .filter((line) => !/^\s*params:/i.test(line))
    .join('\n')
  // Any other text that reads as SQL is withheld whole: one statement keyword
  // and one clause keyword, matched word by word (linear, no backtracking).
  if (looksLikeSql(text)) return '(message withheld: it quotes SQL)'
  return text.trim()
}

const STATEMENT_WORDS = new Set(['select', 'insert', 'update', 'delete', 'with'])
const CLAUSE_WORDS = new Set(['from', 'into', 'set', 'values', 'where', 'returning', 'join'])

function looksLikeSql(text: string): boolean {
  let statement = false
  let clause = false
  for (const word of text.toLowerCase().split(/[^a-z_]+/)) {
    if (STATEMENT_WORDS.has(word)) statement = true
    else if (statement && CLAUSE_WORDS.has(word)) clause = true
    if (statement && clause) return true
  }
  return false
}

/** The frame lines of a stack, read after the end of the original message. */
function framesOf(error: Error): string[] {
  const stack = error.stack
  if (!stack) return []
  // The frames start after the whole original message. A stack whose header
  // is not the message (a custom stack) yields no frames rather than lines of
  // the message read as frames.
  const header = `${error.name}: ${error.message}`
  let body: string
  if (stack.startsWith(header)) body = stack.slice(header.length)
  else {
    const at = error.message ? stack.indexOf(error.message) : -1
    if (at < 0) return []
    body = stack.slice(at + error.message.length)
  }
  return cap(body)
    .split('\n')
    .filter((line) => /^ {4}at \S/.test(line))
    .slice(0, 30)
}

/** Sanitizes a thrown value into the message, stack and identity that may be stored and analysed. */
export function sanitizeError(error: unknown): SanitizedError {
  if (!(error instanceof Error)) {
    const message = sanitizeErrorMessage(String(error))
    return { message, identity: message }
  }

  const chain = chainOf(error)
  let message: string
  let identity: string
  if (chain.some(isDatabaseError)) {
    const fields = databaseFields(chain.filter(isDatabaseError))
    const summary = PG_FIELDS.filter((field) => fields[field]).map((field) => `${field}=${fields[field]}`).join(' ')
    message = `Database error${summary ? ` [${summary}]` : ''} (SQL, parameters and values withheld)`
    const query = queryText(chain)
    identity = query
      ? `${summary}:${crypto.createHash('sha256').update(query).digest('hex')}`
      : message
  } else {
    message = sanitizeErrorMessage(error.message)
    identity = message
  }

  const frames = framesOf(error)
  const stack = frames.length > 0 ? [`${error.name}: ${message}`, ...frames].join('\n') : undefined
  return { message, stack, identity }
}

/** A url without its query string and fragment (a reset link carries its token there). */
export function sanitizeUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const end = url.search(/[?#]/)
  const path = cap(end >= 0 ? url.slice(0, end) : url)
  // A token carried in the path (an invitation link) is withheld as well.
  return path.replace(/\/(invite|invites|reset-password|verify-email)\/[^/]+/g, '/$1/(token)')
}

/**
 * The raw error, bounded, for the server console only: its message and stack
 * capped and printed as text, so a request-sized value cannot make the
 * console's error formatting slow.
 */
export function boundedRawError(error: unknown): string {
  if (!(error instanceof Error)) return cap(String(error))
  return cap(`${error.name}: ${error.message}`) + '\n' + cap(error.stack ?? '')
}
