/**
 * The handler enumeration of the branch scope coverage (station 1.9b, section 3.1).
 *
 * The manifest `HANDLER_DISPOSITIONS` of `scope-coverage.ts` and the ratchet
 * that enforces it both need the same list of person handlers, so the
 * enumeration lives here instead of inside one test file.
 *
 * Method (section 3.1 of the spec):
 *   - every `route.ts` under `src/app/api` is split into its exported handlers;
 *   - the comments are removed, so a table named in a comment is not a read;
 *   - a handler "touches" a table when the handler, or a function of the same
 *     file it calls, uses a symbol imported from `@/lib/db/schema`;
 *   - a handler "has a marker" when the same code names one of the scope
 *     functions.
 *
 * The system groups (`sys-control`, `account`, `billing`, `cron`, `c`,
 * `auth`, `payments`, `client-errors`, `public`) are left out: they have no
 * person of a company behind them.
 *
 * Raw SQL is invisible to this enumeration, exactly as it was to the script of
 * section 3.1: such a handler is added to the manifest by hand.
 */

import fs from 'node:fs'
import path from 'node:path'
import { DELEGATED_ROUTE_FACTORIES } from '@/lib/api/delegated-route-factories'

/** The first path segment of a route that has no person of a company. */
export const SYSTEM_ROUTE_GROUPS: readonly string[] = [
  'sys-control',
  'account',
  'billing',
  'cron',
  'c',
  'auth',
  'payments',
  'client-errors',
  'public',
]

/** The scope functions a handler may name to prove its disposition. */
export const SCOPE_MARKERS: readonly string[] = [
  'scopeOf',
  'resolveBranchFilter',
  'branchFilter',
  'branchFilterAny',
  'warehouseBranchFilter',
  'visibleRow',
  'isRowInScope',
  'assertRowInScope',
  'assertRowFoundInScope',
  'requireBranchAccess',
  'requireAnyBranchAccess',
  'requireCompanyScope',
  'requireCompanyScreen',
  'documentInScope',
  'assertDocumentInScope',
]

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])

/** A handler the enumeration read from a route file. */
export interface ParsedHandler {
  /** The HTTP method of the handler. */
  method: string
  /** The body of the handler, empty when the handler lives in a library. */
  body: string
  /** True when the route file re-exports the handler of another module. */
  reExport: boolean
  /** The factory a delegated handler is built with, when the export calls one. */
  factory?: string
}

export interface EnumeratedHandler {
  /** The route file, relative to the repository root, with forward slashes. */
  file: string
  /** The HTTP method of the handler. */
  method: string
  /** `<file>#<METHOD>`, the key of the manifest. */
  key: string
  /** The source of the handler and of the same-file functions it calls. */
  closure: string
  /** The schema symbols of `@/lib/db/schema` the closure uses. */
  schemaSymbols: string[]
  /** True when one of those symbols is a branch-stamped or a child table. */
  touchesBranchData: boolean
  /** The scope functions the closure names. */
  markers: string[]
}

/** Remove comments, keeping string and template literals intact. */
export function stripComments(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const char = source[i]
    const next = source[i + 1]

    if (char === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1
      continue
    }
    if (char === '/' && next === '*') {
      i += 2
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char
      out += char
      i += 1
      while (i < source.length) {
        if (source[i] === '\\') {
          out += source[i] + (source[i + 1] ?? '')
          i += 2
          continue
        }
        out += source[i]
        if (source[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      continue
    }

    out += char
    i += 1
  }
  return out
}

/** The text between the brace at `open` and its matching closing brace. */
function blockAt(source: string, open: number): string {
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    const char = source[i]
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(open, i + 1)
    }
  }
  return source.slice(open)
}

/**
 * The body of the function whose parameter list opens at `paren`.
 *
 * The parameters may destructure (`({ params })`), so the body is the first
 * brace AFTER the matching closing parenthesis, never the first brace of the
 * file. An arrow function with an expression body is read up to the end of its
 * statement.
 */
