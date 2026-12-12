'use client'

/**
 * The clock of a screen (station 2.7).
 *
 * Every relative time of one rendering is measured from the same instant, so
 * a list never shows two different "three minutes ago". The provider hands
 * that instant to the screen: the server reads it once per request and the
 * client hydrates with the same value.
 */

import { createContext, useContext, type ReactNode } from 'react'

const FormattingClockContext = createContext<Date | null>(null)

/** The clock of the screen and its children. */
export function FormattingClockProvider({
  referenceTime,
  children,
}: {
  referenceTime: Date
  children?: ReactNode
}) {
  return (
    <FormattingClockContext.Provider value={referenceTime}>{children}</FormattingClockContext.Provider>
  )
}

/** The clock of the screen, or null when the surface has none. */
export function useFormattingClock(): Date | null {
  return useContext(FormattingClockContext)
}
