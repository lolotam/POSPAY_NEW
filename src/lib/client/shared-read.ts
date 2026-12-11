/**
 * The shared read helper of the shell.
 *
 * Several surfaces of the shell read the same thing: the module table is read
 * by the shell, the sidebar and the workspace renderer, the bell is mounted
 * more than once, and every component that checks a permission asks for the
 * effective permissions. Each of them used to ask the server on its own, so
 * one page load produced a burst of identical requests.
 *
 * The helper reads a JSON URL once for everybody:
 *   - the promise of a read in flight is shared: the second caller waits for
 *     the first answer instead of asking again;
 *   - a successful answer stays for three seconds, so a surface that mounts a
 *     moment later is served from it;
 *   - a failure is never kept: the next caller asks again;
 *   - the key carries the person, the company, the version of the branch
 *     scope, the method and the whole URL, so an answer is never served to
 *     another person, another company or another scope.
 *
 * A change that arrives while a read is in flight is not lost: a read that
 * started before the change is followed by exactly one more read.
 */

/** The person and the company a read belongs to. */
export interface SharedReadIdentity {
  /** The person the read is for. */
  userId?: string | null
  /** The company the read is for. */
  tenantId?: string | null
}

export interface SharedReadOptions {
  /** The method of the read (GET by default). */
  method?: string
  /**
   * Read again even when a young answer is cached. A change that just
   * happened asks for an answer that carries it.
   */
  fresh?: boolean
  /**
   * The moment the change that asked for the read happened. A read that
   * started after that moment already carries the change and is shared; a
   * read that started before it is followed by one more read.
   */
  since?: number
}

export interface SharedReadResult<T> {
  /** True when the server answered with a success status. */
  ok: boolean
  /** The status of the answer, 0 when the request never reached the server. */
  status: number
  /** The parsed body of a successful answer. */
  data: T | null
}

/** How long a successful answer is served before the server is asked again. */
export const SHARED_READ_TTL_MS = 3000

interface CacheEntry {
  /** The promise of the read in flight, if any. */
  inflight: Promise<SharedReadResult<unknown>> | null
  /** The moment the read in flight started. */
  startedAt: number
  /** The last successful answer and the moment it was read. */
  cached: { at: number; status: number; data: unknown } | null
  /** The one extra read that follows a read that started too early. */
  trailing: Promise<SharedReadResult<unknown>> | null
}

const entries = new Map<string, CacheEntry>()

/**
 * The version of the context the answers were read under.
 *
 * The context is the branch scope of the caller and the permissions of the
 * company: when it changes (a scope is narrowed, a permission is revoked), the
 * answers read under the old context may not be served any more, so the
 * version is part of the key of every read and a change forgets the answers.
 */
let contextVersion = 0
/** The person and the company of the last read, to spot a change. */
let currentPerson = ''

function ensureEntry(key: string): CacheEntry {
  let entry = entries.get(key)
  if (!entry) {
    entry = { inflight: null, startedAt: 0, cached: null, trailing: null }
    entries.set(key, entry)
  }
  return entry
}

function personKey(identity: SharedReadIdentity): string {
  return [identity.userId ?? '', identity.tenantId ?? ''].join('::')
}

/**
 * Reads the URL once for everybody who asks for the same thing.
 *
 * The answer of a read in flight is shared, and a young answer is served
 * without asking the server again. A fresh read asks for an answer that
 * carries a change that just happened: when the read in flight started after
 * that change, it is shared; when it started before, one more read follows it.
 */
export async function sharedRead<T>(
  identity: SharedReadIdentity,
  url: string,
  options: SharedReadOptions = {},
): Promise<SharedReadResult<T>> {
  const method = (options.method ?? 'GET').toUpperCase()
  const person = personKey(identity)

  // Another person (a new session, another company): nothing of the previous
  // one may be served any more.
  if (currentPerson !== '' && currentPerson !== person) {
    entries.clear()
  }
  currentPerson = person

  const key = [person, contextVersion, method, url].join('|')
  const entry = ensureEntry(key)
  const now = Date.now()

  if (options.fresh) {
    const since = options.since ?? now
    if (entry.inflight) {
      // The read in flight started after the change: it already carries it.
      if (entry.startedAt >= since) {
        return entry.inflight as Promise<SharedReadResult<T>>
      }
      // The read in flight started before the change: one more read follows.
      if (!entry.trailing) {
        entry.trailing = entry.inflight.then(
          () => startRead<T>(key, url, method),
          () => startRead<T>(key, url, method),
        )
      }
      return entry.trailing as Promise<SharedReadResult<T>>
    }
    return startRead<T>(key, url, method)
  }

  // A young answer is served as it is.
  if (entry.cached && now - entry.cached.at < SHARED_READ_TTL_MS) {
    return { ok: true, status: entry.cached.status, data: entry.cached.data as T }
  }
  // A read in flight is shared.
  if (entry.inflight) {
    return entry.inflight as Promise<SharedReadResult<T>>
  }
  return startRead<T>(key, url, method)
}

/** Asks the server and keeps the answer for a short while. */
function startRead<T>(key: string, url: string, method: string): Promise<SharedReadResult<T>> {
  const entry = ensureEntry(key)
  const startedAt = Date.now()

  const promise = (async (): Promise<SharedReadResult<T>> => {
    try {
      const response = method === 'GET' ? await fetch(url) : await fetch(url, { method })
      if (!response.ok) {
        // A refusal is not kept: the next caller asks again.
        return { ok: false, status: response.status, data: null }
      }
      const data = (await response.json()) as T
      const current = entries.get(key)
      if (current) {
        current.cached = { at: Date.now(), status: response.status, data }
      }
      return { ok: true, status: response.status, data }
    } catch {
      // A network failure is not kept either.
      return { ok: false, status: 0, data: null }
    }
  })()

  entry.inflight = promise as Promise<SharedReadResult<unknown>>
  entry.startedAt = startedAt
  entry.trailing = null

  void promise.then(() => {
    const current = entries.get(key)
    if (current && current.inflight === promise) {
      current.inflight = null
    }
  })

  return promise
}

/**
 * Forgets every answer and every read in flight.
 *
 * The session ends, the company changes, or the branch scope is narrowed:
 * nothing read before may be served after that.
 */
export function invalidateSharedReads(): void {
  entries.clear()
}

/**
 * Forgets the answers of one URL.
 *
 * A write changed what the URL answers, so the answer that was read before
 * may not be served any more.
 */
export function invalidateSharedRead(url: string, method = 'GET'): void {
  const suffix = ['|', method.toUpperCase(), '|', url].join('')
  for (const key of [...entries.keys()]) {
    if (key.endsWith(suffix)) entries.delete(key)
  }
}

/**
 * Announces that the context of the answers changed.
 *
 * The branch scope was narrowed, a permission was granted or revoked, or the
 * company changed: the answers read under the old context may not be served
 * any more, so the version changes and the answers are forgotten.
 */
export function bumpSharedReadContext(): void {
  contextVersion += 1
  invalidateSharedReads()
}

/** Test-only: forget every answer, the context version and the person. */
export function __resetSharedReadsForTests(): void {
  entries.clear()
  contextVersion = 0
  currentPerson = ''
}
