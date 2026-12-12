/**
 * The switch of the private attachments (station 1.9c.iv, R-A8, section 2.6).
 *
 * The rollout of the private attachments is two-phase and reversible:
 *
 * 1. the code ships with the switch OFF: the route
 *    `GET /api/attachments/[fileId]` exists and answers, but the list routes
 *    still hand out the legacy `filePath` / `photoUrl` and the client still
 *    renders them. No behaviour changes;
 * 2. the copy script moves the objects to the `private/` prefix and rewrites
 *    `files.file_url` (section 2.6);
 * 3. the switch is turned on, per tenant or for the whole company: the list
 *    routes answer `contentUrl`, the clients read it and the route streams
 *    the bytes;
 * 4. after the grace period the public originals are purged by the owner.
 *
 * Turning the switch off again is the rollback: the lists answer `filePath`
 * again and both copies of the object are still in the bucket.
 *
 * The switch is read here and not in the list routes, so every route of the
 * application answers the same question: are the attachments of this tenant
 * private yet?
 *
 * The private mode is OFF by default. A deploy that never sets the variable
 * keeps the behaviour of today, which is the whole point of a two-phase
 * rollout: the code may not make an attachment private before the objects
 * were copied and verified (section 2.6, step 2).
 */

/**
 * True when the attachments of a tenant are served privately.
 *
 * `ATTACHMENTS_PRIVATE=true` turns the private mode on for the whole
 * company. `ATTACHMENTS_PRIVATE_TENANTS` lists the slugs of the tenants the
 * private mode is on for, so the rollout may run per tenant (section 2.6,
 * step 3) without a new column and without a new deploy.
 *
 * Anything else — an unset variable, `false`, another value — is off.
 *
 * @param tenantSlug - The slug of the tenant of the request
 */
export function attachmentsPrivateEnabled(tenantSlug?: string | null): boolean {
  if (process.env.ATTACHMENTS_PRIVATE === 'true') return true

  const rollout = (process.env.ATTACHMENTS_PRIVATE_TENANTS ?? '')
    .split(',')
    .map((slug) => slug.trim())
    .filter(Boolean)

  return !!tenantSlug && rollout.includes(tenantSlug)
}
