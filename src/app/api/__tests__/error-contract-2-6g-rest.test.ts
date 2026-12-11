/** @jest-environment node */

/**
 * The contract of the errors of the pairs of station 2.6g-rest.
 *
 * The real handlers are invoked. The default request must still read exactly
 * the body of the old contract, and the request that opts into the new
 * contract reads the same body plus the descriptor of the outcome.
 */

jest.mock('@/lib/branches/scope', () => {
  const actual = jest.requireActual('@/lib/branches/scope')
  return { ...actual, scopeOf: jest.fn(() => actual.COMPANY_SCOPE) }
})

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(),
  resolveUserIdRequired: jest.fn(async () => '55555555-5555-4555-8555-55555555555a'),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

jest.mock('@/lib/websocket/broadcast', () => ({ logAndBroadcast: jest.fn() }))

jest.mock('@/lib/db/storage-quota', () => ({ requireQuota: jest.fn(async () => null) }))

/**
 * The database of the tests: every row is missing, so each route answers its
 * own refusal without a real database.
 */
const fakeDb = {
  query: {
    warehouses: { findFirst: async () => undefined },
    sales: { findFirst: async () => undefined },
  },
  select: () => ({
    from: () => ({
      // The result of the query is a promise, and it also carries the
      // `limit` of a second kind of query.
      where: () => Object.assign(Promise.resolve([{ count: 0 }]), { limit: async () => [] }),
    }),
  }),
}

jest.mock('@/lib/db', () => ({
  db: {},
  withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) => cb(fakeDb)),
  withTenantTransaction: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb(fakeDb),
  ),
}))

import { NextRequest } from 'next/server'
import { authWithCompany } from '@/lib/auth'
import { POST as parseHeaders } from '@/app/api/import/parse-headers/route'
import { POST as importPreview } from '@/app/api/import/preview/route'
import { GET as importJob } from '@/app/api/import/jobs/[jobId]/route'
import { createJob } from '@/lib/import-export/import-job-store'
import { GET as exportData } from '@/app/api/export/route'
import { POST as createTransfer } from '@/app/api/stock-transfers/route'
import { GET as getSale } from '@/app/api/sales/[id]/route'
import { POST as postOpeningBalances } from '@/app/api/accounting/opening-balances/route'

const mockAuthWithCompany = authWithCompany as jest.Mock

const TENANT_ID = '11111111-1111-4111-8111-11111111111a'
const OWNER_ID = '55555555-5555-4555-8555-55555555555a'
const WAREHOUSE_ID = '22222222-2222-4222-8222-22222222222a'
const OTHER_WAREHOUSE_ID = '22222222-2222-4222-8222-22222222222b'
const MISSING_ID = '99999999-9999-4999-8999-999999999999'

const SESSION = {
  user: {
    id: OWNER_ID,
    email: 'owner@example.com',
    name: 'Owner',
    role: 'owner',
    tenantId: TENANT_ID,
    tenantSlug: 'tenant-a',
    tenantName: 'Tenant A',
    businessType: 'retail',
    aiEnabled: false,
    isSuperAdmin: false,
    isOwner: true,
    accountId: '33333333-3333-4333-8333-333333333333',
    mode: 'company' as const,
  },
}

const CONTRACT = { 'X-PosPay-Error-Contract': '1' }

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

/**
 * The answer of a route that may answer nothing.
 *
 * The route of the opening balances answers its own refusal inside a
 * transaction, so the type of its answer is optional; the test wants the
 * answer itself.
 */
async function answerOf(promise: Promise<Response | undefined>): Promise<Response> {
  const response = await promise
  if (!response) throw new Error('the route answered nothing')
  return response
}

