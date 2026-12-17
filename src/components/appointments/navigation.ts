'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import type { CompanyContext } from '@/components/providers/CompanyContextProvider'
import type { MyScope } from '@/hooks/useMyScope'
import { useDataChange } from '@/hooks/useWebSocket'
import { SCOPE_CHANGED_EVENT, SCOPE_DISCONNECTED_EVENT, SCOPE_RECONNECTED_EVENT } from '@/lib/websocket/client'

const requests = new Map<string, Promise<boolean>>()
const subscribers = new Set<() => void>()
const observed = new WeakSet<object>()
let generation = 0
let disconnected = false

export function invalidateServiceAppointmentNavigation(event?: object) {
  if (event) {
    if (observed.has(event)) return
    observed.add(event)
  }
  generation++
  requests.clear()
  for (const subscriber of subscribers) subscriber()
}

function disconnect(event: Event) {
  disconnected = true
  invalidateServiceAppointmentNavigation(event)
}

function reconnect(event: Event) {
  disconnected = false
  invalidateServiceAppointmentNavigation(event)
}

const listeners = {
  [SCOPE_CHANGED_EVENT]: invalidateServiceAppointmentNavigation,
  [SCOPE_DISCONNECTED_EVENT]: disconnect,
  [SCOPE_RECONNECTED_EVENT]: reconnect,
  focus: invalidateServiceAppointmentNavigation,
  offline: disconnect,
  online: reconnect,
}

function subscribe(listener: () => void) {
  if (!subscribers.size) {
    disconnected = !navigator.onLine
    for (const [type, handler] of Object.entries(listeners)) window.addEventListener(type, handler)
  }
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
    if (!subscribers.size) {
      for (const [type, handler] of Object.entries(listeners)) window.removeEventListener(type, handler)
    }
  }
}

function readNavigation(key: string) {
  const pending = requests.get(key)
  if (pending) return pending
  const request = fetch('/api/my/service-appointments/navigation', { cache: 'no-store' })
    .then(async response => response.ok && (await response.json()).canOpenServiceAppointments === true)
    .catch(() => false)
    .finally(() => { if (requests.get(key) === request) requests.delete(key) })
  requests.set(key, request)
  return request
}

export function ServiceAppointmentNavigationEvents() {
  useDataChange('*', event => {
    if (['service', 'service-appointment', 'branch', 'activity', 'settings', 'module-access', 'user']
      .includes(event.type)) invalidateServiceAppointmentNavigation(event)
  })
  return null
}

export function canRequestServiceAppointmentNavigation(
  company: CompanyContext | null, scope: MyScope | null, sellingEnabled: boolean, hasBookingPermission: boolean,
) {
  return Boolean(company?.businessType === 'salon' && company.userId && scope && sellingEnabled && hasBookingPermission)
}

export function useServiceAppointmentNavigation(
  company: CompanyContext | null, scope: MyScope | null, sellingEnabled: boolean, hasBookingPermission: boolean,
) {
  const pathname = usePathname()
  const revision = useSyncExternalStore(subscribe, () => generation, () => 0)
  const eligible = canRequestServiceAppointmentNavigation(company, scope, sellingEnabled, hasBookingPermission)
  const key = eligible && company && scope && !disconnected
    ? JSON.stringify([company.tenantId, company.userId, scope.mode,
      scope.mode === 'scoped' ? [...scope.branchIds].sort() : [], pathname, revision]) : null
  const [answer, setAnswer] = useState<{ key: string; visible: boolean }>()
  if (answer && answer.key !== key) setAnswer(undefined)
  useEffect(() => {
    if (!key) return
    let active = true
    void readNavigation(key).then(visible => {
      if (active && revision === generation) setAnswer({ key, visible })
    })
    return () => { active = false }
  }, [key, revision])
  return !!key && answer?.key === key && answer.visible
}

