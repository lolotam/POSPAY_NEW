'use client'

import { useState } from 'react'

/** Returns an override for the screen clock after the list data changes. */
export function useListReferenceTime(items: readonly unknown[]): Date | undefined {
  const [snapshot, setSnapshot] = useState<{ items: readonly unknown[]; time?: Date }>({ items })

  // The first render inherits the server clock. A replacement list shares one
  // fresh instant, including on subsequent renders with the same data.
  if (snapshot.items !== items) {
    const time = new Date()
    setSnapshot({ items, time })
    return time
  }

  return snapshot.time
}
