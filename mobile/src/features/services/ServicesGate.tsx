import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import type { ServicesState } from '../../api/services'
import { servicesBridge, supportsServices } from '../../api/services'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { BootScreen } from '../shell/BootScreen'
import { Notice } from '../shell/Notice'
import { AppointmentsSection } from '../salon/Appointments'
import { ProductSaleSection } from '../salon/ProductSale'
import { WorkOrdersSection } from '../vehicles/WorkOrders'
import { VehicleFileSection } from '../vehicles/VehicleFile'
import { DealershipSection } from '../vehicles/VehicleSale'
import { servicesError } from './errors'

// Between the account workspace and the touch surfaces (037-E2 T034/T035): a
// branch serves the salon, workshop or dealership sections only when the
// PosPayServices bridge exists AND the branch answers the state read. A
// refusal means this branch is not a services business, so the gate stays out
// of the way of the register and the restaurant workspace. The state read is
// read-only; every write is permission-scoped by the service itself, and a
// refusal surfaces the shared denial notice without changing anything.
type WorkspaceProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function ServicesGate() {
  const { t } = useI18n()
  const { controller } = useSession()
  const [snapshot, setSnapshot] = useState<BridgeResult<ServicesState> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<MessageKey | null>(null)
  const native = supportsServices()
  const snapshotRef = useRef<BridgeResult<ServicesState> | null>(null)

  useEffect(() => { snapshotRef.current = snapshot })

  useEffect(() => {
    if (!native) return
    let current = true
    const capture = controller.capture()
    void servicesBridge.state().then((result) => {
      if (!current || !capture()) return
      if (!result.ok && result.failure === 'session-ended') void controller.revalidate()
      else setSnapshot(result)
    })
    return () => { current = false }
  }, [controller, attempt, native])

  useEffect(() => {
    function wake() {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return
      if (!snapshotRef.current?.ok) return
      setAttempt((next) => next + 1)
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

  if (!native) return null
  if (snapshot === null) return <BootScreen message="services.loading" />
  if (!snapshot.ok) {
    // Not a services branch: the register and the restaurant workspace own
    // this branch, so the services surface stays silent.
    if (snapshot.failure === 'denied') return null
    return <Notice tone="error" message={t('failure.unreachable')} />
  }

  function apply(mutate: (state: ServicesState) => ServicesState) {
    setSnapshot((latest) => latest !== null && latest.ok
      ? { ok: true, value: mutate(latest.value) } : latest)
  }

  function refresh() {
    setAttempt((next) => next + 1)
  }

  function onFailure(failure: BridgeFailure) {
    if (failure === 'session-ended') void controller.revalidate()
    else setError(servicesError(failure))
  }

  const state = snapshot.value
  const workspaceProps: WorkspaceProps = { state, apply, refresh, onFailure }

  const isDealership = state.businessType === 'dealership'
  const isWorkshop = state.businessType === 'auto_service'

  let sections: ReactNode
  if (isDealership) {
    sections = <DealershipSection {...workspaceProps} />
  } else if (isWorkshop) {
    if (!state.permissions.manageWorkOrders && !state.permissions.manageVehicles) return null
    sections = (
      <div className="services-stack">
        {state.permissions.manageWorkOrders && <WorkOrdersSection {...workspaceProps} />}
        {state.permissions.manageVehicles && <VehicleFileSection {...workspaceProps} />}
      </div>
    )
  } else {
    if (!state.permissions.manageServiceAppointments && !state.permissions.createSales) return null
    sections = (
      <div className="services-stack">
        {state.permissions.manageServiceAppointments && <AppointmentsSection {...workspaceProps} />}
        {state.permissions.createSales && <ProductSaleSection {...workspaceProps} />}
      </div>
    )
  }

  return (
    <div className="services-stack">
      {error && <Notice tone="error" message={t(error)} />}
      {sections}
    </div>
  )
}
