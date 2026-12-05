export const CONSENT_STORAGE_KEY = 'pospay_analytics_consent'

export type AnalyticsConsentValue = 'granted' | 'denied'

export function readConsent(): AnalyticsConsentValue | null {
  if (typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(CONSENT_STORAGE_KEY)
    if (value === 'granted' || value === 'denied') return value
    return null
  } catch {
    // Blocked site storage throws on access; treat as undecided so the banner can still show.
    return null
  }
}

export function writeConsent(value: AnalyticsConsentValue): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, value)
  } catch {
    // Ignore storage quota or access errors so dismissing the banner never traps the visitor.
  }
}
