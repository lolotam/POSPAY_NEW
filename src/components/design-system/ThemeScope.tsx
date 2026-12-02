'use client'

import { useEffect } from 'react'

interface ThemeScopeProps {
  dir?: 'ltr' | 'rtl'
  lang?: string
  fontClassName?: string
}

// Popups portal to <body>, so the scope has to sit on <html>, not on a wrapper.
export function ThemeScope({ dir = 'ltr', lang = 'en', fontClassName }: ThemeScopeProps) {
  useEffect(() => {
    const root = document.documentElement
    const previous = { theme: root.dataset.theme, dir: root.dir, lang: root.lang }

    root.dataset.theme = 'pospay'
    root.dir = dir
    root.lang = lang
    if (fontClassName) root.classList.add(fontClassName)

    return () => {
      if (fontClassName) root.classList.remove(fontClassName)
      if (previous.theme === undefined) delete root.dataset.theme
      else root.dataset.theme = previous.theme
      root.dir = previous.dir
      root.lang = previous.lang
    }
  }, [dir, lang, fontClassName])

  return null
}
