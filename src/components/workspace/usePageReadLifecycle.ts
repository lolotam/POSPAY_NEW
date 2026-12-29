'use client'

import { useEffect, useRef } from 'react'

/**
 * Tells a mounted dashboard surface when the page is left and when a persisted
 * page is restored from the back-forward cache.
 */
export function usePageReadLifecycle(onHide: () => void, onResume: () => void) {
  const onHideRef = useRef(onHide)
  const onResumeRef = useRef(onResume)

  useEffect(() => {
    onHideRef.current = onHide
    onResumeRef.current = onResume
  })

  useEffect(() => {
    const handlePageHide = () => onHideRef.current()
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) onResumeRef.current()
    }

    window.addEventListener('pagehide', handlePageHide)
    window.addEventListener('pageshow', handlePageShow)
    return () => {
      window.removeEventListener('pagehide', handlePageHide)
      window.removeEventListener('pageshow', handlePageShow)
    }
  }, [])
}
