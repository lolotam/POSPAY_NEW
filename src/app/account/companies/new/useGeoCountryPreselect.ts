'use client'

import { useEffect } from 'react'
import { getCountryDefaults, resolveGccCountry } from '@/lib/utils/countries'

/** The fields of the company form the location answer can fill in. */
export interface GeoCountryForm {
  country: string
  dateFormat: string
  timeFormat: string
}

/** What the visitor already chose by hand. */
export interface GeoCountryTouched {
  country: boolean
  dateFormat: boolean
  timeFormat: boolean
}

/**
 * The country and the formats the location answer brings.
 *
 * The answer arrives late, so it must never overwrite a choice the visitor
 * made in the meantime: it applies only when the country and the formats are
 * both untouched, and it does nothing when the detected country is the one the
 * form already shows.
 */
export function resolveGeoCountryPreselect<T extends GeoCountryForm>(
  current: T,
  detected: string | null | undefined,
  touched: GeoCountryTouched,
): T {
  if (!detected) return current
  if (touched.country || touched.dateFormat || touched.timeFormat) return current

  const country = resolveGccCountry(detected)
  if (country === current.country) return current

  const defaults = getCountryDefaults(country)

  return {
    ...current,
    country,
    dateFormat: defaults.dateFormat,
    timeFormat: defaults.timeFormat,
  }
}

/**
 * Preselects the country of a new company from the visitor's location.
 *
 * The form keeps the touched flags, so a late answer can tell whether the
 * visitor has already picked a country, a date format or a time format.
 */
export function useGeoCountryPreselect<T extends GeoCountryForm>(
  setFormData: (updater: (previous: T) => T) => void,
  touched: React.MutableRefObject<GeoCountryTouched>,
): void {
  useEffect(() => {
    let cancelled = false

    fetch('/api/geoip')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return

        setFormData((previous) =>
          resolveGeoCountryPreselect(previous, data?.country, touched.current),
        )
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [setFormData, touched])
}
