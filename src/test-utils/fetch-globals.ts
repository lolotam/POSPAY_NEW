/**
 * The fetch API of the test environment.
 *
 * The jsdom environment of Jest has no fetch API: `Request` and `Response`
 * are undefined, and the routes of Next extend them. A test that drives a
 * real route installs the classes of Node before it loads the route, so the
 * route and the page meet the same objects.
 *
 * The file is imported first by such a test; the import order is the
 * execution order of the modules.
 */

type FetchGlobals = {
  Request?: unknown
  Response?: unknown
  Headers?: unknown
  fetch?: unknown
}

function nodeGlobals(): FetchGlobals {
  try {
    // The class of the process belongs to the realm of Node, so the function
    // is built there and reads the globals of Node.
    const build = process.constructor.constructor as (source: string) => () => unknown
    const built = build('return globalThis')() as FetchGlobals | undefined
    return built ?? {}
  } catch {
    return {}
  }
}

const target = globalThis as unknown as FetchGlobals
const source = nodeGlobals()

for (const name of ['Request', 'Response', 'Headers', 'fetch'] as const) {
  if (!source[name]) continue
  Object.defineProperty(target, name, {
    value: source[name],
    writable: true,
    configurable: true,
  })
}
