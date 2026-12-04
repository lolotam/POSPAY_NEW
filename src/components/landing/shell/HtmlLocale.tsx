'use client'

import { useEffect } from 'react'

interface HtmlLocaleProps {
  lang: string
  dir: 'ltr' | 'rtl'
}

/**
 * Mirrors the language and the direction of the landing page onto `<html>`.
 *
 * The ui-sdk dialogs and menus open in the top layer of the document, so they
 * read the direction from `<html>` and not from the page wrapper. The values
 * that were there before are put back when the landing page is left.
 */
export function HtmlLocale({ lang, dir }: HtmlLocaleProps) {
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

  return null
}

export default HtmlLocale
