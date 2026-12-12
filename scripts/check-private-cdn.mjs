#!/usr/bin/env node
/**
 * Station 1.9c.v (item 1, review round 1 findings 2 and 4): prove that the
 * public CDN refuses the `private/` prefix of the bucket.
 *
 * The private objects of the attachments live in the same bucket as the public
 * ones, under `private/{slug}/...` (OD-A2 option 1). Their protection rests
 * on a configuration fact the code cannot assert: the public CDN must not
 * serve that prefix. This script checks that fact from outside, the way a
 * stranger would: unauthenticated requests to the public CDN base for keys
 * under `private/`, and every one of them has to be refused.
 *
 * It is READ-ONLY. It opens no database connection, it talks to no bucket API,
 * it writes no file and it changes nothing: the only traffic is the GET/HEAD
 * requests to the public CDN base, and only with the two methods it enforces
 * itself. The credentials of the bucket are never read.
 *
 * What a PASS rests on (review round 1, finding 2): the CDN refuses a key the
 * operator says EXISTS. 401 and 403 prove the rule. A 404 does not: a key that
 * is not on the CDN answers 404 whatever the rule is, so the run is
 * INCONCLUSIVE and never a PASS. The script therefore needs at least one
 * explicit key and probes it with a plain GET — no Range header, which a CDN
 * may answer differently from the request a stranger makes — and cancels the
 * body as soon as the headers are read, so a served object is never
 * downloaded. Anything else is a failure: a 2xx means the object is served to
 * anyone who has the key, a redirect may lead to a served object, and an
 * answer that never arrives (a network error) proves nothing.
 *
 * Usage:
 *   node scripts/check-private-cdn.mjs [--key key]... [key...] [--base url] [--method get|head] [--timeout ms]
 *
 *   --key      A key under `private/` (`private/acme/ab/x.png`) or the stored
 *              path of such a key (`/storage/private/acme/ab/x.png`). Repeatable.
 *              At least one key is required: without a key the script refuses
 *              to run. Pass the keys of real private objects — a PASS proves
 *              protection only for an object the CDN has.
 *   key        The same, given without the flag.
 *   --base     The public CDN base. Defaults to `R2_PUBLIC_URL`, the base the
 *              storage layer builds its public URLs from.
 *   --method   `get` (default, a plain GET) or `head`.
 *   --timeout  The timeout of one request in milliseconds (default 10000).
 *
 * Exit codes: 0 when every probed key was refused (401, 403), 1 when at least
 * one was served or not refused, 2 when the arguments or the configuration are
 * wrong, 3 when nothing was proven (every key answered 404).
 */

import { pathToFileURL } from 'node:url'

/** The methods this read-only check may use. Anything else is refused. */
export const ALLOWED_METHODS = ['GET', 'HEAD']

/** The statuses that prove the CDN refuses to serve the object. */
export const PROTECTED_STATUSES = [401, 403]

/** The statuses that prove nothing: the CDN does not have the key. */
export const INCONCLUSIVE_STATUSES = [404]

/** The default timeout of one request, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000

/** The exit code of a verdict. */
export const EXIT_CODES = { pass: 0, fail: 1, usage: 2, inconclusive: 3 }

// ---------------------------------------------------------------- arguments

/** The options of a run. */
export function parseArgs(argv) {
  const options = {
    keys: [],
    base: process.env.R2_PUBLIC_URL || '',
    method: 'get',
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--base') {
      const value = argv[index + 1]
      if (!value) throw new Error('--base needs a URL')
      options.base = value
      index += 1
      continue
    }
    if (arg === '--key') {
      const value = argv[index + 1]
      if (!value) throw new Error('--key needs a key under private/')
      options.keys.push(value)
      index += 1
      continue
    }
    if (arg === '--method') {
      const value = argv[index + 1]
      if (value !== 'get' && value !== 'head') throw new Error('--method needs get or head')
      options.method = value
      index += 1
      continue
    }
    if (arg === '--timeout') {
      const value = Number.parseInt(argv[index + 1] ?? '', 10)
      if (!Number.isInteger(value) || value <= 0) throw new Error('--timeout needs a positive number of milliseconds')
      options.timeoutMs = value
      index += 1
      continue
    }
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (arg.startsWith('--')) throw new Error(`Unknown argument: ${arg}`)
    options.keys.push(arg)
  }

  return options
}

