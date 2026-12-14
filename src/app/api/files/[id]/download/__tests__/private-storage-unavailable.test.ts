/** @jest-environment node */
/**
 * A private file is streamed from the private bucket only. When that bucket
 * is not configured the download answers 503, never a fallback and never a 500.
 */
import { NextRequest } from 'next/server'

const FILE_ID = '11111111-1111-4111-8111-111111111111'

jest.mock('@/lib/auth', () => ({
  authWithCompany: async () => ({ user: { id: 'u1', tenantId: 't1', role: 'owner' } }),
}))
jest.mock('@/lib/auth/roles', () => ({ requirePermission: () => null }))
jest.mock('@/lib/branches/scope', () => ({ requireCompanyScreen: () => {}, scopeOf: () => ({ mode: 'company' }) }))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/db', () => ({
  withTenant: async (_session: unknown, fn: (db: unknown) => unknown) =>
    fn({
      query: {
        files: {
          findFirst: async () => ({
            id: FILE_ID,
            isFolder: false,
            isPrivate: true,
            fileName: 'contract.pdf',
            fileType: 'application/pdf',
            fileUrl: '/storage/private/acme/contract.pdf',
            privateFileUrl: null,
            thumbnailUrl: null,
            contentHash: null,
            attachedToType: null,
          }),
        },
      },
    }),
}))
jest.mock('@/lib/files', () => {
  const r2 = jest.requireActual('@/lib/files/r2')
  return {
    keyFromUrl: () => 'private/acme/contract.pdf',
    getFromR2: async () => {
      throw new r2.PrivateStorageUnavailableError()
    },
    logFileAudit: () => {},
    getRequestMeta: () => ({ ip: null, userAgent: null }),
  }
})

import { GET } from '../route'

it('answers 503 when the private bucket is not configured', async () => {
  const response = await GET(new NextRequest(`http://localhost/api/files/${FILE_ID}/download`), {
    params: Promise.resolve({ id: FILE_ID }),
  })
  expect(response.status).toBe(503)
})
