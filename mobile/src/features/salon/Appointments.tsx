import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type {
  Appointment, AppointmentAction, InvoiceDraftLine, ServiceInvoiceSale, ServicesState,
} from '../../api/services'
import { isValidServiceDate, isValidServiceTime, servicesBridge, upsertAppointment } from '../../api/services'
import { useI18n } from '../../i18n'
import { ChoiceField, TextField } from '../account/AccountFields'
import { Kwd } from '../pos/Draft'
import { XIcon } from '../shell/icons'
import { appointmentStatusLabel } from '../services/labels'

// Salon appointments (037-E2 T034, FR-017): authorized staff create and edit
// appointments with a service and performer, move them through the arrive
// transitions and invoice a service against its appointment and performer.
// Every write goes to the bridge; a refusal shows the shared denial notice and
// changes nothing. Each submit is guarded so two synchronous taps cannot
// create two records.
type Panel =
  | { kind: 'create' }
  | { kind: 'edit'; appointment: Appointment }
  | { kind: 'invoice'; appointment: Appointment; receipt: ServiceInvoiceSale | null }
  | null

type SectionProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function AppointmentsSection({ state, apply, refresh, onFailure }: SectionProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<Panel>(null)
  const [customer, setCustomer] = useState<string | null>(null)
  const [performer, setPerformer] = useState<string | null>(null)
  const [service, setService] = useState<string | null>(null)
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')
  const [invoicePerformer, setInvoicePerformer] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function begin(): boolean {
    if (inFlight.current) return false
    inFlight.current = true
    return true
  }

  function reset() {
    setCustomer(null)
    setPerformer(null)
    setService(null)
    setDate('')
    setTime('')
  }

  function openCreate() {
    reset()
    setPanel({ kind: 'create' })
  }

  function openEdit(appointment: Appointment) {
    setCustomer(appointment.customerId)
    setPerformer(appointment.staffUserId)
    setService(appointment.serviceItemIds[0] ?? null)
    setDate(appointment.scheduledDate)
    setTime(appointment.scheduledTime)
    setPanel({ kind: 'edit', appointment })
  }

  function openInvoice(appointment: Appointment) {
    setInvoicePerformer(appointment.staffUserId)
    setPanel({ kind: 'invoice', appointment, receipt: null })
  }

  const editTarget = panel?.kind === 'edit' ? panel.appointment : null
  const invoiceTarget = panel?.kind === 'invoice' ? panel.appointment : null
  const ready = customer !== null && performer !== null && service !== null
    && isValidServiceDate(date) && isValidServiceTime(time)

  async function submit() {
    if (!begin()) return
    setBusy(true)
    if (panel?.kind === 'create' && customer !== null && performer !== null && service !== null) {
      const result = await servicesBridge.appointmentCreate({
        customerId: customer,
        staffUserId: performer,
        serviceItemIds: [service],
        scheduledDate: date,
        scheduledTime: time,
      })
      setBusy(false)
      inFlight.current = false
      if (!result.ok) {
        onFailure(result.failure)
        return
      }
      apply((current) => upsertAppointment(current, result.value))
      setPanel(null)
      reset()
      refresh()
      return
    }
    if (editTarget !== null && customer !== null && performer !== null && service !== null) {
      const result = await servicesBridge.appointmentUpdate(editTarget.appointmentId, editTarget.version, {
        staffUserId: performer,
        serviceItemIds: [service],
        scheduledDate: date,
        scheduledTime: time,
      })
      setBusy(false)
      inFlight.current = false
      if (!result.ok) {
        onFailure(result.failure)
        return
      }
      apply((current) => upsertAppointment(current, result.value))
      setPanel(null)
      reset()
      refresh()
      return
    }
    setBusy(false)
    inFlight.current = false
  }

  async function runStatus(appointment: Appointment, action: AppointmentAction) {
    if (!begin()) return
    setBusy(true)
    const result = await servicesBridge.appointmentStatus(appointment.appointmentId, appointment.version, action)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    apply((current) => upsertAppointment(current, result.value))
    refresh()
  }

  async function confirmInvoice(appointment: Appointment) {
    if (invoicePerformer === null || !begin()) return
    setBusy(true)
    const lines: InvoiceDraftLine[] = appointment.serviceItemIds.map((itemId) => ({
      itemId,
      quantity: 1,
      performers: [{ userId: invoicePerformer, shareBps: 10000 }],
    }))
    const result = await servicesBridge.serviceInvoice(appointment.appointmentId, lines)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setPanel({ kind: 'invoice', appointment, receipt: result.value })
    refresh()
  }

  return (
    <section className="card pos-card services" aria-label={t('services.appointments.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('services.appointments.title')}</h2>
        {panel?.kind !== 'create' && (
          <Button className="action action-secondary justify-self-start" disabled={busy}
            onClick={openCreate}>{t('services.appointments.new')}</Button>
        )}
      </div>
      <ul className="pos-rows" aria-label={t('services.appointments.title')}>
        {state.appointments.length === 0 && <li className="pos-item-meta">{t('services.appointments.empty')}</li>}
        {state.appointments.map((appointment) => (
          <li key={appointment.appointmentId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name">{appointment.serviceNames.join(', ')}</span>
              <span className="pos-item-meta">
                <bdi>{appointment.customerName}</bdi>
                <span>{appointment.performerName}</span>
                <bdi dir="ltr">{appointment.scheduledDate} {appointment.scheduledTime}</bdi>
                <span>{appointmentStatusLabel(appointment.status, t)}</span>
              </span>
            </span>
            <span className="services-row-actions">
              {(appointment.status === 'scheduled' || appointment.status === 'confirmed') && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => openEdit(appointment)}>{t('services.appointments.edit')}</Button>
              )}
              {appointment.status === 'scheduled' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(appointment, 'confirm')}>{t('services.appointments.confirm')}</Button>
              )}
              {appointment.status === 'confirmed' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(appointment, 'arrive')}>{t('services.appointments.arrive')}</Button>
              )}
              {appointment.status === 'arrived' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => void runStatus(appointment, 'complete')}>{t('services.appointments.complete')}</Button>
              )}
              {(appointment.status === 'arrived' || appointment.status === 'completed') && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => openInvoice(appointment)}>{t('services.appointments.invoice')}</Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {(panel?.kind === 'create' || editTarget !== null) && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.appointments.title')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => { setPanel(null); reset() }}>
              <XIcon className="size-4" />
            </Button>
          </div>
          <ChoiceField label={t('services.customer')} placeholder={t('services.customer')}
            items={state.customers.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={customer} onChange={setCustomer} disabled={busy} />
          <ChoiceField label={t('services.performer')} placeholder={t('services.performer')}
            items={state.staff.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={performer} onChange={setPerformer} disabled={busy} />
          <ChoiceField label={t('services.service')} placeholder={t('services.service')}
            items={state.services.map((entry) => ({ value: entry.id, label: entry.name }))}
            value={service} onChange={setService} disabled={busy} />
          <TextField name="appointment-date" label={t('services.date')} type="date" value={date}
            onValueChange={setDate} required disabled={busy} />
          <TextField name="appointment-time" label={t('services.time')} type="time" value={time}
            onValueChange={setTime} required disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy || !ready}
            data-pending={busy ? '' : undefined} onClick={() => void submit()}>
            {panel?.kind === 'create' ? t('services.appointments.create') : t('services.appointments.save')}
          </Button>
        </div>
      )}
      {invoiceTarget !== null && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.invoice.title')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => setPanel(null)}>
              <XIcon className="size-4" />
            </Button>
          </div>
          {panel?.kind === 'invoice' && panel.receipt !== null ? (
            <div className="services-receipt">
              <dl className="workspace-scope">
                <div><dt>{t('services.invoiceNo')}</dt><dd><bdi dir="ltr">{panel.receipt.invoiceNo}</bdi></dd></div>
                <div><dt>{t('services.total')}</dt><dd><Kwd value={panel.receipt.total} /></dd></div>
              </dl>
            </div>
          ) : (
            <>
              <ChoiceField label={t('services.performer')} placeholder={t('services.performer')}
                items={state.staff.map((entry) => ({ value: entry.id, label: entry.name }))}
                value={invoicePerformer} onChange={setInvoicePerformer} disabled={busy} />
              <Button className="action action-primary justify-self-start" disabled={busy || invoicePerformer === null}
                data-pending={busy ? '' : undefined}
                onClick={() => invoiceTarget !== null && void confirmInvoice(invoiceTarget)}>
                {t('services.invoice.confirm')}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