// ------------------------------------------------------------------- the keys

/**
 * The object key of a probed value, or null when it is not a key under
 * `private/`.
 *
 * The check is about the private prefix: a value that names anything else is
 * refused rather than probed, so a mistake never asks the CDN for a public
 * object and never reports it as an exposed private one.
 */
export function normalizeKey(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (trimmed.startsWith('private/')) return trimmed
  if (trimmed.startsWith('/storage/private/')) return `private/${trimmed.slice('/storage/private/'.length)}`
  return null
}

/** The URLs the check requests, one per key. */
export function probeUrls(baseUrl, keys) {
  const base = (baseUrl || '').trim().replace(/\/+$/, '')
  if (!base) throw new Error('The public CDN base is not set: pass --base or set R2_PUBLIC_URL.')
  return keys.map((key) => `${base}/${key}`)
}

// ------------------------------------------------------------------ the check

/** The timeout signal of one request, when the runtime has one. */
function timeoutSignal(timeoutMs) {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(timeoutMs)
    : undefined
}

/**
 * Drop the body of an answer: the check reads the status line and the headers
 * and never a byte of the object, so a served object is not downloaded.
 */
async function cancelBody(response) {
  const body = response?.body
  if (!body || typeof body.cancel !== 'function') return
  try {
    await body.cancel()
  } catch {
    // The status was already read: a body that refuses to cancel changes
    // nothing about the verdict.
  }
}

/**
 * Ask the public CDN for the keys and report what it answered.
 *
 * @param input.baseUrl    The public CDN base
 * @param input.keys       The keys under `private/`, at least one
 * @param input.fetchImpl  The fetch to use (injected by the tests)
 * @param input.method     `GET` or `HEAD`; anything else throws
 * @param input.timeoutMs  The timeout of one request
 * @returns `{ ok, verdict, results, exposed, inconclusive, failed }`
 */
