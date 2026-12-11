#!/usr/bin/env node
/**
 * Station 1.9c, part C (R-C2): derive the company-only list.
 *
 * The list of the screens a branch-limited person may not open is generated,
 * never hand-written: a screen is listed only when EVERY API call it makes is
 * a handler the manifest classifies C (company-only). A screen that mixes a C
 * call with a call the person may make stays visible (R-C7).
 *
 * Inputs:
 *   - src/lib/branches/scope-coverage.ts (HANDLER_DISPOSITIONS, the manifest);
 *   - every page file under src/app/c (the fetch('/api/...') calls of the screens).
 *
 * Output:
 *   - src/lib/navigation/company-only.ts (committed, generated);
 *   - `--print` writes the same data as JSON on stdout and writes no file, so
 *     the ratchet can compare the committed file with the generator;
 *   - `--report` writes the mixed and the unresolved screens on stderr.
 *
 * Usage: node scripts/generate-company-only.mjs [--print] [--report]
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const MANIFEST_FILE = path.join(REPO_ROOT, 'src', 'lib', 'branches', 'scope-coverage.ts')
const PAGES_ROOT = path.join(REPO_ROOT, 'src', 'app', 'c')
const OUTPUT_FILE = path.join(REPO_ROOT, 'src', 'lib', 'navigation', 'company-only.ts')

/**
 * The first path segment of a route that has no person of a company behind it
 * (src/lib/branches/handler-enumeration.ts). Such a call carries no branch
 * scope of a person, so it is neither C nor a reason to keep a screen.
 */
const SYSTEM_ROUTE_GROUPS = new Set([
  'sys-control',
  'account',
  'billing',
  'cron',
  'c',
  'auth',
  'payments',
  'client-errors',
  'public',
])

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']

/** The marker of a dynamic segment of a URL written in a page. */
const DYNAMIC = '\u0001'

function read(file) {
  return fs.readFileSync(file, 'utf8')
}

/** The handler keys of the manifest, with their disposition. */
function readManifest() {
  const source = read(MANIFEST_FILE)
  const entries = new Map()
  const pattern = /['"](src\/app\/api\/[^'"]+?)['"]\s*:\s*\{\s*d:\s*'([A-Z])'/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    entries.set(match[1], match[2])
  }
  return entries
}

/** The route files of the manifest, with the disposition of each method. */
function readRoutes(manifest) {
  const routes = new Map()
  for (const [key, disposition] of manifest) {
    const index = key.lastIndexOf('#')
    if (index === -1) continue
    const file = key.slice(0, index)
    const method = key.slice(index + 1)
    if (!HTTP_METHODS.includes(method)) continue
    if (!routes.has(file)) routes.set(file, new Map())
    routes.get(file).set(method, disposition)
  }
  return routes
}

/** The path segments a route file answers. */
function routeSegments(file) {
  return file
    .slice('src/app/api/'.length)
    .replace(/\/route\.tsx?$/, '')
    .split('/')
    .filter(Boolean)
}

/** Every page file under src/app/c, relative to the repository root. */
function collectPages(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      collectPages(full, results)
    } else if (entry.name === 'page.tsx' || entry.name === 'page.ts') {
      results.push(full)
    }
  }
  return results
}

/** Remove the comments, so a commented URL is not read as a call. */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
}

/** The `fetch(...)` calls of a source, with the position of their closing parenthesis. */
function fetchCalls(source) {
  const calls = []
  let index = source.indexOf('fetch(')
  while (index !== -1) {
    const open = index + 'fetch'.length
    let depth = 0
    let cursor = open
    while (cursor < source.length) {
      const char = source[cursor]
      if (char === '(' || char === '[' || char === '{') depth += 1
      else if (char === ')' || char === ']' || char === '}') {
        depth -= 1
        if (depth === 0) break
      } else if (char === "'" || char === '"' || char === '`') {
        // Skip the literal, so a parenthesis inside it does not close the call.
        const quote = char
        cursor += 1
        while (cursor < source.length && source[cursor] !== quote) {
          if (source[cursor] === '\\') cursor += 1
          cursor += 1
        }
      }
      cursor += 1
    }
    calls.push({ start: index, end: cursor })
    index = source.indexOf('fetch(', cursor)
  }
  return calls
}

/**
 * The API calls of a page: the URL it fetches and the method of the call.
 *
 * A URL written with a template literal or with a concatenation keeps its
 * dynamic segments as a marker, so it matches the `[segment]` of a route.
 * The method is the one the `fetch(...)` call that holds the URL names; a URL
 * that is not written inside a fetch call (a variable, a hook argument) has no
 * method and may reach any method of its route.
 */
function apiCallsOf(source) {
  const calls = []
  const fetches = fetchCalls(source)
  const pattern = /\/api\/(?:[A-Za-z0-9_\-./]|\$\{[^}]*\})*/g
  let match
  while ((match = pattern.exec(source)) !== null) {
    let url = match[0]
    if (url.endsWith('/')) url += DYNAMIC
    const normalised = url.replace(/\$\{[^}]*\}/g, DYNAMIC)

    const call = fetches.find((entry) => entry.start < match.index && match.index < entry.end)
    let method = null
    if (call) {
      const options = source.slice(match.index + match[0].length, call.end)
      const found = /method\s*:\s*['"]([A-Z]+)['"]/.exec(options)
      // A fetch without a method reads: GET.
      method = found ? found[1] : 'GET'
    }
    calls.push({ url: normalised, method })
  }
  return calls
}

/**
 * The route file a URL answers, or null.
 *
 * A segment matches when the route names it with brackets, when the URL
 * writes it with a template literal, or when the two are equal.
 */
