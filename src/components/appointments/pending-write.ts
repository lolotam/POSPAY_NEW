'use client'

import { useSyncExternalStore } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

type Attempt<T extends object, Display = unknown> = { key: string; body: T; display?: Display }

const MAX_PENDING_ATTEMPTS = 64
const attempts = new Map<string, Attempt<object>>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function usePendingBookingWrite<T extends object, Display = unknown>(operation: string, resource?: string) {
  const company = useCompanyOptional()
  const slot = JSON.stringify([company?.tenantId, company?.userId, operation, resource])
  const read = () => attempts.get(slot) as Attempt<T, Display> | undefined
  const pending = useSyncExternalStore(subscribe, read, () => undefined)
  function remember(body: T, display?: Display) {
    const existing = read()
    if (existing) return existing
    const attempt = { key: crypto.randomUUID(), body, display }
    attempts.set(slot, attempt)
    const oldest = attempts.keys().next().value
    if (attempts.size > MAX_PENDING_ATTEMPTS && oldest !== undefined) attempts.delete(oldest)
    listeners.forEach(listener => listener())
    return attempt
  }
  function clear(attempt: Attempt<T, Display>) {
    if (attempts.get(slot) !== attempt) return
    attempts.delete(slot)
    listeners.forEach(listener => listener())
  }
  return { pending, remember, clear }
}
