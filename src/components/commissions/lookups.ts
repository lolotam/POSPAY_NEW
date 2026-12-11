/**
 * The staff and the services the commission screens offer (station 4.4).
 *
 * A version of a plan is written for the active staff of the company, and an
 * override names a service of the catalog: a product cannot carry a commission
 * rule, so only the services are offered.
 */

/** One staff member of the company. */
export interface StaffOption {
  id: string
  fullName: string
  /** The lookup answers the active staff of the company only. */
  isActive: boolean
}

/** One service of the catalog. */
export interface ServiceOption {
  id: string
  name: string
  kind: string
}

/**
 * The answer of a lookup: the rows it found, and the status when it failed.
 * A status of zero means the server could not be reached.
 */
export interface LookupResult<T> {
  ok: boolean
  status: number
  rows: T[]
}

function rowsOf(body: unknown): unknown[] {
  if (Array.isArray(body)) return body
  const data = (body as { data?: unknown } | null)?.data
  return Array.isArray(data) ? data : []
}

/**
 * The staff of the company, the active ones.
 *
 * The answer comes from the lookup of the commission plans, which asks for the
 * permission of the commissions (manageCommissions) and not for the permission
 * of the administration: a person who writes the commissions (sales_manager) is
 * not an administrator of the staff, so the staff directory refused them and
 * the picker stayed empty.
 *
 * @returns The staff, or the status of the refusal
 */
export async function loadStaff(): Promise<LookupResult<StaffOption>> {
  try {
    const res = await fetch('/api/commission-plans/staff-options')
    if (!res.ok) return { ok: false, status: res.status, rows: [] }
    const body = await res.json()
    const rows = rowsOf(body)
      .map((row) => {
        const user = row as Partial<StaffOption>
        return {
          id: String(user.id ?? ''),
          fullName: String(user.fullName ?? ''),
          isActive: user.isActive !== false,
        }
      })
      .filter((row) => row.id !== '')
    return { ok: true, status: res.status, rows }
  } catch {
    return { ok: false, status: 0, rows: [] }
  }
}

/**
 * The services of the catalog, the only things an override can name.
 *
 * @returns The services, or the status of the refusal
 */
export async function loadServices(): Promise<LookupResult<ServiceOption>> {
  try {
    const res = await fetch('/api/items?kind=service&all=true')
    if (!res.ok) return { ok: false, status: res.status, rows: [] }
    const body = await res.json()
    const rows = rowsOf(body)
      .map((row) => {
        const item = row as Partial<ServiceOption>
        return {
          id: String(item.id ?? ''),
          name: String(item.name ?? ''),
          kind: String(item.kind ?? ''),
        }
      })
      .filter((row) => row.id !== '')
    return { ok: true, status: res.status, rows }
  } catch {
    return { ok: false, status: 0, rows: [] }
  }
}