function routeOf(url, patterns) {
  const urlSegments = url
    .replace(/^\/api\//, '')
    .split('/')
    .filter(Boolean)
  let best = null
  let bestStatic = -1
  for (const { file, segments, staticSegments } of patterns) {
    if (segments.length !== urlSegments.length) continue
    const matches = segments.every((segment, index) => {
      const urlSegment = urlSegments[index]
      if (segment.startsWith('[')) return true
      // A segment the page writes with a template literal never names a
      // static route: `/api/users/${id}` is not `/api/users/directory`.
      return urlSegment !== DYNAMIC && segment === urlSegment
    })
    if (!matches) continue
    // The most specific route wins: the one with the most static segments.
    if (staticSegments > bestStatic) {
      best = file
      bestStatic = staticSegments
    }
  }
  return best
}

/** Every route file on disk under src/app/api, relative to the repository root. */
function collectRouteFiles(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue
      collectRouteFiles(full, results)
    } else if (entry.name === 'route.ts' || entry.name === 'route.tsx') {
      results.push(path.relative(REPO_ROOT, full).replace(/\\/g, '/'))
    }
  }
  return results
}

function toPattern(file) {
  const segments = routeSegments(file)
  return {
    file,
    segments,
    staticSegments: segments.filter((segment) => !segment.startsWith('[')).length,
  }
}

function main() {
  const manifest = readManifest()
  const routes = readRoutes(manifest)
  const patterns = [...routes.keys()].map(toPattern)
  const diskPatterns = collectRouteFiles(path.join(REPO_ROOT, 'src', 'app', 'api')).map(toPattern)

  const screens = []
  const partly = []
  const unresolved = []
  const apiBehindScreens = new Set()

  for (const pagePath of collectPages(PAGES_ROOT).sort()) {
    const relPath = path.relative(REPO_ROOT, pagePath).replace(/\\/g, '/')
    const screen = '/' + relPath.slice('src/app/c/[slug]/'.length).replace(/\/page\.tsx?$/, '')
    const source = stripComments(read(pagePath))
    const calls = apiCallsOf(source)
    if (calls.length === 0) continue

    const dispositions = []
    const unknown = []
    for (const call of calls) {
      const route = routeOf(call.url, patterns)
      if (!route) {
        const group = call.url.split('/').filter(Boolean)[1]
        // A call of a route that has no person of a company behind it, and a
        // call of an endpoint that does not exist on disk, carry no branch
        // scope of a person: they decide nothing.
        if (SYSTEM_ROUTE_GROUPS.has(group)) continue
        if (!routeOf(call.url, diskPatterns)) continue
        unknown.push(`${call.method ?? 'any method'} of ${call.url} (no manifest entry)`)
        dispositions.push({ route: null, disposition: 'unknown' })
        continue
      }
      const methods = routes.get(route)
      if (call.method === null) {
        // The call may reach any method of the route: it is company-only only
        // when every method of the route is.
        if ([...methods.values()].every((disposition) => disposition === 'C')) {
          dispositions.push({ route, disposition: 'C' })
        } else {
          unknown.push(`any method of ${call.url}`)
          dispositions.push({ route: null, disposition: 'unknown' })
        }
        continue
      }
      const disposition = methods.get(call.method)
      if (!disposition) {
        unknown.push(`${call.method} ${call.url} (no manifest entry)`)
        dispositions.push({ route: null, disposition: 'unknown' })
        continue
      }
      dispositions.push({ route, disposition })
    }

    if (unknown.length > 0) unresolved.push({ screen, unknown })
    if (dispositions.length === 0) continue

    const allCompany = dispositions.every((entry) => entry.disposition === 'C')
    if (allCompany) {
      screens.push(screen)
      for (const entry of dispositions) apiBehindScreens.add(entry.route)
    } else if (dispositions.some((entry) => entry.disposition === 'C')) {
      partly.push(screen)
    }
  }

  const data = {
    screens: [...new Set(screens)].sort(),
    api: [...apiBehindScreens].sort(),
    partly: [...new Set(partly)].sort(),
  }

  if (process.argv.includes('--report')) {
    process.stdout.write(`${JSON.stringify({ ...data, unresolved }, null, 2)}\n`)
    return
  }

  if (process.argv.includes('--print')) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`)
    return
  }

  const quote = (value) => `'${value}'`
  const list = (values) => values.map((value) => `  ${quote(value)},`).join('\n')
  const file = `// This file is generated by scripts/generate-company-only.mjs. Do not edit it
// by hand: run \`node scripts/generate-company-only.mjs\` and commit the result.
// The ratchet src/__tests__/company-only-ratchet.test.ts fails when it drifts.

/**
 * The screens, relative to /c/[slug], whose every API call is a company-only
 * handler (station 1.9c, part C, R-C2). A branch-limited person gets
 * <CompanyOnlyScreen /> on these paths and the navigation hides them.
 */
export const COMPANY_ONLY_SCREENS: readonly string[] = [
${list(data.screens)}
]

/** The company-only route files that back a listed screen. */
export const COMPANY_ONLY_API: readonly string[] = [
${list(data.api)}
]

/**
 * The screens that call a company-only route and at least one route the
 * person may use. They stay visible and the refused action keeps its 403
 * (R-C7).
 */
export const PARTLY_COMPANY_SCREENS: readonly string[] = [
${list(data.partly)}
]
`
  fs.writeFileSync(OUTPUT_FILE, file, 'utf8')
  process.stdout.write(`${data.screens.length} screens, ${data.api.length} routes, ${data.partly.length} partly\n`)
}

main()
