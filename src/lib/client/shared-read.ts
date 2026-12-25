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
 *   - a failure is never kept: the next caller asks again, and a refusal
 *     drops the last success of the same key, so a revoked permission is not
 *     served from the cache;
 *   - the key carries the person, the company, the version of the branch
 *     scope, the method and the whole URL, so an answer is never served to
 *     another person, another company or another scope. A surface may also
 *     ask for a partition of its own, so two memberships of the same person
 *     never share an answer or a read in flight.
 *
 * A change that arrives while a read is in flight is not lost: a read that
 * started before the change is followed by exactly one more read.
 *
 * An answer that arrives late never overwrites a newer one: every entry and
 * every read carry a token, and only the answer of the read that is still the
 * current one may be written. The read that follows a read in flight checks
 * the context before it starts: when the context changed in the meantime, the
 * answer of the old context may not be read any more, and the read is
 * dropped.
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
  /**
   * Extra identity dimensions that partition the answers and the reads in
   * flight of this request.
   *
   * The partition enters the cache key before the method and the URL, so two
   * partitions never share an answer or a read in flight, while the key still
   * ends with the method and the URL: invalidateSharedRead keeps forgetting
   * every partition of the URL it is asked for. The partition neither changes
   * the person of the global cache nor enters the URL, and an absent
   * partition keeps the key of the reads that do not ask for one.
   */
  keyPartition?: string
}

export interface SharedReadResult<T> {
  /** True when the server answered with a success status. */
  ok: boolean
  /** The status of the answer, 0 when the request never reached the server. */
  status: number
  /** The parsed body of a successful answer. */
  data: T | null
  /**
   * The moment the read that produced the answer started.
   *
   * The answers are ordered by the moment their read started, not by the
   * moment they arrived: a read that started later knows more than a read
   * that started earlier, even when it answers first. A surface that reads
   * the same thing twice uses this to let the newer read win.
   */
  startedAt: number
  /**
   * Set when the answer may not be used: the read was superseded.
   *
   *   - 'invalidated': the answer was forgotten before it arrived (a write
   *     changed the URL, the session ended, the context of the shell
   *     changed). The answer belongs to a context that does not exist any
   *     more, so the caller may not write it.
   *   - 'context': the read that follows a change was not started, because
   *     the context of the shell changed in the meantime. The change the
   *     read was asked for is still waiting.
   */
  superseded?: 'invalidated' | 'context'
}

/** How long a successful answer is served before the server is asked again. */
export const SHARED_READ_TTL_MS = 3000

interface CacheEntry {
  /**
   * The identity of the entry. A new entry is a new one, so an answer of an
   * entry that was forgotten never lands in the entry that replaced it.
   */
  id: number
  /** The promise of the read in flight, if any. */
  inflight: Promise<SharedReadResult<unknown>> | null
  /** The moment the read in flight started. */
  startedAt: number
  /**
   * The token of the read in flight. A read that is not the current one may
   * not write its answer.
   */
  readToken: number
  /** The last successful answer and the moment it was read. */
  cached: { at: number; status: number; data: unknown } | null
  /** The one extra read that follows a read that started too early. */
  trailing: Promise<SharedReadResult<unknown>> | null
}

const entries = new Map<string, CacheEntry>()
/** The identity of the entries never repeats. */
let entryCounter = 0
/** The token of the reads never repeats. */
let readCounter = 0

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
    entry = {
      id: ++entryCounter,
      inflight: null,
      startedAt: 0,
      readToken: 0,
      cached: null,
      trailing: null,
    }
    entries.set(key, entry)
  }
  return entry
}

function personKey(identity: SharedReadIdentity): string {
  return [identity.userId ?? '', identity.tenantId ?? ''].join('::')
}

/**
 * Drops the answers that nobody reads any more.
 *
 * Every URL the shell reads is a key of the cache, and every conversation and
 * every page of older messages is a new one. The answers that are older than
 * their lifetime are dropped on the next read, so the cache does not grow for
 * the whole life of the session.
 */
function sweep(now: number): void {
  for (const [key, entry] of entries) {
    if (entry.inflight || entry.trailing) continue
    const at = entry.cached?.at
    if (at === undefined || now - at >= SHARED_READ_TTL_MS) {
      entries.delete(key)
    }
  }
}

