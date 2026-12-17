import { createHash } from 'node:crypto'

export type OvertimeEvent = [string, number, string, string]
export function sourcePayload(revision: string, events: OvertimeEvent[]) {
  const changes = events.filter(e => e[2] === 'approved' || e[2] === 'cancelled')
  changes.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 :
    a[1] - b[1] || (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0))
  return JSON.stringify([revision, changes])
}

export function overtimeDigest(revision: string, events: OvertimeEvent[]) {
  return 'ot:v1:' + createHash('sha256').update(sourcePayload(revision, events)).digest('hex')
}

export function proposedTime(row: {
  state: string; occurrenceId: string | null; workedUs: string | null; scheduledUs: string | null
}) {
  if (row.state !== 'complete' || !row.occurrenceId || !row.workedUs || !row.scheduledUs) return null
  const extra = BigInt(row.workedUs) - BigInt(row.scheduledUs)
  const minutes = Number(extra / BigInt(60000000))
  return minutes > 0 ? minutes : null
}
