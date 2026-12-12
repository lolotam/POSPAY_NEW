#!/usr/bin/env node
/**
 * Station 1.9c.v (item 1): prove that the public CDN refuses the `private/`
 * prefix of the bucket.
 *
 * The private objects of the attachments live in the same bucket as the public
 * ones, under `private/{slug}/...` (OD-A2 option 1). Their protection rests
 * on a configuration fact the code cannot assert: the public CDN must not
 * serve that prefix. This script checks that fact from outside, the way a
 * stranger would: unauthenticated requests to the public CDN base for a few
 * `private/...` keys, and every one of them has to be refused.
 *
 * It is READ-ONLY. It opens no database connection, it talks to no bucket API,
 * it writes no file and it changes nothing: the only traffic is the HEAD/GET
 * requests to the public CDN base. The credentials of the bucket are never
 * read.
 *
 * A request is refused when the CDN answers 401, 403 or 404. Anything else is
 * a failure: a 2xx means the object is served to anyone who has the key, a
 * redirect may lead to a served object, and an answer that never arrives (a
 * network error) proves nothing.
 *
 * Usage:
 *   node scripts/check-private-cdn.mjs [key...] [--base url] [--method get|head] [--timeout ms]
 *
 *   key        A key under `private/` (`private/acme/ab/x.png`) or the stored
 *              path of such a key (`/storage/private/acme/ab/x.png`). Repeatable.
 *              Without a key, a synthetic probe key is used and the report says
 *              so: a 404 for a key that does not exist proves nothing about an
 *              object that does. Pass the keys of real private objects.
 *   --base     The public CDN base. Defaults to `R2_PUBLIC_URL`, the base the
 *              storage layer builds its public URLs from.
 *   --method   `get` (default, with a one-byte range) or `head`.
 *   --timeout  The timeout of one request in milliseconds (default 10000).
 *
 * Exit codes: 0 when every request was refused, 1 when at least one was not,
 * 2 when the arguments or the configuration are wrong.
 */

import { pathToFileURL } from 'node:url'

/** The statuses that prove the CDN did not serve the object. */
export const REFUSED_STATUSES = [401, 403, 404]

/** The key that is probed when the caller names none. */
export const SYNTHETIC_KEY_PREFIX = 'private/__cdn-check__/'

/** The default timeout of one request, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000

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
 * Ask the public CDN for the keys and report what it answered.
 *
 * @param input.baseUrl    The public CDN base
 * @param input.keys       The keys under `private/`
 * @param input.fetchImpl  The fetch to use (injected by the tests)
 * @param input.method     `GET` or `HEAD`
 * @param input.timeoutMs  The timeout of one request
 * @returns `{ ok, synthetic, results, exposed, notRefused }`
 */
export async function checkPrivateCdn({
  baseUrl,
  keys,
  fetchImpl = fetch,
  method = 'GET',
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (!Array.isArray(keys) || keys.length === 0) {
    throw new Error('No key to probe: pass at least one key under private/.')
  }

  const urls = probeUrls(baseUrl, keys)
  const results = []

  for (let index = 0; index < urls.length; index += 1) {
    const url = urls[index]
    const key = keys[index]
    const init = {
      method,
      // A redirect is never followed: the answer of the CDN itself decides,
      // and a redirect to a public object would hide a served key.
      redirect: 'manual',
      headers: {
        // No credential of any kind: this is the request of a stranger.
        'Cache-Control': 'no-cache',
        ...(method === 'GET' ? { Range: 'bytes=0-0' } : {}),
      },
      signal: timeoutSignal(timeoutMs),
    }

    try {
      const response = await fetchImpl(url, init)
      const status = typeof response?.status === 'number' ? response.status : 0
      results.push({
        url,
        key,
        method,
        status,
        refused: REFUSED_STATUSES.includes(status),
        exposed: status >= 200 && status < 300,
        location: response?.headers?.get?.('location') ?? null,
        error: null,
      })
    } catch (error) {
      results.push({
        url,
        key,
        method,
        status: null,
        refused: false,
        exposed: false,
        location: null,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const exposed = results.filter((result) => result.exposed)
  const notRefused = results.filter((result) => !result.refused)

  return {
    ok: notRefused.length === 0,
    results,
    exposed,
    notRefused,
  }
}

// ------------------------------------------------------------------- the run

/** The synthetic key of a run that names none. */
function syntheticKey() {
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.txt`
  return `${SYNTHETIC_KEY_PREFIX}${suffix}`
}

/** The report of a run. */
export function formatReport(report, { synthetic = false } = {}) {
  const lines = []
  lines.push(`Probed ${report.results.length} key(s) under private/:`)
  for (const result of report.results) {
    lines.push(
      result.error
        ? `  ERROR  ${result.method} ${result.url} (${result.error})`
        : `  ${String(result.status).padEnd(6)} ${result.method} ${result.url}`
    )
  }

  if (synthetic) {
    lines.push('')
    lines.push(
      'NOTE: the key was synthetic. A 404 for a key that does not exist proves nothing about an'
    )
    lines.push('object that does: re-run with the keys of real private objects.')
  }

  lines.push('')
  if (report.ok) {
    lines.push('PASS: the public CDN refused every probed private key.')
    return lines
  }

  if (report.exposed.length > 0) {
    lines.push(`FAIL: the public CDN served ${report.exposed.length} private key(s):`)
    for (const result of report.exposed) lines.push(`  - ${result.url}`)
  }
  const other = report.notRefused.filter((result) => !result.exposed)
  if (other.length > 0) {
    lines.push(`FAIL: ${other.length} request(s) were not refused (401, 403, 404):`)
    for (const result of other) {
      lines.push(
        result.error
          ? `  - ${result.url} (network error: ${result.error})`
          : `  - ${result.url} (status ${result.status}${result.location ? `, location ${result.location}` : ''})`
      )
    }
  }
  lines.push('The private prefix is not protected by the public CDN.')
  return lines
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('Usage: node scripts/check-private-cdn.mjs [key...] [--base url] [--method get|head] [--timeout ms]')
    console.log('Read-only: unauthenticated HEAD/GET requests to the public CDN base for keys under private/.')
    return
  }

  let keys = options.keys.map((value) => {
    const key = normalizeKey(value)
    if (!key) {
      throw new Error(
        `Refusing to probe "${value}": pass a key under private/ (private/acme/ab/x.png) or its stored path (/storage/private/acme/ab/x.png).`
      )
    }
    return key
  })

  const synthetic = keys.length === 0
  if (synthetic) keys = [syntheticKey()]

  const report = await checkPrivateCdn({
    baseUrl: options.base,
    keys,
    method: options.method.toUpperCase(),
    timeoutMs: options.timeoutMs,
  })

  for (const line of formatReport(report, { synthetic })) console.log(line)
  if (!report.ok) process.exitCode = 1
}

// The module is importable (the tests read the helpers without running
// anything): the run starts only when the file is the entry point.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 2
  })
}