function bodyOf(source: string, paren: number): string {
  let depth = 0
  let close = -1
  for (let i = paren; i < source.length; i += 1) {
    const char = source[i]
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) {
        close = i
        break
      }
    }
  }
  if (close === -1) return ''

  let i = close + 1
  while (i < source.length && /\s/.test(source[i])) i += 1
  if (source[i] === '=' && source[i + 1] === '>') {
    i += 2
    while (i < source.length && /\s/.test(source[i])) i += 1
  }

  if (source[i] === '{') return blockAt(source, i)

  // An expression body: read to the end of the statement.
  let end = i
  let inner = 0
  while (end < source.length) {
    const char = source[end]
    if (char === '(' || char === '[' || char === '{') inner += 1
    else if (char === ')' || char === ']' || char === '}') {
      if (inner === 0) break
      inner -= 1
    } else if (char === '\n' && inner === 0) break
    end += 1
  }
  return source.slice(i, end)
}

/** The text between the parenthesis at `open` and its matching closing one. */
function parenContents(source: string, open: number): string {
  let depth = 0
  for (let i = open; i < source.length; i += 1) {
    const char = source[i]
    if (char === '(') depth += 1
    else if (char === ')') {
      depth -= 1
      if (depth === 0) return source.slice(open + 1, i)
    }
  }
  return ''
}

/** The index of the first arrow of the top level of `source`, or -1. */
function topLevelArrow(source: string): number {
  let depth = 0
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (char === '(' || char === '[' || char === '{') depth += 1
    else if (char === ')' || char === ']' || char === '}') depth -= 1
    else if (char === '=' && source[i + 1] === '>' && depth === 0) return i
  }
  return -1
}

/**
 * The body of the handler a call builds inline.
 *
 * `export const GET = withAuthTenant(async () => { ... })` keeps the handler
 * in the route file: the wrapper only opens the transaction of the session
 * around it. The body of the handler is the body of the arrow function the
 * call passes, so it is read from the arguments of the call.
 *
 * @param source - The source of the file, comments removed
 * @param callParen - The parenthesis of the call
 */
function inlineBodyOf(source: string, callParen: number): string {
  const args = parenContents(source, callParen)
  const arrow = topLevelArrow(args)
  if (arrow === -1) return ''

  let i = arrow + 2
  while (i < args.length && /\s/.test(args[i])) i += 1
  if (args[i] === '{') return blockAt(args, i)

  // An expression body: read to the end of the statement.
  let end = i
  let inner = 0
  while (end < args.length) {
    const char = args[end]
    if (char === '(' || char === '[' || char === '{') inner += 1
    else if (char === ')' || char === ']' || char === '}') {
      if (inner === 0) break
      inner -= 1
    } else if (char === '\n' && inner === 0) break
    end += 1
  }
  return args.slice(i, end)
}

/** The functions declared at the top level of the file. */
function declaredFunctions(source: string): Map<string, string> {
  const functions = new Map<string, string>()
  const patterns = [
    /(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g,
    /(?:^|\n)\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g,
    /(?:^|\n)\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\s*\(/g,
  ]

  for (const pattern of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source)) !== null) {
      const body = bodyOf(source, match.index + match[0].length - 1)
      if (body) functions.set(match[1], body)
    }
  }

  return functions
}

/**
 * The handlers a route file exports.
 *
 * A handler is normally declared in the file. Some routes build one handler
 * per entity from a shared factory and re-export it (`export const GET =
 * handler.GET`): the body then lives in the library, and the only code of this
 * file that decides what the handler reads is the module-level configuration
 * handed to the factory. Such a handler is reported with `reExport: true` and
 * its closure is the whole file.
 *
 * A route that builds its handler with a delegated factory of
 * `DELEGATED_ROUTE_FACTORIES` (`export const POST = depositExceptionRoute(
 * true)`) has no body either: the enumeration resolves the factory through
 * the import of the route file. Every other call-shaped export keeps the body
 * of its handler in the route file, so it is read as an inline body.
 */
