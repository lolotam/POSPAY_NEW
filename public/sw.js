/* global importScripts */
importScripts('/pos-shell-manifest.js')
const shell = self.POS_SHELL
const entry = '/pos-register.html'
const cacheName = () => 'pos-shell-' + shell.version

async function install() {
  if (shell.format !== 1 || !shell.assets.some(asset => asset.url === entry)) throw Error('Unsupported register format')
  const cache = await caches.open(cacheName())
  for (const asset of shell.assets) {
    const response = await fetch(asset.url, { cache: 'no-store', credentials: 'omit', redirect: 'error' })
    const type = response.headers.get('content-type')?.split(';')[0]
    if (!response.ok || type !== asset.type && !(asset.type === 'text/javascript' && type === 'application/javascript')) {
      throw Error('Invalid register asset')
    }
    const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
    if (hex !== asset.digest) throw Error('Incomplete register update')
    await cache.put(asset.url, response)
  }
}

// Use normal worker lifecycle. An existing writer retains its controller until it closes.
self.addEventListener('install', event => event.waitUntil(install()))
// Only retire caches present before this worker started serving pages.
const activated = '/__activated-predecessors'
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const previous = (await caches.keys()).filter(name => name.startsWith('pos-shell-') && name !== cacheName())
    const cache = await caches.open(cacheName())
    await cache.put(activated, new Response(JSON.stringify(previous)))
  })())
})
self.addEventListener('message', event => {
  if (event.data?.type === 'register-check' && event.data.format === 1) {
    event.waitUntil(caches.open(cacheName()).then(async cache => {
      const assets = await Promise.all(shell.assets.map(asset => cache.match(asset.url)))
      event.ports[0].postMessage(assets.every(Boolean))
    }))
    return
  }
  if (event.data?.type !== 'register-started' || event.data.format !== 1 ||
    !event.source || new URL(event.source.url).pathname !== '/pos/register') return
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName())
    const saved = await cache.match(activated)
    if (!saved) return
    const predecessors = new Set(await saved.json())
    const current = await caches.keys()
    await Promise.all(current.filter(name => name.startsWith('pos-shell-') &&
      name !== cacheName() && predecessors.has(name)).map(name => caches.delete(name)))
  })())
})

async function cached(path, request) {
  const cache = await caches.open(cacheName())
  return await cache.match(path) || (request ? fetch(request) : Response.error())
}

async function navigate(request) {
  const controller = new AbortController()
  let timeout
  try {
    const response = await Promise.race([
      fetch(request, { signal: controller.signal, cache: 'no-store' }),
      new Promise(resolve => {
        timeout = setTimeout(() => { controller.abort(); resolve(null) }, 3000)
      }),
    ])
    if (response && response.status < 500) return response
  } catch {
    // A transport failure can only open the locked shell.
  } finally {
    clearTimeout(timeout)
  }
  return cached(entry)
}

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search || request.headers?.has('RSC')) return
  if (request.mode === 'navigate' && url.pathname === '/pos/register') event.respondWith(cached(entry, request))
  else if (request.mode === 'navigate' && /^(?:\/c\/[a-z0-9-]+)?\/pos$/.test(url.pathname)) event.respondWith(navigate(request))
  else if (shell.assets.some(asset => asset.url === url.pathname)) event.respondWith(cached(url.pathname, request))
})
