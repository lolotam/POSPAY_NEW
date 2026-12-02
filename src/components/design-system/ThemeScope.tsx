'use client'

import { useEffect } from 'react'

interface ThemeScopeProps {
  dir?: 'ltr' | 'rtl'
  lang?: string
  fontClassName?: string
  colorScheme?: 'light' | 'dark'
}

// Popups portal to <body>, so the scope has to sit on <html>, not on a wrapper.
export function ThemeScope({ dir = 'ltr', lang = 'en', fontClassName, colorScheme }: ThemeScopeProps) {
  useEffect(() => {
    const root = document.documentElement
    const previousTheme = root.getAttribute('data-theme')
    const previousDir = root.getAttribute('dir')
    const previousLang = root.getAttribute('lang')
    const hadFont = fontClassName ? root.classList.contains(fontClassName) : false

    root.dataset.theme = 'pospay'
    root.dir = dir
    root.lang = lang
    if (fontClassName && !hadFont) root.classList.add(fontClassName)

    return () => {
      if (fontClassName && !hadFont) root.classList.remove(fontClassName)
      if (previousTheme === null) delete root.dataset.theme
      else root.dataset.theme = previousTheme
      if (previousDir === null) root.removeAttribute('dir')
      else root.dir = previousDir
      if (previousLang === null) root.removeAttribute('lang')
      else root.lang = previousLang
    }
  }, [dir, lang, fontClassName])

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