export function exportedHandlers(source: string): ParsedHandler[] {
  const handlers: ParsedHandler[] = []
  const patterns: Array<{
    pattern: RegExp
    reExport: boolean
    factory?: boolean
    inline?: boolean
  }> = [
    {
      pattern: /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/g,
      reExport: false,
    },
    {
      pattern: /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*(?:async\s*)?\(/g,
      reExport: false,
    },
    {
      pattern: /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*[A-Za-z_$][\w$]*\s*\.\s*[A-Za-z_$][\w$]*\s*;?/g,
      reExport: true,
    },
    // A delegated factory (`export const POST = depositExceptionRoute(true)`):
    // the body of the handler lives in the library, and the arguments of the
    // call are the configuration of the handler. The enumeration resolves the
    // factory through the import of the route file, so the guard reads the
    // code that really decides what the handler reads.
    //
    // Only the factories of `DELEGATED_ROUTE_FACTORIES` are delegated: a
    // call of any other name keeps the body of its handler in the route
    // file, so it is read as an inline body below.
    {
      pattern: new RegExp(
        `export\\s+const\\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\\s*=\\s*(${DELEGATED_ROUTE_FACTORIES.join('|')})\\s*\\(`,
        'g'
      ),
      reExport: false,
      factory: true,
    },
    // A call that is not a delegated factory (`export const GET =
    // withAuthTenant(async () => { ... })`): the body of the handler stays
    // in the route file, so it is parsed as an inline body.
    {
      pattern: /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*([A-Za-z_$][\w$]*)\s*\(/g,
      reExport: false,
      inline: true,
    },
  ]

  for (const { pattern, reExport, factory, inline } of patterns) {
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source)) !== null) {
      const method = match[1]
      if (!HTTP_METHODS.has(method)) continue
      if (handlers.some((handler) => handler.method === method)) continue
      if (reExport) {
        handlers.push({ method, body: source, reExport: true })
        continue
      }
      if (factory) {
        handlers.push({ method, body: '', reExport: false, factory: match[2] })
        continue
      }
      if (inline) {
        // The handler is built inline: the body of the arrow function the
        // call passes is the body of the handler. A call without such a
        // body keeps the whole file as its closure, as a re-export does.
        const body = inlineBodyOf(source, match.index + match[0].length - 1)
        handlers.push({ method, body: body || source, reExport: false })
        continue
      }
      const body = bodyOf(source, match.index + match[0].length - 1)
      if (body) handlers.push({ method, body, reExport: false })
    }
  }

  // `export const { GET, POST } = handlers` (review round 3, finding 5): the
  // methods are named by a destructuring export, so the handler of the file
  // is the object it takes them from. The closure is the whole file, as for
  // the other re-exported handlers.
  for (const match of source.matchAll(/export\s+(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
    for (const part of match[1].split(',')) {
      const pieces = part.trim().split(/\s+as\s+/)
      const exported = (pieces[1] ?? pieces[0] ?? '').trim()
      if (!HTTP_METHODS.has(exported)) continue
      if (handlers.some((handler) => handler.method === exported)) continue
      handlers.push({ method: exported, body: source, reExport: true })
    }
  }

  return handlers
}

/**
 * The body of the function named `name` in `source`, or null when the file
 * declares no such function.
 *
 * The ratchet of rule 7 reads the body of ONE method of a delegated factory:
 * a guard that lives in a helper above the method says nothing about the
 * order inside the method itself (review round 3, finding 5).
 *
 * @param source - The source of the file, comments removed
 * @param name - The name of the function
 */
export function functionBodyOf(source: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?(?:async\\s+)?function\\s+${escaped}\\s*\\(`, 'g'),
    new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${escaped}\\s*=\\s*(?:async\\s*)?\\(`, 'g'),
  ]

  for (const pattern of patterns) {
    const match = pattern.exec(source)
    if (!match) continue
    const body = bodyOf(source, match.index + match[0].length - 1)
    if (body) return body
  }
  return null
}

