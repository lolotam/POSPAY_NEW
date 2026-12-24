#!/usr/bin/env node
/**
 * Station 1.9c, part C (R-C2): derive the company-only list.
 *
 * The list of the screens a branch-limited person may not open is generated,
 * never hand-written: a screen is listed when every primary API call across the
 * page and its locally imported components/hooks is a handler the manifest
 * classifies C (company-only). Helper/picker reads (such as a customer or
 * supplier autocomplete dropdown on an accounting form) do not downgrade a
 * screen whose primary load/save is company-only. A screen whose primary
 * data mixes a C call with a call the person may make stays visible (R-C7).
 *
 * Inputs:
 *   - src/lib/branches/scope-coverage.ts (HANDLER_DISPOSITIONS, the manifest);
 *   - every page file under src/app/c and its local imports under src/.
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

/**
 * Cross-cutting caller-context and UI-helper routes that do not represent a
 * screen's primary data (scope lookup, effective permissions, currency display,
 * comment threads, cancellation-reason lookup, audit progress polling).
 */
const IGNORED_INFRA_ROUTES = new Set([
  'src/app/api/my/scope/route.ts',
  'src/app/api/role-permissions/effective/route.ts',
  'src/app/api/geoip/route.ts',
  'src/app/api/exchange-rates/route.ts',
  'src/app/api/tenants/[id]/currency/route.ts',
  'src/app/api/accounts/[id]/currency/route.ts',
  'src/app/api/document-activity/route.ts',
  'src/app/api/comments/route.ts',
  'src/app/api/comments/[id]/route.ts',
  'src/app/api/cancellation-reasons/route.ts',
  'src/app/api/audit/progress/route.ts',
])

/**
 * Read endpoints used as helper/picker dropdowns on unrelated screens (e.g.
 * party search in journal-entries/new). Mapped to the screen paths where the
 * route IS the screen's primary resource (so those home screens still count it
 * as primary).
 */
const PICKER_READ_ROUTES = new Map([
  ['src/app/api/customers/route.ts', ['/customers', '/customers/[id]']],
  ['src/app/api/customers/[id]/route.ts', ['/customers/[id]']],
  ['src/app/api/suppliers/route.ts', ['/suppliers', '/suppliers/[id]']],
  ['src/app/api/suppliers/options/route.ts', []],
  ['src/app/api/users/directory/route.ts', []],
  ['src/app/api/users/route.ts', ['/settings/staff']],
  ['src/app/api/warehouses/route.ts', ['/settings/warehouses', '/settings/warehouses/[id]/stock']],
  ['src/app/api/items/route.ts', ['/items', '/stock', '/dashboard']],
  ['src/app/api/vehicle-makes/route.ts', []],
  ['src/app/api/vehicle-models/route.ts', []],
  ['src/app/api/branches/options/route.ts', []],
  ['src/app/api/notification-templates/route.ts', ['/settings/notifications/templates']],
])

/**
 * Reads of a panel attached to the record of a screen, not of the record the
 * screen needs to render.
 *
 * The record decides. A screen that cannot render without its record is
 * company-only when that record is, whatever a side panel of the record reads:
 * a branch-limited person who opens the link directly would otherwise get a
 * 403 on the record and a broken page instead of the company-only screen
 * (station 1.9c, part C, R-C2, R-C6).
 *
 * A secondary read never makes a screen company-only by itself: it is only
 * left out of the decision on a screen that reads a company-only route of its
 * own, and it is listed here for the screens where it is a panel of that
 * record.
 */
const SECONDARY_PANEL_READ_ROUTES = new Map([
  [
    'src/app/api/vehicle-documents/route.ts',
    ['/dealership/dealers/[id]', '/dealership/imports/[id]'],
  ],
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

/** Resolve a local `@/` or relative import to an existing file on disk. */
function resolveLocalImport(fromFile, specifier) {
  let base
  if (specifier.startsWith('@/')) {
    base = path.join(REPO_ROOT, 'src', specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier)
  } else {
    return null
  }
  for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js']) {
    const candidate = base + ext
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate
    }
  }
  return null
}