/** The answer of a read that may not be used any more. */
function dropped<T>(superseded: 'invalidated' | 'context'): SharedReadResult<T> {
  return { ok: false, status: 0, data: null, startedAt: 0, superseded }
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

  const now = Date.now()
  // The answers nobody reads any more are dropped.
  sweep(now)

  // The partition sits before the method and the URL, and no partition keeps
  // the key as it was. The encoded partition cannot introduce a separator of
  // its own into the key.
  const keyParts = [person, String(contextVersion)]
  if (options.keyPartition) keyParts.push(encodeURIComponent(options.keyPartition))
  keyParts.push(method, url)
  const key = keyParts.join('|')
  const entry = ensureEntry(key)

  if (options.fresh) {
    const since = options.since ?? now
    if (entry.inflight) {
      // The read in flight started after the change: it already carries it.
      if (entry.startedAt >= since) {
        return entry.inflight as Promise<SharedReadResult<T>>
      }
      // The read in flight started before the change: one more read follows.
      if (!entry.trailing) {
        const entryId = entry.id
        const version = contextVersion
        entry.trailing = entry.inflight.then(
          () => startTrailingRead<T>(key, url, method, entryId, version),
          () => startTrailingRead<T>(key, url, method, entryId, version),
        )
      }
      return entry.trailing as Promise<SharedReadResult<T>>
    }
    return startRead<T>(key, url, method)
  }

  // A young answer is served as it is.
  if (entry.cached && now - entry.cached.at < SHARED_READ_TTL_MS) {
    return {
      ok: true,
      status: entry.cached.status,
      data: entry.cached.data as T,
      startedAt: entry.cached.at,
    }
  }
  // A read in flight is shared.
  if (entry.inflight) {
    return entry.inflight as Promise<SharedReadResult<T>>
  }
  return startRead<T>(key, url, method)
}

/**
 * Starts the read that follows a read that started too early.
 *
 * The context of the read is checked before it starts: when the session, the
 * company or the scope changed in the meantime, the answer of the old
 * context may not be read any more, and the read is dropped instead of
 * answering the caller of the old context with the data of the new one.
 */
function startTrailingRead<T>(
  key: string,
  url: string,
  method: string,
  entryId: number,
  version: number,
): Promise<SharedReadResult<T>> {
  // The context of the shell changed: the read that follows the change is
  // not started under the old context. The caller learns that the change it
  // was waiting for is still waiting.
  if (contextVersion !== version) return Promise.resolve(dropped<T>('context'))
  const current = entries.get(key)
  if (!current || current.id !== entryId) return Promise.resolve(dropped<T>('invalidated'))
  return startRead<T>(key, url, method)
}

/** Asks the server and keeps the answer for a short while. */
function startRead<T>(key: string, url: string, method: string): Promise<SharedReadResult<T>> {
  const entry = ensureEntry(key)
  const entryId = entry.id
  const readToken = ++readCounter
  const versionAtStart = contextVersion
  entry.readToken = readToken
  const startedAt = Date.now()

  const promise = (async (): Promise<SharedReadResult<T>> => {
    try {
      const response = method === 'GET' ? await fetch(url) : await fetch(url, { method })
      const current = entries.get(key)
      // The entry of this read is still the one of the key: the answer
      // belongs to the context the read was made under.
      const alive = !!current && current.id === entryId
      // Only the answer of the read that is still the current one is written:
      // a late answer never overwrites a newer one.
      const isCurrent = alive && current.readToken === readToken
      if (!alive) {
        // The entry was forgotten while the read was on its way: the answer
        // belongs to a context that does not exist any more, so the caller
        // may not write it.
        return { ok: false, status: 0, data: null, startedAt, superseded: 'invalidated' }
      }
      if (!response.ok) {
        // A refusal is not kept: the last success of the same key may not be
        // served any more, the permission behind it may be gone.
        if (isCurrent) current.cached = null
        return { ok: false, status: response.status, data: null, startedAt }
      }
      const data = (await response.json()) as T
      // Reading the body takes time: the session, the company or the scope
      // may have changed meanwhile, so the read is checked once more.
      const after = entries.get(key)
      if (contextVersion !== versionAtStart || !after || after.id !== entryId) {
        return { ok: false, status: 0, data: null, startedAt, superseded: 'invalidated' }
      }
      if (after.readToken === readToken) {
        after.cached = { at: Date.now(), status: response.status, data }
      }
      return { ok: true, status: response.status, data, startedAt }
    } catch {
      // A network failure is not kept either.
      const current = entries.get(key)
      if (current && current.id === entryId && current.readToken === readToken) {
        current.cached = null
      }
      return { ok: false, status: 0, data: null, startedAt }
    }
  })()

  entry.inflight = promise as Promise<SharedReadResult<unknown>>
  entry.startedAt = startedAt
  entry.trailing = null

  void promise.then(() => {
    const current = entries.get(key)
    if (current && current.id === entryId && current.inflight === promise) {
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

/** The version of the context the answers are read under. */
export function getSharedReadContextVersion(): number {
  return contextVersion
}

/** The number of the answers the shell keeps in memory. */
export function getSharedReadEntryCount(): number {
  return entries.size
}

/** Test-only: forget every answer, the context version and the person. */
export function __resetSharedReadsForTests(): void {
  entries.clear()
  contextVersion = 0
  currentPerson = ''
  entryCounter = 0
  readCounter = 0
}
