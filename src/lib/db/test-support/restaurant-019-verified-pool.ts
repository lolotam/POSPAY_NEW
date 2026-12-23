/**
 * Test-only physical connection boundary for the restaurant T070 race suite.
 * Pure TypeScript with dependency-injected acquire/inspect/release hooks.
 * This module never opens connections, reads the environment, uses the network
 * or filesystem, or performs database lifecycle operations.
 */

export interface LeaseManifest {
  clusterId: string
  processId: number
  processStartedAt: string
  serverVersion: string
  localPort: number
  localPortOwnerPid: number
  databaseName: string
  databaseOid: number
  ownerRole: string
  effectiveRole: string
  runId: string
  leaseId: string
}

export type PhysicalEvidence = Partial<LeaseManifest>

export interface PhysicalConnection {
  readonly id: string
  readonly connected: boolean
  onLost(listener: () => void): () => void
}

export interface ResourceLifecycle {
  acquire(): Promise<PhysicalConnection>
  inspect(client: PhysicalConnection): Promise<PhysicalEvidence>
  release(client: PhysicalConnection): Promise<void>
}

export interface VerifiedPoolTimeouts {
  acquireMs: number
  verifyMs: number
  drainMs: number
}

export interface VerifiedPoolOptions {
  lease: LeaseManifest
  resource: ResourceLifecycle
  timeouts: VerifiedPoolTimeouts
}

export interface VerifiedPool {
  withClient<T>(work: (client: PhysicalConnection) => Promise<T> | T): Promise<T>
  drain(): Promise<void>
}

type Timer = ReturnType<typeof setTimeout>
type LeaseSnapshot = ReadonlyArray<readonly [keyof LeaseManifest, string | number]>

const LEASE_KEYS: ReadonlyArray<keyof LeaseManifest> = [
  'clusterId',
  'processId',
  'processStartedAt',
  'serverVersion',
  'localPort',
  'localPortOwnerPid',
  'databaseName',
  'databaseOid',
  'ownerRole',
  'effectiveRole',
  'runId',
  'leaseId',
]

const MAX_TIMER_MS = 2147483647

function snapshotLease(lease: LeaseManifest): LeaseSnapshot {
  if (lease === null || typeof lease !== 'object') {
    throw new TypeError('Verified pool requires a lease manifest')
  }
  const pairs: Array<readonly [keyof LeaseManifest, string | number]> = []
  for (const key of LEASE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(lease, key)) {
      throw new TypeError(`Verified pool lease is missing ${key}`)
    }
    const value: unknown = lease[key]
    const valid = typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
    if (!valid) {
      throw new TypeError(`Verified pool lease has an invalid ${key}`)
    }
    pairs.push([key, value as string | number])
  }
  return pairs
}

function validTimeout(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_TIMER_MS
}

function snapshotTimeouts(timeouts: VerifiedPoolTimeouts): VerifiedPoolTimeouts {
  if (timeouts === null || typeof timeouts !== 'object') {
    throw new TypeError('Verified pool requires timeout limits')
  }
  const { acquireMs, verifyMs, drainMs } = timeouts
  if (!validTimeout(acquireMs) || !validTimeout(verifyMs) || !validTimeout(drainMs)) {
    throw new TypeError('Verified pool has an invalid timeout limit')
  }
  return { acquireMs, verifyMs, drainMs }
}

function matchesLease(snapshot: LeaseSnapshot, evidence: PhysicalEvidence): boolean {
  if (evidence === null || typeof evidence !== 'object') return false
  const record: Partial<Record<keyof LeaseManifest, unknown>> = evidence
  for (const [key, expected] of snapshot) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) return false
    const actual = record[key]
    if (typeof actual !== typeof expected || actual !== expected) return false
  }
  return true
}

