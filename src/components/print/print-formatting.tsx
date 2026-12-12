'use client'

/**
 * The formatting of a printed document (station 2.7, part 2.7h).
 *
 * The preview captures the context of the document when it opens and hands it
 * to the templates through this provider. A template therefore reads the
 * language, the date pattern, the clock, the zone and the currency of the
 * captured context, not the live ones of the screen: the document that is open
 * keeps the settings it was opened with, and reopening captures a new context.
 *
 * A template that is rendered outside a preview (a test, a document of the
 * product that is not printed through the preview) reads the live context of
 * the screen through the shared layer, so it never fails and never reads a
 * setting of its own.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useFormatting } from '@/hooks/useFormatting'
import { createPrintFormatting, type PrintContext } from '@/lib/print/print-context'
import type { Formatting } from '@/i18n/formatting'

/** The formatters of the captured document, or null when there is no capture. */
const PrintFormattingContext = createContext<Formatting | null>(null)

/**
 * The provider of a printed document.
 *
 * The formatters of the context are built once and kept while the context
 * stays the same, so the rows of a document build no formatter of their own.
 */
export function PrintFormattingProvider({
  value,
  children,
}: {
  value: PrintContext
  children: ReactNode
}) {
  const formatting = useMemo(() => createPrintFormatting(value), [value])

  return (
    <PrintFormattingContext.Provider value={formatting}>
      {children}
    </PrintFormattingContext.Provider>
  )
}

/**
 * The formatters of the printed document.
 *
 * The captured formatters of the preview come first; a document that is not
 * printed through the preview reads the live context of the screen.
 */
export function usePrintFormatting(): Formatting {
  const captured = useContext(PrintFormattingContext)
  const live = useFormatting({ channel: 'print' })

  return captured ?? live
}
