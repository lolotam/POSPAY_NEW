'use client'

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { calculateSalonSplit, type SalonSplitResult } from './salon.math'

/**
 * The state of the split of the service, and the arithmetic that follows it.
 *
 * The calculator and the owner report of the stories band are two views of
 * the same numbers, so they share one state and one calculation: the
 * provider holds the inputs of the demo, works the arithmetic once, and
 * hands the result to whoever reads it. Nothing is copied from one to the
 * other, and no event keeps them in step.
 */
export interface SalonSplitValue {
  /** The price of the service, in fils. */
  serviceFils: number
  /** The share of the first stylist, in percent. */
  salmaShare: number
  /** The commission rate of the first stylist, in percent. */
  salmaRate: number
  /** The commission rate of the second stylist, in percent. */
  nouraRate: number
  /** Whether the care shampoo is on the invoice. */
  includeShampoo: boolean
  /** Whether the whole service was returned. */
  returned: boolean
  /** The arithmetic of the split, worked once for the whole page. */
  result: SalonSplitResult
  setServiceFils: (value: number) => void
  setSalmaShare: (value: number) => void
  setSalmaRate: (value: number) => void
  setNouraRate: (value: number) => void
  setIncludeShampoo: (value: boolean) => void
  setReturned: (value: boolean) => void
}

const SalonSplitContext = createContext<SalonSplitValue | null>(null)

/**
 * The one place the split of the service lives.
 *
 * The provider writes no markup of its own, so the bands of the page keep
 * the shape the stylesheet draws.
 */
export function SalonSplitProvider({ children }: { children: ReactNode }) {
  const [serviceFils, setServiceFils] = useState<number>(30000)
  const [salmaShare, setSalmaShare] = useState(60)
  const [salmaRate, setSalmaRate] = useState(20)
  const [nouraRate, setNouraRate] = useState(10)
  const [includeShampoo, setIncludeShampoo] = useState(true)
  const [returned, setReturned] = useState(false)

  const result = useMemo(
    () =>
      calculateSalonSplit({
        serviceFils,
        salmaSharePercent: salmaShare,
        salmaRatePercent: salmaRate,
        nouraRatePercent: nouraRate,
        includeShampoo,
        returnedFullService: returned,
      }),
    [serviceFils, salmaShare, salmaRate, nouraRate, includeShampoo, returned]
  )

  const value = useMemo<SalonSplitValue>(
    () => ({
      serviceFils,
      salmaShare,
      salmaRate,
      nouraRate,
      includeShampoo,
      returned,
      result,
      setServiceFils,
      setSalmaShare,
      setSalmaRate,
      setNouraRate,
      setIncludeShampoo,
      setReturned,
    }),
    [
      serviceFils,
      salmaShare,
      salmaRate,
      nouraRate,
      includeShampoo,
      returned,
      result,
    ]
  )

  return <SalonSplitContext.Provider value={value}>{children}</SalonSplitContext.Provider>
}

/** The split of the service, as the calculator and the stories share it. */
export function useSalonSplit(): SalonSplitValue {
  const value = useContext(SalonSplitContext)

  if (!value) {
    throw new Error('useSalonSplit needs the SalonSplitProvider around it')
  }

  return value
}

export default SalonSplitProvider
