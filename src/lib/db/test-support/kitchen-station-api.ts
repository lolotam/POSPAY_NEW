import { f, pg } from './kitchen-settlement'
import { authWithCompany } from '@/lib/auth'
import { loadPermissionsForRequest } from '@/lib/auth/permission-cache'
import { GET, PUT } from '@/app/api/branches/[id]/kitchen-stations/route'

export { f, pg }
const url = (id: string) => 'http://localhost/api/branches/' + id + '/kitchen-stations'
const context = (id: string) => ({ params: Promise.resolve({ id }) })

export async function actor(id: string, role: 'manager' | 'cashier' | 'chef' | 'waiter', customRoleId?: string) {
  const session = await authWithCompany()
  if (!session) throw Error('Missing test session')
  const user = { ...session.user, id, role, isOwner: false, ...(customRoleId ? { customRoleId } : {}) }
  jest.mocked(authWithCompany).mockResolvedValue({ ...session, user })
  expect(await loadPermissionsForRequest(f.a.tenantId)).toBe(true)
}

export function read(id: string) {
  return GET(new Request(url(id)), context(id))
}

export function save(id: string, body: object, key: string = crypto.randomUUID()) {
  return PUT(new Request(url(id), {
    method: 'PUT', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
  }), context(id))
}

export async function refused(result: Promise<Response>, status: number, code: string) {
  const response = await result
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({ code })
}

export async function saved(result: Promise<Response>) {
  const response = await result
  expect(response.status).toBe(200)
  return response.json()
}
