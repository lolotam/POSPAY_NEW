import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { nativeSessionBridge } from '../api/session'
import { subscribeToWakeups } from '../device/lifecycle'
import { SessionController, type SessionSnapshot } from './SessionController'

interface Session {
  controller: SessionController
  snapshot: SessionSnapshot
}

const SessionContext = createContext<Session | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new SessionController(nativeSessionBridge))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  useEffect(() => {
    controller.start()
    const unsubscribe = subscribeToWakeups({ onWake: () => controller.wake(), onSleep: () => controller.suspend() })
    return () => {
      unsubscribe()
      controller.stop()
    }
  }, [controller])

  const value = useMemo(() => ({ controller, snapshot }), [controller, snapshot])
  return <SessionContext value={value}>{children}</SessionContext>
}

export function useSession(): Session {
  const value = useContext(SessionContext)
  if (value === null) throw new Error('useSession must be used inside SessionProvider')
  return value
}