export function createVerifiedPool(options: VerifiedPoolOptions): VerifiedPool {
  if (options === null || typeof options !== 'object') {
    throw new TypeError('Verified pool requires options')
  }
  const lease = snapshotLease(options.lease)
  const timeouts = snapshotTimeouts(options.timeouts)
  const resource = options.resource
  if (resource === null || typeof resource !== 'object') {
    throw new TypeError('Verified pool requires a resource lifecycle')
  }

  let closed = false
  let outstanding = 0
  let cleanupFailure: { value: unknown } | undefined
  let idleWaiters: Array<() => void> = []
  let drainPromise: Promise<void> | undefined

  const notifyIdle = () => {
    if (idleWaiters.length === 0) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const wake of waiters) wake()
  }

  const recordCleanupFailure = (value: unknown) => {
    if (cleanupFailure === undefined) cleanupFailure = { value }
    closed = true
    notifyIdle()
  }

  function withClient<T>(work: (client: PhysicalConnection) => Promise<T> | T): Promise<T> {
    if (closed) {
      return Promise.reject(new Error('Verified pool is closed; refusing handoff'))
    }
    outstanding += 1

    let finished = false
    let releaseStarted = false
    let releasePromise: Promise<void> | undefined
    let unsubscribe: (() => void) | undefined
    let verifyTimer: Timer | undefined
    let lost = false

    const finish = () => {
      if (finished) return
      finished = true
      if (verifyTimer !== undefined) {
        clearTimeout(verifyTimer)
        verifyTimer = undefined
      }
      const off = unsubscribe
      unsubscribe = undefined
      if (off) {
        try {
          off()
        } catch {
          // Listener cleanup must not replace the checkout outcome.
        }
      }
      outstanding -= 1
      notifyIdle()
    }

    const releaseOnce = (client: PhysicalConnection): Promise<void> => {
      if (releaseStarted) return releasePromise ?? Promise.resolve()
      releaseStarted = true
      let pending: Promise<void>
      try {
        pending = Promise.resolve(resource.release(client))
      } catch (error) {
        pending = Promise.reject(error)
      }
      releasePromise = pending
      return pending
    }

    return new Promise<T>((resolve, reject) => {
      let callerSettled = false

      const resolveOnce = (value: T) => {
        if (callerSettled) return
        callerSettled = true
        resolve(value)
      }

      const rejectOnce = (reason: unknown) => {
        if (callerSettled) return
        callerSettled = true
        reject(reason)
      }

      const failAfterRelease = (primary: unknown, client: PhysicalConnection) => {
        const pending = releaseOnce(client)
        pending.then(
          () => {
            rejectOnce(primary)
            finish()
          },
          (releaseError: unknown) => {
            recordCleanupFailure(releaseError)
            rejectOnce(primary)
            finish()
          },
        )
      }

      const runWork = (client: PhysicalConnection) => {
        let workAttempt: Promise<T>
        try {
          workAttempt = Promise.resolve(work(client))
        } catch (error) {
          workAttempt = Promise.reject(error)
        }

        workAttempt.then(
          (value) => {
            const lostDuringWork = lost || client.connected !== true
            if (lostDuringWork) closed = true
            const pending = releaseOnce(client)
            pending.then(
              () => {
                if (lostDuringWork) {
                  rejectOnce(new Error('Physical connection lost during handoff'))
                } else {
                  resolveOnce(value)
                }
                finish()
              },
              (releaseError: unknown) => {
                recordCleanupFailure(releaseError)
                rejectOnce(lostDuringWork
                  ? new Error('Physical connection lost during handoff')
                  : releaseError)
                finish()
              },
            )
          },
          (workError: unknown) => {
            if (lost || client.connected !== true) closed = true
            const pending = releaseOnce(client)
            pending.then(
              () => {
                rejectOnce(workError)
                finish()
              },
              (releaseError: unknown) => {
                recordCleanupFailure(releaseError)
                rejectOnce(workError)
                finish()
              },
            )
          },
        )
      }

      const beginCheckout = (client: PhysicalConnection) => {
        try {
          const off = client.onLost(() => {
            lost = true
            closed = true
          })
          if (typeof off === 'function') unsubscribe = off
        } catch (error) {
          closed = true
          failAfterRelease(error, client)
          return
        }

        let inspectAttempt: Promise<PhysicalEvidence>
        try {
          inspectAttempt = Promise.resolve(resource.inspect(client))
        } catch (error) {
          inspectAttempt = Promise.reject(error)
        }

        let verifyDone = false
        const clearVerifyTimer = () => {
          if (verifyTimer !== undefined) {
            clearTimeout(verifyTimer)
            verifyTimer = undefined
          }
        }

        verifyTimer = setTimeout(() => {
          if (verifyDone) return
          verifyDone = true
          closed = true
          rejectOnce(new Error('Verified pool verification timed out'))
          const pending = releaseOnce(client)
          pending.then(
            () => {
              finish()
            },
            (releaseError: unknown) => {
              recordCleanupFailure(releaseError)
              finish()
            },
          )
        }, timeouts.verifyMs)

        inspectAttempt.then(
          (evidence) => {
            if (verifyDone) return
            verifyDone = true
            clearVerifyTimer()
            let matches = false
            try {
              matches = matchesLease(lease, evidence)
            } catch {
              matches = false
            }
            if (!matches) {
              closed = true
              failAfterRelease(new Error('Physical connection evidence does not match expected lease'), client)
              return
            }
            if (lost || client.connected !== true) {
              closed = true
              failAfterRelease(new Error('Physical connection lost before handoff'), client)
              return
            }
            runWork(client)
          },
          (error: unknown) => {
            if (verifyDone) return
            verifyDone = true
            clearVerifyTimer()
            closed = true
            failAfterRelease(error, client)
          },
        )
      }

      let acquireAttempt: Promise<PhysicalConnection>
      try {
        acquireAttempt = Promise.resolve(resource.acquire())
      } catch (error) {
        acquireAttempt = Promise.reject(error)
      }

      let acquireDone = false
      let acquireTimedOut = false
      let acquireTimer: Timer | undefined
      const clearAcquireTimer = () => {
        if (acquireTimer !== undefined) {
          clearTimeout(acquireTimer)
          acquireTimer = undefined
        }
      }

      acquireTimer = setTimeout(() => {
        if (acquireDone) return
        acquireTimedOut = true
        closed = true
        rejectOnce(new Error('Verified pool acquire timed out'))
        // Keep the checkout outstanding until a late acquisition settles and is released once.
      }, timeouts.acquireMs)

      acquireAttempt.then(
        (client) => {
          if (acquireDone) return
          acquireDone = true
          clearAcquireTimer()
          if (acquireTimedOut) {
            const pending = releaseOnce(client)
            pending.then(
              () => {
                finish()
              },
              (releaseError: unknown) => {
                recordCleanupFailure(releaseError)
                finish()
              },
            )
            return
          }
          beginCheckout(client)
        },
        (error: unknown) => {
          if (acquireDone) return
          acquireDone = true
          clearAcquireTimer()
          if (acquireTimedOut) {
            recordCleanupFailure(error)
            finish()
            return
          }
          closed = true
          rejectOnce(error)
          finish()
        },
      )
    })
  }

  function drain(): Promise<void> {
    if (drainPromise) return drainPromise
    closed = true

    drainPromise = new Promise<void>((resolve, reject) => {
      let settled = false
      let timer: Timer | undefined

      const settleDrain = (failure?: { value: unknown }) => {
        if (settled) return
        settled = true
        if (timer !== undefined) {
          clearTimeout(timer)
          timer = undefined
        }
        if (failure !== undefined) reject(failure.value)
        else resolve()
      }

      timer = setTimeout(() => {
        if (settled) return
        closed = true
        settleDrain({ value: new Error('Verified pool drain timed out') })
      }, timeouts.drainMs)

      const waitForIdle = async (): Promise<void> => {
        for (;;) {
          if (cleanupFailure !== undefined) {
            settleDrain(cleanupFailure)
            return
          }
          if (outstanding === 0) {
            settleDrain()
            return
          }
          await new Promise<void>((wake) => {
            idleWaiters.push(wake)
          })
        }
      }

      waitForIdle().catch((error: unknown) => {
        settleDrain({ value: error })
      })
    })

    return drainPromise
  }

  return { withClient, drain }
}