/**
 * The HTTP methods a route file exports, read from the raw source.
 *
 * `exportedHandlers` only understands the shapes it parses (a declared
 * function, an arrow function and a re-export, with or without a
 * destructuring export since review round 3, finding 5). A handler
 * exported in another shape (`export { GET }`, `export { handler as POST }`,
 * `export const GET = withAuth(handler)` is not one of them) would never reach
 * the manifest, and a handler that never reaches the manifest is a handler the
 * ratchet cannot fail on. This second, deliberately naive reader looks for every
 * exported name of an HTTP method, whatever the shape of the export is, so the
 * ratchet can prove that the parsed list is complete.
 */
export function exportedMethodNames(source: string): string[] {
  const names = new Set<string>()
  const method = '(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)'

  for (const match of source.matchAll(new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`, 'g'))) {
    names.add(match[1])
  }
  for (const match of source.matchAll(new RegExp(`export\\s+(?:const|let|var)\\s+${method}\\s*=`, 'g'))) {
    names.add(match[1])
  }
  // `export { GET, POST as PUT }`, `export { GET } from './x'` and
  // `export const { GET, POST } = handlers` (review round 3, finding 5).
  for (const match of source.matchAll(/export\s*(?:(?:const|let|var)\s*)?\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const pieces = part.trim().split(/\s+as\s+/)
      const exported = (pieces[1] ?? pieces[0] ?? '').trim()
      if (HTTP_METHODS.has(exported)) names.add(exported)
    }
  }

  return [...names]
}

/**
 * The HTTP methods a person route file exports that the enumeration did not
 * report.
 *
 * A non-empty result means a handler escaped the manifest: the ratchet fails on
 * it, so the escape can never be silent (review round 1, Carbon finding 1).
 *
 * @param repoRoot - The root of the repository
 * @param handlers - The handlers the enumeration reported
 */
export function unenumeratedHandlerExports(
  repoRoot: string,
  handlers: readonly EnumeratedHandler[]
): string[] {
  const known = new Set(handlers.map((handler) => handler.key))
  const missing: string[] = []

  for (const filePath of collectRouteFiles(path.join(repoRoot, 'src', 'app', 'api'), [])) {
    const relPath = path.relative(repoRoot, filePath).replace(/\\/g, '/')
    if (SYSTEM_ROUTE_GROUPS.includes(routeGroup(relPath))) continue

    const source = stripComments(fs.readFileSync(filePath, 'utf8'))
    for (const method of exportedMethodNames(source)) {
      const key = `${relPath}#${method}`
      if (!known.has(key)) missing.push(key)
    }
  }

  return missing.sort()
}

/** The symbols a file imports from `@/lib/db/schema`, with their local names. */
function importedSchemaSymbols(source: string): Map<string, string> {
  const symbols = new Map<string, string>()
  const pattern = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@\/lib\/db\/schema['"]/g

  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    for (const part of match[1].split(',')) {
      const name = part.trim()
      if (!name) continue
      const [imported, local] = name.split(/\s+as\s+/).map((piece) => piece.trim())
      const localName = local ?? imported
      if (localName && !localName.startsWith('type ')) symbols.set(localName, imported.replace(/^type\s+/, ''))
    }
  }

  return symbols
}

