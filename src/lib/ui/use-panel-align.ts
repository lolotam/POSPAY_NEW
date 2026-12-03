'use client'

import { useSyncExternalStore } from 'react'

export type PanelAlign = 'start' | 'end'
export type LegacyPhysicalSide = 'left' | 'right'

function isDocumentRtl(): boolean {
  if (typeof document === 'undefined') return false
  const dir = document.documentElement.dir || document.documentElement.getAttribute('dir')
  if (dir) return dir.toLowerCase() === 'rtl'
  return window.getComputedStyle(document.documentElement).direction === 'rtl'
}

function subscribeDocumentDir(callback: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {}
  }
  const observer = new MutationObserver(callback)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['dir', 'style', 'class'],
  })
  return () => observer.disconnect()
}

function getServerSnapshot(): boolean {
  return false
}

/**
 * Resolve ui-sdk `align` for a vertical popup (`side` is `"top"` or `"bottom"`).
 *
 * `shell` keeps logical alignment (`start` / `end` follow text direction).
 * `legacy` preserves its pre-migration physical alignment even when the
 * document direction is RTL.
 */
export function usePanelAlign(
  variant: 'legacy' | 'shell',
  legacyPhysicalSide: LegacyPhysicalSide,
  shellAlign: PanelAlign,
): PanelAlign {
  const isRtl = useSyncExternalStore(
    subscribeDocumentDir,
    isDocumentRtl,
    getServerSnapshot,
  )

  if (variant === 'shell') return shellAlign
  if (legacyPhysicalSide === 'right') return isRtl ? 'start' : 'end'
  return isRtl ? 'end' : 'start'
}