function formRequest(url: string, form: FormData, headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost${url}`, { method: 'POST', headers, body: form })
}

describe('the contract of the errors of the pairs of station 2.6g-rest', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuthWithCompany.mockResolvedValue(SESSION)
  })

  describe('the import of the headers of the file', () => {
    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await parseHeaders(formRequest('/api/import/parse-headers', new FormData()))

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'File and entity are required' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await parseHeaders(
        formRequest('/api/import/parse-headers', new FormData(), CONTRACT),
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'File and entity are required',
        issue: { code: 'IMPORT_FILE_REQUIRED' },
      })
      expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
    })

    it('answers an unsupported contract version with the body of the old contract', async () => {
      const response = await parseHeaders(
        formRequest('/api/import/parse-headers', new FormData(), { 'X-PosPay-Error-Contract': '2' }),
      )

      expect(await response.json()).toEqual({ error: 'File and entity are required' })
      // Both representations declare the header they vary by.
      expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
    })

    it('names the type of data the import does not support', async () => {
      const form = new FormData()
      form.append('file', new File(['a'], 'items.csv', { type: 'text/csv' }))
      form.append('entity', 'sales')

      const response = await parseHeaders(
        formRequest('/api/import/parse-headers', form, CONTRACT),
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'Import not supported for: sales',
        issue: { code: 'IMPORT_ENTITY_NOT_SUPPORTED', params: { entity: 'sales' } },
      })
    })
  })

  describe('the preview of the import', () => {
    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await importPreview(formRequest('/api/import/preview', new FormData()))

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'File and entity are required' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await importPreview(
        formRequest('/api/import/preview', new FormData(), CONTRACT),
      )

      expect(await response.json()).toEqual({
        error: 'File and entity are required',
        issue: { code: 'IMPORT_FILE_REQUIRED' },
      })
    })
  })

  describe('the job of the import', () => {
    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await importJob(
        new NextRequest(`http://localhost/api/import/jobs/${MISSING_ID}`),
        { params: Promise.resolve({ jobId: MISSING_ID }) },
      )

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Job not found' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await importJob(
        new NextRequest(`http://localhost/api/import/jobs/${MISSING_ID}`, { headers: CONTRACT }),
        { params: Promise.resolve({ jobId: MISSING_ID }) },
      )

      expect(await response.json()).toEqual({
        error: 'Job not found',
        issue: { code: 'IMPORT_JOB_NOT_FOUND' },
      })
    })
  })

  describe('the polling of the job of the import', () => {
    const JOB_ID = '44444444-4444-4444-8444-444444444444'

    beforeEach(() => {
      createJob({
        jobId: JOB_ID,
        tenantId: TENANT_ID,
        userId: OWNER_ID,
        entityName: 'customers',
        status: 'error',
        total: 10,
        processed: 10,
        imported: 8,
        skipped: 2,
        autoCreated: 0,
        errors: [],
        warnings: [],
        errorMessage: 'Import failed',
        issue: { code: 'IMPORT_FAILED' },
        startedAt: Date.now(),
      })
    })

    it('adds the descriptor of the failure to the request that opts into the contract', async () => {
      const response = await importJob(
        new NextRequest(`http://localhost/api/import/jobs/${JOB_ID}`, { headers: CONTRACT }),
        { params: Promise.resolve({ jobId: JOB_ID }) },
      )

      const body = (await response.json()) as Record<string, unknown>
      expect(body.issue).toEqual({ code: 'IMPORT_FAILED' })
      expect(body.errorMessage).toBe('Import failed')
      expect(response.headers.get('Vary')).toBe('X-PosPay-Error-Contract')
    })

    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await importJob(
        new NextRequest(`http://localhost/api/import/jobs/${JOB_ID}`),
        { params: Promise.resolve({ jobId: JOB_ID }) },
      )

      const body = (await response.json()) as Record<string, unknown>
      expect(body.issue).toBeUndefined()
      expect(body.errorMessage).toBe('Import failed')
    })

    it('answers an unsupported contract version with the body of the old contract', async () => {
      const response = await importJob(
        new NextRequest(`http://localhost/api/import/jobs/${JOB_ID}`, {
          headers: { 'X-PosPay-Error-Contract': '2' },
        }),
        { params: Promise.resolve({ jobId: JOB_ID }) },
      )

      const body = (await response.json()) as Record<string, unknown>
      expect(body.issue).toBeUndefined()
      expect(body.errorMessage).toBe('Import failed')
    })
  })

  describe('the export of the data', () => {
    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await exportData(new NextRequest('http://localhost/api/export'))

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ error: 'Entity parameter is required' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await exportData(
        new NextRequest('http://localhost/api/export', { headers: CONTRACT }),
      )

      expect(await response.json()).toEqual({
        error: 'Entity parameter is required',
        issue: { code: 'EXPORT_ENTITY_REQUIRED' },
      })
    })

    it('names the type of data the export does not know', async () => {
      const response = await exportData(
        new NextRequest('http://localhost/api/export?entity=nothing', { headers: CONTRACT }),
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'Unknown entity: nothing',
        issue: { code: 'EXPORT_ENTITY_UNKNOWN', params: { entity: 'nothing' } },
      })
    })
  })

  describe('the transfer of the stock', () => {
    const body = {
      fromWarehouseId: WAREHOUSE_ID,
      toWarehouseId: OTHER_WAREHOUSE_ID,
      items: [{ itemId: MISSING_ID, quantity: 1 }],
    }

    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await createTransfer(jsonRequest('/api/stock-transfers', body))

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Source warehouse not found or inactive' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await createTransfer(jsonRequest('/api/stock-transfers', body, CONTRACT))

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({
        error: 'Source warehouse not found or inactive',
        issue: { code: 'STOCK_TRANSFER_SOURCE_NOT_FOUND' },
      })
    })
  })

  describe('the invoice of the sale', () => {
    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await getSale(
        new NextRequest(`http://localhost/api/sales/${MISSING_ID}`),
        { params: Promise.resolve({ id: MISSING_ID }) },
      )

      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ error: 'Sale not found' })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await getSale(
        new NextRequest(`http://localhost/api/sales/${MISSING_ID}`, { headers: CONTRACT }),
        { params: Promise.resolve({ id: MISSING_ID }) },
      )

      expect(await response.json()).toEqual({
        error: 'Sale not found',
        issue: { code: 'SALE_NOT_FOUND' },
      })
    })
  })

  describe('the opening balances of the company', () => {
    const body = { postingDate: '2026-01-01', entries: [] }

    it('answers the default request with exactly the body of the old contract', async () => {
      const response = await answerOf(
        postOpeningBalances(jsonRequest('/api/accounting/opening-balances', body)),
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'At least one opening balance entry is required',
      })
    })

    it('adds the descriptor of the outcome to the request that opts into the contract', async () => {
      const response = await answerOf(
        postOpeningBalances(jsonRequest('/api/accounting/opening-balances', body, CONTRACT)),
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: 'At least one opening balance entry is required',
        issue: { code: 'OPENING_BALANCE_ENTRY_REQUIRED' },
      })
    })
  })
})
