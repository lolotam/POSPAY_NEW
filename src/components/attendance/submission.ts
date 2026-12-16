import type { Reading } from '@/lib/validation/schemas/attendance'

export type Submission = { body: string; key: string }

export function submission(body: object): Submission {
  return { key: crypto.randomUUID(), body: JSON.stringify(body) }
}

export async function postAttendance(url: string, request: Submission, signal: AbortSignal, reading?: Reading) {
  const response = await fetch(url, {
    method: 'POST', cache: 'no-store', signal,
    body: reading ? JSON.stringify({ ...JSON.parse(request.body), reading }) : request.body,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': request.key },
  })
  const data = await response.json()
  if (response.status >= 500 || !data) throw new Error('Unconfirmed attendance')
  return { response, data, replay: response.headers?.get('Idempotent-Replay') === 'true' }
}
