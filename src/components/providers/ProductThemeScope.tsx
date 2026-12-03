'use client'

import { useEffect, useLayoutEffect } from 'react'
import { usePathname } from 'next/navigation'
import {
  POSPAY_PHASE2_ENABLED,
  RESERVED_SUBDOMAINS,
  isPospayThemeRoute,
  resolveBaseDomain,
} from '@/lib/navigation/product-theme'

// `useLayoutEffect` warns when it runs while the tree is rendered on the server.
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * Keeps `data-theme` on `<html>` in step with the current route.
 *
 * The root layout applies the scope before the first paint; this component
 * reconciles it on every navigation, including Back and Forward, so the
 * attribute never outlives the route it belongs to.
 */
export function ProductThemeScope() {
  const pathname = usePathname()

  useIsomorphicLayoutEffect(() => {
    const root = document.documentElement

    const scoped = isPospayThemeRoute({
      host: window.location.hostname,
      pathname: pathname ?? '/',
      enabled: POSPAY_PHASE2_ENABLED,
      baseDomain: resolveBaseDomain(),
      reservedSubdomains: RESERVED_SUBDOMAINS,
    })

    if (scoped) {
      root.dataset.theme = 'pospay'
    } else {
      delete root.dataset.theme
    }
  }, [pathname])

  return null
}
