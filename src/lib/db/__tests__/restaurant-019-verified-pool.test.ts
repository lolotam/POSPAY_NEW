/** @jest-environment node */
import {
  createVerifiedPool,
  type LeaseManifest,
  type PhysicalConnection,
  type PhysicalEvidence,
  type ResourceLifecycle,
} from '../test-support/restaurant-019-verified-pool'

const LEASE: LeaseManifest = {
  clusterId: 'cluster-019-synthetic', processId: 2002, processStartedAt: '2026-12-21T00:00:00.000Z',
  serverVersion: '18.1', localPort: 54321, localPortOwnerPid: 2002,
  databaseName: 'qa_service_charge_0123456789abcdef0123456789abcdef', databaseOid: 16384,
  ownerRole: 'qa_owner_role', effectiveRole: 'qa_worker_role', runId: 'run-019-1', leaseId: 'lease-019-1',
}
const TIMEOUTS = { acquireMs: 50, verifyMs: 50, drainMs: 50 }
const ALLOWED_PROPS = new Set<PropertyKey>(['acquire', 'inspect', 'release', 'then'])
interface FakeConnection extends PhysicalConnection { lose: () => void }
interface Deferred<T> { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeConnection(id: string): FakeConnection {
  const listeners = new Set<() => void>()
  let connected = true
  return {
    id,
    get connected() { return connected },
    onLost: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    lose: () => { connected = false; for (const listener of [...listeners]) listener() },
  }
}

const validEvidence = (): PhysicalEvidence => ({ ...LEASE })
function makeResource(overrides: Partial<ResourceLifecycle> = {}) {
  const conn = makeConnection('conn-1')
  const unexpectedAccess: string[] = []
  const releases: Array<{ connection: PhysicalConnection; id: string }> = []
  const base: ResourceLifecycle = {
    acquire: jest.fn(async () => conn),
    inspect: jest.fn(async () => validEvidence()),
    release: jest.fn(async (client: PhysicalConnection) => { releases.push({ connection: client, id: client.id }) }),
    ...overrides,
  }
  const resource = new Proxy(base, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || ALLOWED_PROPS.has(prop)) return Reflect.get(target, prop, receiver)
      unexpectedAccess.push(String(prop))
      throw new Error(`Unexpected lifecycle access: ${String(prop)}`)
    },
  })
  return { conn, base, resource, releases, unexpectedAccess }
}

const MISMATCH_CASES: Array<[keyof LeaseManifest, string, PhysicalEvidence[keyof LeaseManifest]]> = [
  ['clusterId', 'incorrect', 'cluster-other'], ['processId', 'incorrect', 9999],
  ['processStartedAt', 'incorrect', '2026-12-21T01:00:00.000Z'],
  ['serverVersion', 'wrong PG18 patch', '18.2'], ['serverVersion', 'wrong major', '17.4'],
  ['localPort', 'incorrect', 54322], ['localPortOwnerPid', 'incorrect', 3003],
  ['databaseName', 'incorrect', 'qa_service_charge_fedcba9876543210fedcba9876543210'],
  ['databaseOid', 'incorrect', 16385], ['ownerRole', 'incorrect', 'other_owner'],
  ['effectiveRole', 'incorrect', 'other_role'], ['runId', 'incorrect', 'run-019-2'], ['leaseId', 'incorrect', 'lease-019-2'],
]
const REFUSAL_CASES: Array<[keyof LeaseManifest, string, PhysicalEvidence[keyof LeaseManifest]]> = [
  ...(Object.keys(LEASE) as Array<keyof LeaseManifest>).map((field) => [field, 'missing', undefined] as [keyof LeaseManifest, string, PhysicalEvidence[keyof LeaseManifest]]),
  ...MISMATCH_CASES,
]

