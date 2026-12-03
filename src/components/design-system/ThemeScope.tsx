'use client'

import { useEffect } from 'react'

interface ThemeScopeProps {
  dir?: 'ltr' | 'rtl'
  lang?: string
  colorScheme?: 'light' | 'dark'
}

// Popups portal to <body>, so the scope has to sit on <html>, not on a wrapper.
// `data-theme` belongs to the product scope (src/lib/navigation/product-theme.ts),
// so the preview only owns the direction, the language and the colour scheme.
export function ThemeScope({ dir = 'ltr', lang = 'en', colorScheme }: ThemeScopeProps) {
  useEffect(() => {
    const root = document.documentElement
    const previousDir = root.getAttribute('dir')
    const previousLang = root.getAttribute('lang')

    root.dir = dir
    root.lang = lang

    return () => {
      if (previousDir === null) root.removeAttribute('dir')
      else root.dir = previousDir
      if (previousLang === null) root.removeAttribute('lang')
      else root.lang = previousLang
    }
  }, [dir, lang])

  useEffect(() => {
    if (!colorScheme) return

    const root = document.documentElement
    const hadDark = root.classList.contains('dark')
    const hadLight = root.classList.contains('light')
    root.classList.toggle('dark', colorScheme === 'dark')
    root.classList.toggle('light', colorScheme === 'light')

    return () => {
      root.classList.toggle('dark', hadDark)
      root.classList.toggle('light', hadLight)
    }
  }, [colorScheme])

  return null
}
