/** @jest-environment node */

/**
 * The plan of the cleanup of the bucket.
 *
 * The cleanup removes the objects that no row of the database points at. A
 * column that holds the url of an object of the bucket and that the scan does
 * not read is a live object waiting to be removed by the next cleanup.
 *
 * The image of the header of a letter head is such a column: its name says
 * nothing about the bucket, and the url of the image is written in the
 * settings of the letter head.
 */

import { NextRequest } from 'next/server'

const SUPER_ADMIN_ID = '99999999-9999-4999-8999-999999999999'
const CDN = 'https://cdn.example.com'
// The only object of the bucket: the image of the header of a letter head.
const LETTER_HEAD_KEY = 'alpha-garage/ab/letter-head.png'

jest.mock('@/lib/db', () => {
  const select = jest.fn((fields: Record<string, unknown>) => {
    const rows = 'count' in fields ? [{ count: 0 }] : []
    const chain: Record<string, unknown> = {}
    chain.from = jest.fn(() => chain)
    chain.where = jest.fn(() => chain)
    chain.limit = jest.fn(() => chain)
    chain.then = (
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve(rows).then(resolve, reject)
    return chain
  })

  return {
    db: {
      execute: jest.fn(),
      select,
      insert: jest.fn(() => ({ values: jest.fn(async () => []) })),
    },
  }
})

jest.mock('@/lib/admin', () => ({
  validateAdminSession: jest.fn(async () => ({ superAdminId: SUPER_ADMIN_ID })),
  withRateLimit: jest.fn(async () => null),
  adminRateLimitKey: jest.fn(() => 'admin-rate-limit-key'),
}))

jest.mock('@/lib/admin/audit', () => ({
  logAdminAction: jest.fn(async () => {}),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('next/headers', () => ({
  headers: jest.fn(async () => new Headers()),
}))

jest.mock('@/lib/files/r2', () => ({
  listByPrefix: jest.fn(async () => [LETTER_HEAD_KEY]),
  deleteManyFromR2: jest.fn(async () => 0),
  keyFromUrl: jest.fn((url: string) =>
    url.startsWith(CDN + '/') ? url.slice(CDN.length + 1) : null,
  ),
  isR2PublicUrlConfigured: jest.fn(() => true),
}))

import { db } from '@/lib/db'
import { GET } from '@/app/api/sys-control/r2-cleanup/route'

const executeMock = db.execute as unknown as jest.Mock

/** The columns the scan of the cleanup finds in the database. */
const DISCOVERED_COLUMNS = [
  { table: 'letter_heads', column: 'header_image', dataType: 'text' },
  { table: 'letter_heads', column: 'footer_image', dataType: 'text' },
]

/** What each of the columns holds. */
const COLUMN_VALUES: Record<string, Array<{ value: string }>> = {
  'letter_heads.header_image': [{ value: `${CDN}/${LETTER_HEAD_KEY}` }],
  'letter_heads.footer_image': [],
}

/** The text of the query, as it was sent to the database. */
function queryText(query: unknown): string {
  const chunks = (query as { queryChunks?: unknown[] })?.queryChunks ?? []
  return chunks.map(chunkText).join(' ')

  function chunkText(chunk: unknown): string {
    if (typeof chunk === 'string') return chunk
    const value = (chunk as { value?: unknown })?.value
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.join(' ')
    // A query inside the query.
    const nested = (chunk as { queryChunks?: unknown[] })?.queryChunks
    if (Array.isArray(nested)) return nested.map(chunkText).join(' ')
    return ''
  }
}

describe('the plan of the cleanup of the bucket', () => {
  beforeEach(() => {
    jest.clearAllMocks()

    let call = 0
    executeMock.mockImplementation(async () => {
      call += 1
      // The first query asks the database for the columns to read, the next
      // ones ask for the values of every column of the list.
      if (call === 1) return { rows: DISCOVERED_COLUMNS }
      const column = DISCOVERED_COLUMNS[call - 2]
      return { rows: COLUMN_VALUES[`${column.table}.${column.column}`] ?? [] }
    })
  })

  it('asks the database for the columns whose name says nothing about the bucket', async () => {
    await GET(new NextRequest('http://localhost/api/sys-control/r2-cleanup'))

    expect(queryText(executeMock.mock.calls[0][0])).toContain('letter_heads')
  })

  it('keeps the object that only a letter head points at', async () => {
    const res = await GET(new NextRequest('http://localhost/api/sys-control/r2-cleanup'))
    const body = await res.json()

    expect(res.status).toBe(200)
    // The image of the letter head is read: the object is not an orphan.
    expect(body.summary.referenceColumnsScanned).toBe(2)
    expect(body.summary.orphanedObjects).toBe(0)
    expect(body.plan.keys).toEqual([])
    expect(body.plan.count).toBe(0)
  })
})