describe('restaurant-019 verified pool contract', () => {
  afterEach(() => { jest.useRealTimers() })

  it('verifies a matching connection before handoff, lends it once, releases and drains', async () => {
    const events: string[] = []
    const conn = makeConnection('conn-ok')
    const { base, resource, releases, unexpectedAccess } = makeResource({
      acquire: jest.fn(async () => { events.push('acquire'); return conn }),
      inspect: jest.fn(async (client: PhysicalConnection) => { events.push('inspect'); expect(client).toBe(conn); return validEvidence() }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const result = await pool.withClient(async (borrowed) => {
      expect(borrowed).toBe(conn); events.push('work'); return 'ok'
    })
    await pool.drain()
    expect(result).toBe('ok')
    expect(events).toEqual(['acquire', 'inspect', 'work'])
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(base.inspect).toHaveBeenCalledTimes(1)
    expect(releases).toEqual([{ connection: conn, id: 'conn-ok' }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(REFUSAL_CASES)('refuses handoff when %s is %s', async (field, _kind, value) => {
    const evidence: PhysicalEvidence = validEvidence()
    if (value === undefined) delete evidence[field]
    else Object.assign(evidence, { [field]: value })
    const { conn, base, resource, releases, unexpectedAccess } = makeResource({ inspect: jest.fn(async () => evidence) })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const work = jest.fn(async () => 'never')
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(base.inspect).toHaveBeenCalledWith(conn)
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('does not hand off before async evidence completes', async () => {
    const enteredInspect = deferred<PhysicalConnection>()
    const gate = deferred<PhysicalEvidence>()
    const { conn, resource, releases, unexpectedAccess } = makeResource({
      inspect: jest.fn((client: PhysicalConnection) => { enteredInspect.resolve(client); return gate.promise }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const work = jest.fn(async (borrowed: PhysicalConnection) => borrowed.id)
    const pending = pool.withClient(work)
    expect(await enteredInspect.promise).toBe(conn)
    expect(work).not.toHaveBeenCalled()
    gate.resolve(validEvidence())
    expect(await pending).toBe(conn.id)
    expect(work).toHaveBeenCalledTimes(1)
    await pool.drain()
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('rejects failed inspection and refuses subsequent handoffs', async () => {
    const err = new Error('inspect failed')
    const { conn, base, resource, releases, unexpectedAccess } = makeResource({
      inspect: jest.fn(async () => { throw err }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const work = jest.fn(async () => 'never')
    await expect(pool.withClient(work)).rejects.toBe(err)
    expect(base.inspect).toHaveBeenCalledWith(conn)
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(work).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses a physical connection lost before handoff and refuses later handoffs', async () => {
    const enteredInspect = deferred<PhysicalConnection>()
    const gate = deferred<PhysicalEvidence>()
    const { conn, resource, releases, unexpectedAccess } = makeResource({
      inspect: jest.fn((client: PhysicalConnection) => { enteredInspect.resolve(client); return gate.promise }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const work = jest.fn(async () => 'never')
    const pending = pool.withClient(work)
    expect(await enteredInspect.promise).toBe(conn)
    conn.lose()
    gate.resolve(validEvidence())
    await expect(pending).rejects.toThrow()
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('revalidates the same client on later checkout and invalidates it on drift', async () => {
    const first = makeConnection('conn-same')
    const inspect = jest.fn<Promise<PhysicalEvidence>, [PhysicalConnection]>()
      .mockResolvedValueOnce(validEvidence()).mockResolvedValueOnce(validEvidence())
      .mockResolvedValueOnce({ ...validEvidence(), processStartedAt: '2026-12-21T02:00:00.000Z' })
    const { base, resource, releases, unexpectedAccess } = makeResource({ acquire: jest.fn(async () => first), inspect })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    expect(await pool.withClient(async (c) => c.id)).toBe('conn-same')
    expect(await pool.withClient(async (c) => c.id)).toBe('conn-same')
    const work = jest.fn(async () => 'never')
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(inspect.mock.calls.map(([c]) => c)).toEqual([first, first, first])
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([
      { connection: first, id: 'conn-same' },
      { connection: first, id: 'conn-same' },
      { connection: first, id: 'conn-same' },
    ])
    expect(base.acquire).toHaveBeenCalledTimes(3)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('inspects a replacement physical client and rejects stale database identity', async () => {
    const first = makeConnection('conn-first')
    const replacement = makeConnection('conn-replacement')
    const acquire = jest.fn<Promise<PhysicalConnection>, []>().mockResolvedValueOnce(first).mockResolvedValueOnce(replacement)
    const inspect = jest.fn<Promise<PhysicalEvidence>, [PhysicalConnection]>()
      .mockResolvedValueOnce(validEvidence())
      .mockResolvedValueOnce({ ...validEvidence(), databaseOid: 99999 })
    const { resource, releases, unexpectedAccess } = makeResource({ acquire, inspect })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    expect(await pool.withClient(async (c) => c.id)).toBe('conn-first')
    const work = jest.fn(async () => 'never')
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(inspect.mock.calls.map(([c]) => c)).toEqual([first, replacement])
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([{ connection: first, id: 'conn-first' }, { connection: replacement, id: 'conn-replacement' }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('does not silently retry when a borrowed connection dies and refuses later handoffs', async () => {
    const { conn, base, resource, releases, unexpectedAccess } = makeResource()
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const failure = new Error('connection dropped')
    const work = jest.fn(async () => { conn.lose(); throw failure })
    await expect(pool.withClient(work)).rejects.toBe(failure)
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(work).toHaveBeenCalledTimes(1)
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    await expect(pool.withClient(jest.fn(async () => 'after-loss'))).rejects.toThrow()
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('waits for outstanding clients during drain and rejects new work', async () => {
    const enteredWork = deferred<PhysicalConnection>()
    const hold = deferred<string>()
    const { conn, base, resource, releases, unexpectedAccess } = makeResource()
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const active = pool.withClient((borrowed) => { enteredWork.resolve(borrowed); return hold.promise })
    expect(await enteredWork.promise).toBe(conn)
    let drained = false
    const draining = pool.drain().then(() => { drained = true })
    const lateWork = jest.fn(async () => 'late')
    await expect(pool.withClient(lateWork)).rejects.toThrow()
    expect(lateWork).not.toHaveBeenCalled()
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(drained).toBe(false)
    hold.resolve('done')
    expect(await active).toBe('done')
    await draining
    expect(drained).toBe(true)
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('returns a late-acquired client once and holds drain until release succeeds', async () => {
    jest.useFakeTimers()
    const enteredAcquire = deferred<void>()
    const lateAcquire = deferred<PhysicalConnection>()
    const enteredRelease = deferred<PhysicalConnection>()
    const releaseGate = deferred<void>()
    const recordedReleases: Array<{ connection: PhysicalConnection; id: string }> = []
    const { base, resource, unexpectedAccess } = makeResource({
      acquire: jest.fn(() => { enteredAcquire.resolve(); return lateAcquire.promise }),
      release: jest.fn((client: PhysicalConnection) => {
        recordedReleases.push({ connection: client, id: client.id })
        enteredRelease.resolve(client)
        return releaseGate.promise
      }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: { ...TIMEOUTS, drainMs: 500 } })
    const work = jest.fn(async () => 'late')
    const pending = expect(pool.withClient(work)).rejects.toThrow()
    await enteredAcquire.promise
    await jest.advanceTimersByTimeAsync(TIMEOUTS.acquireMs)
    await pending
    let drained = false
    const drainPromise = pool.drain().then(() => { drained = true })
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(drained).toBe(false)
    const lateConn = makeConnection('conn-late')
    lateAcquire.resolve(lateConn)
    expect(await enteredRelease.promise).toBe(lateConn)
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(drained).toBe(false)
    releaseGate.resolve()
    await drainPromise
    expect(drained).toBe(true)
    expect(work).not.toHaveBeenCalled()
    expect(recordedReleases).toHaveLength(1)
    expect(recordedReleases[0].connection).toBe(lateConn)
    expect(base.acquire).toHaveBeenCalledTimes(1)
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('does not report drain success when returning a late-acquired client fails', async () => {
    jest.useFakeTimers()
    const enteredAcquire = deferred<void>()
    const lateAcquire = deferred<PhysicalConnection>()
    const enteredRelease = deferred<PhysicalConnection>()
    const releaseGate = deferred<void>()
    const recordedReleases: Array<{ connection: PhysicalConnection; id: string }> = []
    const { base, resource, unexpectedAccess } = makeResource({
      acquire: jest.fn(() => { enteredAcquire.resolve(); return lateAcquire.promise }),
      release: jest.fn((client: PhysicalConnection) => {
        recordedReleases.push({ connection: client, id: client.id })
        enteredRelease.resolve(client)
        return releaseGate.promise
      }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: { ...TIMEOUTS, drainMs: 500 } })
    const work = jest.fn(async () => 'late')
    const pending = expect(pool.withClient(work)).rejects.toThrow()
    await enteredAcquire.promise
    await jest.advanceTimersByTimeAsync(TIMEOUTS.acquireMs)
    await pending
    let settled: { kind: 'fulfilled' } | { kind: 'rejected'; reason: unknown } | undefined
    const drainState = () => settled
    const observedDrain = pool.drain().then(
      () => { settled = { kind: 'fulfilled' } },
      (reason: unknown) => { settled = { kind: 'rejected', reason } },
    )
    await jest.advanceTimersByTimeAsync(0)
    expect(drainState()).toBeUndefined()
    const lateConn = makeConnection('conn-late')
    lateAcquire.resolve(lateConn)
    expect(await enteredRelease.promise).toBe(lateConn)
    await jest.advanceTimersByTimeAsync(0)
    expect(drainState()).toBeUndefined()
    const releaseFailure = new Error('late release failed')
    releaseGate.reject(releaseFailure)
    await observedDrain
    const finalDrain = drainState()
    expect(finalDrain?.kind).toBe('rejected')
    expect(finalDrain && finalDrain.kind === 'rejected' ? finalDrain.reason : undefined).toBe(releaseFailure)
    expect(work).not.toHaveBeenCalled()
    expect(recordedReleases).toHaveLength(1)
    expect(recordedReleases[0].connection).toBe(lateConn)
    expect(base.acquire).toHaveBeenCalledTimes(1)
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('enforces the verification deadline without late handoff or new checkouts', async () => {
    jest.useFakeTimers()
    const enteredInspect = deferred<PhysicalConnection>()
    const lateInspect = deferred<PhysicalEvidence>()
    const { conn, base, resource, releases, unexpectedAccess } = makeResource({
      inspect: jest.fn((client: PhysicalConnection) => { enteredInspect.resolve(client); return lateInspect.promise }),
    })
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const work = jest.fn(async () => 'late')
    const pending = expect(pool.withClient(work)).rejects.toThrow()
    await enteredInspect.promise
    await jest.advanceTimersByTimeAsync(TIMEOUTS.verifyMs)
    await pending
    lateInspect.resolve(validEvidence())
    await jest.advanceTimersByTimeAsync(0)
    expect(work).not.toHaveBeenCalled()
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    await expect(pool.withClient(work)).rejects.toThrow()
    expect(base.acquire).toHaveBeenCalledTimes(1)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('enforces the drain deadline without destructive lifecycle access', async () => {
    jest.useFakeTimers()
    const enteredWork = deferred<PhysicalConnection>()
    const hold = deferred<string>()
    const { conn, resource, releases, unexpectedAccess } = makeResource()
    const pool = createVerifiedPool({ lease: LEASE, resource, timeouts: TIMEOUTS })
    const active = pool.withClient((borrowed) => { enteredWork.resolve(borrowed); return hold.promise })
    expect(await enteredWork.promise).toBe(conn)
    const draining = expect(pool.drain()).rejects.toThrow()
    await jest.advanceTimersByTimeAsync(TIMEOUTS.drainMs)
    await draining
    expect(releases).toEqual([])
    hold.resolve('late-finish')
    expect(await active).toBe('late-finish')
    expect(releases).toEqual([{ connection: conn, id: conn.id }])
    expect(unexpectedAccess).toEqual([])
  }, 2000)
})
