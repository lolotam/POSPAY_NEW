/** @jest-environment node */
import { fixture } from '@/lib/attendance/test-support/routes'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { AbortWrite } from '@/lib/idempotency/server'
import { seedSupportEmployees } from '../test-support/fixtures'
import { runPayrollCreate, runPayrollWrite } from '../transaction'

type Tenant = typeof fixture.a
type Handler = Parameters<typeof runPayrollWrite>[3]
type LogRow = { tenant_id: string; user_id: string; entity_type: string; entity_id: string; metadata: unknown }
type KeyRow = { tenant_id: string; scope: string; key: string; user_id: string; membership_id: string | null; branch_id: string | null; status: string; resource_id: string }
type Snap = { version: number; logs: LogRow[]; keys: KeyRow[] }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OP = 'payroll.review' as const
const REASON = 'review fixture'
const PAYLOAD = { note: 'ok', meta: { b: 2, a: 1 } }
const REORDERED = { meta: { a: 1, b: 2 }, note: 'ok' }
const EMPTY: Snap = { version: 1, logs: [], keys: [] }
let runSeq = 0

const uuid = (v: string) => { if (!UUID_RE.test(v)) throw new Error('Expected UUID'); return v; }
const mkReq = (id: string, key?: string) => new Request(`https://example.test/api/payroll-runs/${id}/review`, { method: 'POST', headers: key === undefined ? {} : { 'Idempotency-Key': key } })
const mkCmd = (resourceId: string, payload: Record<string, unknown> = PAYLOAD) => ({ operation: OP, resourceId, payload })
const handler = (resourceId: string, refuse = false): Handler => async ({ tx, tenantId, audit }) => {
  const { rows } = await tx.execute<{ review_version: number }>(sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${resourceId} RETURNING review_version`)

  if (rows.length !== 1 || Number(rows[0]?.review_version) !== 2) throw new Error('Expected review_version=2')
  await audit({ version: 2, reason: REASON })
  return refuse ? NextResponse.json({ error: 'conflict' }, { status: 409 }) : NextResponse.json({ id: resourceId, reviewVersion: 2 })
}

const seedRun = async (tenantId: string) => {
  const id = randomUUID()
  await fixture.pg.query("INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version) VALUES ($1, $2, $3, 2026, 11, 'draft', 1)", [id, tenantId, `PR-${++runSeq}-${id.slice(0, 8)}`])
  return id
}
async function promoteLinked(t: Tenant) {
  const u = await t.linked()
  const { rows } = await fixture.pg.query<{ access_mode: string }>('SELECT access_mode FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.id, t.tenantId, u.accountId])
  const scopedMode = rows[0]?.access_mode
  if (!scopedMode || scopedMode === 'company') throw new Error('Expected non-company access_mode')
  await fixture.pg.query("UPDATE users SET role = 'hr_manager', access_mode = 'company' WHERE id = $1 AND tenant_id = $2 AND account_id = $3", [u.id, t.tenantId, u.accountId])
  await fixture.pg.query("UPDATE account_tenants SET role = 'hr_manager', is_active = true WHERE id = $1 AND tenant_id = $2 AND account_id = $3", [u.membershipId, t.tenantId, u.accountId])
  return { ...u, scopedMode, session: t.session(u.id, u.accountId) }
}
const keysOf = async (tenantId: string, key: string) => (await fixture.pg.query<KeyRow>('SELECT tenant_id, scope, key, user_id, membership_id, branch_id, status, resource_id FROM idempotency_keys WHERE tenant_id = $1 AND key = $2', [tenantId, key])).rows
const keyCount = async (tenantId: string) => Number((await fixture.pg.query<{ n: number | string }>('SELECT count(*)::int AS n FROM idempotency_keys WHERE tenant_id = $1', [tenantId])).rows[0]?.n)
async function snap(tenantId: string, runId: string, key?: string): Promise<Snap> {
  const run = await fixture.pg.query<{ review_version: number | string }>('SELECT review_version FROM payroll_runs WHERE tenant_id = $1 AND id = $2', [tenantId, runId])
  const logs = await fixture.pg.query<LogRow>("SELECT tenant_id, user_id, entity_type, entity_id, metadata FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'payroll_run' AND entity_id = $2", [tenantId, runId])
  return { version: Number(run.rows[0]?.review_version), logs: logs.rows, keys: key === undefined ? [] : await keysOf(tenantId, key) }
}
const dropTrigger = async () => {
  await fixture.pg.query('DROP TRIGGER IF EXISTS payroll_tx_reval_trg ON idempotency_keys')
  await fixture.pg.query('DROP FUNCTION IF EXISTS payroll_tx_reval_fn()')
  await fixture.pg.query('DROP SEQUENCE IF EXISTS payroll_tx_reval_seq')
}
function expectDone(s: Snap, tenantId: string, userId: string, membershipId: string | null, runId: string, key: string) {
  expect(s.version).toBe(2)
  expect(s.logs).toHaveLength(1)
  const [log] = s.logs
  if (!log) throw new Error('Expected audit log')
  expect(log).toMatchObject({ tenant_id: tenantId, user_id: userId, entity_type: 'payroll_run', entity_id: runId })
  expect(typeof log.metadata === 'string' ? JSON.parse(log.metadata) : log.metadata).toMatchObject({ operation: OP, version: 2, reason: REASON })
  expect(s.keys).toEqual([{ tenant_id: tenantId, scope: OP, key, user_id: userId, membership_id: membershipId, branch_id: null, status: 'done', resource_id: runId }])
}
async function expect403NoReceipt(res: Response, runId: string) {
  expect(res.status).toBe(403)
  const body = (await res.json()) as Record<string, unknown>
  expect(body).not.toHaveProperty('reviewVersion')
  expect(body).not.toHaveProperty('id', runId)
}

beforeAll(async () => {
  await seedSupportEmployees(fixture)
})

describe('runPayrollWrite transaction contract', () => {
  it.each([['missing', undefined], ['malformed', 'not-a-uuid'], ['blank', '   ']])('rejects %s key with 400', async (_label, key) => {
    const runId = await seedRun(fixture.a.tenantId)
    const beforeKeys = await keyCount(fixture.a.tenantId)
    expect((await runPayrollWrite(fixture.a.session(fixture.a.owner), mkReq(runId, key), mkCmd(runId), handler(runId))).status).toBe(400)
    expect(await snap(fixture.a.tenantId, runId)).toEqual(EMPTY)
    expect(await keyCount(fixture.a.tenantId)).toBe(beforeKeys)
  })

  it.each(['restricted_hr', 'company_cashier', 'inactive_user', 'revoked_membership'] as const)('denies %s with 403', async (kind) => {
    const runId = await seedRun(fixture.a.tenantId)
    const key = randomUUID()
    let session = fixture.a.session(fixture.a.owner)
    if (kind === 'restricted_hr') session = fixture.a.session(await fixture.a.person('hr_manager', fixture.a.branchId))
    if (kind === 'company_cashier') session = fixture.a.session(await fixture.a.person('cashier', 'company'))
    if (kind === 'inactive_user') {
      const u = await promoteLinked(fixture.a)
      await fixture.pg.query('UPDATE users SET is_active = false WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.id, fixture.a.tenantId, u.accountId])
      session = u.session
    }
    if (kind === 'revoked_membership') {
      const u = await promoteLinked(fixture.a)
      await fixture.pg.query('UPDATE account_tenants SET is_active = false WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.membershipId, fixture.a.tenantId, u.accountId])
      session = u.session
    }
    expect((await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), handler(runId))).status).toBe(403)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(EMPTY)
  })

  it('commits owner write once and replays canonical reordered payload', async () => {
    const runId = await seedRun(fixture.a.tenantId)
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    const first = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId, PAYLOAD), handler(runId))
    expect(first.status).toBe(200)
    const body = await first.json()
    expect(body).toEqual({ id: runId, reviewVersion: 2 })
    const afterFirst = await snap(fixture.a.tenantId, runId, key)
    expectDone(afterFirst, fixture.a.tenantId, fixture.a.owner, null, runId, key)
    const replay = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId, REORDERED), handler(runId))
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(body)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(afterFirst)
  })

  it.each(['payload', 'resourceId'] as const)('rejects mismatched %s replay with 422', async (mismatch) => {
    const runId = await seedRun(fixture.a.tenantId)
    const otherRunId = mismatch === 'resourceId' ? await seedRun(fixture.a.tenantId) : runId
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    expect((await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId, PAYLOAD), handler(runId))).status).toBe(200)
    const afterFirst = await snap(fixture.a.tenantId, runId, key)
    const payload = mismatch === 'payload' ? { note: 'changed', meta: { a: 1, b: 2 } } : PAYLOAD
    expect((await runPayrollWrite(session, mkReq(otherRunId, key), mkCmd(otherRunId, payload), handler(otherRunId))).status).toBe(422)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(afterFirst)
    if (mismatch === 'resourceId') expect(await snap(fixture.a.tenantId, otherRunId)).toEqual(EMPTY)
  })

  it('denies different permitted actor reusing the same key with 403', async () => {
    const runId = await seedRun(fixture.a.tenantId)
    const key = randomUUID()
    const other = await promoteLinked(fixture.a)
    expect((await runPayrollWrite(fixture.a.session(fixture.a.owner), mkReq(runId, key), mkCmd(runId), handler(runId))).status).toBe(200)
    const afterFirst = await snap(fixture.a.tenantId, runId, key)
    await expect403NoReceipt(await runPayrollWrite(other.session, mkReq(runId, key), mkCmd(runId), handler(runId)), runId)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(afterFirst)
  })

  it('isolates identical keys across companies', async () => {
    const key = randomUUID()
    const runA = await seedRun(fixture.a.tenantId)
    const runB = await seedRun(fixture.b.tenantId)
    expect((await runPayrollWrite(fixture.a.session(fixture.a.owner), mkReq(runA, key), mkCmd(runA), handler(runA))).status).toBe(200)
    expect((await runPayrollWrite(fixture.b.session(fixture.b.owner), mkReq(runB, key), mkCmd(runB), handler(runB))).status).toBe(200)
    expectDone(await snap(fixture.a.tenantId, runA, key), fixture.a.tenantId, fixture.a.owner, null, runA, key)
    expectDone(await snap(fixture.b.tenantId, runB, key), fixture.b.tenantId, fixture.b.owner, null, runB, key)
  })

  it('rejects foreign resource with 404 without running handler', async () => {
    const foreignRun = await seedRun(fixture.b.tenantId)
    const foreignKey = randomUUID()
    const logsFor = async (tenantId: string) =>
      (
        await fixture.pg.query<LogRow>(
          'SELECT tenant_id, user_id, entity_type, entity_id, metadata FROM activity_logs WHERE tenant_id = $1 AND entity_id = $2',
          [tenantId, foreignRun],
        )
      ).rows
    let handlerCalls = 0
    let sqlCompleted = 0
    const returnedRows: { review_version: number }[] = []
    const res = await runPayrollWrite(fixture.a.session(fixture.a.owner), mkReq(foreignRun, foreignKey), mkCmd(foreignRun), async ({ tx, tenantId, audit }) => {
      handlerCalls += 1
      const { rows } = await tx.execute<{ review_version: number }>(sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${foreignRun} RETURNING review_version`)
      sqlCompleted += 1
      returnedRows.push(...rows)
      await audit({ version: 2, reason: REASON })
      return NextResponse.json({ id: foreignRun, reviewVersion: rows[0]?.review_version ?? null })
    })
    expect({
      status: res.status,
      handlerCalls,
      sqlCompleted,
      returnedRows,
      snapB: await snap(fixture.b.tenantId, foreignRun, foreignKey),
      logsA: await logsFor(fixture.a.tenantId),
      logsB: await logsFor(fixture.b.tenantId),
      keysA: await keysOf(fixture.a.tenantId, foreignKey),
      keysB: await keysOf(fixture.b.tenantId, foreignKey)
    }).toEqual({
      status: 404,
      handlerCalls: 0,
      sqlCompleted: 0,
      returnedRows: [],
      snapB: EMPTY,
      logsA: [],
      logsB: [],
      keysA: [],
      keysB: []
    })
  })

  it.each([
    'permission revocation',
    'retained same-session scope revocation (not new HTTP)',
    'membership revocation'
  ] as const)('denies replay with 403 after %s', async (kind) => {
    const u = await promoteLinked(fixture.a)
    const runId = await seedRun(fixture.a.tenantId)
    const key = randomUUID()
    expect((await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId))).status).toBe(200)
    const afterFirst = await snap(fixture.a.tenantId, runId, key)
    expectDone(afterFirst, fixture.a.tenantId, u.id, u.membershipId, runId, key)
    if (kind === 'permission revocation') {
      await fixture.pg.query("UPDATE users SET role = 'cashier' WHERE id = $1 AND tenant_id = $2 AND account_id = $3", [u.id, fixture.a.tenantId, u.accountId])
      await fixture.pg.query("UPDATE account_tenants SET role = 'cashier' WHERE id = $1 AND tenant_id = $2 AND account_id = $3", [u.membershipId, fixture.a.tenantId, u.accountId])
    } else if (kind === 'retained same-session scope revocation (not new HTTP)') {
      const updated = await fixture.pg.query<{ access_mode: string }>("UPDATE users SET access_mode = 'scoped' WHERE id = $1 AND tenant_id = $2 AND account_id = $3 AND access_mode = 'company' RETURNING access_mode", [u.id, fixture.a.tenantId, u.accountId])
      expect(updated.rows).toEqual([{ access_mode: 'scoped' }])
    } else {
      await fixture.pg.query('UPDATE account_tenants SET is_active = false WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.membershipId, fixture.a.tenantId, u.accountId])
    }
    await expect403NoReceipt(await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId)), runId)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(afterFirst)
  })

  it('revalidates role after reservation trigger and rolls back cleanly', async () => {
    const u = await promoteLinked(fixture.a)
    const runId = await seedRun(fixture.a.tenantId)
    const [key, tId, uId, aId, mId] = [uuid(randomUUID()), uuid(fixture.a.tenantId), uuid(u.id), uuid(u.accountId), uuid(u.membershipId)] as const
    try {
      await dropTrigger()
      await fixture.pg.query('CREATE SEQUENCE payroll_tx_reval_seq')
      await fixture.pg.query('GRANT USAGE ON SEQUENCE payroll_tx_reval_seq TO app_user')
      await fixture.pg.query(`CREATE FUNCTION payroll_tx_reval_fn() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
          v_user_role text;
          v_membership_role text;
        BEGIN
          IF NEW.key = '${key}' AND NEW.tenant_id = '${tId}' THEN
            UPDATE users SET role = 'cashier' WHERE id = '${uId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_user_role;
            IF v_user_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected users.role=cashier, got %', v_user_role;
            END IF;
            UPDATE account_tenants SET role = 'cashier' WHERE id = '${mId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_membership_role;
            IF v_membership_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected account_tenants.role=cashier, got %', v_membership_role;
            END IF;
            PERFORM nextval('payroll_tx_reval_seq');
          END IF;
          RETURN NEW;
        END;
      $$`)
      await fixture.pg.query('CREATE TRIGGER payroll_tx_reval_trg AFTER INSERT ON idempotency_keys FOR EACH ROW EXECUTE FUNCTION payroll_tx_reval_fn()')
      const res = await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId))
      const [seq] = (await fixture.pg.query<{ last_value: string | number, is_called: boolean }>('SELECT last_value, is_called FROM payroll_tx_reval_seq')).rows
      expect(seq?.is_called).toBe(true)
      expect(Number(seq?.last_value)).toBe(1)
      await expect403NoReceipt(res, runId)
      const userRoles = (await fixture.pg.query<{ role: string }>('SELECT role::text AS role FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.id, fixture.a.tenantId, u.accountId])).rows
      const membershipRoles = (await fixture.pg.query<{ role: string }>('SELECT role::text AS role FROM account_tenants WHERE id = $1 AND tenant_id = $2 AND account_id = $3', [u.membershipId, fixture.a.tenantId, u.accountId])).rows
      expect({ userRoles, membershipRoles }).toEqual({ userRoles: [{ role: 'hr_manager' }], membershipRoles: [{ role: 'hr_manager' }] })
      expect(await snap(fixture.a.tenantId, runId, key)).toEqual(EMPTY)
    } finally {
      await dropTrigger()
    }
  })

  it('rolls back effect, audit, and reservation on handler 409, then succeeds on retry', async () => {
    const u = await promoteLinked(fixture.a)
    const runId = await seedRun(fixture.a.tenantId)
    const key = randomUUID()
    expect((await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId, true))).status).toBe(409)
    expect(await snap(fixture.a.tenantId, runId, key)).toEqual(EMPTY)
    const retry = await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId))
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual({ id: runId, reviewVersion: 2 })
    expectDone(await snap(fixture.a.tenantId, runId, key), fixture.a.tenantId, u.id, u.membershipId, runId, key)
  })
})

