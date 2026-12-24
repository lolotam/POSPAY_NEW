#!/usr/bin/env node
import { createHash } from 'node:crypto'
import http from 'node:http'
import { pathToFileURL } from 'node:url'

const HARNESS = 'salon-closure-r2-mock'
const MOCK_PREFIX = '/__mock/'
const DEFAULT_ENDPOINT = 'http://127.0.0.1:18104'
const ENDPOINT_ENV_NAME = 'SALON_CLOSURE_R2_MOCK_ENDPOINT'
const MAX_OBJECT_BYTES = 20 * 1024 * 1024
const MAX_RAW_BODY_BYTES = MAX_OBJECT_BYTES + 1024 * 1024
const MAX_CONTROL_BODY_BYTES = 1024 * 1024
const MAX_TRAFFIC_ENTRIES = 500
const XML_CONTENT_TYPE = 'application/xml; charset=utf-8'
const S3_METHODS = ['GET', 'HEAD', 'PUT', 'DELETE', 'POST']

class R2MockHttpError extends Error {
  constructor(statusCode, code, message) {
    super(message)
    this.name = 'R2MockHttpError'
    this.statusCode = statusCode
    this.code = code
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseEndpoint(rawValue) {
  const trimmed = (rawValue ?? '').trim()
  const candidate = trimmed === '' ? DEFAULT_ENDPOINT : trimmed
  if (candidate.includes('?') || candidate.includes('#')) {
    throw new Error(`${ENDPOINT_ENV_NAME} must not contain a query string or fragment.`)
  }
  if (candidate.includes('@')) {
    throw new Error(`${ENDPOINT_ENV_NAME} must not embed credentials.`)
  }
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/i.exec(candidate)
  if (match === null) {
    throw new Error(
      `${ENDPOINT_ENV_NAME} must be a literal http://127.0.0.1:<port> origin without a path or credentials.`,
    )
  }
  const port = Number(match[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${ENDPOINT_ENV_NAME} must include a valid port.`)
  }
  return {
    port,
    listenHost: '127.0.0.1',
    origin: `http://127.0.0.1:${port}`,
  }
}

function readHeader(headers, name) {
  if (!headers || typeof headers !== 'object') return ''
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue
    if (Array.isArray(value)) return value.join(',')
    if (typeof value === 'string') return value
    if (typeof value === 'number') return String(value)
  }
  return ''
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function decodeXmlCodePoint(value, radix) {
  const code = parseInt(value, radix)
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

function unescapeXml(value) {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => decodeXmlCodePoint(hex, 16))
    .replace(/&#([0-9]+);/g, (_, dec) => decodeXmlCodePoint(dec, 10))
    .replace(/&amp;/g, '&')
}

function indexOfCrlf(buffer, fromIndex) {
  let index = fromIndex
  while (index < buffer.length - 1) {
    if (buffer[index] === 13 && buffer[index + 1] === 10) return index
    index += 1
  }
  return -1
}

/**
 * Decodes an `aws-chunked` / `STREAMING-*` flexible-checksum request body into
 * the exact object bytes. Plain bodies pass through with a 20 MiB cap.
 */
export function decodeAwsChunkedIfNeeded(rawBuf, headers) {
  const buffer = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf)
  const contentEncoding = readHeader(headers, 'content-encoding').toLowerCase()
  const contentSha256 = readHeader(headers, 'x-amz-content-sha256').trim()
  const isAwsChunked =
    contentEncoding.split(',').some((part) => part.trim() === 'aws-chunked') ||
    /^STREAMING-/i.test(contentSha256)
  if (!isAwsChunked) {
    if (buffer.length > MAX_OBJECT_BYTES) {
      throw new R2MockHttpError(413, 'EntityTooLarge', 'Object exceeds the 20 MiB mock limit.')
    }
    return buffer
  }

  const declaredRaw = readHeader(headers, 'x-amz-decoded-content-length').trim()
  let declaredLength = null
  if (declaredRaw !== '') {
    if (!/^\d+$/.test(declaredRaw)) {
      throw new R2MockHttpError(400, 'InvalidRequest', 'Invalid x-amz-decoded-content-length header.')
    }
    declaredLength = Number(declaredRaw)
    if (!Number.isSafeInteger(declaredLength)) {
      throw new R2MockHttpError(400, 'InvalidRequest', 'Invalid x-amz-decoded-content-length header.')
    }
    if (declaredLength > MAX_OBJECT_BYTES) {
      throw new R2MockHttpError(413, 'EntityTooLarge', 'Object exceeds the 20 MiB mock limit.')
    }
  }

  const chunks = []
  let offset = 0
  let total = 0
  let finished = false
  while (!finished) {
    if (offset >= buffer.length) {
      throw new R2MockHttpError(400, 'IncompleteBody', 'Truncated aws-chunked payload.')
    }
    const lineEnd = indexOfCrlf(buffer, offset)
    if (lineEnd === -1) {
      throw new R2MockHttpError(400, 'IncompleteBody', 'Truncated aws-chunked chunk header.')
    }
    const headerLine = buffer.subarray(offset, lineEnd).toString('latin1')
    offset = lineEnd + 2
    const sizeToken = headerLine.split(';', 1)[0].trim()
    if (!/^[0-9a-fA-F]+$/.test(sizeToken)) {
      throw new R2MockHttpError(400, 'InvalidRequest', 'Malformed aws-chunked chunk size.')
    }
    const chunkSize = parseInt(sizeToken, 16)
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 0) {
      throw new R2MockHttpError(400, 'InvalidRequest', 'Malformed aws-chunked chunk size.')
    }
    if (chunkSize === 0) {
      let sawFinalCrlf = false
      while (offset < buffer.length) {
        const trailerEnd = indexOfCrlf(buffer, offset)
        if (trailerEnd === -1) {
          throw new R2MockHttpError(400, 'IncompleteBody', 'Truncated aws-chunked trailer.')
        }
        const trailerLength = trailerEnd - offset
        offset = trailerEnd + 2
        if (trailerLength === 0) {
          sawFinalCrlf = true
          break
        }
      }
      if (!sawFinalCrlf) {
        throw new R2MockHttpError(400, 'IncompleteBody', 'Missing aws-chunked trailer terminator.')
      }
      finished = true
      continue
    }
    if (total + chunkSize > MAX_OBJECT_BYTES) {
      throw new R2MockHttpError(413, 'EntityTooLarge', 'Object exceeds the 20 MiB mock limit.')
    }
    if (offset + chunkSize + 2 > buffer.length) {
      throw new R2MockHttpError(400, 'IncompleteBody', 'Truncated aws-chunked chunk data.')
    }
    chunks.push(buffer.subarray(offset, offset + chunkSize))
    total += chunkSize
    offset += chunkSize
    if (buffer[offset] !== 13 || buffer[offset + 1] !== 10) {
      throw new R2MockHttpError(400, 'InvalidRequest', 'Malformed aws-chunked chunk terminator.')
    }
    offset += 2
  }

  const decoded = chunks.length === 1 ? Buffer.from(chunks[0]) : Buffer.concat(chunks, total)
  if (decoded.length > MAX_OBJECT_BYTES) {
    throw new R2MockHttpError(413, 'EntityTooLarge', 'Object exceeds the 20 MiB mock limit.')
  }
  if (declaredLength !== null && decoded.length !== declaredLength) {
    throw new R2MockHttpError(
      400,
      'IncompleteBody',
      'Decoded length does not match x-amz-decoded-content-length.',
    )
  }
  return decoded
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

function sendXml(res, statusCode, xml) {
  if (res.writableEnded) return statusCode
  const buffer = Buffer.from(xml, 'utf8')
  res.writeHead(statusCode, {
    'Content-Type': XML_CONTENT_TYPE,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
  })
  res.end(buffer)
  return statusCode
}

function sendS3Error(res, method, statusCode, code, message, key) {
  if (res.writableEnded) return statusCode
  const keyXml = typeof key === 'string' && key !== '' ? `<Key>${escapeXml(key)}</Key>` : ''
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<Error><Code>${escapeXml(code)}</Code><Message>${escapeXml(message)}</Message>${keyXml}` +
    '<RequestId>salon-closure-r2-mock</RequestId></Error>'
  const buffer = Buffer.from(xml, 'utf8')
  if (method === 'HEAD') {
    res.writeHead(statusCode, {
      'Content-Type': XML_CONTENT_TYPE,
      'Content-Length': 0,
      'Cache-Control': 'no-store',
    })
    res.end()
    return statusCode
  }
  res.writeHead(statusCode, {
    'Content-Type': XML_CONTENT_TYPE,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-store',
  })
  res.end(buffer)
  return statusCode
}

function faultErrorCode(statusCode) {
  if (statusCode === 400) return 'InvalidRequest'
  if (statusCode === 403) return 'AccessDenied'
  if (statusCode === 404) return 'NoSuchKey'
  if (statusCode === 409) return 'Conflict'
  if (statusCode === 429) return 'SlowDown'
  if (statusCode === 503) return 'ServiceUnavailable'
  if (statusCode >= 500) return 'InternalError'
  return 'InvalidRequest'
}

function readRequestBody(req, maxBytes) {
  return new Promise((resolve) => {
    const chunks = []
    let total = 0
    let tooLarge = false
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    req.on('data', (chunk) => {
      if (settled) return
      total += chunk.length
      if (total > maxBytes) {
        tooLarge = true
        chunks.length = 0
        return
      }
      if (!tooLarge) chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) {
        finish({ ok: false, statusCode: 413, buffer: Buffer.alloc(0) })
        return
      }
      finish({ ok: true, buffer: Buffer.concat(chunks) })
    })
    req.on('error', () => finish({ ok: false, statusCode: 400, buffer: Buffer.alloc(0) }))
  })
}

function safeDecodeSegment(segment) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

function parseS3Path(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/')) return null
  const rest = pathname.slice(1)
  if (rest === '') return null
  const slashIndex = rest.indexOf('/')
  const rawBucket = slashIndex === -1 ? rest : rest.slice(0, slashIndex)
  const rawKey = slashIndex === -1 ? '' : rest.slice(slashIndex + 1)
  const bucket = safeDecodeSegment(rawBucket)
  if (
    bucket === null ||
    bucket === '' ||
    bucket === '.' ||
    bucket === '..' ||
    bucket.includes('/') ||
    bucket.includes('\\') ||
    bucket.includes('\0')
  ) {
    return null
  }
  if (rawKey === '') return { bucket, key: '' }
  const decodedSegments = []
  for (const segment of rawKey.split('/')) {
    const decoded = safeDecodeSegment(segment)
    if (decoded === null || decoded.includes('\0')) return null
    decodedSegments.push(decoded)
  }
  const key = decodedSegments.join('/')
  if (key === '' || key === '.' || key === '..') return null
  if (key.split('/').some((part) => part === '..')) return null
  return { bucket, key }
}

function objectMapKey(bucket, key) {
  return `${bucket}\u0000${key}`
}

function recordTraffic(state, entry) {
  state.traffic.push(entry)
  if (state.traffic.length > MAX_TRAFFIC_ENTRIES) {
    state.traffic.splice(0, state.traffic.length - MAX_TRAFFIC_ENTRIES)
  }
}

function consumeFault(state, method, key) {
  const keyText = typeof key === 'string' ? key : ''
  for (let index = 0; index < state.faults.length; index += 1) {
    const fault = state.faults[index]
    if (fault.method !== method) continue
    if (fault.keySubstring !== null && !keyText.includes(fault.keySubstring)) continue
    state.faults.splice(index, 1)
    return fault
  }
  return null
}

function encodeContinuationToken(lastKey) {
  if (typeof lastKey !== 'string' || lastKey === '') {
    throw new Error('Continuation token key must be a non-empty string.')
  }
  return Buffer.from(JSON.stringify({ afterKey: lastKey }), 'utf8').toString('base64url')
}

function decodeContinuationToken(token) {
  if (typeof token !== 'string' || token.length === 0) return null
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null
  let decoded
  try {
    decoded = Buffer.from(token, 'base64url').toString('utf8')
  } catch {
    return null
  }
  let parsed
  try {
    parsed = JSON.parse(decoded)
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.afterKey !== 'string' || parsed.afterKey.length === 0) {
    return null
  }
  return parsed.afterKey
}

function handleListObjectsV2(res, state, bucket, parsedUrl) {
  const prefix = parsedUrl.searchParams.get('prefix') ?? ''
  const maxKeysRaw = parsedUrl.searchParams.get('max-keys')
  let maxKeys = 1000
  if (maxKeysRaw !== null && maxKeysRaw.trim() !== '') {
    const trimmed = maxKeysRaw.trim()
    if (!/^\d+$/.test(trimmed)) {
      return sendS3Error(res, 'GET', 400, 'InvalidArgument', 'Invalid max-keys.')
    }
    maxKeys = Number(trimmed)
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 0 || maxKeys > 1000) {
      return sendS3Error(res, 'GET', 400, 'InvalidArgument', 'Invalid max-keys.')
    }
  }
  const tokenRaw = parsedUrl.searchParams.get('continuation-token')
  let afterKey = null
  if (tokenRaw !== null) {
    const decoded = decodeContinuationToken(tokenRaw)
    if (decoded === null) {
      return sendS3Error(res, 'GET', 400, 'InvalidArgument', 'Invalid continuation-token.')
    }
    afterKey = decoded
  }
  const all = Array.from(state.objects.values())
    .filter((object) => object.bucket === bucket && object.key.startsWith(prefix))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const remaining = afterKey === null ? all : all.filter((object) => object.key > afterKey)
  const page = remaining.slice(0, maxKeys)
  const isTruncated = maxKeys > 0 && remaining.length > maxKeys
  const nextToken =
    isTruncated && page.length > 0 ? encodeContinuationToken(page[page.length - 1].key) : null
  const contentsXml = page
    .map(
      (object) =>
        '<Contents>' +
        `<Key>${escapeXml(object.key)}</Key>` +
        `<LastModified>${object.lastModified.toISOString()}</LastModified>` +
        `<ETag>${escapeXml(object.etag)}</ETag>` +
        `<Size>${object.body.length}</Size>` +
        '<StorageClass>STANDARD</StorageClass>' +
        '</Contents>',
    )
    .join('')
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
    `<Name>${escapeXml(bucket)}</Name>` +
    `<Prefix>${escapeXml(prefix)}</Prefix>` +
    `<KeyCount>${page.length}</KeyCount>` +
    `<MaxKeys>${maxKeys}</MaxKeys>` +
    `<IsTruncated>${isTruncated ? 'true' : 'false'}</IsTruncated>` +
    (nextToken !== null
      ? `<NextContinuationToken>${escapeXml(nextToken)}</NextContinuationToken>`
      : '') +
    contentsXml +
    '</ListBucketResult>'
  return sendXml(res, 200, xml)
}

async function handlePutObject(req, res, state, method, bucket, key) {
  const raw = await readRequestBody(req, MAX_RAW_BODY_BYTES)
  if (!raw.ok) {
    return sendS3Error(
      res,
      method,
      raw.statusCode === 413 ? 413 : 400,
      raw.statusCode === 413 ? 'EntityTooLarge' : 'InvalidRequest',
      raw.statusCode === 413 ? 'Object exceeds the 20 MiB mock limit.' : 'Malformed request body.',
      key,
    )
  }
  let body
  try {
    body = decodeAwsChunkedIfNeeded(raw.buffer, req.headers)
  } catch (error) {
    if (error instanceof R2MockHttpError) {
      return sendS3Error(res, method, error.statusCode, error.code, error.message, key)
    }
    return sendS3Error(res, method, 400, 'InvalidRequest', 'Malformed request body.', key)
  }
  const contentTypeRaw = readHeader(req.headers, 'content-type').trim()
  const contentType = contentTypeRaw === '' ? 'application/octet-stream' : contentTypeRaw
  const etag = `"${createHash('md5').update(body).digest('hex')}"`
  const lastModified = new Date()
  state.objects.set(objectMapKey(bucket, key), {
    bucket,
    key,
    body,
    contentType,
    etag,
    lastModified,
  })
  if (res.writableEnded) return 200
  res.writeHead(200, {
    ETag: etag,
    'Content-Length': 0,
    'Cache-Control': 'no-store',
  })
  res.end()
  return 200
}

function handleGetObject(res, method, state, bucket, key) {
  const object = state.objects.get(objectMapKey(bucket, key))
  if (!object) {
    return sendS3Error(res, method, 404, 'NoSuchKey', 'The specified key does not exist.', key)
  }
  res.writeHead(200, {
    'Content-Type': object.contentType,
    'Content-Length': object.body.length,
    ETag: object.etag,
    'Last-Modified': object.lastModified.toUTCString(),
    'Cache-Control': 'no-store',
  })
  res.end(object.body)
  return 200
}

function handleHeadObject(res, method, state, bucket, key) {
  const object = state.objects.get(objectMapKey(bucket, key))
  if (!object) {
    return sendS3Error(res, method, 404, 'NoSuchKey', 'The specified key does not exist.', key)
  }
  res.writeHead(200, {
    'Content-Type': object.contentType,
    'Content-Length': object.body.length,
    ETag: object.etag,
    'Last-Modified': object.lastModified.toUTCString(),
    'Cache-Control': 'no-store',
  })
  res.end()
  return 200
}

function handleDeleteObject(res, state, bucket, key) {
  state.objects.delete(objectMapKey(bucket, key))
  res.writeHead(204, { 'Cache-Control': 'no-store' })
  res.end()
  return 204
}

async function handleDeleteObjects(req, res, state, method, bucket) {
  const raw = await readRequestBody(req, MAX_CONTROL_BODY_BYTES)
  if (!raw.ok) {
    return sendS3Error(
      res,
      method,
      raw.statusCode === 413 ? 413 : 400,
      raw.statusCode === 413 ? 'EntityTooLarge' : 'InvalidRequest',
      raw.statusCode === 413
        ? 'Delete request body exceeds the mock limit.'
        : 'Malformed delete request body.',
    )
  }
  let bodyBuffer
  try {
    bodyBuffer = decodeAwsChunkedIfNeeded(raw.buffer, req.headers)
  } catch (error) {
    if (error instanceof R2MockHttpError) {
      return sendS3Error(res, method, error.statusCode, error.code, error.message)
    }
    return sendS3Error(res, method, 400, 'InvalidRequest', 'Malformed delete request body.')
  }
  const xml = bodyBuffer.toString('utf8')
  const keyPattern = /<Key>([\s\S]*?)<\/Key>/gi
  const deletedKeys = []
  let match
  while ((match = keyPattern.exec(xml)) !== null) {
    const key = unescapeXml(match[1])
    if (key === '' || key.includes('\0')) continue
    state.objects.delete(objectMapKey(bucket, key))
    deletedKeys.push(key)
  }
  const xmlResult =
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">' +
    deletedKeys.map((key) => `<Deleted><Key>${escapeXml(key)}</Key></Deleted>`).join('') +
    '</DeleteResult>'
  return sendXml(res, 200, xmlResult)
}

async function handleS3(req, res, state, parsedPath, method, parsedUrl) {
  if (parsedPath === null) {
    req.resume()
    return sendS3Error(res, method, 400, 'InvalidURI', 'Malformed S3 request path.')
  }
  const { bucket, key } = parsedPath
  if (key === '') {
    if (method === 'GET') {
      if (parsedUrl.searchParams.get('list-type') !== '2') {
        req.resume()
        return sendS3Error(
          res,
          method,
          400,
          'InvalidArgument',
          'Only list-type=2 bucket listings are supported.',
        )
      }
      const fault = consumeFault(state, method, '')
      if (fault !== null) {
        req.resume()
        return sendS3Error(
          res,
          method,
          fault.statusCode,
          faultErrorCode(fault.statusCode),
          'Injected mock fault.',
        )
      }
      return handleListObjectsV2(res, state, bucket, parsedUrl)
    }
    if (method === 'POST') {
      if (!parsedUrl.searchParams.has('delete')) {
        req.resume()
        return sendS3Error(res, method, 404, 'NoSuchKey', 'The specified key does not exist.')
      }
      const fault = consumeFault(state, method, '')
      if (fault !== null) {
        req.resume()
        return sendS3Error(
          res,
          method,
          fault.statusCode,
          faultErrorCode(fault.statusCode),
          'Injected mock fault.',
        )
      }
      return handleDeleteObjects(req, res, state, method, bucket)
    }
    req.resume()
    return sendS3Error(
      res,
      method,
      405,
      'MethodNotAllowed',
      'The specified method is not allowed against this resource.',
    )
  }

  const fault = consumeFault(state, method, key)
  if (fault !== null) {
    req.resume()
    return sendS3Error(
      res,
      method,
      fault.statusCode,
      faultErrorCode(fault.statusCode),
      'Injected mock fault.',
      key,
    )
  }
  if (method === 'PUT') return handlePutObject(req, res, state, method, bucket, key)
  if (method === 'GET') return handleGetObject(res, method, state, bucket, key)
  if (method === 'HEAD') return handleHeadObject(res, method, state, bucket, key)
  if (method === 'DELETE') return handleDeleteObject(res, state, bucket, key)
  req.resume()
  return sendS3Error(
    res,
    method,
    405,
    'MethodNotAllowed',
    'The specified method is not allowed against this resource.',
    key,
  )
}

function currentOrigin(server, config) {
  try {
    const address = server.address()
    if (address && typeof address === 'object' && typeof address.port === 'number') {
      return `http://127.0.0.1:${address.port}`
    }
  } catch {
    // Fall back to the configured origin below.
  }
  return config.origin
}

async function handleControl(req, res, state, server, config, method, pathname, parsedUrl) {
  if (pathname === '/__mock/health') {
    if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    return sendJson(res, 200, {
      ok: true,
      harness: HARNESS,
      origin: currentOrigin(server, config),
      objectCount: state.objects.size,
    })
  }
  if (pathname === '/__mock/objects') {
    if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    const objects = Array.from(state.objects.values())
      .map((object) => ({ bucket: object.bucket, key: object.key, size: object.body.length }))
      .sort((a, b) => {
        if (a.bucket !== b.bucket) return a.bucket < b.bucket ? -1 : 1
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
      })
    return sendJson(res, 200, { count: objects.length, objects })
  }
  if (pathname === '/__mock/traffic') {
    if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    return sendJson(res, 200, { count: state.traffic.length, entries: state.traffic.slice() })
  }
  if (pathname === '/__mock/reset') {
    if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    req.resume()
    state.objects.clear()
    state.faults.length = 0
    state.traffic.length = 0
    return sendJson(res, 200, { ok: true })
  }
  if (pathname === '/__mock/fault') {
    if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    const raw = await readRequestBody(req, MAX_CONTROL_BODY_BYTES)
    if (!raw.ok) {
      return sendJson(res, raw.statusCode === 413 ? 413 : 400, {
        ok: false,
        error: raw.statusCode === 413 ? 'payload_too_large' : 'invalid_body',
      })
    }
    let parsed
    try {
      parsed = JSON.parse(raw.buffer.toString('utf8'))
    } catch {
      return sendJson(res, 400, { ok: false, error: 'invalid_json' })
    }
    if (!isRecord(parsed)) {
      return sendJson(res, 400, { ok: false, error: 'invalid_fault' })
    }
    const rawMethod = parsed.method
    if (typeof rawMethod !== 'string') {
      return sendJson(res, 400, { ok: false, error: 'invalid_fault' })
    }
    const faultMethod = rawMethod.trim().toUpperCase()
    if (!S3_METHODS.includes(faultMethod)) {
      return sendJson(res, 400, { ok: false, error: 'invalid_fault' })
    }
    let keySubstring = null
    if (parsed.keySubstring !== undefined && parsed.keySubstring !== null) {
      if (typeof parsed.keySubstring !== 'string') {
        return sendJson(res, 400, { ok: false, error: 'invalid_fault' })
      }
      keySubstring = parsed.keySubstring === '' ? null : parsed.keySubstring
    }
    const statusCode = parsed.statusCode
    if (!Number.isInteger(statusCode) || statusCode < 400 || statusCode > 599) {
      return sendJson(res, 400, { ok: false, error: 'invalid_fault' })
    }
    const fault = { method: faultMethod, keySubstring, statusCode }
    state.faults.push(fault)
    return sendJson(res, 200, { ok: true, count: state.faults.length, fault })
  }
  if (pathname === '/__mock/object') {
    if (method !== 'DELETE') return sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
    const raw = await readRequestBody(req, MAX_CONTROL_BODY_BYTES)
    if (!raw.ok) {
      return sendJson(res, raw.statusCode === 413 ? 413 : 400, {
        ok: false,
        error: raw.statusCode === 413 ? 'payload_too_large' : 'invalid_body',
      })
    }
    let bucket = null
    let key = null
    const bodyText = raw.buffer.toString('utf8').trim()
    if (bodyText !== '') {
      let parsed
      try {
        parsed = JSON.parse(bodyText)
      } catch {
        return sendJson(res, 400, { ok: false, error: 'invalid_json' })
      }
      if (!isRecord(parsed)) return sendJson(res, 400, { ok: false, error: 'invalid_object' })
      bucket = parsed.bucket
      key = parsed.key
    } else {
      bucket = parsedUrl.searchParams.get('bucket')
      key = parsedUrl.searchParams.get('key')
    }
    if (
      typeof bucket !== 'string' ||
      typeof key !== 'string' ||
      bucket === '' ||
      key === '' ||
      bucket.includes('\0') ||
      key.includes('\0')
    ) {
      return sendJson(res, 400, { ok: false, error: 'invalid_object' })
    }
    const deleted = state.objects.delete(objectMapKey(bucket, key))
    return sendJson(res, 200, { ok: true, deleted })
  }
  return sendJson(res, 404, { ok: false, error: 'not_found' })
}

export function createSalonR2MockServer(options = {}) {
  const safeOptions = isRecord(options) ? options : {}
  const endpointValue = Object.prototype.hasOwnProperty.call(safeOptions, 'endpoint')
    ? safeOptions.endpoint
    : process.env[ENDPOINT_ENV_NAME]
  const config = parseEndpoint(endpointValue)
  const state = {
    objects: new Map(),
    faults: [],
    traffic: [],
  }
  const server = http.createServer((req, res) => {
    const method = (req.method ?? 'GET').toUpperCase()
    let parsedUrl
    try {
      parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      sendS3Error(res, method, 400, 'InvalidURI', 'Malformed request URL.')
      return
    }
    const pathname = parsedUrl.pathname
    if (pathname.startsWith(MOCK_PREFIX)) {
      void handleControl(req, res, state, server, config, method, pathname, parsedUrl).catch(() => {
        sendJson(res, 500, { ok: false, error: 'internal_error' })
      })
      return
    }
    const parsedPath = parseS3Path(pathname)
    const bucket = parsedPath === null ? null : parsedPath.bucket
    const key = parsedPath === null || parsedPath.key === '' ? null : parsedPath.key
    void handleS3(req, res, state, parsedPath, method, parsedUrl).then(
      (statusCode) => {
        recordTraffic(state, {
          method,
          bucket,
          key,
          statusCode,
          authorizationRedacted: true,
        })
      },
      () => {
        const statusCode = sendS3Error(res, method, 500, 'InternalError', 'Internal mock error.')
        recordTraffic(state, {
          method,
          bucket,
          key,
          statusCode,
          authorizationRedacted: true,
        })
      },
    )
  })
  return { server, state, config, origin: config.origin }
}

const activeServers = []
let shutdownRequested = false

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

function start() {
  let instance
  try {
    instance = createSalonR2MockServer()
  } catch {
    process.stderr.write(JSON.stringify({ event: 'error', harness: HARNESS, code: 'INVALID_ENDPOINT' }) + '\n')
    shutdown(1)
    return
  }
  const { server, config } = instance
  activeServers.push(server)
  server.on('error', (error) => {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : 'UNKNOWN'
    process.stderr.write(JSON.stringify({ event: 'error', harness: HARNESS, code }) + '\n')
    shutdown(1)
  })
  server.listen(config.port, config.listenHost, () => {
    process.stdout.write(JSON.stringify({ event: 'ready', harness: HARNESS, origin: config.origin }) + '\n')
  })
}

function isMainModule() {
  const argv1 = process.argv[1]
  if (typeof argv1 !== 'string' || argv1.trim() === '') return false
  try {
    return import.meta.url === pathToFileURL(argv1).href
  } catch {
    return false
  }
}

if (isMainModule()) {
  process.on('SIGINT', () => shutdown(0))
  process.on('SIGTERM', () => shutdown(0))
  start()
}
