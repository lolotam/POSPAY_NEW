'use client'

/**
 * The clock of a screen (station 2.7).
 *
 * Every relative time of one rendering is measured from the same instant, so
 * a list never shows two different "three minutes ago". The provider hands
 * that instant to the screen: the server reads it once per request and the
 * client hydrates with the same value.
 *
 * A client navigation renders a new page under the layout that is already
 * mounted, so the provider is not rendered again by the server and would keep
 * the instant of the first page for every page that follows. A new pathname is
 * a new rendering, and it is measured from its own instant (review round 4,
 * finding P2-2). So is a new query on the same pathname: the second page of a
 * list is another rendering of the same screen, and a list that is thirty
 * minutes old may not keep reading "3 minutes ago" (review round 5, GitHub
 * bot finding P2).
 *
 * `useSearchParams` is read under the layouts that already read cookies
 * (`AppIntlProvider`), so no route of the app is rendered statically and the
 * hook never asks for a suspense boundary of its own.
 */

import { createContext, useContext, useState, type ReactNode } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

const FormattingClockContext = createContext<Date | null>(null)

/** The clock of the screen and its children. */
export function FormattingClockProvider({
  referenceTime,
  children,
}: {
  referenceTime: Date
  children?: ReactNode
}) {
  const pathname = usePathname()
  const searchParams = useSearchParams()

  // The location of the rendering: the path and the query together. A surface
  // outside the router has no query and reads an empty one.
  const query = searchParams ? searchParams.toString() : ''
  const location = `${pathname ?? ''}?${query}`

  const [clock, setClock] = useState(() => ({
    location,
    reference: referenceTime,
    time: referenceTime,
  }))

  let time = clock.time
  if (clock.reference !== referenceTime) {
    // The layout rendered again: the instant of the new rendering is the
    // instant the server handed over.
    time = referenceTime
    setClock({ location, reference: referenceTime, time })
  } else if (clock.location !== location) {
    // The same layout, a new page or a new query: the rendering of the new
    // page is measured from the instant the client renders it.
    time = new Date()
    setClock({ location, reference: referenceTime, time })
  }

  return (
    <FormattingClockContext.Provider value={time}>{children}</FormattingClockContext.Provider>
  )
}

/** The clock of the screen, or null when the surface has none. */
export function useFormattingClock(): Date | null {
  return useContext(FormattingClockContext)
}
