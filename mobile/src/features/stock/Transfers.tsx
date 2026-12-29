import { Button } from '@ui-sdk/react/button'
import { useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type {
  ManagementBalance, ManagementWarehouse, TransferResult, TransferTerms,
} from '../../api/management'
import { managementBridge } from '../../api/management'
import type { ManagementTransferInput } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { ChoiceField, TextField } from '../account/AccountFields'
import { AmbiguousCheck, Fact, FactList, FactNumber, ManagementPanel, useManagementOperation } from '../management/Operations'
import { Notice } from '../shell/Notice'

// Stock transfer (037-F T039, FR-018): both warehouses must sit inside the
// caller's branch scope, so the destination picker only offers the other
// in-scope warehouses and the service refuses anything else without moving a
// unit. One review/confirm operation, one operationId, no automatic retry.
type TransferPanelProps = {
  balance: ManagementBalance
  warehouses: ManagementWarehouse[]
  busy: boolean
  setBusy(busy: boolean): void
  close(): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function TransferPanel({ balance, warehouses, busy, setBusy, close, refresh, onFailure }: TransferPanelProps) {
  const { t } = useI18n()
  const [destination, setDestination] = useState<string | null>(null)
  const [quantity, setQuantity] = useState('')
  const transferQuantity = Number(quantity)
  const quantityOk = /^\d+$/.test(quantity) && transferQuantity >= 1 && transferQuantity <= 1_000_000
  const destinations = warehouses.filter((warehouse) => warehouse.warehouseId !== balance.warehouseId)
  const operation = useManagementOperation<TransferTerms, TransferResult,
    Omit<ManagementTransferInput, 'operationId' | 'reviewedRevision'>>({
    reserve: (input) => managementBridge.stockTransfer(input),
    confirm: (input) => managementBridge.stockTransfer(input),
    readOutcome: (operationId) => managementBridge.outcomeTransfer(operationId),
    onCommitted: () => refresh(),
    onFailure,
  })

  async function review() {
    if (destination === null || !quantityOk) return
    setBusy(true)
    await operation.begin({
      fromWarehouseId: balance.warehouseId,
      toWarehouseId: destination,
      itemId: balance.itemId,
      quantity: transferQuantity,
    })
    setBusy(false)
  }

  const terms = operation.phase.phase === 'review' || operation.phase.phase === 'ambiguous'
    ? operation.phase.terms : null

  return (
    <ManagementPanel title={t('management.transfer.title')} onClose={close}>
      {operation.phase.phase === 'form' && (
        <>
          <ChoiceField label={t('management.transfer.destination')}
            placeholder={t('management.transfer.destination')}
            items={destinations.map((warehouse) => ({ value: warehouse.warehouseId, label: warehouse.name }))}
            value={destination} onChange={setDestination} disabled={busy} />
          <TextField name="transfer-quantity" label={t('management.transfer.quantity')} value={quantity}
            inputMode="numeric" onValueChange={setQuantity} disabled={busy} />
          <Button className="action action-primary justify-self-start"
            disabled={busy || destination === null || !quantityOk} onClick={() => void review()}>
            {t('management.transfer.review')}
          </Button>
        </>
      )}
      {terms !== null && (
        <>
          <FactList label={t('management.review')}>
            <Fact label={t('management.stock.from')} value={terms.fromWarehouseName} />
            <Fact label={t('management.stock.to')} value={terms.toWarehouseName} />
            <Fact label={t('management.stock.item')} value={terms.itemName} />
            <FactNumber label={t('management.transfer.quantity')} value={String(terms.quantity)} />
          </FactList>
          {operation.phase.phase === 'review' ? (
            <Button className="action action-primary justify-self-start" disabled={busy}
              onClick={() => void operation.confirm()}>{t('management.transfer.confirm')}</Button>
          ) : (
            <AmbiguousCheck busy={busy} onCheck={() => void operation.check()} />
          )}
        </>
      )}
      {operation.phase.phase === 'committed' && (
        <>
          <Notice tone="success" message={t('management.transfer.recorded')} />
          <FactList label={t('management.result')}>
            <Fact label={t('management.transfer.no')} value={operation.phase.result.transferNo} />
            <Fact label={t('management.stock.from')} value={operation.phase.result.fromWarehouseName} />
            <Fact label={t('management.stock.to')} value={operation.phase.result.toWarehouseName} />
            <Fact label={t('management.stock.item')} value={operation.phase.result.itemName} />
            <FactNumber label={t('management.transfer.quantity')} value={String(operation.phase.result.quantity)} />
          </FactList>
        </>
      )}
    </ManagementPanel>
  )
}
