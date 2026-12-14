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
const UNPRINTABLE = '(unprintable thrown value)'

// A token carried in a path segment (an invitation, a reset link, a payment
// reference) is withheld. The segment runs to the next slash or space, so no
// part of the token is left behind.
const TOKEN_PATH = /\/(invites|invite|reset-password|verify-email|pay)\/[^\s/]+/g
// A url inside a text: it runs to the next space or quote, so a query that
// holds parentheses or brackets (an IPv6 host, "?note=(x)") is read whole.
const EMBEDDED_URL = /https?:\/\/[^\s<>"'`]+/gi
// A query or a fragment that is not part of a url is cut up to the next space,
// but only when it carries parameters (a "=" or a "&"): an ordinary number
// sign or question mark ("order #1234", "item#5") is text.
const QUERY_RUN = /[?#](?=\S*[=&])\S*/g

// SEC-AILOG M6: the only fields of a browser info that may be stored.
const BROWSER_FIELDS = ['userAgent', 'language', 'platform', 'screen', 'viewport', 'timezone'] as const
const BROWSER_SIZE_FIELDS = ['screen', 'viewport'] as const
const MAX_FIELD = 200
const MAX_BROWSER_INFO = 2000

type Fields = Partial<Record<(typeof PG_FIELDS)[number], string>>

function cap(text: string): string {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text
}

/**
 * The text of a thrown value, whatever it is: a value with no prototype
 * (Object.create(null)) cannot be converted to a primitive, so it is reported
 * as such instead of throwing inside the logger.
 */
function safeText(value: unknown): string {
  try {
    return String(value)
  } catch {
    return UNPRINTABLE
  }
}

/** The stack of an error, or an empty text when reading it throws. */
function safeStack(error: Error): string {
  try {
    return String(error.stack ?? '')
  } catch {
    return ''
  }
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

/**
 * The class of a link, read from its constructor: its name may be the generic
 * one. The read is guarded: an error-like value may define `constructor` or
 * `name` as a getter that throws, and the logger must not throw with it.
 */
function classNameOf(link: unknown): string {
  try {
    const ctor = (link as { constructor?: unknown } | null)?.constructor
    const name = typeof ctor === 'function' ? (ctor as { name?: unknown }).name : undefined
    return typeof name === 'string' && name ? name : 'Error'
  } catch {
    return 'Error'
  }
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
  // everything after the opening of the value is withheld. Postgres may write
  // the column without a space, so the match is /Key\s*\(/.
  const key = text.search(/Key\s*\(/)
  const eq = key >= 0 ? text.indexOf(')=(', key) : -1
  if (eq >= 0) text = `${text.slice(0, eq)})=(withheld)`
  text = dropParamsBlocks(text)
  // A url quoted in the text is cut like any other url: no query, no fragment,
  // no token in its path.
  text = sanitizeUrlsInText(text)
  // Any other text that reads as SQL is withheld whole.
  if (looksLikeSql(text)) return '(message withheld: it quotes SQL)'
  return text.trim()
}

const PARAMS_LINE = /^\s*params:/i
// The labelled fields Postgres writes next to the text of an error: only one
// of them ends a params block, every other line belongs to the block.
const PG_FIELD_LINE = /^\s*(code|detail|hint|where|schema|table|column|constraint):/i

/**
 * Removes a params block: every params line, wherever it stands, and every
 * line that follows it until one of the labelled Postgres fields, or the end
 * of the text. A line inside a value whose quote is still open belongs to
 * the block even when it reads like a field.
 */
function dropParamsBlocks(text: string): string {
  const kept: string[] = []
  let inBlock = false
  let quote: string | null = null
  for (const line of text.split('\n')) {
    if (PARAMS_LINE.test(line)) {
      inBlock = true
      quote = quoteAfter(line, quote)
      continue
    }
    if (!inBlock) {
      kept.push(line)
      continue
    }
    if (quote === null && PG_FIELD_LINE.test(line)) {
      inBlock = false
      quote = null
      kept.push(line)
      continue
    }
    quote = quoteAfter(line, quote)
  }
  return kept.join('\n')
}

/** The quote still open at the end of a line, or null when every quote is closed. */
function quoteAfter(line: string, open: string | null): string | null {
  let current = open
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    if (char === '\\') {
      index++
      continue
    }
    if (current === null) {
      if (char === '"' || char === "'" || char === '`') current = char
    } else if (char === current) {
      current = null
    }
  }
  return current
}

const STATEMENT_WORDS = new Set(['select', 'insert', 'update', 'delete', 'with'])
const CLAUSE_WORDS = new Set(['from', 'into', 'set', 'values', 'where', 'returning', 'join'])
const SQL_PUNCTUATION = new Set(["'", '"', '`', '*'])
/** How many words may stand between a statement keyword and its clause word. */
const MAX_CLAUSE_GAP = 3
/** How far back the label of a field may run before its colon. */
const MAX_LABEL = 64

/**
 * Whether the text reads as SQL.
 *
 * A statement keyword counts only when it opens the text, a line, a quoted or
 * parenthesised text ("\"SELECT ...\"", "(select * from t)") or a labelled
 * field ("bad: SELECT ..."), so a keyword inside a sentence stays prose:
 * "Cannot delete 'x' from cart" and "Can't select 'Cash' on checkout" are bug
 * reports, not statements. From such a keyword the text is SQL when:
 *   - what follows it, blanks and new lines included, is a quote, a star or a
 *     placeholder ("SELECT 'x'", "SELECT\n'x'", "select *", "select $1"); or
 *   - a clause word follows it within MAX_CLAUSE_GAP words, and that clause
 *     word is followed by a name, a quoted name, a star or an opening
 *     parenthesis ("from users", "where id = 1", "into t (...)").
 * An apostrophe inside a word is never that quote: the quote has to follow
 * the keyword itself. The words are read one by one and every look-around is
 * one bounded scan, so the pass is linear and nothing backtracks.
 */
function looksLikeSql(text: string): boolean {
  const lower = text.toLowerCase()
  const words = /[a-z_]+/g
  let statementOpen = false
  let gap = 0
  for (;;) {
    const match = words.exec(lower)
    if (!match) break
    const word = match[0]
    const start = match.index
    if (STATEMENT_WORDS.has(word)) {
      if (!opensStatement(text, start)) continue
      if (startsSqlToken(text, start + word.length)) return true
      statementOpen = true
      gap = 0
      continue
    }
    if (!statementOpen) continue
    if (CLAUSE_WORDS.has(word)) {
      if (gap <= MAX_CLAUSE_GAP && startsClause(text, start + word.length)) return true
      statementOpen = false
      continue
    }
    gap++
  }
  return false
}

/** Whether a statement keyword opens the text, a line, a quoted text or a labelled field. */
function opensStatement(text: string, index: number): boolean {
  let before = index - 1
  while (before >= 0 && (text[before] === ' ' || text[before] === '\t')) before--
  if (before < 0 || text[before] === '\n') return true
  // A statement quoted or parenthesised inside the text: `"SELECT ..."`,
  // `(select * from t)`. The keyword has to stand right after the opening
  // mark, so the apostrophe of "Can't select 'Cash'" opens nothing.
  if (text[before] === '"' || text[before] === "'" || text[before] === '`' || text[before] === '(') return true
  if (text[before] !== ':') return false
  let label = before - 1
  while (label >= 0 && before - label <= MAX_LABEL && /[A-Za-z0-9_ .-]/.test(text[label])) label--
  return label < before - 1
}

/** Whether what follows a statement keyword belongs to a statement, not to prose. */
function startsSqlToken(text: string, from: number): boolean {
  let index = from
  while (index < text.length && /\s/.test(text[index])) index++
  const next = text[index]
  if (next === undefined) return false
  if (SQL_PUNCTUATION.has(next)) return true
  return next === '$' && /[0-9]/.test(text[index + 1] ?? '')
}

/** Whether what follows a clause word reads as a clause: a name, a quoted name, a star or a parenthesis. */
function startsClause(text: string, from: number): boolean {
  let index = from
  while (index < text.length && /\s/.test(text[index])) index++
  const next = text[index]
  if (next === undefined) return false
  if (next === '"' || next === '`' || next === '*' || next === '(') return true
  return /[A-Za-z_]/.test(next)
}

/**
 * The frame lines of a stack, read after the end of the original message.
 * The stack is accepted only when it starts with the header of the error
 * ("${name}: ${message}"): a stack with any other header yields no frames
 * rather than lines of the message read as frames. A frame may name a page
 * url, so every kept line goes through the url sanitizer.
 */
function framesOf(error: Error): string[] {
  const stack = error.stack
  if (!stack) return []
  // The header has to be the whole first line: "Error: booming" is not the
  // header of a message that says "boom".
  const header = `${error.name}: ${error.message}`
  if (!stack.startsWith(header)) return []
  const body = stack.slice(header.length)
  if (body !== '' && !body.startsWith('\n')) return []
  return cap(body)
    .split('\n')
    .filter((line) => /^ {4}at \S/.test(line))
    .slice(0, 30)
    .map((line) => sanitizeUrlsInText(line))
}

/** Sanitizes a thrown value into the message, stack and identity that may be stored and analysed. */
export function sanitizeError(error: unknown): SanitizedError {
  if (!(error instanceof Error)) {
    const message = sanitizeErrorMessage(safeText(error))
    return { message, identity: message }
  }

  const chain = chainOf(error)
  let message: string
  let identity: string
  const databaseLinks = chain.filter(isDatabaseError)
  if (databaseLinks.length > 0) {
    const fields = databaseFields(databaseLinks)
    const summary = PG_FIELDS.filter((field) => fields[field]).map((field) => `${field}=${fields[field]}`).join(' ')
    // The class is read from the constructor: a DrizzleQueryError leaves its
    // name at 'Error', and the class is what tells the errors apart.
    const className = classNameOf(databaseLinks[0])
    message = `${className}: Database error${summary ? ` [${summary}]` : ''} (SQL, parameters and values withheld)`
    const query = queryText(chain)
    identity = query
      ? `${className}:${summary}:${crypto.createHash('sha256').update(query).digest('hex')}`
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
  // A token carried in the path (an invitation link, a payment reference) is
  // withheld as well.
  return path.replace(TOKEN_PATH, '/$1/(token)')
}

/**
 * The urls quoted in a text, cut like any other url: no query, no fragment, no
 * token in the path. Each line is read on its own, so a url never spans two
 * lines of a stack.
 */
export function sanitizeUrlsInText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(EMBEDDED_URL, (url) => sanitizeUrl(url) ?? '')
        .replace(TOKEN_PATH, '/$1/(token)')
        .replace(QUERY_RUN, ''),
    )
    .join('\n')
}

/**
 * The browser info of a client error report, reduced to what carries no data of
 * the person: six names, each a string of at most MAX_FIELD characters, or a
 * numeric width and height for the screen and the viewport. Every other field
 * is dropped, and the serialized object stays under MAX_BROWSER_INFO
 * characters.
 */
export function sanitizeBrowserInfo(input: unknown): Record<string, unknown> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const source = input as Record<string, unknown>
  const safe: Record<string, unknown> = {}

  for (const field of BROWSER_FIELDS) {
    const value = source[field]
    if (typeof value === 'string') {
      const text = value.slice(0, MAX_FIELD)
      if (text) safe[field] = text
      continue
    }
    const mayCarrySize = (BROWSER_SIZE_FIELDS as readonly string[]).includes(field)
    if (mayCarrySize && value && typeof value === 'object' && !Array.isArray(value)) {
      const size = sizeOf(value as Record<string, unknown>)
      if (size) safe[field] = size
    }
  }

  const keys = Object.keys(safe)
  while (keys.length > 0 && JSON.stringify(safe).length > MAX_BROWSER_INFO) {
    delete safe[keys.pop() as string]
  }
  return keys.length > 0 ? safe : null
}

/** The numeric width and height of a screen or a viewport, and nothing else. */
function sizeOf(value: Record<string, unknown>): { width?: number; height?: number } | null {
  const size: { width?: number; height?: number } = {}
  for (const key of ['width', 'height'] as const) {
    const measure = value[key]
    if (typeof measure === 'number' && Number.isFinite(measure)) size[key] = measure
  }
  return size.width !== undefined || size.height !== undefined ? size : null
}

/**
 * The raw error, bounded, for the server console only: its message and stack
 * capped and printed as text, so a request-sized value cannot make the
 * console's error formatting slow.
 */
export function boundedRawError(error: unknown): string {
  if (!(error instanceof Error)) return cap(safeText(error))
  return cap(`${safeText(error.name)}: ${safeText(error.message)}`) + '\n' + cap(safeStack(error))
}
