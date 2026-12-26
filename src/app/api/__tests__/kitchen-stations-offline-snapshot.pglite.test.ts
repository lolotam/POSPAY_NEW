/** @jest-environment node */
import { commandsFor, submit } from '@/lib/db/test-support/offline-commands'
import { login, origin, prove, setup } from '@/lib/db/test-support/offline-fixture'
import { seedStationBranch } from '@/lib/db/test-support/restaurant-fixture'
import { NextRequest } from 'next/server'
import { POST as snapshot } from '../pos/offline/snapshot/route'
import { requireBranchAccess } from '@/lib/branches/scope'
import { withAuthTenantTransaction } from '@/lib/db/with-auth-tenant'
import { AbortWrite } from '@/lib/idempotency'
import { signedPayload } from '@/lib/pos/offline/credential'
import { type Context } from '@/lib/pos/offline/device'
import { historical, verifyRoutingProvenance } from '@/lib/pos/offline/pricing'
import { canonical } from '@/lib/pos/offline/queue'
import { signed } from '@/lib/pos/offline/signing'
import {
  OFFLINE_KITCHEN_ROUTING_VERSION,
  parseOfflineKitchenRouting,
  type OfflineKitchenRoutingSnapshot,
} from '@/lib/pos/offline/station-receipts'
import { commandSchema, type PreparedCommand } from '@/lib/validation/schemas/offline-pos'

type PriceClaims = {
  snapshotId: string
  tenantId: string
  posProfileId: string
  grantId: string
  currency: string
  prices: Array<{
    id: string
    name: string
    sku: string | null
    price: string
    group: string | null
    taxTemplateId: string | null
    taxInclusive: boolean | null
    version: string
    snapshotId: string
    tenantId: string
    branchId: string
    currency: string
  }>
  taxes: unknown[]
  links: unknown[]
  service?: unknown
  kitchenRouting?: unknown
}

type ManifestClaims = {
  snapshotId: string
  deviceId: string
  grantId: string
  openingId: string
  revision: number
  currency: string
  contentDigest: string
}

async function runInContext<T>(
  tenantId: string,
  userId: string,
  work: (c: Context) => Promise<T>,
): Promise<T> {
  const result = await withAuthTenantTransaction(async (session, db) => {
    const context: Context = {
      db,
      session,
      tenantId,
      userId,
      membershipId: null,
      sessionDigest: 'test-session-digest',
      origin,
      access: requireBranchAccess,
    }
    return work(context)
  })
  if (result === null) {
    throw new Error('Expected authenticated tenant transaction context')
  }
  return result
}