describe('payroll replay evidence', () => {
  type Row = Record<string, unknown>
  type KeySpec = { tenantId: string, key: string, userId: string, requestHash: string, runId: string, status: 'done' | 'in_progress', resourceId: string | null, responseStatus: number | null, responseBody: Row | null }
  const setup = async () => {
    const { hashRequest } = await import('@/lib/idempotency/server')
    return { hashRequest, tenantId: fixture.a.tenantId, userId: fixture.a.owner, session: fixture.a.session(fixture.a.owner), key: randomUUID() }
  }
  const getKey = async (tenantId: string, key: string) => (await fixture.pg.query<Row>('SELECT * FROM idempotency_keys WHERE tenant_id = $1 AND scope = $2 AND key = $3', [tenantId, OP, key])).rows
  const getLogs = async (tenantId: string, entityId: string) => (await fixture.pg.query<Row>('SELECT * FROM activity_logs WHERE tenant_id = $1 AND entity_id = $2', [tenantId, entityId])).rows
  const getRuns = async (tenantId: string, id: string) => (await fixture.pg.query<{ review_version: number | string }>('SELECT review_version FROM payroll_runs WHERE tenant_id = $1 AND id = $2', [tenantId, id])).rows
  const seedKey = (k: KeySpec) => fixture.pg.query('INSERT INTO idempotency_keys (tenant_id, scope, key, user_id, membership_id, branch_id, request_hash, route_resources, status, resource_id, response_status, response_body) VALUES ($1, $2, $3, $4, NULL, NULL, $5, $6::jsonb, $7, $8, $9, $10::jsonb)', [k.tenantId, OP, k.key, k.userId, k.requestHash, JSON.stringify({ id: k.runId }), k.status, k.resourceId, k.responseStatus, k.responseBody === null ? null : JSON.stringify(k.responseBody)])
  const expectKey = (rows: Row[], k: KeySpec) => {
    expect(rows).toHaveLength(1)
    const row = rows[0]
    if (!row) throw new Error('Expected idempotency_keys row')
    expect(row).toMatchObject({ tenant_id: k.tenantId, scope: OP, key: k.key, user_id: k.userId, membership_id: null, branch_id: null, request_hash: k.requestHash, status: k.status, resource_id: k.resourceId, response_status: k.responseStatus })
    expect(row.route_resources).toEqual({ id: k.runId })
    expect(row.response_body).toEqual(k.responseBody)
    expect(row.created_at != null).toBe(true)
    return row
  }
  const counted = (id: string) => {
    let calls = 0
    const fn: Handler = async ({ tx, tenantId, audit }) => {
      calls += 1
      const { rows } = await tx.execute<{ review_version: number }>(sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${id} RETURNING review_version`)
      const v = Number(rows[0]?.review_version)
      await audit({ version: rows.length === 1 ? v : 2, reason: REASON })
      return NextResponse.json({ id, reviewVersion: rows.length === 1 ? v : 2 })
    }
    return { fn, count: () => calls }
  }
  const assertNoReceipt = async (res: Response, status: number) => {
    expect(res.status).toBe(status)
    expect(res.headers.get('Idempotent-Replay')).toBeNull()
    const body = await res.json()
    expect(body).not.toHaveProperty('id')
    expect(body).not.toHaveProperty('reviewVersion')
  }
  it('replays stored 200 receipt after review_version advances without recalculating', async () => {
    const { hashRequest, tenantId, userId, session, key } = await setup()
    const runId = await seedRun(tenantId)
    const receipt = { id: runId, reviewVersion: 2 }
    const first = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), handler(runId))
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual(receipt)
    const origKey = expectKey(await getKey(tenantId, key), { tenantId, key, userId, requestHash: hashRequest(OP, { id: runId }, PAYLOAD), runId, status: 'done', resourceId: runId, responseStatus: 200, responseBody: receipt })
    const logsBefore = await getLogs(tenantId, runId)
    expect(logsBefore).toHaveLength(1)
    expect(logsBefore[0]).toMatchObject({ tenant_id: tenantId, user_id: userId, action: 'update', entity_type: 'payroll_run', entity_id: runId, metadata: { operation: OP, version: 2, reason: REASON } })
    const upd = await fixture.pg.query<{ review_version: number | string }>('UPDATE payroll_runs SET review_version = 3 WHERE tenant_id = $1 AND id = $2 RETURNING review_version', [tenantId, runId])
    expect(upd.rows.map((r) => Number(r.review_version))).toEqual([3])
    const cb = counted(runId)
    const replay = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), cb.fn)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(await replay.json()).toEqual(receipt)
    expect(cb.count()).toBe(0)
    expect((await getRuns(tenantId, runId)).map((r) => Number(r.review_version))).toEqual([3])
    expect(await getKey(tenantId, key)).toEqual([origKey])
    expect(await getLogs(tenantId, runId)).toEqual(logsBefore)
  })
  it('returns 404 without receipt when resource was missing from start', async () => {
    const { hashRequest, tenantId, userId, session, key } = await setup()
    const runId = uuid(randomUUID())
    const spec: KeySpec = { tenantId, key, userId, requestHash: hashRequest(OP, { id: runId }, PAYLOAD), runId, status: 'done', resourceId: runId, responseStatus: 200, responseBody: { id: runId, reviewVersion: 2 } }
    await seedKey(spec)
    await fixture.pg.query("INSERT INTO activity_logs (tenant_id, user_id, action, entity_type, entity_id, metadata) VALUES ($1, $2, 'update', 'payroll_run', $3, $4::jsonb)", [tenantId, userId, runId, JSON.stringify({ operation: OP, version: 2, reason: REASON })])
    expect(await getRuns(tenantId, runId)).toHaveLength(0)
    const origKey = expectKey(await getKey(tenantId, key), spec)
    const logsBefore = await getLogs(tenantId, runId)
    expect(logsBefore).toHaveLength(1)
    expect(logsBefore[0]).toMatchObject({ tenant_id: tenantId, user_id: userId, action: 'update', entity_type: 'payroll_run', entity_id: runId, metadata: { operation: OP, version: 2, reason: REASON } })
    const cb = counted(runId)
    await assertNoReceipt(await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), cb.fn), 404)
    expect(cb.count()).toBe(0)
    expect(await getRuns(tenantId, runId)).toHaveLength(0)
    expect(await getKey(tenantId, key)).toEqual([origKey])
    expect(await getLogs(tenantId, runId)).toEqual(logsBefore)
  })
  it('returns 403 without receipt when only stored resource_id differs', async () => {
    const { hashRequest, tenantId, userId, session, key } = await setup()
    const runId = await seedRun(tenantId)
    const otherId = await seedRun(tenantId)
    const receipt = { id: runId, reviewVersion: 2 }
    const first = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), handler(runId))
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual(receipt)
    const origKey = expectKey(await getKey(tenantId, key), { tenantId, key, userId, requestHash: hashRequest(OP, { id: runId }, PAYLOAD), runId, status: 'done', resourceId: runId, responseStatus: 200, responseBody: receipt })
    const [logsRun, logsOther] = [await getLogs(tenantId, runId), await getLogs(tenantId, otherId)]
    const [runBefore, otherBefore] = [await getRuns(tenantId, runId), await getRuns(tenantId, otherId)]
    expect(logsRun).toHaveLength(1)
    expect(logsOther).toHaveLength(0)
    expect(runBefore.map((r) => Number(r.review_version))).toEqual([2])
    expect(otherBefore.map((r) => Number(r.review_version))).toEqual([1])
    await fixture.pg.query('UPDATE idempotency_keys SET resource_id = $1 WHERE tenant_id = $2 AND scope = $3 AND key = $4', [otherId, tenantId, OP, key])
    const keyTampered = await getKey(tenantId, key)
    expect(keyTampered).toEqual([{ ...origKey, resource_id: otherId }])
    const cb = counted(runId)
    await assertNoReceipt(await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), cb.fn), 403)
    expect(cb.count()).toBe(0)
    expect(await getKey(tenantId, key)).toEqual(keyTampered)
    expect(await getLogs(tenantId, runId)).toEqual(logsRun)
    expect(await getLogs(tenantId, otherId)).toEqual(logsOther)
    expect(await getRuns(tenantId, runId)).toEqual(runBefore)
    expect(await getRuns(tenantId, otherId)).toEqual(otherBefore)
  })
  it('returns 503 without receipt or effects for matching in_progress key', async () => {
    const { hashRequest, tenantId, userId, session, key } = await setup()
    const runId = await seedRun(tenantId)
    const spec: KeySpec = { tenantId, key, userId, requestHash: hashRequest(OP, { id: runId }, PAYLOAD), runId, status: 'in_progress', resourceId: null, responseStatus: null, responseBody: null }
    await seedKey(spec)
    const origKey = expectKey(await getKey(tenantId, key), spec)
    const logsBefore = await getLogs(tenantId, runId)
    const runBefore = await getRuns(tenantId, runId)
    expect(logsBefore).toHaveLength(0)
    expect(runBefore.map((r) => Number(r.review_version))).toEqual([1])
    const cb = counted(runId)
    await assertNoReceipt(await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), cb.fn), 503)
    expect(cb.count()).toBe(0)
    expect(await getKey(tenantId, key)).toEqual([origKey])
    expect(await getLogs(tenantId, runId)).toEqual(logsBefore)
    expect(await getRuns(tenantId, runId)).toEqual(runBefore)
  })
})

describe('payroll review slipChanges and create scope isolation', () => {
  const CREATE_PAYLOAD = { payrollYear: 2026, payrollMonth: 11 }
  let slipSeq = 0

  const mkCreateReq = (key?: string) => new Request('https://example.test/api/payroll-runs', {
    method: 'POST',
    headers: key === undefined ? {} : { 'Idempotency-Key': key },
  })
  const profileIdOf = async (tenantId: string, userId: string): Promise<string> => {
    const { rows } = await fixture.pg.query<{ id: string }>(
      'SELECT id FROM employee_profiles WHERE tenant_id = $1 AND user_id = $2',
      [tenantId, userId],
    )
    const id = rows[0]?.id
    if (!id || rows.length !== 1) throw new Error('Expected 1 employee_profiles row')
    return id
  }
  const seedSlip = async (tenantId: string, runId: string, userId: string, profileId: string): Promise<string> => {
    const id = randomUUID()
    await fixture.pg.query(
      `INSERT INTO salary_slips (id, tenant_id, payroll_run_id, user_id, employee_profile_id, slip_no, employee_name, payroll_year, payroll_month, start_date, end_date, base_salary)
       VALUES ($1, $2, $3, $4, $5, $6, 'Slip Fixture', 2026, 11, '2026-11-01', '2026-11-30', 300.000)`,
      [id, tenantId, runId, userId, profileId, `SL-${++slipSeq}-${id.slice(0, 8)}`],
    )
    return id
  }
  const runCountOf = async (tenantId: string, runId: string): Promise<number> => {
    const { rows } = await fixture.pg.query<{ n: number | string }>(
      'SELECT count(*)::int AS n FROM payroll_runs WHERE tenant_id = $1 AND id = $2',
      [tenantId, runId],
    )
    return Number(rows[0]?.n ?? 0)
  }
  const logsOf = async (tenantId: string, entityId: string): Promise<LogRow[]> => {
    const { rows } = await fixture.pg.query<LogRow>(
      "SELECT tenant_id, user_id, entity_type, entity_id, metadata FROM activity_logs WHERE tenant_id = $1 AND entity_type = 'payroll_run' AND entity_id = $2",
      [tenantId, entityId],
    )
    return rows
  }
  const createRunInTx = async (tx: Parameters<Parameters<typeof runPayrollCreate>[3]>[0]['tx'], tenantId: string): Promise<string> => {
    const newRunId = uuid(randomUUID())
    const runNo = `PR-${++runSeq}-${newRunId.slice(0, 8)}`
    await tx.execute(sql`INSERT INTO payroll_runs (id, tenant_id, run_no, payroll_year, payroll_month, status, review_version) VALUES (${newRunId}, ${tenantId}, ${runNo}, 2026, 11, 'draft', 1)`)
    return newRunId
  }

  it('commits and replays valid 3-key PayrollReviewReceipt with slipChanges and private no-store', async () => {
    const tenantId = fixture.a.tenantId
    const runId = await seedRun(tenantId)
    const secondUser = await fixture.a.person('cashier', fixture.a.branchId, 'active')
    const slip1 = await seedSlip(tenantId, runId, fixture.a.employee, await profileIdOf(tenantId, fixture.a.employee))
    const slip2 = await seedSlip(tenantId, runId, secondUser, await profileIdOf(tenantId, secondUser))
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    const expected = {
      id: runId,
      reviewVersion: 2,
      slipChanges: [
        { slipId: slip1, changed: true },
        { slipId: slip2, changed: false },
      ],
    }
    let calls = 0
    const writeHandler: Handler = async ({ tx, audit }) => {
      calls += 1
      const { rows } = await tx.execute<{ review_version: number }>(
        sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${runId} RETURNING review_version`,
      )
      if (rows.length !== 1 || Number(rows[0]?.review_version) !== 2) throw new Error('Expected review_version=2')
      await audit({ version: 2, reason: REASON })
      return NextResponse.json(expected)
    }

    const first = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), writeHandler)
    expect(first.status).toBe(200)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await first.json()).toEqual(expected)
    expect(calls).toBe(1)
    const afterFirst = await snap(tenantId, runId, key)
    expectDone(afterFirst, tenantId, fixture.a.owner, null, runId, key)

    const replay = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), writeHandler)
    expect(replay.status).toBe(200)
    expect(replay.headers.get('Idempotent-Replay')).toBe('true')
    expect(replay.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replay.json()).toEqual(expected)
    expect(calls).toBe(1)
    expect(await snap(tenantId, runId, key)).toEqual(afterFirst)
  })

  it.each([
    'extra_financial_field',
    'duplicate_slip_id',
    'non_uuid_slip_id',
    'foreign_slip_id',
    'non_boolean_changed',
  ] as const)('rejects and rolls back invalid slipChanges shape: %s', async (kind) => {
    const tenantId = fixture.a.tenantId
    const runId = await seedRun(tenantId)
    const otherRunId = await seedRun(tenantId)
    const profileId = await profileIdOf(tenantId, fixture.a.employee)
    const slip1 = await seedSlip(tenantId, runId, fixture.a.employee, profileId)
    const foreignSlip = await seedSlip(tenantId, otherRunId, fixture.a.employee, profileId)
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)

    const badSlipChanges =
      kind === 'extra_financial_field'
        ? [{ slipId: slip1, changed: true, netPay: '300.000' }]
        : kind === 'duplicate_slip_id'
          ? [{ slipId: slip1, changed: true }, { slipId: slip1, changed: false }]
          : kind === 'non_uuid_slip_id'
            ? [{ slipId: 'not-a-uuid', changed: true }]
            : kind === 'foreign_slip_id'
              ? [{ slipId: foreignSlip, changed: true }]
              : [{ slipId: slip1, changed: 'yes' }]

    const invalidHandler: Handler = async ({ tx, audit }) => {
      const { rows } = await tx.execute<{ review_version: number }>(
        sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${runId} RETURNING review_version`,
      )
      if (rows.length !== 1 || Number(rows[0]?.review_version) !== 2) throw new Error('Expected review_version=2')
      await audit({ version: 2, reason: REASON })
      return NextResponse.json({ id: runId, reviewVersion: 2, slipChanges: badSlipChanges })
    }

    await expect(
      runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), invalidHandler),
    ).rejects.toThrow(/Invalid payroll review/)
    expect(await snap(tenantId, runId, key)).toEqual(EMPTY)
  })

  it('stamps Cache-Control private, no-store on 400 and 403 refusals from runPayrollWrite', async () => {
    const runId = await seedRun(fixture.a.tenantId)
    const missingKeyRes = await runPayrollWrite(fixture.a.session(fixture.a.owner), mkReq(runId), mkCmd(runId), handler(runId))
    expect(missingKeyRes.status).toBe(400)
    expect(missingKeyRes.headers.get('Cache-Control')).toBe('private, no-store')

    const cashierId = await fixture.a.person('cashier', 'company')
    const forbiddenRes = await runPayrollWrite(fixture.a.session(cashierId), mkReq(runId, randomUUID()), mkCmd(runId), handler(runId))
    expect(forbiddenRes.status).toBe(403)
    expect(forbiddenRes.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('isolates payroll.create and payroll.review under the same Idempotency-Key and replays create receipt', async () => {
    const tenantId = fixture.a.tenantId
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    const reviewRunId = await seedRun(tenantId)
    let createCalls = 0
    let createdRunId = ''

    const createHandler: Parameters<typeof runPayrollCreate>[3] = async ({ tx, audit }) => {
      createCalls += 1
      createdRunId = await createRunInTx(tx, tenantId)
      await audit({ entityId: createdRunId, version: 1, reason: 'create fixture' })
      return NextResponse.json(
        { id: createdRunId, status: 'draft', reviewVersion: 1, totalEmployees: 1, exclusionCodes: [] },
        { status: 201 },
      )
    }

    const created = await runPayrollCreate(session, mkCreateReq(key), { payload: CREATE_PAYLOAD }, createHandler)
    expect(created.status).toBe(201)
    expect(created.headers.get('Cache-Control')).toBe('private, no-store')
    const expectedCreate = {
      id: createdRunId,
      status: 'draft',
      reviewVersion: 1,
      totalEmployees: 1,
      exclusionCodes: [],
    }
    expect(await created.json()).toEqual(expectedCreate)
    expect(createCalls).toBe(1)
    expect(await runCountOf(tenantId, createdRunId)).toBe(1)
    expect(await logsOf(tenantId, createdRunId)).toHaveLength(1)
    expect(await keysOf(tenantId, key)).toEqual([
      {
        tenant_id: tenantId,
        scope: 'payroll.create',
        key,
        user_id: fixture.a.owner,
        membership_id: null,
        branch_id: null,
        status: 'done',
        resource_id: createdRunId,
      },
    ])

    const replayedCreate = await runPayrollCreate(session, mkCreateReq(key), { payload: CREATE_PAYLOAD }, createHandler)
    expect(replayedCreate.status).toBe(201)
    expect(replayedCreate.headers.get('Idempotent-Replay')).toBe('true')
    expect(replayedCreate.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replayedCreate.json()).toEqual(expectedCreate)
    expect(createCalls).toBe(1)
    expect(await logsOf(tenantId, createdRunId)).toHaveLength(1)

    const reviewRes = await runPayrollWrite(session, mkReq(reviewRunId, key), mkCmd(reviewRunId), handler(reviewRunId))
    expect(reviewRes.status).toBe(200)
    expect(reviewRes.headers.get('Idempotent-Replay')).toBeNull()
    expect(reviewRes.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await reviewRes.json()).toEqual({ id: reviewRunId, reviewVersion: 2 })

    const allKeys = (await keysOf(tenantId, key)).sort((left, right) => left.scope.localeCompare(right.scope))
    expect(allKeys).toEqual([
      {
        tenant_id: tenantId,
        scope: 'payroll.create',
        key,
        user_id: fixture.a.owner,
        membership_id: null,
        branch_id: null,
        status: 'done',
        resource_id: createdRunId,
      },
      {
        tenant_id: tenantId,
        scope: OP,
        key,
        user_id: fixture.a.owner,
        membership_id: null,
        branch_id: null,
        status: 'done',
        resource_id: reviewRunId,
      },
    ])
  })

  it.each([
    'extra_financial_field',
    'unknown_exclusion_code',
    'non_array_exclusion_codes',
  ] as const)('rejects and rolls back malformed runPayrollCreate receipt: %s', async (kind) => {
    const tenantId = fixture.a.tenantId
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    let attemptedRunId = ''

    const badCreateHandler: Parameters<typeof runPayrollCreate>[3] = async ({ tx, audit }) => {
      attemptedRunId = await createRunInTx(tx, tenantId)
      await audit({ entityId: attemptedRunId, version: 1, reason: 'create fixture' })
      const body =
        kind === 'extra_financial_field'
          ? { id: attemptedRunId, status: 'draft', reviewVersion: 1, totalEmployees: 1, exclusionCodes: [], netPay: '300.000' }
          : kind === 'unknown_exclusion_code'
            ? { id: attemptedRunId, status: 'draft', reviewVersion: 1, totalEmployees: 1, exclusionCodes: ['UNKNOWN'] }
            : { id: attemptedRunId, status: 'draft', reviewVersion: 1, totalEmployees: 1, exclusionCodes: 'EXISTING_LIVE_SLIP' }
      return NextResponse.json(body, { status: 201 })
    }

    await expect(
      runPayrollCreate(session, mkCreateReq(key), { payload: CREATE_PAYLOAD }, badCreateHandler),
    ).rejects.toThrow(/Invalid payroll create receipt/)
    expect(attemptedRunId).not.toBe('')
    expect(await runCountOf(tenantId, attemptedRunId)).toBe(0)
    expect(await logsOf(tenantId, attemptedRunId)).toHaveLength(0)
    expect(await keysOf(tenantId, key)).toHaveLength(0)
  })

  const dropPostTrigger = async () => {
    await fixture.pg.query('DROP TRIGGER IF EXISTS payroll_tx_post_reval_trg ON payroll_runs')
    await fixture.pg.query('DROP FUNCTION IF EXISTS payroll_tx_post_reval_fn()')
    await fixture.pg.query('DROP SEQUENCE IF EXISTS payroll_tx_post_reval_seq')
  }
  const dropCreateTrigger = async () => {
    await fixture.pg.query('DROP TRIGGER IF EXISTS payroll_tx_create_reval_trg ON payroll_runs')
    await fixture.pg.query('DROP FUNCTION IF EXISTS payroll_tx_create_reval_fn()')
    await fixture.pg.query('DROP SEQUENCE IF EXISTS payroll_tx_create_reval_seq')
  }

  it.each([
    'non_200_status',
    'two_key_receipt',
    'missing_slip_entry',
  ] as const)('rejects and rolls back requireSlipChanges violation: %s', async (kind) => {
    const tenantId = fixture.a.tenantId
    const runId = await seedRun(tenantId)
    const secondUser = await fixture.a.person('cashier', fixture.a.branchId, 'active')
    const slip1 = await seedSlip(tenantId, runId, fixture.a.employee, await profileIdOf(tenantId, fixture.a.employee))
    const slip2 = await seedSlip(tenantId, runId, secondUser, await profileIdOf(tenantId, secondUser))
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)

    const invalidHandler: Handler = async ({ tx, audit }) => {
      const { rows } = await tx.execute<{ review_version: number }>(
        sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${runId} RETURNING review_version`,
      )
      if (rows.length !== 1 || Number(rows[0]?.review_version) !== 2) throw new Error('Expected review_version=2')
      await audit({ version: 2, reason: REASON })
      if (kind === 'non_200_status') {
        return NextResponse.json(
          {
            id: runId,
            reviewVersion: 2,
            slipChanges: [
              { slipId: slip1, changed: true },
              { slipId: slip2, changed: false },
            ],
          },
          { status: 201 },
        )
      }
      if (kind === 'two_key_receipt') {
        return NextResponse.json({ id: runId, reviewVersion: 2 })
      }
      return NextResponse.json({
        id: runId,
        reviewVersion: 2,
        slipChanges: [{ slipId: slip1, changed: true }],
      })
    }

    await expect(
      runPayrollWrite(
        session,
        mkReq(runId, key),
        { ...mkCmd(runId), requireSlipChanges: true },
        invalidHandler,
      ),
    ).rejects.toThrow(/Invalid payroll review/)
    expect(await snap(tenantId, runId, key)).toEqual(EMPTY)
  })

  it('rechecks freshAuthority after runPayrollWrite handler returns and rolls back cleanly', async () => {
    const u = await promoteLinked(fixture.a)
    const runId = uuid(await seedRun(fixture.a.tenantId))
    const [key, tId, uId, aId, mId] = [
      uuid(randomUUID()),
      uuid(fixture.a.tenantId),
      uuid(u.id),
      uuid(u.accountId),
      uuid(u.membershipId),
    ] as const
    try {
      await dropPostTrigger()
      await fixture.pg.query('CREATE SEQUENCE payroll_tx_post_reval_seq')
      await fixture.pg.query('GRANT USAGE ON SEQUENCE payroll_tx_post_reval_seq TO app_user')
      await fixture.pg.query(`CREATE FUNCTION payroll_tx_post_reval_fn() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
          v_user_role text;
          v_membership_role text;
        BEGIN
          IF NEW.id = '${runId}' AND NEW.tenant_id = '${tId}' AND NEW.review_version = 2 THEN
            UPDATE users SET role = 'cashier' WHERE id = '${uId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_user_role;
            IF v_user_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected users.role=cashier, got %', v_user_role;
            END IF;
            UPDATE account_tenants SET role = 'cashier' WHERE id = '${mId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_membership_role;
            IF v_membership_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected account_tenants.role=cashier, got %', v_membership_role;
            END IF;
            PERFORM nextval('payroll_tx_post_reval_seq');
          END IF;
          RETURN NEW;
        END;
      $$`)
      await fixture.pg.query(
        'CREATE TRIGGER payroll_tx_post_reval_trg AFTER UPDATE ON payroll_runs FOR EACH ROW EXECUTE FUNCTION payroll_tx_post_reval_fn()',
      )
      const res = await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), handler(runId))
      const [seq] = (
        await fixture.pg.query<{ last_value: string | number; is_called: boolean }>(
          'SELECT last_value, is_called FROM payroll_tx_post_reval_seq',
        )
      ).rows
      expect(seq?.is_called).toBe(true)
      expect(Number(seq?.last_value)).toBe(1)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      await expect403NoReceipt(res, runId)
      const userRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.id, tId, u.accountId],
        )
      ).rows
      const membershipRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM account_tenants WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.membershipId, tId, u.accountId],
        )
      ).rows
      expect({ userRoles, membershipRoles }).toEqual({
        userRoles: [{ role: 'hr_manager' }],
        membershipRoles: [{ role: 'hr_manager' }],
      })
      expect(await snap(tId, runId, key)).toEqual(EMPTY)
    } finally {
      await dropPostTrigger()
    }
  })

  it('rechecks freshAuthority after runPayrollCreate handler returns and rolls back cleanly', async () => {
    const u = await promoteLinked(fixture.a)
    const [key, tId, uId, aId, mId] = [
      uuid(randomUUID()),
      uuid(fixture.a.tenantId),
      uuid(u.id),
      uuid(u.accountId),
      uuid(u.membershipId),
    ] as const
    let createdRunId = ''
    try {
      await dropCreateTrigger()
      await fixture.pg.query('CREATE SEQUENCE payroll_tx_create_reval_seq')
      await fixture.pg.query('GRANT USAGE ON SEQUENCE payroll_tx_create_reval_seq TO app_user')
      await fixture.pg.query(`CREATE FUNCTION payroll_tx_create_reval_fn() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
          v_user_role text;
          v_membership_role text;
        BEGIN
          IF NEW.tenant_id = '${tId}' THEN
            UPDATE users SET role = 'cashier' WHERE id = '${uId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_user_role;
            IF v_user_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected users.role=cashier, got %', v_user_role;
            END IF;
            UPDATE account_tenants SET role = 'cashier' WHERE id = '${mId}' AND tenant_id = '${tId}' AND account_id = '${aId}' AND role = 'hr_manager' RETURNING role::text INTO STRICT v_membership_role;
            IF v_membership_role IS DISTINCT FROM 'cashier' THEN
              RAISE EXCEPTION 'Expected account_tenants.role=cashier, got %', v_membership_role;
            END IF;
            PERFORM nextval('payroll_tx_create_reval_seq');
          END IF;
          RETURN NEW;
        END;
      $$`)
      await fixture.pg.query(
        'CREATE TRIGGER payroll_tx_create_reval_trg AFTER INSERT ON payroll_runs FOR EACH ROW EXECUTE FUNCTION payroll_tx_create_reval_fn()',
      )
      const createHandler: Parameters<typeof runPayrollCreate>[3] = async ({ tx, audit }) => {
        createdRunId = await createRunInTx(tx, tId)
        await audit({ entityId: createdRunId, version: 1, reason: 'create fixture' })
        return NextResponse.json(
          { id: createdRunId, status: 'draft', reviewVersion: 1, totalEmployees: 1, exclusionCodes: [] },
          { status: 201 },
        )
      }
      const res = await runPayrollCreate(u.session, mkCreateReq(key), { payload: CREATE_PAYLOAD }, createHandler)
      const [seq] = (
        await fixture.pg.query<{ last_value: string | number; is_called: boolean }>(
          'SELECT last_value, is_called FROM payroll_tx_create_reval_seq',
        )
      ).rows
      expect(seq?.is_called).toBe(true)
      expect(Number(seq?.last_value)).toBe(1)
      expect(createdRunId).not.toBe('')
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      const body = (await res.json()) as Record<string, unknown>
      expect(body).not.toHaveProperty('id')
      expect(body).not.toHaveProperty('status')
      expect(body).not.toHaveProperty('reviewVersion')
      expect(body).not.toHaveProperty('totalEmployees')
      expect(body).not.toHaveProperty('exclusionCodes')
      const userRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.id, tId, u.accountId],
        )
      ).rows
      const membershipRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM account_tenants WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.membershipId, tId, u.accountId],
        )
      ).rows
      expect({ userRoles, membershipRoles }).toEqual({
        userRoles: [{ role: 'hr_manager' }],
        membershipRoles: [{ role: 'hr_manager' }],
      })
      expect(await runCountOf(tId, createdRunId)).toBe(0)
      expect(await logsOf(tId, createdRunId)).toEqual([])
      expect(await keysOf(tId, key)).toEqual([])
    } finally {
      await dropCreateTrigger()
    }
  })

  it('normalizes uppercase resourceId UUID on runPayrollWrite and replays across uppercase and lowercase', async () => {
    const tenantId = fixture.a.tenantId
    const runId = await seedRun(tenantId)
    const upperRunId = runId.toUpperCase()
    const key = randomUUID()
    const session = fixture.a.session(fixture.a.owner)
    const canonicalReceipt = { id: runId, reviewVersion: 2 }
    let calls = 0
    const canonicalHandler: Handler = async ({ tx, audit }) => {
      calls += 1
      const { rows } = await tx.execute<{ review_version: number }>(
        sql`UPDATE payroll_runs SET review_version = review_version + 1 WHERE tenant_id = ${tenantId} AND id = ${runId} RETURNING review_version`,
      )
      if (rows.length !== 1 || Number(rows[0]?.review_version) !== 2) throw new Error('Expected review_version=2')
      await audit({ version: 2, reason: REASON })
      return NextResponse.json(canonicalReceipt)
    }

    const first = await runPayrollWrite(session, mkReq(upperRunId, key), mkCmd(upperRunId), canonicalHandler)
    expect(first.status).toBe(200)
    expect(first.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await first.json()).toEqual(canonicalReceipt)
    expect(calls).toBe(1)
    const afterFirst = await snap(tenantId, runId, key)
    expectDone(afterFirst, tenantId, fixture.a.owner, null, runId, key)

    const replayUpper = await runPayrollWrite(session, mkReq(upperRunId, key), mkCmd(upperRunId), canonicalHandler)
    expect(replayUpper.status).toBe(200)
    expect(replayUpper.headers.get('Idempotent-Replay')).toBe('true')
    expect(replayUpper.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replayUpper.json()).toEqual(canonicalReceipt)
    expect(calls).toBe(1)

    const replayLower = await runPayrollWrite(session, mkReq(runId, key), mkCmd(runId), canonicalHandler)
    expect(replayLower.status).toBe(200)
    expect(replayLower.headers.get('Idempotent-Replay')).toBe('true')
    expect(replayLower.headers.get('Cache-Control')).toBe('private, no-store')
    expect(await replayLower.json()).toEqual(canonicalReceipt)
    expect(calls).toBe(1)
    expect(await snap(tenantId, runId, key)).toEqual(afterFirst)
  })

  const downgradeLinkedInTx = async (
    tx: Parameters<Handler>[0]['tx'],
    tId: string,
    u: Awaited<ReturnType<typeof promoteLinked>>,
  ): Promise<void> => {
    const userRes = await tx.execute<{ role: string }>(
      sql`UPDATE users SET role = 'cashier' WHERE id = ${u.id} AND tenant_id = ${tId} AND account_id = ${u.accountId} AND role = 'hr_manager' RETURNING role::text AS role`,
    )
    expect(userRes.rows).toEqual([{ role: 'cashier' }])
    const membershipRes = await tx.execute<{ role: string }>(
      sql`UPDATE account_tenants SET role = 'cashier' WHERE id = ${u.membershipId} AND tenant_id = ${tId} AND account_id = ${u.accountId} AND role = 'hr_manager' RETURNING role::text AS role`,
    )
    expect(membershipRes.rows).toEqual([{ role: 'cashier' }])
  }

  it.each(['return_409', 'throw_abort_400'] as const)(
    'rechecks freshAuthority on runPayrollWrite refusal after mid-handler role revocation: %s',
    async (mode) => {
      const u = await promoteLinked(fixture.a)
      const tId = uuid(fixture.a.tenantId)
      const runId = await seedRun(tId)
      const key = uuid(randomUUID())

      const revokingHandler: Handler = async ({ tx }) => {
        await downgradeLinkedInTx(tx, tId, u)
        if (mode === 'return_409') {
          return NextResponse.json({ error: 'conflict', code: 'TEST_CONFLICT' }, { status: 409 })
        }
        throw new AbortWrite(
          NextResponse.json({ error: 'bad structure', code: 'SALARY_STRUCTURE_INVALID' }, { status: 400 }),
        )
      }

      const res = await runPayrollWrite(u.session, mkReq(runId, key), mkCmd(runId), revokingHandler)
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      const text = await res.clone().text()
      expect(text).not.toContain('TEST_CONFLICT')
      expect(text).not.toContain('SALARY_STRUCTURE_INVALID')
      await expect403NoReceipt(res, runId)
      const userRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.id, tId, u.accountId],
        )
      ).rows
      const membershipRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM account_tenants WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.membershipId, tId, u.accountId],
        )
      ).rows
      expect({ userRoles, membershipRoles }).toEqual({
        userRoles: [{ role: 'hr_manager' }],
        membershipRoles: [{ role: 'hr_manager' }],
      })
      expect(await snap(tId, runId, key)).toEqual(EMPTY)
    },
  )

  it.each(['return_404', 'throw_abort_400'] as const)(
    'rechecks freshAuthority on runPayrollCreate refusal after mid-handler role revocation: %s',
    async (mode) => {
      const u = await promoteLinked(fixture.a)
      const tId = uuid(fixture.a.tenantId)
      const key = uuid(randomUUID())

      const revokingCreateHandler: Parameters<typeof runPayrollCreate>[3] = async ({ tx }) => {
        await downgradeLinkedInTx(tx, tId, u)
        if (mode === 'return_404') {
          return NextResponse.json({ error: 'Branch not found', code: 'BRANCH_NOT_FOUND' }, { status: 404 })
        }
        throw new AbortWrite(
          NextResponse.json({ error: 'bad structure', code: 'SALARY_STRUCTURE_INVALID' }, { status: 400 }),
        )
      }

      const res = await runPayrollCreate(
        u.session,
        mkCreateReq(key),
        { payload: CREATE_PAYLOAD },
        revokingCreateHandler,
      )
      expect(res.status).toBe(403)
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      const text = await res.clone().text()
      expect(text).not.toContain('BRANCH_NOT_FOUND')
      expect(text).not.toContain('SALARY_STRUCTURE_INVALID')
      const body = (await res.json()) as Record<string, unknown>
      expect(body).not.toHaveProperty('id')
      expect(body).not.toHaveProperty('status')
      const userRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM users WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.id, tId, u.accountId],
        )
      ).rows
      const membershipRoles = (
        await fixture.pg.query<{ role: string }>(
          'SELECT role::text AS role FROM account_tenants WHERE id = $1 AND tenant_id = $2 AND account_id = $3',
          [u.membershipId, tId, u.accountId],
        )
      ).rows
      expect({ userRoles, membershipRoles }).toEqual({
        userRoles: [{ role: 'hr_manager' }],
        membershipRoles: [{ role: 'hr_manager' }],
      })
      expect(await keysOf(tId, key)).toEqual([])
    },
  )
})
