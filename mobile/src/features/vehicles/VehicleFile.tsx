import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { ServicesState, VehicleRecord } from '../../api/services'
import { servicesBridge, upsertVehicle } from '../../api/services'
import { useI18n } from '../../i18n'
import { ChoiceField, TextField } from '../account/AccountFields'
import { XIcon } from '../shell/icons'

// Vehicle file (037-E2 T035, FR-017): maintain the branch's customer vehicle
// records. The workshop mounts it as its own "Vehicles" section; the
// dealership embeds it inside the "Vehicles for sale" section so the two
// headings cannot collide. Writes are permission-scoped twice: the section
// renders under manageVehicles and the service re-checks the permission on
// every write.
type Panel =
  | { kind: 'create' }
  | { kind: 'edit'; vehicle: VehicleRecord }
  | null

type SectionProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
  /** Renders the bare file content for an embedding parent (dealership). */
  embedded?: boolean
}

export function VehicleFileSection(props: SectionProps) {
  const { t } = useI18n()
  const content = <VehicleFileContent {...props} />
  if (props.embedded) return content
  return (
    <section className="card pos-card services" aria-label={t('services.vehicles.title')}>
      <h2 className="text-lg font-semibold leading-snug">{t('services.vehicles.title')}</h2>
      {content}
    </section>
  )
}

function VehicleFileContent({ state, apply, refresh, onFailure }: SectionProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<Panel>(null)
  const [customer, setCustomer] = useState<string | null>(null)
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  const [year, setYear] = useState('')
  const [vin, setVin] = useState('')
  const [plate, setPlate] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function begin(): boolean {
    if (inFlight.current) return false
    inFlight.current = true
    return true
  }

  function reset() {
    setCustomer(null)
    setMake('')
    setModel('')
    setYear('')
    setVin('')
    setPlate('')
  }

  function openCreate() {
    reset()
    setPanel({ kind: 'create' })
  }

  function openEdit(vehicle: VehicleRecord) {
    setCustomer(vehicle.customerId)
    setMake(vehicle.make)
    setModel(vehicle.model)
    setYear(String(vehicle.year))
    setVin(vehicle.vin)
    setPlate(vehicle.licensePlate)
    setPanel({ kind: 'edit', vehicle })
  }

  const parsedYear = /^\d+$/.test(year.trim()) ? Number(year.trim()) : null
  const ready = customer !== null && make.trim().length > 0 && make.trim().length <= 100
    && model.trim().length > 0 && model.trim().length <= 100
    && parsedYear !== null && parsedYear >= 1900 && parsedYear <= 2100

  async function submit() {
    if (!begin()) return
    setBusy(true)
    const editTarget = panel?.kind === 'edit' ? panel.vehicle : null
    const result = editTarget === null
      ? await servicesBridge.vehicleCreate({
        customerId: customer as string,
        make: make.trim(),
        model: model.trim(),
        year: parsedYear as number,
        ...(vin.trim().length > 0 ? { vin: vin.trim() } : {}),
        ...(plate.trim().length > 0 ? { licensePlate: plate.trim() } : {}),
      })
      : await servicesBridge.vehicleUpdate(editTarget.vehicleId, editTarget.updatedAt, {
        make: make.trim(),
        model: model.trim(),
        year: parsedYear as number,
        vin: vin.trim(),
        licensePlate: plate.trim(),
      })
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    apply((current) => upsertVehicle(current, result.value))
    setPanel(null)
    reset()
    refresh()
  }

  const editTarget = panel?.kind === 'edit' ? panel.vehicle : null

  return (
    <div className="services-file">
      {panel?.kind !== 'create' && (
        <Button className="action action-secondary justify-self-start" disabled={busy}
          onClick={openCreate}>{t('services.vehicles.new')}</Button>
      )}
      <ul className="pos-rows" aria-label={t('services.vehicles.title')}>
        {state.vehicles.length === 0 && <li className="pos-item-meta">{t('services.vehicles.empty')}</li>}
        {state.vehicles.map((vehicle) => (
          <li key={vehicle.vehicleId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name">
                <bdi>{vehicle.make} {vehicle.model} {vehicle.year}</bdi>
              </span>
              <span className="pos-item-meta">
                <bdi>{vehicle.customerName}</bdi>
                {vehicle.vin.length > 0 && <bdi dir="ltr">{vehicle.vin}</bdi>}
                {vehicle.licensePlate.length > 0 && <bdi dir="ltr">{vehicle.licensePlate}</bdi>}
              </span>
            </span>
            <span className="services-row-actions">
              <Button className="action action-ghost" disabled={busy}
                onClick={() => openEdit(vehicle)}>{t('services.vehicles.edit')}</Button>
            </span>
          </li>
        ))}
      </ul>
      {(panel?.kind === 'create' || editTarget !== null) && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.vehicles.title')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => { setPanel(null); reset() }}>
              <XIcon className="size-4" />
            </Button>
          </div>
          <ChoiceField label={t('services.customer')} placeholder={t('services.customer')}
            items={state.customers.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={customer} onChange={setCustomer} disabled={busy} />
          <TextField name="vehicle-make" label={t('services.vehicles.make')} value={make}
            onValueChange={setMake} maxLength={100} required disabled={busy} />
          <TextField name="vehicle-model" label={t('services.vehicles.model')} value={model}
            onValueChange={setModel} maxLength={100} required disabled={busy} />
          <TextField name="vehicle-year" label={t('services.vehicles.year')} type="number" inputMode="numeric"
            min={1900} max={2100} value={year} onValueChange={setYear} required disabled={busy} />
          <TextField name="vehicle-vin" label={t('services.vehicles.vin')} value={vin}
            onValueChange={setVin} maxLength={64} disabled={busy} />
          <TextField name="vehicle-plate" label={t('services.vehicles.plate')} value={plate}
            onValueChange={setPlate} maxLength={32} disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy || !ready}
            data-pending={busy ? '' : undefined} onClick={() => void submit()}>
            {t('services.vehicles.save')}
          </Button>
        </div>
      )}
    </div>
  )
}
