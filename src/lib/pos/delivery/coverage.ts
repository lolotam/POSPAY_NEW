/**
 * Delivery coverage identity helpers (spec FR-001, FR-003, FR-004; plan §5.2).
 *
 * Area identity is derived on the server from the original labels: Unicode
 * normalisation, trimming, repeated whitespace collapse and case folding. The
 * original labels are preserved and no aggressive Arabic spelling folding is
 * applied, so distinct owner-defined names stay distinct.
 */

/** Canonical identity of one area label. */
export function normalizeDeliveryAreaName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface DeliveryAreaIdentityInput {
  nameAr: string
  nameEn: string
  isActive?: boolean
}

export interface NormalizedDeliveryAreaIdentity {
  normalizedNameAr: string
  normalizedNameEn: string
}

/** Server-derived canonical identities of one area. */
export function normalizedDeliveryAreaIdentity(
  area: Pick<DeliveryAreaIdentityInput, 'nameAr' | 'nameEn'>,
): NormalizedDeliveryAreaIdentity {
  return {
    normalizedNameAr: normalizeDeliveryAreaName(area.nameAr),
    normalizedNameEn: normalizeDeliveryAreaName(area.nameEn),
  }
}

/**
 * The active area identities that collide with another active area of the same
 * branch. Arabic and English labels share one namespace per branch so that
 * "Salmiya" cannot cover two different active destinations.
 */
export function duplicateActiveDeliveryAreaNames(
  areas: ReadonlyArray<DeliveryAreaIdentityInput>,
): string[] {
  const seen = new Map<string, number>()
  const duplicates: string[] = []
  areas.forEach((area, index) => {
    if (area.isActive === false) return
    const keys = [
      normalizeDeliveryAreaName(area.nameAr),
      normalizeDeliveryAreaName(area.nameEn),
    ]
    for (const key of keys) {
      if (!key) continue
      const previous = seen.get(key)
      if (previous !== undefined && previous !== index) {
        if (!duplicates.includes(key)) duplicates.push(key)
      } else {
        seen.set(key, index)
      }
    }
  })
  return duplicates
}
