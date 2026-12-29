import { useEffect, useRef, useState } from 'react'
import type { BridgeResult } from '../../api/bridge'
import type { RestaurantState } from '../../api/restaurant'
import { restaurantBridge, supportsRestaurant, withOrder } from '../../api/restaurant'
import { PosRegister } from '../pos/PosRegister'
import { BootScreen } from '../shell/BootScreen'
import { useSession } from '../../session'
import { Notice } from '../shell/Notice'
import { useI18n } from '../../i18n'
import { RestaurantWorkspace } from './RestaurantWorkspace'

// Between the account workspace and the touch surfaces: a branch serves the
// restaurant workspace only when the PosPayRestaurant bridge exists AND the
// branch answers the state read. A retail or supermarket branch refuses the
// read, so those clients keep the regular register unchanged. The FR-008
// recovery pass after a load or a reconnect is strictly read-only: it
// re-reads open orders whose kitchen work may have committed without a
// response, and never sends, queues or creates anything on its own.
export function RestaurantGate({ allowRegister }: { allowRegister: boolean }) {
  const { t } = useI18n()
  const { controller } = useSession()
  const [snapshot, setSnapshot] = useState<BridgeResult<RestaurantState> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const native = supportsRestaurant()
  const snapshotRef = useRef<BridgeResult<RestaurantState> | null>(null)
  const reconcileRef = useRef<(base: RestaurantState) => Promise<void>>(async () => {})

  useEffect(() => { snapshotRef.current = snapshot })

  useEffect(() => {
    if (!native) return
    let current = true
    const capture = controller.capture()
    void restaurantBridge.state().then((result) => {
      if (!current || !capture()) return
      if (!result.ok && result.failure === 'session-ended') void controller.revalidate()
      else {
        setSnapshot(result)
        if (result.ok) void reconcileRef.current(result.value)
      }
    })
    return () => { current = false }
  }, [controller, attempt, native])

  async function reconcile(base: RestaurantState) {
    const capture = controller.capture()
    for (const order of base.openOrders) {
      if (order.status !== 'open' || order.kitchen.length > 0) continue
      const answer = await restaurantBridge.orderStatus(order.orderId)
      if (!capture() || !answer.ok) return
      setSnapshot((latest) => latest !== null && latest.ok
        ? { ok: true, value: withOrder(latest.value, answer.value) } : latest)
    }
  }

  useEffect(() => { reconcileRef.current = reconcile })

  useEffect(() => {
    function wake() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      setAttempt((next) => next + 1)
      const current = snapshotRef.current
      if (current?.ok) void reconcileRef.current(current.value)
    }
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    const onOnline = () => { if (navigator.onLine) wake() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [])

  if (!native) return allowRegister ? <PosRegister /> : null
  if (snapshot === null) return <BootScreen message="restaurant.loading" />
  if (!snapshot.ok) {
    if (snapshot.failure === 'denied') return <Notice tone="error" message={t('restaurant.denied')} />
    return allowRegister ? <PosRegister /> : null
  }
  if (!snapshot.value.permissions.takeOrders && !snapshot.value.permissions.manageKitchen) return null
  return (
    <RestaurantWorkspace
      snapshot={snapshot.value}
      refresh={() => setAttempt((next) => next + 1)}
      apply={(mutate) => setSnapshot((latest) => latest !== null && latest.ok
        ? { ok: true, value: mutate(latest.value) } : latest)}
    />
  )
}
