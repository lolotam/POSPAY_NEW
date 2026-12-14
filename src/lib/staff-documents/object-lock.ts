import { getSharedPool } from '@/lib/db/pool'

/**
 * The lock of one object of the reserved namespace (station 4.13, P2-1).
 *
 * The upload of a document and the reconciliation of the namespace take the
 * SAME lock of the key of the object:
 *
 *   - the sweep never removes an object whose upload is running, because the
 *     lock of the key is busy and the object stays eligible for the next
 *     sweep;
 *   - the upload never stores an object the sweep is removing, because the
 *     upload waits for the lock of the key.
 *
 * The lock is an advisory lock of the key, taken on ONE connection of the
 * pool, and it is held until the work that runs under it is finished: the
 * reference check and the removal of the object happen under the same lock.
 */

/**
 * Runs the work under the lock of the key of an object.
 *
 * @param key - The key of the object
 * @param work - The work that runs under the lock
 * @param options - `wait: true` waits for the lock instead of giving it up
 * @returns Whether the lock was taken, and the answer of the work
 */
export async function withStaffDocumentObjectLock<T>(
  key: string,
  work: () => Promise<T>,
  options: { wait?: boolean } = {},
): Promise<{ locked: boolean; value?: T }> {
  const client = await getSharedPool().connect()

  try {
    if (options.wait) {
      // The blocking lock answers with no value: the work runs when the
      // lock is taken.
      await client.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [key])

      try {
        const value = await work()
        return { locked: true, value }
      } finally {
        await client
          .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
          .catch(() => undefined)
      }
    }

    const result = await client.query(
      'SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked',
      [key],
    )
    const locked = (result.rows[0] as { locked?: boolean } | undefined)?.locked === true

    if (!locked) return { locked: false }

    try {
      const value = await work()
      return { locked: true, value }
    } finally {
      await client
        .query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key])
        .catch(() => undefined)
    }
  } finally {
    client.release()
  }
}
