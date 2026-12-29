import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { InventoryVehicle, ServicesState, VehicleSaleReceipt } from '../../api/services'
import { servicesBridge, withSoldInventory } from '../../api/services'
import { normalizeKwd } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { ChoiceField } from '../account/AccountFields'
import { Kwd } from '../pos/Draft'
import { XIcon } from '../shell/icons'
import { inventoryStatusLabel } from '../services/labels'
import { VehicleFileSection } from './VehicleFile'

// Dealership (037-E2 T035, FR-017): one "Vehicles for sale" section carrying
// the customer vehicle file (manageVehicles) and the saleable stock rows. A
// sale opens a form with a customer and the asking price and confirms once;
// the client generates the attempt id when the form opens and reuses it on
// retry, so a duplicate submission returns the first sale instead of selling
// twice. A sold row shows its status and offers no sale control.
type Panel =
  | { kind: 'sale'; inventory: InventoryVehicle; receipt: VehicleSaleReceipt | null }
  | null

type SectionProps = {
  state: ServicesState
  apply(mutate: (state: ServicesState) => ServicesState): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function DealershipSection({ state, apply, refresh, onFailure }: SectionProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<Panel>(null)
  const [customer, setCustomer] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const attemptId = useRef<string | null>(null)
  const inFlight = useRef(false)

  function begin(): boolean {
    if (inFlight.current) return false
    inFlight.current = true
    return true
  }

  function openSale(inventory: InventoryVehicle) {
    attemptId.current = crypto.randomUUID()
    setCustomer(null)
    setPanel({ kind: 'sale', inventory, receipt: null })
  }

  const parsedPrice = panel ? normalizeKwd(panel.inventory.askingPrice) : null
  const saleTarget = panel?.kind === 'sale' ? panel.inventory : null
  const ready = saleTarget !== null && customer !== null && parsedPrice !== null

  async function confirm() {
    if (!begin()) return
    setBusy(true)
    if (panel?.kind === 'sale' && customer !== null && parsedPrice !== null && attemptId.current !== null) {
      const result = await servicesBridge.vehicleSale(
        panel.inventory.vehicleInventoryId, customer, parsedPrice, attemptId.current,
      )
      setBusy(false)
      inFlight.current = false
      if (!result.ok) {
        onFailure(result.failure)
        return
      }
      setPanel({ kind: 'sale', inventory: panel.inventory, receipt: result.value })
      apply((current) => withSoldInventory(current, panel.inventory.vehicleInventoryId))
      refresh()
      return
    }
    setBusy(false)
    inFlight.current = false
  }

  return (
    <section className="card pos-card services" aria-label={t('services.vehicles.forSale')}>
      <h2 className="text-lg font-semibold leading-snug">{t('services.vehicles.forSale')}</h2>
      {state.permissions.manageVehicles && <VehicleFileSection {...{ state, apply, refresh, onFailure }} embedded />}
      <ul className="pos-rows" aria-label={t('services.vehicles.forSale')}>
        {state.vehicleInventory.length === 0 && (
          <li className="pos-item-meta">{t('services.vehicles.inventoryEmpty')}</li>
        )}
        {state.vehicleInventory.map((inventory) => (
          <li key={inventory.vehicleInventoryId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name">
                <bdi dir="ltr">{inventory.stockNo}</bdi> <bdi>{inventory.make} {inventory.model} {inventory.year}</bdi>
              </span>
              <span className="pos-item-meta">
                <Kwd value={inventory.askingPrice} />
                <span>{inventoryStatusLabel(inventory.status, t)}</span>
              </span>
            </span>
            <span className="services-row-actions">
              {state.permissions.createSales && inventory.status === 'available' && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => openSale(inventory)}>{t('services.sale.sell')}</Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {saleTarget !== null && (
        <div className="services-panel">
          <div className="services-panel-head">
            <h3 className="services-panel-title">{t('services.sale.receipt')}</h3>
            <Button type="button" className="qty-action" disabled={busy} aria-label={t('services.close')}
              onClick={() => setPanel(null)}>
              <XIcon className="size-4" />
            </Button>
          </div>
          {panel?.kind === 'sale' && panel.receipt !== null ? (
            <dl className="workspace-scope">
              <div><dt>{t('services.invoiceNo')}</dt><dd><bdi dir="ltr">{panel.receipt.invoiceNo}</bdi></dd></div>
              <div><dt>{t('services.total')}</dt><dd><Kwd value={panel.receipt.total} /></dd></div>
            </dl>
          ) : (
            <>
              <ChoiceField label={t('services.customer')} placeholder={t('services.customer')}
                items={state.customers.map((entry) => ({ value: entry.id, label: entry.name }))}
                value={customer} onChange={setCustomer} disabled={busy} />
              <p>{t('services.sale.price')} <Kwd value={saleTarget.askingPrice} /></p>
              <Button className="action action-primary justify-self-start" disabled={busy || !ready}
                data-pending={busy ? '' : undefined} onClick={() => void confirm()}>
                {t('services.sale.confirm')}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
