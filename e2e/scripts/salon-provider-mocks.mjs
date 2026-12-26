#!/usr/bin/env node
import http from 'node:http'

const HARNESS = 'salon-closure-provider-mocks'
const MOCK_PREFIX = '/__mock/'
const MAX_BODY_BYTES = 1024 * 1024
const MOCK_KEY_KINDS = ['status', 'refund', 'checkout', 'sms']

const PROVIDERS = [
  {
    name: 'myfatoorah',
    envName: 'SALON_CLOSURE_MYFATOORAH_MOCK_URL',
    defaultUrl: 'http://127.0.0.1:18101',
  },
  {
    name: 'tap',
    envName: 'SALON_CLOSURE_TAP_MOCK_URL',
    defaultUrl: 'http://127.0.0.1:18102',
  },
  {
    name: 'upayments',
    envName: 'SALON_CLOSURE_UPAYMENTS_MOCK_URL',
    defaultUrl: 'http://127.0.0.1:18103',
  },
]

function parseMockUrl(rawValue, envName) {
  const trimmed = (rawValue ?? '').trim()
  const candidate = trimmed === '' ? PROVIDERS.find((item) => item.envName === envName).defaultUrl : trimmed
  if (candidate.includes('?') || candidate.includes('#')) {
    throw new Error(`${envName} must not contain a query string or fragment.`)
  }
  const portMatch = /^http:\/\/(?:\[[^\]]+\]|[^/:?#]+):(\d{1,5})(?:\/)?$/i.exec(candidate)
  if (portMatch === null) {
    throw new Error(`${envName} must include an explicit port.`)
  }
  const port = Number(portMatch[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${envName} must include a valid port.`)
  }
  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    throw new Error(`${envName} is not a valid URL.`)
  }
  if (parsed.protocol !== 'http:') {
    throw new Error(`${envName} must use the http: protocol.`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${envName} must not embed credentials.`)
  }
  const hostname = parsed.hostname.toLowerCase()
  if (
    hostname !== '127.0.0.1' &&
    hostname !== 'localhost' &&
    hostname !== '[::1]' &&
    hostname !== '::1'
  ) {
    throw new Error(`${envName} must target 127.0.0.1, localhost, or [::1].`)
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    throw new Error(`${envName} must not contain a path.`)
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${envName} must not contain a query string or fragment.`)
  }
  const listenHost = hostname === '[::1]' || hostname === '::1' ? '::1' : '127.0.0.1'
  return {
    port,
    listenHost,
    listenOrigin: parsed.origin,
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function hasAuthorizationHeader(req) {
  const value = req.headers.authorization
  return typeof value === 'string' && value.trim() !== ''
}

function hasBearerAuth(req) {
  const value = req.headers.authorization
  if (typeof value !== 'string') return false
  const match = /^Bearer\s+(\S+)$/i.exec(value.trim())
  return match !== null && match[1].length > 0
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return statusCode
  const buffer = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
  })
  res.end(buffer)
  return statusCode
}

function readTextBody(req) {
  return new Promise((resolve) => {
    const chunks = []
    let total = 0
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    req.on('data', (chunk) => {
      if (settled) return
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        finish({ ok: false, statusCode: 413 })
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      if (total === 0) {
        finish({ ok: false, statusCode: 400 })
        return
      }
      finish({ ok: true, value: Buffer.concat(chunks).toString('utf8') })
    })
    req.on('error', () => finish({ ok: false, statusCode: 400 }))
  })
}

async function readJsonBody(req) {
  const body = await readTextBody(req)
  if (!body.ok) return body
  try {
    return { ok: true, value: JSON.parse(body.value) }
  } catch {
    return { ok: false, statusCode: 400 }
  }
}

function safeDecode(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

function readStatusCode(value) {
  if (value === undefined) return 200
  if (!Number.isInteger(value) || value < 100 || value > 599) return null
  return value
}

function normalizeSequenceItem(item) {
  if (isRecord(item)) {
    const hasEnvelope =
      Object.prototype.hasOwnProperty.call(item, 'statusCode') ||
      Object.prototype.hasOwnProperty.call(item, 'body')
    if (hasEnvelope) {
      const statusCode = readStatusCode(item.statusCode)
      if (statusCode === null) return null
      return {
        statusCode,
        body: item.body === undefined ? {} : item.body,
      }
    }
  }
  return {
    statusCode: 200,
    body: item === undefined ? {} : item,
  }
}

function prepareConfigureEntry(entry) {
  if (!isRecord(entry)) return null
  const kind = entry.kind === undefined ? 'status' : entry.kind
  if (typeof kind !== 'string' || !MOCK_KEY_KINDS.includes(kind)) return null
  if (!Object.prototype.hasOwnProperty.call(entry, 'key')) return null
  if (typeof entry.key !== 'string' && typeof entry.key !== 'number') return null
  const key = String(entry.key)
  const statusCode = readStatusCode(entry.statusCode)
  if (statusCode === null) return null
  const body = entry.body === undefined ? {} : entry.body
  let sequence = null
  if (entry.sequence !== undefined) {
    if (!Array.isArray(entry.sequence)) return null
    if (entry.sequence.length > 0) {
      const items = []
      for (const item of entry.sequence) {
        const normalized = normalizeSequenceItem(item)
        if (normalized === null) return null
        items.push(normalized)
      }
      sequence = items
    }
  }
  return {
    mapKey: `${kind}:${key}`,
    scenario: {
      statusCode,
      body,
      sequence,
    },
  }
}

function prepareConfigure(value) {
  if (!isRecord(value)) return null
  let entries
  if (Object.prototype.hasOwnProperty.call(value, 'entries')) {
    if (!Array.isArray(value.entries)) return null
    entries = value.entries
  } else if (Object.prototype.hasOwnProperty.call(value, 'key')) {
    entries = [value]
  } else {
    return null
  }
  const prepared = []
  for (const entry of entries) {
    const item = prepareConfigureEntry(entry)
    if (item === null) return null
    prepared.push(item)
  }
  return prepared
}

function takeScenario(state, kind, key) {
  const scenario = state.scenarios.get(`${kind}:${key}`)
  if (!scenario) return null
  if (scenario.sequence && scenario.sequence.length > 0) {
    const item = scenario.sequence.length > 1 ? scenario.sequence.shift() : scenario.sequence[0]
    return {
      statusCode: item.statusCode,
      body: item.body,
    }
  }
  return {
    statusCode: scenario.statusCode,
    body: scenario.body,
  }
}

function createProviderState(name) {
  return {
    name,
    scenarios: new Map(),
    traffic: [],
    smsTraffic: [],
  }
}

function recordTraffic(state, entry) {
  state.traffic.push(entry)
}

function sanitizeTrafficPath(provider, pathname) {
  if (provider === 'myfatoorah') {
    if (pathname === '/v2/GetPaymentStatus') return '/v2/GetPaymentStatus'
    if (pathname === '/v2/SendPayment') return '/v2/SendPayment'
    return '/v2/:unknown'
  }
  if (provider === 'tap') {
    if (pathname.startsWith('/v2/charges/')) return '/v2/charges/:id'
    if (pathname.startsWith('/v2/refunds/')) return '/v2/refunds/:id'
    if (pathname === '/v2/charges') return '/v2/charges'
    return '/v2/:unknown'
  }
  if (provider === 'upayments') {
    if (pathname.startsWith('/api/v1/get-payment-status/')) return '/api/v1/get-payment-status/:trackId'
    if (pathname === '/api/v1/get-payment-status') return '/api/v1/get-payment-status'
    if (pathname === '/api/v1/charge') return '/api/v1/charge'
    return '/api/v1/:unknown'
  }
  return '/:unknown'
}

async function handleControl(req, res, state, method, pathname) {
  try {
    if (pathname === '/__mock/health') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      return sendJson(res, 200, { ok: true, harness: HARNESS, provider: state.name })
    }
    if (pathname === '/__mock/reset') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      state.scenarios.clear()
      state.traffic.length = 0
      state.smsTraffic.length = 0
      return sendJson(res, 200, { ok: true, provider: state.name })
    }
    if (pathname === '/__mock/configure') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      const parsed = await readJsonBody(req)
      if (!parsed.ok) {
        return sendJson(res, parsed.statusCode, {
          ok: false,
          error: parsed.statusCode === 413 ? 'payload_too_large' : 'invalid_json',
        })
      }
      const prepared = prepareConfigure(parsed.value)
      if (prepared === null) {
        return sendJson(res, 400, { ok: false, error: 'invalid_configuration' })
      }
      for (const item of prepared) {
        state.scenarios.set(item.mapKey, item.scenario)
      }
      return sendJson(res, 200, { ok: true, provider: state.name, count: prepared.length })
    }
    if (pathname === '/__mock/sms') {
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      const body = await readTextBody(req)
      if (!body.ok) return sendJson(res, body.statusCode, { ok: false, error: 'invalid_form_body' })
      const params = new URLSearchParams(body.value)
      const scenario = takeScenario(state, 'sms', 'default') ?? {
        statusCode: 200, body: { status: '1701', id: 'sms-mock-default' },
      }
      state.smsTraffic.push({
        method: 'POST', path: '/__mock/sms', status: scenario.statusCode, at: new Date().toISOString(),
        hasRecipient: Boolean((params.get('to') || '').trim()),
        hasPaymentUrl: (params.get('text') || '').includes('https://'),
      })
      return sendJson(res, scenario.statusCode, scenario.body)
    }
    if (pathname === '/__mock/sms-traffic') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      return sendJson(res, 200, { provider: state.name, count: state.smsTraffic.length, entries: state.smsTraffic.slice() })
    }
    if (pathname === '/__mock/traffic') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
      return sendJson(res, 200, {
        provider: state.name,
        count: state.traffic.length,
        entries: state.traffic.slice(),
      })
    }
    return sendJson(res, 404, { ok: false, error: 'not_found' })
  } catch {
    return sendJson(res, 500, { ok: false, error: 'internal_error' })
  }
}

async function handleMyfatoorah(req, res, state, method, pathname) {
  if (method === 'POST' && pathname === '/v2/GetPaymentStatus') {
    if (!hasBearerAuth(req)) {
      return sendJson(res, 401, { IsSuccess: false, Message: 'Unauthorized' })
    }
    const parsed = await readJsonBody(req)
    if (!parsed.ok) {
      return sendJson(res, parsed.statusCode, {
        IsSuccess: false,
        Message: parsed.statusCode === 413 ? 'Payload too large' : 'Invalid JSON',
      })
    }
    const body = isRecord(parsed.value) ? parsed.value : {}
    const scenario = takeScenario(state, 'status', String(body.Key ?? ''))
    if (!scenario) {
      return sendJson(res, 404, { IsSuccess: false, Message: 'Not configured' })
    }
    return sendJson(res, scenario.statusCode, scenario.body)
  }
  if (method === 'POST' && pathname === '/v2/SendPayment') {
    if (!hasBearerAuth(req)) {
      return sendJson(res, 401, { IsSuccess: false, Message: 'Unauthorized' })
    }
    const parsed = await readJsonBody(req)
    if (!parsed.ok) {
      return sendJson(res, parsed.statusCode, {
        IsSuccess: false,
        Message: parsed.statusCode === 413 ? 'Payload too large' : 'Invalid JSON',
      })
    }
    const body = isRecord(parsed.value) ? parsed.value : {}
    const reference = String(body.CustomerReference ?? '')
    const scenario = takeScenario(state, 'checkout', reference)
    if (scenario) {
      return sendJson(res, scenario.statusCode, scenario.body)
    }
    const encoded = encodeURIComponent(reference)
    return sendJson(res, 200, {
      IsSuccess: true,
      Data: {
        InvoiceId: 'mock-invoice-' + encoded,
        InvoiceURL: 'https://sandbox.myfatoorah.mock/pay/' + encoded,
      },
    })
  }
  return sendJson(res, 404, { IsSuccess: false, Message: 'Not found' })
}

async function handleTap(req, res, state, method, pathname) {
  if (method === 'GET' && pathname.startsWith('/v2/charges/')) {
    const rawId = pathname.slice('/v2/charges/'.length)
    if (rawId === '' || rawId.includes('/')) return sendJson(res, 404, { Message: 'Not found' })
    if (!hasBearerAuth(req)) return sendJson(res, 401, { Message: 'Unauthorized' })
    const id = safeDecode(rawId)
    if (id === null) return sendJson(res, 400, { Message: 'Invalid charge id' })
    const scenario = takeScenario(state, 'status', id)
    if (!scenario) return sendJson(res, 404, { Message: 'Not configured' })
    return sendJson(res, scenario.statusCode, scenario.body)
  }
  if (method === 'GET' && pathname.startsWith('/v2/refunds/')) {
    const rawId = pathname.slice('/v2/refunds/'.length)
    if (rawId === '' || rawId.includes('/')) return sendJson(res, 404, { Message: 'Not found' })
    if (!hasBearerAuth(req)) return sendJson(res, 401, { Message: 'Unauthorized' })
    const id = safeDecode(rawId)
    if (id === null) return sendJson(res, 400, { Message: 'Invalid refund id' })
    const scenario = takeScenario(state, 'refund', id)
    if (!scenario) return sendJson(res, 404, { Message: 'Not configured' })
    return sendJson(res, scenario.statusCode, scenario.body)
  }
  if (method === 'POST' && pathname === '/v2/charges') {
    if (!hasBearerAuth(req)) return sendJson(res, 401, { Message: 'Unauthorized' })
    const parsed = await readJsonBody(req)
    if (!parsed.ok) {
      return sendJson(res, parsed.statusCode, {
        Message: parsed.statusCode === 413 ? 'Payload too large' : 'Invalid JSON',
      })
    }
    const body = isRecord(parsed.value) ? parsed.value : {}
    const reference = isRecord(body.reference) ? body.reference : {}
    const order = String(reference.order ?? '')
    const scenario = takeScenario(state, 'checkout', order)
    if (scenario) return sendJson(res, scenario.statusCode, scenario.body)
    const encoded = encodeURIComponent(order)
    const payload = {
      id: 'mock-tap-charge-' + encoded,
      object: 'charge',
      status: 'INITIATED',
      reference: { order },
      transaction: {
        url: 'https://sandbox.tap.mock/pay/' + encoded,
      },
    }
    if (typeof body.currency === 'string' && body.currency.trim() !== '') {
      payload.currency = body.currency
    }
    if (typeof body.amount === 'number' || typeof body.amount === 'string') {
      payload.amount = body.amount
    }
    return sendJson(res, 200, payload)
  }
  return sendJson(res, 404, { Message: 'Not found' })
}

async function handleUpayments(req, res, state, method, pathname, parsedUrl) {
  if (method === 'GET' && pathname.startsWith('/api/v1/get-payment-status/')) {
    const rawId = pathname.slice('/api/v1/get-payment-status/'.length)
    if (rawId === '' || rawId.includes('/')) {
      return sendJson(res, 404, { status: false, message: 'Not found' })
    }
    if (!hasBearerAuth(req)) return sendJson(res, 401, { status: false, message: 'Unauthorized' })
    const trackId = safeDecode(rawId)
    if (trackId === null) return sendJson(res, 400, { status: false, message: 'Invalid track id' })
    const scenario = takeScenario(state, 'status', trackId)
    if (!scenario) return sendJson(res, 404, { status: false, message: 'Not configured' })
    return sendJson(res, scenario.statusCode, scenario.body)
  }
  if (method === 'GET' && pathname === '/api/v1/get-payment-status') {
    if (!hasBearerAuth(req)) return sendJson(res, 401, { status: false, message: 'Unauthorized' })
    const sessionId = parsedUrl.searchParams.get('session_id') ?? ''
    const scenario = takeScenario(state, 'status', sessionId)
    if (!scenario) return sendJson(res, 404, { status: false, message: 'Not configured' })
    return sendJson(res, scenario.statusCode, scenario.body)
  }
  if (method === 'POST' && pathname === '/api/v1/charge') {
    if (!hasBearerAuth(req)) return sendJson(res, 401, { status: false, message: 'Unauthorized' })
    const parsed = await readJsonBody(req)
    if (!parsed.ok) {
      return sendJson(res, parsed.statusCode, {
        status: false,
        message: parsed.statusCode === 413 ? 'Payload too large' : 'Invalid JSON',
      })
    }
    const body = isRecord(parsed.value) ? parsed.value : {}
    const order = isRecord(body.order) ? body.order : {}
    const orderId = String(order.id ?? '')
    const scenario = takeScenario(state, 'checkout', orderId)
    if (scenario) return sendJson(res, scenario.statusCode, scenario.body)
    const sessionId = 'mock-upayments-session-' + orderId
    return sendJson(res, 200, {
      status: true,
      data: {
        link: 'https://sandbox.upayments.com/pay?session_id=' + encodeURIComponent(sessionId),
        session_id: sessionId,
      },
    })
  }
  return sendJson(res, 404, { status: false, message: 'Not found' })
}

async function handleProvider(req, res, state, provider, method, pathname, parsedUrl) {
  if (provider === 'myfatoorah') return handleMyfatoorah(req, res, state, method, pathname)
  if (provider === 'tap') return handleTap(req, res, state, method, pathname)
  return handleUpayments(req, res, state, method, pathname, parsedUrl)
}

function createMockServer(config) {
  const state = createProviderState(config.name)
  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase()
    let parsedUrl
    try {
      parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      sendJson(res, 400, { ok: false, error: 'bad_request' })
      return
    }
    const pathname = parsedUrl.pathname
    if (pathname.startsWith(MOCK_PREFIX)) {
      void handleControl(req, res, state, method, pathname)
      return
    }
    const authorizationRedacted = hasAuthorizationHeader(req)
    const queryKeys = Array.from(new Set(parsedUrl.searchParams.keys()))
    const pathTemplate = sanitizeTrafficPath(config.name, pathname)
    void handleProvider(req, res, state, config.name, method, pathname, parsedUrl).then(
      (status) => {
        recordTraffic(state, {
          method,
          path: pathTemplate,
          status,
          at: new Date().toISOString(),
          queryKeys,
          authorizationRedacted,
        })
      },
      () => {
        const status = sendJson(res, 500, { ok: false, error: 'internal_error' })
        recordTraffic(state, {
          method,
          path: pathTemplate,
          status,
          at: new Date().toISOString(),
          queryKeys,
          authorizationRedacted,
        })
      },
    )
  })
  return { server, state }
}

const activeServers = []

function shutdown(exitCode = 0) {
  if (shutdownRequested) return
  shutdownRequested = true
  if (activeServers.length === 0) {
    process.exit(exitCode)
    return
  }
  let pending = activeServers.length
  let finished = false
  const done = () => {
    if (finished) return
    finished = true
    process.exit(exitCode)
  }
  const timer = setTimeout(done, 1500)
  if (typeof timer.unref === 'function') timer.unref()
  for (const server of activeServers) {
    let called = false
    const next = () => {
      if (called) return
      called = true
      pending -= 1
      if (pending <= 0) done()
    }
    try {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections()
      server.close(next)
    } catch {
      next()
    }
    if (!server.listening) next()
  }
}

let shutdownRequested = false

function start() {
  const configs = PROVIDERS.map((provider) => ({
    name: provider.name,
    envName: provider.envName,
    ...parseMockUrl(process.env[provider.envName], provider.envName),
  }))
  const instances = configs.map((config) => ({
    config,
    ...createMockServer(config),
  }))
  let remaining = instances.length
  let startupFailed = false

  for (const instance of instances) {
    const { server, config } = instance
    activeServers.push(server)
    server.on('error', (error) => {
      if (startupFailed) return
      startupFailed = true
      const code = isRecord(error) && typeof error.code === 'string' ? error.code : 'UNKNOWN'
      process.stderr.write(
        JSON.stringify({ event: 'error', harness: HARNESS, provider: config.name, code }) + '\n',
      )
      shutdown(1)
    })
    server.listen(config.port, config.listenHost, () => {
      remaining -= 1
      if (remaining === 0 && !startupFailed) {
        const providers = {}
        for (const item of instances) {
          providers[item.config.name] = item.config.listenOrigin
        }
        process.stdout.write(
          JSON.stringify({ event: 'ready', harness: HARNESS, providers }) + '\n',
        )
      }
    })
  }
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

start()