export async function checkPrivateCdn({
  baseUrl,
  keys,
  fetchImpl = fetch,
  method = 'GET',
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error('No key to probe: pass at least one key under private/ that you know exists.')
  }

  // Review round 1, finding 4: the read-only rule is enforced here and not
  // only in the CLI, so a direct caller cannot turn the check into a write.
  const requestMethod = String(method ?? '').toUpperCase()
  if (!ALLOWED_METHODS.includes(requestMethod)) {
    throw new Error(
      `Refusing to probe with "${method}": this check only reads, so the method is GET or HEAD.`
    )
  }

  const urls = probeUrls(baseUrl, keys)
  const results = []

  for (let index = 0; index < urls.length; index += 1) {
    const url = urls[index]
    const key = keys[index]
    const init = {
      method: requestMethod,
      // A redirect is never followed: the answer of the CDN itself decides,
      // and a redirect to a public object would hide a served key.
      redirect: 'manual',
      headers: {
        // No credential of any kind: this is the request of a stranger. No
        // Range header either (review round 1, finding 2): the plain GET is
        // the request a stranger makes, and the body is dropped below.
        'Cache-Control': 'no-cache',
      },
      signal: timeoutSignal(timeoutMs),
    }

    try {
      const response = await fetchImpl(url, init)
      const status = typeof response?.status === 'number' ? response.status : 0
      const location = response?.headers?.get?.('location') ?? null
      // The headers are read: the bytes are never read.
      await cancelBody(response)
      results.push({
        url,
        key,
        method: requestMethod,
        status,
        protected: PROTECTED_STATUSES.includes(status),
        exposed: status >= 200 && status < 300,
        inconclusive: INCONCLUSIVE_STATUSES.includes(status),
        location,
        error: null,
      })
    } catch (error) {
      results.push({
        url,
        key,
        method: requestMethod,
        status: null,
        protected: false,
        exposed: false,
        inconclusive: false,
        location: null,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const exposed = results.filter((result) => result.exposed)
  const inconclusive = results.filter((result) => result.inconclusive)
  const failed = results.filter(
    (result) => !result.protected && !result.exposed && !result.inconclusive
  )

  // A served key is a failure whatever the other keys answered. Without one, a
  // key the CDN does not have leaves the run inconclusive: nothing was proven.
  const verdict =
    exposed.length > 0 || failed.length > 0 ? 'fail' : inconclusive.length > 0 ? 'inconclusive' : 'pass'

  return {
    ok: verdict === 'pass',
    verdict,
    results,
    exposed,
    inconclusive,
    failed,
  }
}

// ------------------------------------------------------------------- the run

/** The exit code of a report. */
export function exitCodeOf(report) {
  if (report.verdict === 'pass') return EXIT_CODES.pass
  if (report.verdict === 'inconclusive') return EXIT_CODES.inconclusive
  return EXIT_CODES.fail
}

/** The report of a run. */
export function formatReport(report) {
  const lines = []
  lines.push(`Probed ${report.results.length} key(s) under private/:`)
  for (const result of report.results) {
    lines.push(
      result.error
        ? `  ERROR  ${result.method} ${result.url} (${result.error})`
        : `  ${String(result.status).padEnd(6)} ${result.method} ${result.url}`
    )
  }

  lines.push('')
  if (report.verdict === 'pass') {
    lines.push('PASS: the public CDN refused every probed private key.')
    return lines
  }

  if (report.exposed.length > 0) {
    lines.push(`FAIL: the public CDN served ${report.exposed.length} private key(s):`)
    for (const result of report.exposed) lines.push(`  - ${result.url}`)
  }
  if (report.failed.length > 0) {
    lines.push(`FAIL: ${report.failed.length} request(s) were not refused (401, 403):`)
    for (const result of report.failed) {
      lines.push(
        result.error
          ? `  - ${result.url} (network error: ${result.error})`
          : `  - ${result.url} (status ${result.status}${result.location ? `, location ${result.location}` : ''})`
      )
    }
  }
  if (report.exposed.length > 0 || report.failed.length > 0) {
    lines.push('The private prefix is not protected by the public CDN.')
    return lines
  }

  // Only keys the CDN does not have are left: a 404 says nothing about the
  // rule, so the run proves nothing (review round 1, finding 2).
  lines.push(
    `INCONCLUSIVE: ${report.inconclusive.length} of ${report.results.length} probed key(s) answered 404 (key not found on CDN), so protection is not proven for them.`
  )
  for (const result of report.inconclusive) {
    lines.push(
      `  - ${result.url} (status ${result.status}: key not found on CDN, cannot prove protection)`
    )
  }
  lines.push('Re-run with --key for an object you know exists under private/.')
  return lines
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(
      'Usage: node scripts/check-private-cdn.mjs [--key key]... [key...] [--base url] [--method get|head] [--timeout ms]'
    )
    console.log('Read-only: unauthenticated GET/HEAD requests to the public CDN base for keys under private/.')
    console.log('Exit codes: 0 refused, 1 served or not refused, 2 bad arguments, 3 inconclusive (404).')
    return
  }

  // Review round 1, finding 2: no synthetic key. A key that does not exist
  // answers 404 whatever the rule is, so probing one could only ever produce a
  // green light that proves nothing.
  if (options.keys.length === 0) {
    throw new Error(
      'Refusing to run without a key: pass --key private/<slug>/<...>/<file> for an object you know exists under private/. A PASS proves protection only for a key the CDN has.'
    )
  }

  const keys = options.keys.map((value) => {
    const key = normalizeKey(value)
    if (!key) {
      throw new Error(
        `Refusing to probe "${value}": pass a key under private/ (private/acme/ab/x.png) or its stored path (/storage/private/acme/ab/x.png).`
      )
    }
    return key
  })

  const report = await checkPrivateCdn({
    baseUrl: options.base,
    keys,
    method: options.method.toUpperCase(),
    timeoutMs: options.timeoutMs,
  })

  for (const line of formatReport(report)) console.log(line)
  process.exitCode = exitCodeOf(report)
}

// The module is importable (the tests read the helpers without running
// anything): the run starts only when the file is the entry point.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = EXIT_CODES.usage
  })
}
