/** @jest-environment node */
import { f, pg, request } from '@/lib/db/test-support/kitchen-settlement'
import { authWithCompany } from '@/lib/auth'

jest.mock('@/lib/utils/activity-log', () => ({
  ...jest.requireActual('@/lib/utils/activity-log'),
  logActivityTx: jest.fn(),
}))

import { logActivityTx } from '@/lib/utils/activity-log'
import { GET, PUT } from '../tenant/service-charge/route'

const mockActivity = logActivityTx as jest.Mock

function session(userId = f.cashier, extra: Record<string, unknown> = {}) {
  return {
    user: {
      id: userId, tenantId: f.a.tenantId, tenantSlug: 'kitchen-a',
      role: 'owner', mode: 'company', isOwner: true, businessType: 'restaurant', ...extra,
    },
  }
}

function policyRequest(body: object) {
  return PUT(request('tenant/service-charge', 'PUT', body))
}

async function resetPolicy() {
  await pg.query(
    `update tenants set service_charge_enabled=false, service_charge_rate_bps=null,
      service_charge_revision=0, service_charge_updated_at=null, business_type='restaurant'
     where id=$1`, [f.a.tenantId],
  )
}

beforeEach(async () => {
  jest.clearAllMocks()
  mockActivity.mockResolvedValue(undefined)
  await resetPolicy()
  ;(authWithCompany as jest.Mock).mockResolvedValue(session())
})

describe('service charge settings API', () => {
  it('reads the disabled default policy of a restaurant', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      enabled: false, percentage: '0.00', rateBps: 0, revision: '0', updatedAt: null,
    })
  })

  it('requires authentication and a restaurant company', async () => {
    ;(authWithCompany as jest.Mock).mockResolvedValue(null)
    expect((await GET()).status).toBe(401)
    ;(authWithCompany as jest.Mock).mockResolvedValue(session())
    await pg.query("update tenants set business_type='retail' where id=$1", [f.a.tenantId])
    expect((await GET()).status).toBe(400)
    expect(await (await GET()).json()).toMatchObject({ code: 'SERVICE_CHARGE_INELIGIBLE' })
    expect((await policyRequest({ enabled: true, percentage: '2.5', expectedRevision: '0' })).status).toBe(400)
  })

  it('returns the same policy as GET after enabling and disabling', async () => {
    const enabled = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(enabled.status).toBe(200)
    const saved = await enabled.json()
    expect(saved).toMatchObject({ enabled: true, rateBps: 1250, percentage: '12.50', revision: '1' })
    expect(saved).toEqual(await (await GET()).json())
    const disabled = await policyRequest({ enabled: false, expectedRevision: saved.revision })
    expect(disabled.status).toBe(200)
    const cleared = await disabled.json()
    expect(cleared).toMatchObject({ enabled: false, rateBps: 0, percentage: '0.00', revision: '2' })
    expect(cleared).toEqual(await (await GET()).json())
  })

  it('accepts the exact rate boundaries and uses a locked revision', async () => {
    const low = await policyRequest({ enabled: true, percentage: '0.01', expectedRevision: '0' })
    expect(low.status).toBe(200)
    expect(await low.json()).toMatchObject({ enabled: true, percentage: '0.01', revision: '1' })
    const high = await policyRequest({ enabled: true, percentage: '100', expectedRevision: '1' })
    expect(high.status).toBe(200)
    expect(await high.json()).toMatchObject({ enabled: true, percentage: '100.00', revision: '2' })
    const disable = await policyRequest({ enabled: false, expectedRevision: '2' })
    expect(disable.status).toBe(200)
    const rows = await pg.query<{ service_charge_enabled: boolean; service_charge_rate_bps: number | null; service_charge_revision: number }>(
      'select service_charge_enabled, service_charge_rate_bps, service_charge_revision from tenants where id=$1', [f.a.tenantId],
    )
    expect(rows.rows[0]).toEqual({ service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 3 })
  })

  it('refuses invalid rates and prohibited overrides', async () => {
    for (const percentage of ['0', '0.00', '100.01', '-1', '1.234']) {
      const response = await policyRequest({ enabled: true, percentage, expectedRevision: '0' })
      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject({ code: 'SERVICE_CHARGE_RATE_INVALID' })
    }
    const override = await policyRequest({
      enabled: true, percentage: '10', expectedRevision: '0', serviceAmount: '1.000',
    })
    expect(override.status).toBe(403)
    expect(await override.json()).toMatchObject({ code: 'SERVICE_CHARGE_OVERRIDE_FORBIDDEN' })
  })

  it('refuses a stale revision without changing the policy', async () => {
    const first = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(first.status).toBe(200)
    const stale = await policyRequest({ enabled: true, percentage: '15', expectedRevision: '0' })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT' })
    const rows = await pg.query<{ service_charge_rate_bps: number; service_charge_revision: number }>(
      'select service_charge_rate_bps, service_charge_revision from tenants where id=$1', [f.a.tenantId],
    )
    expect(rows.rows[0]).toEqual({ service_charge_rate_bps: 1250, service_charge_revision: 1 })
  })

  it('refuses a role without manageSettings and a branch-scoped session', async () => {
    const cashier = await f.a.actor('settings-cashier')
    await pg.query("update users set role='cashier' where id=$1", [cashier])
    ;(authWithCompany as jest.Mock).mockResolvedValue(session(cashier, { role: 'cashier', isOwner: false }))
    const forbidden = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
    expect(forbidden.status).toBe(403)
    expect(await forbidden.json()).toMatchObject({ code: 'SERVICE_CHARGE_FORBIDDEN' })

    ;(authWithCompany as jest.Mock).mockResolvedValue(session(f.otherBranch))
    const scoped = await GET()
    expect(scoped.status).toBe(403)
  })

  it('rolls the policy back when the transactional audit fails', async () => {
    mockActivity.mockRejectedValueOnce(new Error('audit unavailable'))
    const response = await policyRequest({ enabled: true, percentage: '10', expectedRevision: '0' })
    expect(response.status).toBe(500)
    const rows = await pg.query<{ service_charge_enabled: boolean; service_charge_rate_bps: number | null; service_charge_revision: number }>(
      'select service_charge_enabled, service_charge_rate_bps, service_charge_revision from tenants where id=$1', [f.a.tenantId],
    )
    expect(rows.rows[0]).toEqual({ service_charge_enabled: false, service_charge_rate_bps: null, service_charge_revision: 0 })
  })

  it('keeps the same policy for both branches of the company', async () => {
    const response = await policyRequest({ enabled: true, percentage: '12.5', expectedRevision: '0' })
    expect(response.status).toBe(200)
    const branches = await pg.query<{ id: string }>(
      'select id from branches where tenant_id=$1', [f.a.tenantId],
    )
    expect(branches.rows.length).toBeGreaterThanOrEqual(2)
    const tenantRows = await pg.query<{ service_charge_enabled: boolean; service_charge_rate_bps: number }>(
      'select service_charge_enabled, service_charge_rate_bps from tenants where id=$1', [f.a.tenantId],
    )
    expect(tenantRows.rows[0]).toEqual({ service_charge_enabled: true, service_charge_rate_bps: 1250 })
  })
})