/** The table symbols of the schema file, keyed by the exported name. */
export function schemaTableSymbols(repoRoot: string): Map<string, string> {
  const schemaPath = path.join(repoRoot, 'src', 'lib', 'db', 'schema.ts')
  const source = fs.readFileSync(schemaPath, 'utf8')
  const symbols = new Map<string, string>()
  const pattern = /export\s+const\s+([A-Za-z_$][\w$]*)\s*=\s*pgTable\(\s*['"]([a-z0-9_]+)['"]/g

  let match: RegExpExecArray | null
  while ((match = pattern.exec(source)) !== null) {
    symbols.set(match[1], match[2])
  }

  return symbols
}

/**
 * The source of the factory a delegated handler is built with.
 *
 * A route that builds its handler with a factory (`export const POST =
 * depositExceptionRoute(true)`) has no body of its own: the code that reads the
 * request lives in the library. The factory is resolved through the import of
 * the route file, so the closure of the handler is the code that really
 * decides what it reads.
 *
 * @param repoRoot - The root of the repository
 * @param relPath - The route file, relative to the repository root
 * @param source - The source of the route file, comments removed
 * @param factory - The name of the factory
 */
export function delegatedFactorySource(
  repoRoot: string,
  relPath: string,
  source: string,
  factory: string
): string | null {
  const imported = new RegExp(
    `import\\s*\\{[^}]*\\b${factory}\\b[^}]*\\}\\s*from\\s*['"]([^'"]+)['"]`
  ).exec(source)
  if (!imported) return null

  const spec = imported[1]
  const base = spec.startsWith('@/')
    ? path.join(repoRoot, 'src', spec.slice(2))
    : path.resolve(path.dirname(path.join(repoRoot, relPath)), spec)

  for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
    if (fs.existsSync(candidate)) return stripComments(fs.readFileSync(candidate, 'utf8'))
  }
  return null
}

function collectRouteFiles(dir: string, results: string[]): string[] {
  if (!fs.existsSync(dir)) return results
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.next' || entry.name === '__tests__') continue
      collectRouteFiles(full, results)
    } else if (entry.name === 'route.ts' || entry.name === 'route.tsx') {
      results.push(full)
    }
  }
  return results
}

/** The route group of a file under `src/app/api`. */
function routeGroup(relPath: string): string {
  const prefix = 'src/app/api/'
  const rest = relPath.startsWith(prefix) ? relPath.slice(prefix.length) : relPath
  return rest.split('/')[0]
}

/**
 * Every person handler under `src/app/api`, with the tables it touches and the
 * scope markers it names.
 *
 * @param repoRoot - The root of the repository
 * @param branchTables - The schema symbols of the branch-stamped and child tables
 */
export function enumerateHandlers(repoRoot: string, branchTables: ReadonlySet<string>): EnumeratedHandler[] {
  const apiDir = path.join(repoRoot, 'src', 'app', 'api')
  const handlers: EnumeratedHandler[] = []

  for (const filePath of collectRouteFiles(apiDir, [])) {
    const relPath = path.relative(repoRoot, filePath).replace(/\\/g, '/')
    if (SYSTEM_ROUTE_GROUPS.includes(routeGroup(relPath))) continue

    const raw = fs.readFileSync(filePath, 'utf8')
    const source = stripComments(raw)
    const functions = declaredFunctions(source)
    const imported = importedSchemaSymbols(source)

    for (const { method, body, reExport, factory } of exportedHandlers(source)) {
      // The closure: the handler and the functions of the same file it calls.
      // A re-exported handler has no body here, so its closure is the whole
      // file: the factory configuration is what decides what it reads.
      let closure = ''
      if (factory) {
        // A delegated factory: the body of the handler lives in the library,
        // so the closure is the source of the factory, resolved through the
        // import of the route file.
        closure = delegatedFactorySource(repoRoot, relPath, source, factory) ?? source
      } else if (reExport) {
        closure = source
      } else {
        const seen = new Set<string>()
        const queue: string[] = [body]
        while (queue.length > 0 && seen.size < 40) {
          const current = queue.shift() as string
          closure += current
          for (const [name, functionBody] of functions) {
            if (seen.has(name)) continue
            if (!new RegExp(`\\b${name}\\b`).test(current)) continue
            seen.add(name)
            queue.push(functionBody)
          }
        }
      }

      const schemaSymbols: string[] = []
      for (const [localName, importedName] of imported) {
        if (new RegExp(`\\b${localName}\\b`).test(closure)) schemaSymbols.push(importedName)
      }

      const touchesBranchData = schemaSymbols.some((symbol) => branchTables.has(symbol))
      const markers = SCOPE_MARKERS.filter((marker) => new RegExp(`\\b${marker}\\b`).test(closure))

      handlers.push({
        file: relPath,
        method,
        key: `${relPath}#${method}`,
        closure,
        schemaSymbols,
        touchesBranchData,
        markers,
      })
    }
  }

  return handlers.sort((a, b) => a.key.localeCompare(b.key))
}
