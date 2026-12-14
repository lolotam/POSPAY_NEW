/** @jest-environment node */
/**
 * The thumbnail route checks the private bucket only for the object it
 * serves. A public thumbnail of a private original is still served when the
 * private bucket is not configured; a private thumbnail answers 503.
 */
import { NextRequest } from 'next/server'

const FILE_ID = '11111111-1111-4111-8111-111111111111'
let row: Record<string, unknown> = {}

jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: 'u1', tenantId: 't1', tenantSlug: 'acme', role: 'owner' } }),
}))
jest.mock('@/lib/branches/scope', () => ({ requireCompanyScreen: () => {}, scopeOf: () => ({ mode: 'company' }) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db', () => ({
  withTenant: async (_session: unknown, fn: (db: unknown) => unknown) =>
    fn({ query: { files: { findFirst: async () => row } } }),
}))
jest.mock('@/lib/files', () => {
  const r2 = jest.requireActual('@/lib/files/r2')
  return {
    keyFromUrl: r2.keyFromUrl,
    cdnUrl: (key: string) => `https://cdn.example/${key}`,
    getFromR2: async () => ({ buffer: Buffer.from('jpg'), contentType: 'image/jpeg' }),
  }
})

import { GET } from '../route'

const PRIVATE_NAMES = ['R2_PRIVATE_BUCKET_NAME', 'R2_PRIVATE_ACCESS_KEY_ID', 'R2_PRIVATE_SECRET_ACCESS_KEY']
const ORIGINAL = Object.fromEntries(PRIVATE_NAMES.map((name) => [name, process.env[name]]))
beforeEach(() => {
  for (const name of PRIVATE_NAMES) delete process.env[name]
})
afterAll(() => {
  for (const name of PRIVATE_NAMES) {
    if (ORIGINAL[name] === undefined) delete process.env[name]
    else process.env[name] = ORIGINAL[name]
  }
})

const base = {
  id: FILE_ID,
  isFolder: false,
  isPrivate: false,
  fileType: 'image/png',
  contentHash: 'abc',
  attachedToType: null,
}

function call(headers: Record<string, string> = {}) {
  return GET(new NextRequest(`http://localhost/api/files/${FILE_ID}/thumbnail`, { headers }), {
    params: Promise.resolve({ id: FILE_ID }),
  })
}

it('serves a public thumbnail of a private original without the private bucket', async () => {
  row = { ...base, fileUrl: '/storage/private/acme/ab/x.png', thumbnailUrl: '/uploads/acme/thumbnails/x.jpg' }
  const response = await call()
  expect(response.status).not.toBe(503)
})

it('answers 503 for a private thumbnail without the private bucket', async () => {
  row = { ...base, isPrivate: true, fileUrl: '/storage/private/acme/ab/x.png', thumbnailUrl: '/storage/private/acme/thumbnails/x.jpg' }
  const response = await call()
  expect(response.status).toBe(503)
})

it('answers 503, not 304, when the cached copy may be the private original', async () => {
  row = { ...base, fileUrl: '/storage/private/acme/ab/x.png', thumbnailUrl: '/uploads/acme/thumbnails/x.jpg' }
  const response = await call({ 'if-none-match': '"thumb-abc"' })
  expect(response.status).toBe(503)
})
