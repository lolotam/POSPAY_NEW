/** @jest-environment node */

/**
 * Station 4.13, P2-1: the job of the storage of the platform answers a
 * failure when a company could not be recounted.
 *
 * The job is a correction of the counter of EVERY company: a company that
 * failed keeps an old counter, and the job that leaves a counter behind is
 * not a success. The status of the answer is not 200, so the monitoring of
 * the job sees the failure.
 */

const mockRecount = jest.fn()

jest.mock('@/lib/db/recount-storage', () => ({
  recountAllTenantStorage: (...args: unknown[]) => mockRecount(...args),
}))

jest.mock('@/lib/db', () => ({
  db: {
    execute: jest.fn(async () => ({ rows: [{ tenant_count: 2, total_bytes: 100 }] })),
  },
}))

jest.mock('@/lib/db/storage-quota', () => ({
  invalidateAllStorageCache: jest.fn(),
}))

jest.mock('@/lib/security/internal-secret', () => ({
  isValidCronAuthorization: jest.fn(() => true),
}))

const mockLogError = jest.fn()
jest.mock('@/lib/ai/error-logger', () => ({
  logError: (...args: unknown[]) => mockLogError(...args),
}))

import { NextRequest } from 'next/server'
import { POST } from '@/app/api/cron/calculate-storage/route'
import {
  disableStorageRecount,
  enableStorageRecount,
} from '@/lib/db/login-checks'
function cronRequest(): NextRequest {
  return new NextRequest('http://localhost/api/cron/calculate-storage', { method: 'POST' })
}

describe('the job of the storage of the platform (station 4.13, P2-1)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('answers a failure when a company could not be recounted', async () => {
    mockRecount.mockResolvedValue({
      recounted: ['11111111-1111-4111-8111-111111111111'],
      failed: [{ tenantId: '22222222-2222-4222-8222-222222222222', message: 'permission denied' }],
    })

    const response = await POST(cronRequest())

    expect(response.status).toBe(500)
    const body = (await response.json()) as {
      success: boolean
      tenantsUpdated: number
      tenantsFailed: number
      failed: Array<{ tenantId: string }>
    }
    expect(body.success).toBe(false)
    expect(body.tenantsUpdated).toBe(1)
    expect(body.tenantsFailed).toBe(1)
    expect(body.failed.map((failure) => failure.tenantId)).toEqual([
      '22222222-2222-4222-8222-222222222222',
    ])
  })

  it('answers a clear error when the recount of the storage is disabled', async () => {
    // Station 4.13, P2-1 (decision of the platform lead, 2026-12-14): the
    // startup check does NOT stop the application when the privileged login
    // cannot run the function of the job. It disables the recount of the
    // storage, and this route answers a clear error: the job is off, and the
    // reason (with the command that fixes it) is written down.
    disableStorageRecount(
      'The DATABASE_PRIVILEGED_URL login "postgres" cannot run update_tenant_storage(uuid). ' +
        'Run: GRANT EXECUTE ON FUNCTION public.update_tenant_storage(uuid) TO postgres;',
    )

    try {
      const response = await POST(cronRequest())

      expect(response.status).toBe(503)
      const body = (await response.json()) as {
        success: boolean
        error: string
        reason: string
      }
      expect(body.success).toBe(false)
      expect(body.error).toContain('update_tenant_storage')
      expect(body.reason).toContain(
        'GRANT EXECUTE ON FUNCTION public.update_tenant_storage(uuid)',
      )
      // The job did not run.
      expect(mockRecount).not.toHaveBeenCalled()
    } finally {
      enableStorageRecount()
    }
  })

  it('answers a success when every company was recounted', async () => {
    mockRecount.mockResolvedValue({
      recounted: [
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222',
      ],
      failed: [],
    })

    const response = await POST(cronRequest())

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      success: boolean
      tenantsUpdated: number
      tenantsFailed: number
    }
    expect(body.success).toBe(true)
    expect(body.tenantsUpdated).toBe(2)
    expect(body.tenantsFailed).toBe(0)
  })
})
