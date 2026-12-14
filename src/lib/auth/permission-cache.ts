import { db } from '@/lib/db'
import { rolePermissionOverrides, customRoles } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { registerPermissionOverrides } from './roles'

const CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes
// SEC-PERM-2 (PM ruling B): an entry older than this no longer answers when a
// reload fails; the permissions of the company then fail closed.
export const STALE_MAX_MS = 30 * 60 * 1000 // 30 minutes

interface CacheEntry {
  loadedAt: number
  // key: "role:permission" → boolean
  builtinOverrides: Map<string, boolean>
  // key: "customRoleId:permission" → boolean
  customRolePerms: Map<string, boolean>
  // customRoleId → { baseRole, name }
  customRoleMap: Map<string, { baseRole: string; name: string }>
}

const cache = new Map<string, CacheEntry>()

/**
 * SEC-PERM-2: the companies this process has tried to load, keyed per company.
 * A company that was never attempted keeps the system defaults (unit tests
 * that mock the session, nothing else). A company that was attempted and has
 * no entry now is UNKNOWN and fails closed: its load failed, its entry crossed
 * the stale cap, or a change of its roles cleared it during a request.
 */
const attempted = new Set<string>()
const warned = new Set<string>()

/**
 * The generation of the cache of each company: an invalidation bumps it, and a
 * load publishes its rows only if the generation did not move while it read
 * them. A load that started before a change of the roles would otherwise
 * write the old rows back over the change (SEC-PERM-2, round 2).
 */
const generation = new Map<string, number>()

/**
 * The entry of a company when it may still answer: an entry older than the
 * stale cap answers nothing, whenever it is read (round 2).
 */
function usableEntry(tenantId: string): CacheEntry | undefined {
  const entry = cache.get(tenantId)
  if (!entry) return undefined
  return Date.now() - entry.loadedAt <= STALE_MAX_MS ? entry : undefined
}

function warnOnce(tenantId: string, why: string): void {
  if (warned.has(tenantId)) return
  warned.add(tenantId)
  console.warn(`[permissions] company ${tenantId}: ${why}; its permissions are refused until the next good load`)
}

/** True when the overrides of the company were attempted and are not known now. */
export function arePermissionOverridesUnknown(tenantId: string): boolean {
  return attempted.has(tenantId) && !usableEntry(tenantId)
}

/**
 * Load all permission overrides and custom roles for a tenant into memory.
 * Called lazily from authWithCompany(). Safe to call repeatedly (TTL-gated).
 *
 * Answers whether the overrides of the company are known: a fresh load, or the
 * entry of an earlier load when this one fails (bounded staleness, SEC-PERM-2).
 * It answers false only when the load failed and no entry exists: the caller
 * then refuses permissions instead of guessing from the system defaults. A
 * failure is never cached, so the next request loads again.
 */
export async function warmPermissionCache(tenantId: string): Promise<boolean> {
  attempted.add(tenantId)
  const existing = cache.get(tenantId)
  if (existing && Date.now() - existing.loadedAt < CACHE_TTL_MS) return true
  const startedAt = generation.get(tenantId) ?? 0

  try {
    const [overrides, roles] = await Promise.all([
      db.select().from(rolePermissionOverrides).where(eq(rolePermissionOverrides.tenantId, tenantId)),
      db.select().from(customRoles).where(eq(customRoles.tenantId, tenantId)),
    ])

    const entry: CacheEntry = {
      loadedAt: Date.now(),
      builtinOverrides: new Map(),
      customRolePerms: new Map(),
      customRoleMap: new Map(),
    }

    for (const o of overrides) {
      if (o.role) {
        entry.builtinOverrides.set(`${o.role}:${o.permissionKey}`, o.isGranted)
      } else if (o.customRoleId) {
        entry.customRolePerms.set(`${o.customRoleId}:${o.permissionKey}`, o.isGranted)
      }
    }

    for (const r of roles) {
      entry.customRoleMap.set(r.id, { baseRole: r.baseRole, name: r.name })
    }

    // A change of the roles landed while the rows were read: they are not
    // published, and the company stays unknown until the next load.
    if ((generation.get(tenantId) ?? 0) !== startedAt) return false
    cache.set(tenantId, entry)
    warned.delete(tenantId)
    return true
  } catch {
    // On DB error a stale entry still answers, up to the stale cap; with no
    // entry at all the overrides of the company are unknown.
    const stale = cache.get(tenantId)
    if (stale && Date.now() - stale.loadedAt <= STALE_MAX_MS) return true
    if (stale) {
      cache.delete(tenantId)
      warnOnce(tenantId, 'the permission overrides are older than the 30-minute cap and cannot be reloaded')
    } else {
      warnOnce(tenantId, 'the permission overrides could not be loaded')
    }
    return false
  }
}

/**
 * The permission step of every company request (called by authWithCompany):
 * wires the cache into roles.ts and loads the overrides of the company. A
 * failure is never cached: the next request loads again.
 */
export async function loadPermissionsForRequest(tenantId: string): Promise<boolean> {
  registerPermissionOverrides({
    getPermissionOverride,
    getCustomRolePermission,
    getCustomRoleBaseRole,
    arePermissionOverridesUnknown,
  })
  return warmPermissionCache(tenantId)
}

/** Test hook: forgets every company, as a fresh process. */
export function resetPermissionCacheForTests(): void {
  cache.clear()
  attempted.clear()
  warned.clear()
  generation.clear()
}

/**
 * Check if a built-in role has a tenant-specific override for a permission.
 * Returns undefined if no override exists (caller should use system default).
 */
export function getPermissionOverride(tenantId: string, role: string, permission: string): boolean | undefined {
  const entry = usableEntry(tenantId)
  if (!entry) return undefined
  return entry.builtinOverrides.get(`${role}:${permission}`)
}

/**
 * Check if a custom role has a specific permission.
 * Returns undefined if no explicit permission set (caller should check base role).
 */
export function getCustomRolePermission(tenantId: string, customRoleId: string, permission: string): boolean | undefined {
  const entry = usableEntry(tenantId)
  if (!entry) return undefined
  return entry.customRolePerms.get(`${customRoleId}:${permission}`)
}

/**
 * Get the base role for a custom role (for fallback to system defaults).
 */
export function getCustomRoleBaseRole(tenantId: string, customRoleId: string): string | undefined {
  const entry = usableEntry(tenantId)
  if (!entry) return undefined
  return entry.customRoleMap.get(customRoleId)?.baseRole
}

/**
 * Get the display name for a custom role.
 */
export function getCustomRoleName(tenantId: string, customRoleId: string): string | undefined {
  const entry = usableEntry(tenantId)
  if (!entry) return undefined
  return entry.customRoleMap.get(customRoleId)?.name
}

/**
 * Get all custom roles for a tenant (from cache).
 */
export function getCachedCustomRoles(tenantId: string): Array<{ id: string; baseRole: string; name: string }> {
  const entry = usableEntry(tenantId)
  if (!entry) return []
  return Array.from(entry.customRoleMap.entries()).map(([id, data]) => ({ id, ...data }))
}

/**
 * Invalidate cache for a tenant. Called after permission mutations. The
 * company stays attempted, so a request still running answers closed until
 * the next request reloads it (SEC-PERM-2).
 */
export function invalidatePermissionCache(tenantId: string): void {
  generation.set(tenantId, (generation.get(tenantId) ?? 0) + 1)
  cache.delete(tenantId)
}