async function expectRoutingUnproven(
  tenantId: string,
  userId: string,
  cmd: PreparedCommand,
): Promise<void> {
  let caught: unknown
  try {
    await runInContext(tenantId, userId, c => verifyRoutingProvenance(c, cmd))
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(AbortWrite)
  const response = (caught as AbortWrite).response
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({
    error: 'KITCHEN_ROUTING_UNPROVEN',
    code: 'KITCHEN_ROUTING_UNPROVEN',
  })
}

async function requestSnapshot(body: unknown, key = crypto.randomUUID()): Promise<Response> {
  const req = new NextRequest(origin + '/api/pos/offline/snapshot', {
    method: 'POST',
    headers: {
      host: new URL(origin).host,
      origin,
      'Idempotency-Key': key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  return snapshot(req)
}

function resignWithRouting(
  f: Awaited<ReturnType<typeof commandsFor>>,
  priceClaims: PriceClaims,
  manifestClaims: ManifestClaims,
  routing: unknown,
  includeRouting = true,
): PreparedCommand {
  const nextPriceClaims: Record<string, unknown> = { ...priceClaims }
  delete nextPriceClaims.iss
  delete nextPriceClaims.aud
  if (includeRouting) {
    nextPriceClaims.kitchenRouting = routing
  } else {
    delete nextPriceClaims.kitchenRouting
  }
  const nextPrices = signed(origin, 'pos-prices', nextPriceClaims).token

  const nextContent: Record<string, unknown> = {
    ...(f.content as Record<string, unknown>),
    prices: nextPrices,
  }
  if (includeRouting) {
    nextContent.kitchenRoutingVersion = OFFLINE_KITCHEN_ROUTING_VERSION
    nextContent.kitchenRouting = routing
  } else {
    delete nextContent.kitchenRoutingVersion
    delete nextContent.kitchenRouting
  }

  const nextManifestClaims: Record<string, unknown> = {
    ...manifestClaims,
    contentDigest: f.hash(JSON.stringify(nextContent)),
  }
  delete nextManifestClaims.iss
  delete nextManifestClaims.aud
  const nextManifest = signed(origin, 'pos-snapshot', nextManifestClaims).token

  return commandSchema.parse(
    f.make(1, {
      evidence: {
        prices: nextPrices,
        manifest: nextManifest,
      },
    }),
  )
}

describe('kitchen stations offline snapshot & provenance (T085)', () => {
  it('captures authorized enabled routing under a shared advisory lock with exact precedence and exclusions (AC-080)', async () => {
    const f0 = await setup()
    try {
      const stations = await seedStationBranch(f0.pg, f0.a1)
      const tenantId = f0.a.tenantId
      const branchId = f0.a1.branchId
      const posProfileId = f0.openings[0].posProfileId

      const dessertRes = await f0.pg.query<{ id: string }>(
        `insert into kitchen_stations(tenant_id, branch_id, name, name_ar, is_general, is_active)
         values ($1, $2, 'Dessert', 'حلويات', false, false)
         returning id`,
        [tenantId, branchId],
      )
      const dessertId = dessertRes.rows[0].id

      const generalCatRes = await f0.pg.query<{ id: string }>(
        `insert into categories(tenant_id, name, is_active)
         values ($1, $2, true)
         returning id`,
        [tenantId, 'Sides ' + branchId],
      )
      const generalCatId = generalCatRes.rows[0].id

      const hiddenCatRes = await f0.pg.query<{ id: string }>(
        `insert into categories(tenant_id, name, is_active)
         values ($1, $2, true)
         returning id`,
        [tenantId, 'Hidden ' + branchId],
      )
      const hiddenCatId = hiddenCatRes.rows[0].id

      // Place Hummus inside an allowed group so pos_profile_item_groups still admits it;
      // its explicit item override must continue routing it to Grill.
      await f0.pg.query(
        'update items set category_id = $1 where tenant_id = $2 and id = $3',
        [generalCatId, tenantId, f0.a1.line.itemId],
      )

      const mintTeaRes = await f0.pg.query<{ id: string }>(
        `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, is_active)
         values ($1, 'Mint Tea', 'SKU-MINT-TEA', $2, 1.750, 0.300, true)
         returning id`,
        [tenantId, stations.category],
      )
      const mintTeaId = mintTeaRes.rows[0].id

      const kunafaRes = await f0.pg.query<{ id: string }>(
        `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, is_active)
         values ($1, 'Kunafa', 'SKU-KUNAFA', $2, 2.250, 0.500, true)
         returning id`,
        [tenantId, stations.category],
      )
      const kunafaId = kunafaRes.rows[0].id

      // Item override points to inactive Dessert; must fall back to active Drinks category.
      await f0.pg.query(
        `insert into kitchen_station_assignments(tenant_id, branch_id, station_id, item_id)
         values ($1, $2, $3, $4)`,
        [tenantId, branchId, dessertId, kunafaId],
      )

      const waterRes = await f0.pg.query<{ id: string }>(
        `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, is_active)
         values ($1, 'Water', 'SKU-WATER', $2, 1.000, 0.100, true)
         returning id`,
        [tenantId, generalCatId],
      )
      const waterId = waterRes.rows[0].id

      const oldSaladRes = await f0.pg.query<{ id: string }>(
        `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, is_active)
         values ($1, 'Old Salad', 'SKU-OLD-SALAD', $2, 1.500, 0.400, false)
         returning id`,
        [tenantId, generalCatId],
      )
      const oldSaladId = oldSaladRes.rows[0].id

      const hiddenSoupRes = await f0.pg.query<{ id: string }>(
        `insert into items(tenant_id, name, sku, category_id, selling_price, cost_price, is_active)
         values ($1, 'Hidden Soup', 'SKU-HIDDEN-SOUP', $2, 1.800, 0.400, true)
         returning id`,
        [tenantId, hiddenCatId],
      )
      const hiddenSoupId = hiddenSoupRes.rows[0].id

      await f0.pg.query(
        `insert into pos_profile_item_groups(tenant_id, pos_profile_id, category_id)
         values ($1, $2, $3), ($1, $2, $4)`,
        [tenantId, posProfileId, stations.category, generalCatId],
      )

      const trace = jest.spyOn(f0.pg, 'query')
      const f = await commandsFor(f0)
      const lockCall = trace.mock.calls.find(
        ([sqlText]) =>
          typeof sqlText === 'string' &&
          /pg_advisory_xact_lock_shared\(hashtextextended\('kitchen-routing:'/i.test(sqlText),
      )
      trace.mockRestore()

      expect(lockCall).toBeDefined()
      expect(lockCall?.[1]).toEqual([tenantId, branchId.toLowerCase()])

      const content = f.content as Record<string, unknown>
      expect(content.kitchenRoutingVersion).toBe(OFFLINE_KITCHEN_ROUTING_VERSION)
      const parsed = parseOfflineKitchenRouting(content.kitchenRouting)
      expect(parsed).not.toBeNull()
      const routing = parsed as OfflineKitchenRoutingSnapshot
      expect(routing.enabled).toBe(true)
      expect(routing.branchId).toBe(branchId)
      expect(routing.revision).toBe(1)
      expect(routing.generalStationId).toBe(stations.general)

      expect(routing.stations).toHaveLength(3)
      expect(routing.stations.map(s => s.id)).not.toContain(dessertId)
      expect(routing.stations).toEqual(
        expect.arrayContaining([
          { id: stations.general, name: 'General', nameAr: 'عام', isGeneral: true },
          { id: stations.grill, name: 'Grill', nameAr: 'مشويات', isGeneral: false },
          { id: stations.drinks, name: 'Drinks', nameAr: 'مشروبات', isGeneral: false },
        ]),
      )

      const routeIds = routing.routes.map(r => r.itemId)
      expect(routeIds).toHaveLength(4)
      expect(routeIds).not.toContain(oldSaladId)
      expect(routeIds).not.toContain(hiddenSoupId)
      expect(routing.routes.find(r => r.itemId === f.a1.line.itemId)).toEqual({
        itemId: f.a1.line.itemId,
        stationId: stations.grill,
        source: 'item',
        fallback: false,
      })
      expect(routing.routes.find(r => r.itemId === mintTeaId)).toEqual({
        itemId: mintTeaId,
        stationId: stations.drinks,
        source: 'category',
        fallback: false,
      })
      expect(routing.routes.find(r => r.itemId === kunafaId)).toEqual({
        itemId: kunafaId,
        stationId: stations.drinks,
        source: 'category',
        fallback: false,
      })
      expect(routing.routes.find(r => r.itemId === waterId)).toEqual({
        itemId: waterId,
        stationId: stations.general,
        source: 'general',
        fallback: true,
      })

      const cmd = commandSchema.parse(f.make())
      const priceClaims = await signedPayload<PriceClaims>(
        cmd.evidence.prices,
        { current: f.server.jwk },
        'pos-prices',
        origin,
      )
      const manifestClaims = await signedPayload<ManifestClaims>(
        cmd.evidence.manifest,
        { current: f.server.jwk },
        'pos-snapshot',
        origin,
      )

      expect(canonical(priceClaims.kitchenRouting)).toBe(canonical(routing))
      expect(manifestClaims.contentDigest).toBe(f.hash(JSON.stringify(f.content)))

      // Tenant B isolation: zero kitchen stations or offline actions leaked.
      const tenantBStations = await f.pg.query<{ id: string }>(
        'select id from kitchen_stations where tenant_id = $1',
        [f.b.tenantId],
      )
      const tenantBActions = await f.pg.query<{ id: string }>(
        'select id from pos_offline_actions where tenant_id = $1',
        [f.b.tenantId],
      )
      expect(tenantBStations.rows).toEqual([])
      expect(tenantBActions.rows).toEqual([])
      expect(routing.branchId).not.toBe(f.b1.branchId)
    } finally {
      await f0.pg.close()
    }
  }, 120000)

  it('returns disabled routing metadata matching the signed pos-prices token when disabled', async () => {
    const f0 = await setup()
    try {
      const f = await commandsFor(f0)
      const content = f.content as Record<string, unknown>
      expect(content.kitchenRoutingVersion).toBe(OFFLINE_KITCHEN_ROUTING_VERSION)
      const parsed = parseOfflineKitchenRouting(content.kitchenRouting)
      expect(parsed).toEqual({
        version: OFFLINE_KITCHEN_ROUTING_VERSION,
        branchId: f.a1.branchId,
        enabled: false,
        revision: 0,
        generalStationId: null,
        stations: [],
        routes: [],
      })

      const cmd = commandSchema.parse(f.make())
      const priceClaims = await signedPayload<PriceClaims>(
        cmd.evidence.prices,
        { current: f.server.jwk },
        'pos-prices',
        origin,
      )
      expect(priceClaims.kitchenRouting).toEqual(parsed)
    } finally {
      await f0.pg.close()
    }
  }, 120000)

  it('accepts older snapshots without kitchenRouting fields without throwing (AC-087)', async () => {
    const f0 = await setup()
    try {
      await seedStationBranch(f0.pg, f0.a1)
      const f = await commandsFor(f0)
      const originalCmd = commandSchema.parse(f.make())
      const priceClaims = await signedPayload<PriceClaims>(
        originalCmd.evidence.prices,
        { current: f.server.jwk },
        'pos-prices',
        origin,
      )
      const manifestClaims = await signedPayload<ManifestClaims>(
        originalCmd.evidence.manifest,
        { current: f.server.jwk },
        'pos-snapshot',
        origin,
      )

      const legacyCmd = resignWithRouting(f, priceClaims, manifestClaims, undefined, false)
      const verified = await runInContext(f.a.tenantId, f.cashier, c =>
        verifyRoutingProvenance(c, legacyCmd),
      )
      expect(verified).toBeUndefined()

      const hist = await runInContext(f.a.tenantId, f.cashier, c => historical(c, legacyCmd))
      expect(hist.kitchenRouting).toBeUndefined()

      const submitted = await submit(legacyCmd)
      expect(submitted.status).toBe(200)
    } finally {
      await f0.pg.close()
    }
  }, 120000)

  it('preserves historical rev-1 provenance after live station renames, reassignments and deactivation (AC-080, AC-115)', async () => {
    const f0 = await setup()
    try {
      const stations = await seedStationBranch(f0.pg, f0.a1)
      const f = await commandsFor(f0)
      const rev1Cmd = commandSchema.parse(f.make())

      // Mutate live configuration to revision 2 directly in SQL.
      await f.pg.query(
        `update kitchen_stations
         set name = 'Charcoal Grill', name_ar = 'مشويات فحم', is_active = false, updated_at = now()
         where tenant_id = $1 and id = $2`,
        [f.a.tenantId, stations.grill],
      )
      await f.pg.query(
        `update kitchen_station_assignments
         set station_id = $1, updated_at = now()
         where tenant_id = $2 and branch_id = $3 and item_id = $4`,
        [stations.drinks, f.a.tenantId, f.a1.branchId, f.a1.line.itemId],
      )
      await f.pg.query(
        `update branches
         set kitchen_station_revision = 2, updated_at = now()
         where tenant_id = $1 and id = $2`,
        [f.a.tenantId, f.a1.branchId],
      )

      const proven = await runInContext(f.a.tenantId, f.cashier, c =>
        verifyRoutingProvenance(c, rev1Cmd),
      )
      expect(proven).toBeDefined()
      expect(proven?.revision).toBe(1)
      expect(proven?.stations).toEqual(
        expect.arrayContaining([
          { id: stations.grill, name: 'Grill', nameAr: 'مشويات', isGeneral: false },
        ]),
      )
      expect(proven?.routes.find(r => r.itemId === f.a1.line.itemId)).toEqual({
        itemId: f.a1.line.itemId,
        stationId: stations.grill,
        source: 'item',
        fallback: false,
      })

      const hist = await runInContext(f.a.tenantId, f.cashier, c => historical(c, rev1Cmd))
      expect(hist.kitchenRouting).toEqual(proven)

      // A fresh snapshot downloaded now reflects revision 2 without Grill.
      const res2 = await requestSnapshot({
        deviceId: f.deviceId,
        grantId: f.grantId,
        grant: f.token,
        openingId: f.scope.openingId,
        ...await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' }),
      })
      expect(res2.status).toBe(200)
      const data2 = (await res2.json()) as { content: { kitchenRouting: unknown } }
      const rev2 = parseOfflineKitchenRouting(data2.content.kitchenRouting)
      expect(rev2?.revision).toBe(2)
      expect(rev2?.stations.map(s => s.id)).not.toContain(stations.grill)
      expect(rev2?.routes.find(r => r.itemId === f.a1.line.itemId)).toEqual({
        itemId: f.a1.line.itemId,
        stationId: stations.drinks,
        source: 'item',
        fallback: false,
      })
    } finally {
      await f0.pg.close()
    }
  }, 120000)

  it('fails closed on tamper, cross-branch and malformed kitchenRouting provenance (AC-115)', async () => {
    const f0 = await setup()
    try {
      const stations = await seedStationBranch(f0.pg, f0.a1)
      const f = await commandsFor(f0)
      const baseCmd = commandSchema.parse(f.make())
      const priceClaims = await signedPayload<PriceClaims>(
        baseCmd.evidence.prices,
        { current: f.server.jwk },
        'pos-prices',
        origin,
      )
      const manifestClaims = await signedPayload<ManifestClaims>(
        baseCmd.evidence.manifest,
        { current: f.server.jwk },
        'pos-snapshot',
        origin,
      )
      const validRouting = parseOfflineKitchenRouting(priceClaims.kitchenRouting)
      expect(validRouting).not.toBeNull()
      const routing = validRouting as OfflineKitchenRoutingSnapshot

      // Altered kitchenRouting inside content breaks manifest digest and pos-prices equality.
      const tamperedContent = {
        ...(f.content as Record<string, unknown>),
        kitchenRouting: { ...routing, revision: 99 },
      }
      expect(manifestClaims.contentDigest).not.toBe(f.hash(JSON.stringify(tamperedContent)))
      expect(canonical(priceClaims.kitchenRouting)).not.toBe(
        canonical(tamperedContent.kitchenRouting),
      )

      // Cross-branch kitchenRouting.branchId -> 409 KITCHEN_ROUTING_UNPROVEN.
      const crossBranch = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        branchId: f.a2.branchId,
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, crossBranch)

      // Missing route for a priced item -> 409 KITCHEN_ROUTING_UNPROVEN.
      const missingRoute = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        routes: [],
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, missingRoute)

      // Duplicate station -> 409 KITCHEN_ROUTING_UNPROVEN.
      const duplicateStation = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        stations: [...routing.stations, routing.stations[0]],
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, duplicateStation)

      // fallback: true on non-general source -> 409 KITCHEN_ROUTING_UNPROVEN.
      const badFallback = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        routes: routing.routes.map(route => ({
          ...route,
          stationId: stations.grill,
          source: 'item' as const,
          fallback: true,
        })),
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, badFallback)

      // Unknown stationId in routes -> 409 KITCHEN_ROUTING_UNPROVEN.
      const unknownStation = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        routes: routing.routes.map(route => ({
          ...route,
          stationId: crypto.randomUUID(),
        })),
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, unknownStation)

      // Wrong version -> 409 KITCHEN_ROUTING_UNPROVEN.
      const wrongVersion = resignWithRouting(f, priceClaims, manifestClaims, {
        ...routing,
        version: 2,
      })
      await expectRoutingUnproven(f.a.tenantId, f.cashier, wrongVersion)

      // Tenant B isolation check after all failed verifications.
      const foreignActions = await f.pg.query<{ id: string }>(
        'select id from pos_offline_actions where tenant_id = $1',
        [f.b.tenantId],
      )
      expect(foreignActions.rows).toEqual([])
      login(f.foreign, f.b.tenantId)
      let foreignCaught: unknown
      try {
        await runInContext(f.b.tenantId, f.foreign, c => verifyRoutingProvenance(c, baseCmd))
      } catch (error) {
        foreignCaught = error
      }
      expect(foreignCaught).toBeInstanceOf(AbortWrite)
      expect((foreignCaught as AbortWrite).response.status).toBe(409)
      expect(await (foreignCaught as AbortWrite).response.json()).toMatchObject({
        error: 'PRICE_UNPROVEN',
      })
    } finally {
      await f0.pg.close()
    }
  }, 120000)

  it('refuses snapshot download with 409 SNAPSHOT_INCOMPLETE on missing General or cross-tenant category (AC-115)', async () => {
    const f0 = await setup()
    try {
      const stations = await seedStationBranch(f0.pg, f0.a1)
      const f = await commandsFor(f0)

      // Case A: enabled branch with no active General station (disable ks_identity temporarily to test fail-closed path).
      await f.pg.query('alter table kitchen_stations disable trigger ks_identity')
      try {
        await f.pg.query(
          'update kitchen_stations set is_general = false where tenant_id = $1 and id = $2',
          [f.a.tenantId, stations.general],
        )
        const missingGeneralRes = await requestSnapshot({
          deviceId: f.deviceId,
          grantId: f.grantId,
          grant: f.token,
          openingId: f.scope.openingId,
          ...await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' }),
        })
        expect(missingGeneralRes.status).toBe(409)
        expect(await missingGeneralRes.json()).toEqual({ error: 'SNAPSHOT_INCOMPLETE' })
      } finally {
        await f.pg.query(
          'update kitchen_stations set is_general = true where tenant_id = $1 and id = $2',
          [f.a.tenantId, stations.general],
        )
        await f.pg.query('alter table kitchen_stations enable trigger ks_identity')
      }

      // Case B: point an active tenant A item at a tenant B category.
      const foreignCatRes = await f.pg.query<{ id: string }>(
        `insert into categories(tenant_id, name, is_active)
         values ($1, $2, true)
         returning id`,
        [f.b.tenantId, 'Foreign Cat ' + f.b1.branchId],
      )
      await f.pg.query(
        'update items set category_id = $1 where tenant_id = $2 and id = $3',
        [foreignCatRes.rows[0].id, f.a.tenantId, f.a1.line.itemId],
      )

      const crossTenantRes = await requestSnapshot({
        deviceId: f.deviceId,
        grantId: f.grantId,
        grant: f.token,
        openingId: f.scope.openingId,
        ...await prove(f.key, { deviceId: f.deviceId, purpose: 'prepare' }),
      })
      expect(crossTenantRes.status).toBe(409)
      expect(await crossTenantRes.json()).toEqual({ error: 'SNAPSHOT_INCOMPLETE' })
    } finally {
      await f0.pg.close()
    }
  }, 120000)
})
