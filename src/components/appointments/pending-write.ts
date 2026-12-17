'use client'

import { useSyncExternalStore } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

type Attempt<T extends object> = { key: string; body: T }

const attempts = new Map<string, Attempt<object>>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function usePendingBookingWrite<T extends object>(operation: string, resource: string) {
  const company = useCompanyOptional()
  const slot = JSON.stringify([company?.tenantId, company?.userId, operation, resource])
  const pending = useSyncExternalStore(subscribe, () => attempts.get(slot) as Attempt<T> | undefined, () => undefined)
  function remember(body: T) {
    const existing = attempts.get(slot) as Attempt<T> | undefined
    if (existing) return existing
    const attempt = { key: crypto.randomUUID(), body }
    attempts.set(slot, attempt)
    listeners.forEach(listener => listener())
    return attempt
  }
  function clear(attempt: Attempt<T>) {
    if (attempts.get(slot) !== attempt) return
    attempts.delete(slot)
    listeners.forEach(listener => listener())
  }
  return { pending, remember, clear }
}
