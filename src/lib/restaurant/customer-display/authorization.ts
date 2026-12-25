import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { and, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  activities, branches, restaurantCustomerDisplays as displays, restaurantCustomerDisplayPolicies as policies,
} from '@/lib/db/schema'
import type { KitchenOutput } from '@/lib/print/output-mode'
import type { TenantDb } from '@/lib/db/tenant-context'

const locator = z.strictObject({ tenantId: z.uuid(), branchId: z.uuid(), displayId: z.uuid() })
export type DisplayLocator = z.infer<typeof locator>

// The same key seals both token kinds; the additional-authenticated data names the
// purpose, so a pairing token can never be opened as a browser credential and vice
// versa (FR-073): the ciphertexts are mutually illegible across purposes.
const credentialPurpose = Buffer.from('restaurant-customer-display:v1')
const pairingPurpose = Buffer.from('restaurant-customer-display-pairing:v1')

function key() {
  const encoded = process.env.CUSTOMER_DISPLAY_KEY ?? ''
  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.length !== 32 || bytes.toString('base64') !== encoded) throw new Error('CUSTOMER_DISPLAY_UNAVAILABLE')
  return bytes
}

/** The display sealing key, failing closed with `CUSTOMER_DISPLAY_UNAVAILABLE` when unusable. */
export function requireDisplayKey(): Buffer {
  return key()
}

const digestOf = (token: string) => createHash('sha256').update(token).digest('hex')

function sealLocator(value: z.infer<typeof locator>, purpose: Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(purpose)
  const body = cipher.update(JSON.stringify(value), 'utf8')
  return Buffer.concat([iv, body, cipher.final(), cipher.getAuthTag()]).toString('base64url')
}

function openSealed(token: string, purpose: Buffer): (DisplayLocator & { digest: string }) | null {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{100,512}$/.test(token)) return null
  const bytes = Buffer.from(token, 'base64url')
  if (bytes.toString('base64url') !== token) return null
  const secret = key()
  try {
    const decipher = createDecipheriv('aes-256-gcm', secret, bytes.subarray(0, 12))
    decipher.setAAD(purpose)
    decipher.setAuthTag(bytes.subarray(-16))
    const body = Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()])
    return { ...locator.parse(JSON.parse(body.toString('utf8'))), digest: digestOf(token) }
  } catch {
    return null
  }
}

export function createDisplayCredential(input: DisplayLocator) {
  const token = sealLocator(locator.parse(input), credentialPurpose)
  return { token, digest: digestOf(token) }
}

export function openDisplayCredential(token: string) {
  return openSealed(token, credentialPurpose)
}

// Pairing persists only the verifier. The sealed locator never needs an unscoped lookup.
export function sealDisplayPairingLocator(input: DisplayLocator) {
  const token = sealLocator(locator.parse(input), pairingPurpose)
  return { token, digest: digestOf(token) }
}

export function openDisplayPairingLocator(token: string) {
  return openSealed(token, pairingPurpose)
}

/** The kitchen outputs that can drive a customer display; `cashier` cannot (FR-004). */
export const displayKitchenOutputs: readonly KitchenOutput[] = ['kds', 'cashier_kds', 'kitchen_pc']

export async function displayScope(db: Pick<TenantDb, 'select'>, proof: NonNullable<ReturnType<typeof openDisplayCredential>>) {
  const { tenantId, branchId, displayId, digest } = proof
  const [row] = await db.select({ orderTypes: policies.orderTypes, revision: policies.revision, deviceRevision: displays.deviceRevision })
    .from(displays)
    .innerJoin(policies, and(eq(policies.tenantId, tenantId), eq(policies.branchId, branchId), eq(policies.enabled, true),
      eq(policies.authorizationGeneration, displays.authorizationGeneration)))
    .innerJoin(branches, and(eq(branches.tenantId, tenantId), eq(branches.id, branchId), eq(branches.isActive, true),
      inArray(branches.kitchenOutput, displayKitchenOutputs)))
    .innerJoin(activities, and(eq(activities.tenantId, tenantId), eq(activities.id, branches.activityId),
      eq(activities.isActive, true), eq(activities.businessType, 'restaurant')))
    .where(and(eq(displays.tenantId, tenantId), eq(displays.branchId, branchId), eq(displays.id, displayId),
      eq(displays.credentialDigest, digest), isNull(displays.revokedAt), isNull(displays.pairingDigest),
      lte(displays.pairedAt, sql`statement_timestamp()`), gt(displays.expiresAt, sql`statement_timestamp()`)))
    .limit(1)
  return row ? { tenantId, branchId, displayId, ...row } : null
}
