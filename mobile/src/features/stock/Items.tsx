import { Button } from '@ui-sdk/react/button'
import { useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type {
  AdjustResult, AdjustTerms, CountResult, CountTerms, ManagementBalance, ManagementItem, ManagementWarehouse,
} from '../../api/management'
import { managementBridge } from '../../api/management'
import type { ManagementAdjustInput, ManagementCountInput } from '../../api/protocol'
import { normalizeKwd } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { TextField } from '../account/AccountFields'
import { Kwd } from '../pos/Draft'
import { Notice } from '../shell/Notice'
import {
  AmbiguousCheck, Fact, FactList, FactNumber, ManagementPanel, useManagementOperation,
} from '../management/Operations'
import type { ManagementWorkspaceProps } from '../team/Management'
import { TransferPanel } from './Transfers'

// Catalog and stock (037-F T039, FR-018): item and price maintenance plus the
// warehouse balances with their count, adjust and transfer operations. Every
// mutation is a review/confirm operation with one operationId; the confirm is
// never retried and an ambiguous reply is resolved through the outcome read.
// The row quantities come from the authoritative state read, so a committed
// adjustment or transfer only needs the panel closed and the state refreshed.

type StockPanel =
  | { kind: 'count'; balance: ManagementBalance }
  | { kind: 'adjust'; balance: ManagementBalance }
  | { kind: 'transfer'; balance: ManagementBalance }
  | null

type CatalogPanel = { kind: 'create' } | { kind: 'edit'; item: ManagementItem } | null

export function CatalogSection({ state, refresh, onFailure }: ManagementWorkspaceProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<CatalogPanel>(null)
  const [name, setName] = useState('')
  const [price, setPrice] = useState('')
  const [sku, setSku] = useState('')
  const [invalid, setInvalid] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function openCreate() {
    setName('')
    setPrice('')
    setSku('')
    setInvalid(false)
    setPanel({ kind: 'create' })
  }

  function openEdit(item: ManagementItem) {
    setName(item.name)
    setPrice(item.sellingPrice)
    setSku(item.sku)
    setInvalid(false)
    setPanel({ kind: 'edit', item })
  }

  async function save() {
    if (panel === null || inFlight.current) return
    const sellingPrice = normalizeKwd(price)
    if (sellingPrice === null) {
      setInvalid(true)
      return
    }
    inFlight.current = true
    setBusy(true)
    if (panel.kind === 'create') {
      const result = await managementBridge.itemCreate({
        name,
        sellingPrice,
        ...(sku.trim().length > 0 ? { sku } : {}),
      })
      setBusy(false)
      inFlight.current = false
      if (!result.ok) {
        onFailure(result.failure)
        return
      }
      setPanel(null)
      refresh()
      return
    }
    const item = panel.item
    const patch = {
      itemId: item.itemId,
      expectedUpdatedAt: item.updatedAt,
      ...(name !== item.name ? { name } : {}),
      ...(sellingPrice !== item.sellingPrice ? { sellingPrice } : {}),
    }
    if (patch.name === undefined && patch.sellingPrice === undefined) {
      setBusy(false)
      inFlight.current = false
      setPanel(null)
      return
    }
    const result = await managementBridge.itemUpdate(patch)
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setPanel(null)
    refresh()
  }

  const create = panel?.kind === 'create'

  return (
    <section className="card pos-card" aria-label={t('management.catalog.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('management.catalog.title')}</h2>
        {panel === null && (
          <Button className="action action-secondary justify-self-start" disabled={busy}
            onClick={openCreate}>{t('management.catalog.new')}</Button>
        )}
      </div>
      <ul className="pos-rows" aria-label={t('management.catalog.items')}>
        {(state.items ?? []).length === 0 && <li className="pos-item-meta">{t('management.catalog.empty')}</li>}
        {(state.items ?? []).map((item) => (
          <li key={item.itemId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi>{item.name}</bdi></span>
              <span className="pos-item-meta">
                {item.sku && <bdi dir="ltr">{item.sku}</bdi>}
                <Kwd value={item.sellingPrice} />
              </span>
            </span>
            <Button className="action action-ghost" disabled={busy}
              onClick={() => openEdit(item)}>{t('management.catalog.edit')}</Button>
          </li>
        ))}
      </ul>
      {panel !== null && (
        <ManagementPanel title={create ? t('management.catalog.new') : t('management.catalog.edit')}
          onClose={() => setPanel(null)}>
          {invalid && <Notice tone="error" message={t('pos.money.invalid')} />}
          <TextField name="item-name" label={t('management.catalog.name')} value={name}
            onValueChange={(value) => { setName(value); setInvalid(false) }} maxLength={100}
            required disabled={busy} />
          <TextField name="item-price" label={t('management.catalog.price')} value={price} dir="ltr"
            inputMode="decimal" maxLength={10}
            onValueChange={(value) => { setPrice(value); setInvalid(false) }} disabled={busy} />
          {create ? (
            <TextField name="item-sku" label={t('management.catalog.sku')} value={sku} dir="ltr"
              onValueChange={setSku} maxLength={40} disabled={busy} />
          ) : (
            <TextField name="item-sku" label={t('management.catalog.sku')} value={sku} dir="ltr"
              disabled aria-readonly />
          )}
          <Button className="action action-primary justify-self-start" disabled={busy}
            onClick={() => void save()}>
            {busy ? t('common.working') : t('management.catalog.save')}
          </Button>
        </ManagementPanel>
      )}
    </section>
  )
}

export function StockSection({ state, refresh, onFailure }: ManagementWorkspaceProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<StockPanel>(null)
  const [busy, setBusy] = useState(false)

  const itemNames = new Map((state.items ?? []).map((item) => [item.itemId, item.name]))
  const warehouses = new Map((state.warehouses ?? []).map((warehouse) => [warehouse.warehouseId, warehouse]))
  const rows: Array<{ balance: ManagementBalance; warehouse: ManagementWarehouse; itemName: string }> = []
  for (const balance of state.balances ?? []) {
    const warehouse = warehouses.get(balance.warehouseId)
    if (warehouse === undefined) continue
    rows.push({ balance, warehouse, itemName: itemNames.get(balance.itemId) ?? balance.itemId })
  }

  return (
    <section className="card pos-card" aria-label={t('management.stock.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('management.stock.title')}</h2>
      </div>
      <ul className="pos-rows" aria-label={t('management.stock.balances')}>
        {rows.length === 0 && <li className="pos-item-meta">{t('management.stock.empty')}</li>}
        {rows.map((row) => (
          <li key={`${row.balance.warehouseId}|${row.balance.itemId}`} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name">
                <bdi>{row.warehouse.name}</bdi> · <bdi>{row.itemName}</bdi>
              </span>
              <span className="pos-item-meta">
                {t('management.stock.quantity')}: {row.balance.quantity}
              </span>
            </span>
            <span className="services-row-actions">
              <Button className="action action-ghost" disabled={busy}
                onClick={() => setPanel({ kind: 'count', balance: row.balance })}>
                {t('management.stock.count')}
              </Button>
              <Button className="action action-ghost" disabled={busy}
                onClick={() => setPanel({ kind: 'adjust', balance: row.balance })}>
                {t('management.stock.adjust')}
              </Button>
              <Button className="action action-ghost" disabled={busy}
                onClick={() => setPanel({ kind: 'transfer', balance: row.balance })}>
                {t('management.stock.transfer')}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {panel?.kind === 'count' && (
        <CountPanel balance={panel.balance} busy={busy} setBusy={setBusy}
          close={() => setPanel(null)} onFailure={onFailure} />
      )}
      {panel?.kind === 'adjust' && (
        <AdjustPanel balance={panel.balance} busy={busy} setBusy={setBusy} close={() => setPanel(null)}
          refresh={refresh} onFailure={onFailure} />
      )}
      {panel?.kind === 'transfer' && (
        <TransferPanel balance={panel.balance} warehouses={state.warehouses ?? []} busy={busy}
          setBusy={setBusy} close={() => setPanel(null)} refresh={refresh} onFailure={onFailure} />
      )}
    </section>
  )
}

type BalancePanelProps = {
  balance: ManagementBalance
  busy: boolean
  setBusy(busy: boolean): void
  close(): void
  refresh?(): void
  onFailure(failure: BridgeFailure): void
}

function CountPanel({ balance, busy, setBusy, close, onFailure }: BalancePanelProps) {
  const { t } = useI18n()
  const [counted, setCounted] = useState('')
  const countedQuantity = Number(counted)
  const countedOk = /^\d+$/.test(counted) && countedQuantity >= 0 && countedQuantity <= 1_000_000
  const operation = useManagementOperation<CountTerms, CountResult,
    Omit<ManagementCountInput, 'operationId' | 'reviewedRevision'>>({
    reserve: (input) => managementBridge.stockCount(input),
    confirm: (input) => managementBridge.stockCount(input),
    readOutcome: (operationId) => managementBridge.outcomeCount(operationId),
    onFailure,
  })

  async function review() {
    if (!countedOk) return
    setBusy(true)
    await operation.begin({ warehouseId: balance.warehouseId, itemId: balance.itemId, countedQuantity })
    setBusy(false)
  }

  const terms = operation.phase.phase === 'review' || operation.phase.phase === 'ambiguous'
    ? operation.phase.terms : null

  return (
    <ManagementPanel title={t('management.count.title')} onClose={close}>
      {operation.phase.phase === 'form' && (
        <>
          <TextField name="count-counted" label={t('management.count.counted')} value={counted}
            inputMode="numeric" onValueChange={setCounted} disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy || !countedOk}
            onClick={() => void review()}>{t('management.count.review')}</Button>
        </>
      )}
      {terms !== null && (
        <>
          <FactList label={t('management.review')}>
            <Fact label={t('management.stock.warehouse')} value={terms.warehouseName} />
            <Fact label={t('management.stock.item')} value={terms.itemName} />
            <FactNumber label={t('management.count.counted')} value={String(terms.countedQuantity)} />
            <FactNumber label={t('management.stock.current')} value={String(terms.currentQuantity)} />
          </FactList>
          {operation.phase.phase === 'review' ? (
            <Button className="action action-primary justify-self-start" disabled={busy}
              onClick={() => void operation.confirm()}>{t('management.count.confirm')}</Button>
          ) : (
            <AmbiguousCheck busy={busy} onCheck={() => void operation.check()} />
          )}
        </>
      )}
      {operation.phase.phase === 'committed' && (
        <>
          <Notice tone="success" message={t('management.count.recorded')} />
          <FactList label={t('management.result')}>
            <Fact label={t('management.count.no')} value={operation.phase.result.countNo} />
            <Fact label={t('management.stock.warehouse')} value={operation.phase.result.warehouseName} />
            <Fact label={t('management.stock.item')} value={operation.phase.result.itemName} />
            <FactNumber label={t('management.stock.current')}
              value={String(operation.phase.result.currentQuantity)} />
            <FactNumber label={t('management.count.counted')}
              value={String(operation.phase.result.countedQuantity)} />
          </FactList>
        </>
      )}
    </ManagementPanel>
  )
}

function AdjustPanel({ balance, busy, setBusy, close, refresh, onFailure }: BalancePanelProps) {
  const { t } = useI18n()
  const [quantity, setQuantity] = useState('')
  const [reason, setReason] = useState('')
  const newQuantity = Number(quantity)
  const quantityOk = /^\d+$/.test(quantity) && newQuantity >= 0 && newQuantity <= 1_000_000
  const operation = useManagementOperation<AdjustTerms, AdjustResult,
    Omit<ManagementAdjustInput, 'operationId' | 'reviewedRevision'>>({
    reserve: (input) => managementBridge.stockAdjust(input),
    confirm: (input) => managementBridge.stockAdjust(input),
    readOutcome: (operationId) => managementBridge.outcomeAdjust(operationId),
    onCommitted: () => refresh?.(),
    onFailure,
  })

  async function review() {
    if (!quantityOk) return
    setBusy(true)
    await operation.begin({
      warehouseId: balance.warehouseId,
      itemId: balance.itemId,
      newQuantity,
      ...(reason.trim().length > 0 ? { reason } : {}),
    })
    setBusy(false)
  }

  const terms = operation.phase.phase === 'review' || operation.phase.phase === 'ambiguous'
    ? operation.phase.terms : null

  return (
    <ManagementPanel title={t('management.adjust.title')} onClose={close}>
      {operation.phase.phase === 'form' && (
        <>
          <TextField name="adjust-quantity" label={t('management.adjust.new')} value={quantity}
            inputMode="numeric" onValueChange={setQuantity} disabled={busy} />
          <TextField name="adjust-reason" label={t('management.adjust.reason')} value={reason}
            onValueChange={setReason} maxLength={500} disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy || !quantityOk}
            onClick={() => void review()}>{t('management.adjust.review')}</Button>
        </>
      )}
      {terms !== null && (
        <>
          <FactList label={t('management.review')}>
            <Fact label={t('management.stock.warehouse')} value={terms.warehouseName} />
            <Fact label={t('management.stock.item')} value={terms.itemName} />
            <FactNumber label={t('management.stock.current')} value={String(terms.currentQuantity)} />
            <FactNumber label={t('management.adjust.new')} value={String(terms.newQuantity)} />
            {terms.reason !== undefined && <Fact label={t('management.adjust.reason')} value={terms.reason} />}
          </FactList>
          {operation.phase.phase === 'review' ? (
            <Button className="action action-primary justify-self-start" disabled={busy}
              onClick={() => void operation.confirm()}>{t('management.adjust.confirm')}</Button>
          ) : (
            <AmbiguousCheck busy={busy} onCheck={() => void operation.check()} />
          )}
        </>
      )}
      {operation.phase.phase === 'committed' && (
        <>
          <Notice tone="success" message={t('management.adjust.recorded')} />
          <FactList label={t('management.result')}>
            <Fact label={t('management.adjust.no')} value={operation.phase.result.adjustmentNo} />
            <Fact label={t('management.stock.warehouse')} value={operation.phase.result.warehouseName} />
            <Fact label={t('management.stock.item')} value={operation.phase.result.itemName} />
            <FactNumber label={t('management.stock.current')}
              value={String(operation.phase.result.previousQuantity)} />
            <FactNumber label={t('management.adjust.new')} value={String(operation.phase.result.newQuantity)} />
          </FactList>
        </>
      )}
    </ManagementPanel>
  )
}
