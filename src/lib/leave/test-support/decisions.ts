import { randomUUID } from 'node:crypto'
import { POST } from '@/app/api/leave/requests/[id]/decision/route'
import { request, path } from './routes'
export function decide(id: string, action = 'approve', key: string = randomUUID(), reason = action === 'approve' ? undefined : ' decision ', expectedVersion = action === 'cancel' ? 2 : 1) {
  return POST(request({ action, reason, expectedVersion }, key), path(id))
}