/** Parse re-exports from a barrel file so named imports only follow used modules. */
function parseBarrelExports(file) {
  const source = stripComments(read(file))
  const named = new Map()
  const star = []

  const reNamed = /export\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g
  let match
  while ((match = reNamed.exec(source)) !== null) {
    const target = resolveLocalImport(file, match[2])
    if (!target) continue
    for (const part of match[1].split(',')) {
      const cleaned = part.replace(/^\s*type\s+/, '').trim()
      if (!cleaned) continue
      const [original, alias] = cleaned.split(/\s+as\s+/).map((segment) => segment.trim())
      named.set(alias || original, target)
    }
  }

  const reStar = /export\s+\*\s+from\s+['"]([^'"]+)['"]/g
  while ((match = reStar.exec(source)) !== null) {
    const target = resolveLocalImport(file, match[1])
    if (target) star.push(target)
  }

  const withoutReexports = source.replace(
    /export\s+(?:type\s+)?(?:\{[^}]*\}|\*)\s+from\s+['"][^'"]+['"];?/g,
    ''
  )
  const isBarrel =
    (named.size > 0 || star.length > 0) &&
    !/\b(export\s+(?:async\s+)?function|export\s+const|export\s+class|export\s+default)\b/.test(
      withoutReexports
    )

  return { named, star, isBarrel }
}

/**
 * Collect the page source and all locally imported component/hook sources under
 * `src/app/`, `src/components/` and `src/hooks/`, so a request a mounted
 * component makes (a table, a widget, a shared picker) is read as a request of
 * the screen. Library modules are not followed: a shared library module is not
 * a screen's own component, and its imports would pull in half the code base
 * and dilute a guard that is otherwise exact.
 */
function collectPageSources(entryPage) {
  const visited = new Set()
  const queue = [{ file: entryPage, names: null }]
  const sources = []

  while (queue.length > 0) {
    const { file, names } = queue.shift()
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/')
    if (
      !rel.startsWith('src/app/') &&
      !rel.startsWith('src/components/') &&
      !rel.startsWith('src/hooks/')
    ) {
      continue
    }

    if (names) {
      const barrel = parseBarrelExports(file)
      if (barrel.isBarrel) {
        for (const name of names) {
          if (barrel.named.has(name)) {
            queue.push({ file: barrel.named.get(name), names: null })
          } else {
            for (const starTarget of barrel.star) {
              queue.push({ file: starTarget, names: [name] })
            }
          }
        }
        continue
      }
    }

    if (visited.has(file)) continue
    visited.add(file)

    const source = stripComments(read(file))
    sources.push(source)

    const importPattern = /import\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g
    let match
    while ((match = importPattern.exec(source)) !== null) {
      const target = resolveLocalImport(file, match[2])
      if (!target) continue
      const brace = /\{([^}]+)\}/.exec(match[1])
      if (brace) {
        const importedNames = brace[1]
          .split(',')
          .map((segment) => segment.trim())
          .filter((segment) => segment && !segment.startsWith('type '))
          .map((segment) => segment.split(/\s+as\s+/)[0].trim())
          .filter(Boolean)
        if (importedNames.length > 0) {
          queue.push({ file: target, names: importedNames })
        }
      } else {
        queue.push({ file: target, names: null })
      }
    }
  }

  return sources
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

function isPickerRead(entry, screen) {
  if (!entry.route) return false
  if (entry.method !== 'GET' && entry.method !== null) return false
  const homeScreens = PICKER_READ_ROUTES.get(entry.route)
  if (!homeScreens) return false
  return !homeScreens.includes(screen)
}

