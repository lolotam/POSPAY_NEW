/** @jest-environment node */
/**
 * A bulk delete that includes a private file is refused (503) BEFORE any row
 * is dropped when the private bucket is not configured, so no row goes while
 * its object stays behind.
 */
import { NextRequest } from 'next/server'

const FILE_ID = '11111111-1111-4111-8111-111111111111'
const deleteRows = jest.fn()

jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: 'u1', tenantId: 't1', tenantSlug: 'acme', role: 'owner' } }),
}))
jest.mock('@/lib/auth/roles', () => ({ requirePermission: () => null }))
jest.mock('@/lib/branches/scope', () => ({ requireCompanyScreen: () => {}, scopeOf: () => ({ mode: 'company' }) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db', () => ({
  withTenant: async (_session: unknown, fn: (db: unknown) => unknown) =>
    fn({
      query: {
        files: {
          findMany: async () => [
            { id: FILE_ID, isFolder: false, contentHash: 'abc', fileUrl: '/storage/private/acme/ab/x.pdf', thumbnailUrl: null, privateFileUrl: null },
          ],
          findFirst: async () => undefined,
        },
      },
      // The locked read of the rows: select().from().where().orderBy().for().
      select: () => {
        const rows = [
          { id: FILE_ID, isFolder: false, contentHash: 'abc', fileUrl: '/storage/private/acme/ab/x.pdf', thumbnailUrl: null, privateFileUrl: null },
        ]
        const chain = { from: () => chain, where: () => chain, orderBy: () => chain, for: async () => rows }
        return chain
      },
      delete: () => ({ where: deleteRows }),
    }),
}))

import { POST } from '../route'

const PRIVATE_NAMES = ['R2_PRIVATE_BUCKET_NAME', 'R2_PRIVATE_ACCESS_KEY_ID', 'R2_PRIVATE_SECRET_ACCESS_KEY']
const ORIGINAL = Object.fromEntries(PRIVATE_NAMES.map((name) => [name, process.env[name]]))
afterAll(() => {
  for (const name of PRIVATE_NAMES) {
    if (ORIGINAL[name] === undefined) delete process.env[name]
    else process.env[name] = ORIGINAL[name]
  }
})

beforeEach(() => {
  for (const name of ['R2_PRIVATE_BUCKET_NAME', 'R2_PRIVATE_ACCESS_KEY_ID', 'R2_PRIVATE_SECRET_ACCESS_KEY']) delete process.env[name]
  deleteRows.mockReset()
})

it('answers 503 and drops no row when the private bucket is not configured', async () => {
  const response = await POST(
    new NextRequest('http://localhost/api/files/bulk', {
      method: 'POST',
      body: JSON.stringify({ action: 'delete', fileIds: [FILE_ID] }),
      headers: { 'content-type': 'application/json' },
    }),
  )
  expect(response.status).toBe(503)
  expect(deleteRows).not.toHaveBeenCalled()
})
