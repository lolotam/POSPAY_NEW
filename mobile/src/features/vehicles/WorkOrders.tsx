import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { WorkOrder, WorkOrderInvoiceSale, WorkOrderStatus, ServicesState } from '../../api/services'
import { servicesBridge, upsertWorkOrder, withInvoicedWorkOrder } from '../../api/services'
import { normalizeKwd } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { ChoiceField, TextField } from '../account/AccountFields'
import { Kwd } from '../pos/Draft'
import { XIcon } from '../shell/icons'
import { workOrderStatusLabel } from '../services/labels'

// Workshop work orders (037-E2 T035, FR-017): open a work order with a service
// line, move it through confirm/start/complete and invoice it. The live
// permission is checked again by the service on every write; a refusal changes
// nothing. Each submit is guarded so two synchronous taps cannot open two
// orders, and the invoice answers with its recorded number.
type Panel =
  | { kind: 'create' }
  | { kind: 'invoice'; workOrder: WorkOrder; receipt: WorkOrderInvoiceSale | null }
  | null

const INVOICEABLE: readonly WorkOrderStatus[] = ['draft', 'confirmed', 'in_progress', 'completed']

type SectionProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function WorkOrdersSection({ state, apply, refresh, onFailure }: SectionProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<Panel>(null)
  const [customer, setCustomer] = useState<string | null>(null)
  const [vehicle, setVehicle] = useState<string | null>(null)
  const [odometer, setOdometer] = useState('')
  const [complaint, setComplaint] = useState('')
  const [description, setDescription] = useState('')
  const [hours, setHours] = useState('')
  const [rate, setRate] = useState('')
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function begin(): boolean {
    if (inFlight.current) return false
    inFlight.current = true
    return true
  }

  function reset() {
    setCustomer(null)
    setVehicle(null)
    setOdometer('')
    setComplaint('')
    setDescription('')
    setHours('')
    setRate('')
  }

  const odometerIn = /^\d+$/.test(odometer.trim()) ? Number(odometer.trim()) : null
  const parsedHours = hours.trim().length > 0 ? Number(hours.trim()) : null
  const parsedRate = normalizeKwd(rate)
  const ready = customer !== null && vehicle !== null && odometerIn !== null && odometerIn >= 1
    && parsedHours !== null && Number.isFinite(parsedHours) && parsedHours > 0
    && parsedRate !== null && description.trim().length > 0

  async function create() {
    if (!ready || !begin()) return
    setBusy(true)
    const result = await servicesBridge.workOrderCreate({
      customerId: customer as string,
      vehicleId: vehicle as string,
      odometerIn: odometerIn as number,
      ...(complaint.trim().length > 0 ? { complaint: complaint.trim() } : {}),
      services: [{
        description: description.trim(),
        hours: parsedHours as number,
        rate: parsedRate as string,
      }],
    })
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    apply((current) => upsertWorkOrder(current, result.value))
    setPanel(null)
    reset()
    refresh()
  }

  async function runStatus(workOrder: WorkOrder, status: WorkOrderStatus) {
    if (!begin()) return
    setBusy(true)
    const result = await servicesBridge.workOrderUpdate(workOrder.workOrderId, workOrder.updatedAt, status)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    apply((current) => upsertWorkOrder(current, result.value))
    refresh()
  }

  async function invoice(workOrder: WorkOrder) {
    if (!begin()) return
    setBusy(true)
    setPanel({ kind: 'invoice', workOrder, receipt: null })
    const result = await servicesBridge.workOrderInvoice(workOrder.workOrderId, workOrder.updatedAt)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      setPanel(null)
      onFailure(result.failure)
      return
    }
    setPanel({ kind: 'invoice', workOrder, receipt: result.value })
    apply((current) => withInvoicedWorkOrder(current, workOrder.workOrderId, result.value.saleId))
    refresh()
  }

  const invoiceTarget = panel?.kind === 'invoice' ? panel.workOrder : null

  return (
    <section className="card pos-card services" aria-label={t('services.workOrders.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('services.workOrders.title')}</h2>
        {panel?.kind !== 'create' && (
          <Button className="action action-secondary justify-self-start" disabled={busy}
            onClick={() => { reset(); setPanel({ kind: 'create' }) }}>{t('services.workOrders.new')}</Button>
        )}
      </div>
      <ul className="pos-rows" aria-label={t('services.workOrders.title')}>
        {state.workOrders.length === 0 && <li className="pos-item-meta">{t('services.workOrders.empty')}</li>}
        {state.workOrders.map((workOrder) => (
          <li key={workOrder.workOrderId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi dir="ltr">{workOrder.orderNo}</bdi> <bdi>{workOrder.vehicleName}</bdi></span>
              <span className="pos-item-meta">
                <bdi>{workOrder.customerName}</bdi>
                <span>{workOrderStatusLabel(workOrder.status, t)}</span>
                <Kwd value={workOrder.total} />
              </span>
            </span>
            <span className="services-row-actions">
              {workOrder.status === 'draft' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(workOrder, 'confirmed')}>{t('services.workOrders.confirm')}</Button>
              )}
              {workOrder.status === 'confirmed' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(workOrder, 'in_progress')}>{t('services.workOrders.start')}</Button>
              )}
              {workOrder.status === 'in_progress' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(workOrder, 'completed')}>{t('services.workOrders.complete')}</Button>
              )}
              {INVOICEABLE.includes(workOrder.status) && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void invoice(workOrder)}>{t('services.workOrders.invoice')}</Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {panel?.kind === 'create' && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.workOrders.title')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => { setPanel(null); reset() }}>
              <XIcon className="size-4" />
            </Button>
          </div>
          <ChoiceField label={t('services.customer')} placeholder={t('services.customer')}
            items={state.customers.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={customer} onChange={setCustomer} disabled={busy} />
          <ChoiceField label={t('services.workOrder.vehicle')} placeholder={t('services.workOrder.vehicle')}
            items={state.vehicles.map((entry) => ({
              value: entry.vehicleId, label: `${entry.make} ${entry.model} ${entry.year}`,
            }))}
            value={vehicle} onChange={setVehicle} disabled={busy} />
          <TextField name="work-order-odometer" label={t('services.workOrder.odometer')} type="number"
            inputMode="numeric" min={1} value={odometer} onValueChange={setOdometer} required disabled={busy} />
          <TextField name="work-order-complaint" label={t('services.workOrder.complaint')} value={complaint}
            onValueChange={setComplaint} maxLength={500} disabled={busy} />
          <TextField name="work-order-description" label={t('services.workOrder.serviceDescription')} value={description}
            onValueChange={setDescription} maxLength={500} required disabled={busy} />
          <TextField name="work-order-hours" label={t('services.workOrder.hours')} type="number" min={0}
            step="0.25" value={hours} onValueChange={setHours} required disabled={busy} />
          <TextField name="work-order-rate" label={t('services.workOrder.rate')} inputMode="decimal"
            value={rate} onValueChange={setRate} required disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy || !ready}
            data-pending={busy ? '' : undefined} onClick={() => void create()}>
            {t('services.workOrders.create')}
          </Button>
        </div>
      )}
      {invoiceTarget !== null && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.workOrders.receipt')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => setPanel(null)}>
              <XIcon className="size-4" />
            </Button>
          </div>
          {panel?.kind === 'invoice' && panel.receipt !== null ? (
            <dl className="workspace-scope">
              <div><dt>{t('services.invoiceNo')}</dt><dd><bdi dir="ltr">{panel.receipt.invoiceNo}</bdi></dd></div>
              <div><dt>{t('services.total')}</dt><dd><Kwd value={panel.receipt.total} /></dd></div>
            </dl>
          ) : (
            <p className="pos-item-meta">{t('common.working')}</p>
          )}
        </div>
      )}
    </section>
  )
}