function isSecondaryPanelRead(entry, screen) {
  if (!entry.route) return false
  if (entry.method !== 'GET' && entry.method !== null) return false
  const screens = SECONDARY_PANEL_READ_ROUTES.get(entry.route)
  if (!screens) return false
  return screens.includes(screen)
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
  /** The primary company-only routes of each listed screen. */
  const routesByScreen = new Map()
  /** Every screen whose primary data reads a route, listed or partly. */
  const primaryCallers = new Map()

  const remember = (map, key, value) => {
    if (!map.has(key)) map.set(key, new Set())
    map.get(key).add(value)
  }

  for (const pagePath of collectPages(PAGES_ROOT).sort()) {
    const relPath = path.relative(REPO_ROOT, pagePath).replace(/\\/g, '/')
    const screen = '/' + relPath.slice('src/app/c/[slug]/'.length).replace(/\/page\.tsx?$/, '')
    const calls = collectPageSources(pagePath).flatMap((source) => apiCallsOf(source))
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
        dispositions.push({ route: null, disposition: 'unknown', method: call.method })
        continue
      }
      if (IGNORED_INFRA_ROUTES.has(route)) continue
      const methods = routes.get(route)
      if (call.method === null) {
        // The call may reach any method of the route: it is company-only only
        // when every method of the route is.
        if ([...methods.values()].every((disposition) => disposition === 'C')) {
          dispositions.push({ route, disposition: 'C', method: null })
        } else if (PICKER_READ_ROUTES.has(route) && !PICKER_READ_ROUTES.get(route).includes(screen) && methods.has('GET')) {
          dispositions.push({ route, disposition: methods.get('GET'), method: null })
        } else {
          unknown.push(`any method of ${call.url}`)
          dispositions.push({ route: null, disposition: 'unknown', method: null })
        }
        continue
      }
      const disposition = methods.get(call.method)
      if (!disposition) {
        unknown.push(`${call.method} ${call.url} (no manifest entry)`)
        dispositions.push({ route: null, disposition: 'unknown', method: call.method })
        continue
      }
      dispositions.push({ route, disposition, method: call.method })
    }

    if (unknown.length > 0) unresolved.push({ screen, unknown })
    if (dispositions.length === 0) continue

    // The record decides: a panel attached to the record is left out of the
    // decision on a screen that reads a company-only route of its own.
    const readsCompanyOnly = dispositions.some((entry) => entry.disposition === 'C')
    const primaryDispositions = dispositions.filter(
      (entry) =>
        !isPickerRead(entry, screen) &&
        !(readsCompanyOnly && isSecondaryPanelRead(entry, screen)),
    )
    const evaluated = primaryDispositions.length > 0 ? primaryDispositions : dispositions
    const allCompany = evaluated.every((entry) => entry.disposition === 'C')
    for (const entry of evaluated) {
      if (entry.route) remember(primaryCallers, entry.route, screen)
    }
    if (allCompany) {
      screens.push(screen)
      for (const entry of evaluated) {
        if (!entry.route) continue
        apiBehindScreens.add(entry.route)
        remember(routesByScreen, screen, entry.route)
      }
    } else if (dispositions.some((entry) => entry.disposition === 'C')) {
      partly.push(screen)
    }
  }

  const toSortedRecord = (map) =>
    Object.fromEntries([...map].map(([key, values]) => [key, [...values].sort()]))

  const data = {
    screens: [...new Set(screens)].sort(),
    api: [...apiBehindScreens].sort(),
    partly: [...new Set(partly)].sort(),
    routesByScreen: toSortedRecord(routesByScreen),
    primaryCallers: toSortedRecord(primaryCallers),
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
  const reasons = new Map([
    ['/attendance/settings', 'This screen edits company policy and grants shared across branches. Branch managers can edit their own areas.'],
    ['src/app/api/attendance/past-grants/route.ts', 'The owner grants correction rights to company users independently of branch assignments.'],
    ['src/app/api/attendance/policy/route.ts', 'Grace and lookback use one tenant-wide version for all branches.'],
  ])
  const list = (values) => values.map((value) => {
    const reason = reasons.get(value)
    return `  ${quote(value)},${reason ? ` // ${reason}` : ''}`
  }).join('\n')
  const file = `// This file is generated by scripts/generate-company-only.mjs. Do not edit it
// by hand: run \`node scripts/generate-company-only.mjs\` and commit the result.
// The ratchet src/__tests__/company-only-ratchet.test.ts fails when it drifts.

/**
 * The screens, relative to /c/[slug], whose every primary API call is a
 * company-only handler (station 1.9c, part C, R-C2): the calls of the page and
 * of the components and hooks it imports, without the helper reads of a picker.
 * A branch-limited person gets <CompanyOnlyScreen /> on these paths and the
 * navigation hides them.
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
