import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type {
  CollectReceipt, CollectTerms, ManagementCustomer, ManagementStatement, ManagementStatementRow,
} from '../../api/management'
import { isValidManagementPhone, managementBridge, normalizeManagementAmount } from '../../api/management'
import { kwdMills } from '../../api/protocol'
import type { ManagementCollectInput } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { ChoiceField, TextField } from '../account/AccountFields'
import { Kwd } from '../pos/Draft'
import { Notice } from '../shell/Notice'
import {
  AmbiguousCheck, Fact, FactList, FactMoney, ManagementPanel, useManagementOperation,
} from '../management/Operations'
import type { ManagementWorkspaceProps } from '../team/Management'
import { managementError } from '../team/Management'

// Customers (037-F T040, FR-018): profile maintenance, the branch-filtered
// statement and the collection against one in-scope invoice with a due
// amount. The collection is one review/confirm operation that yields exactly
// one receipt; the excess over the due goes to the customer advances. No
// credit-limit or blocking control exists anywhere in this workspace.
type CustomerPanel =
  | { kind: 'create' }
  | { kind: 'edit'; customer: ManagementCustomer }
  | { kind: 'statement'; customer: ManagementCustomer }
  | { kind: 'collect'; customer: ManagementCustomer }
  | null

export function CustomersSection({ state, refresh, onFailure }: ManagementWorkspaceProps) {
  const { t } = useI18n()
  const [panel, setPanel] = useState<CustomerPanel>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [invalidPhone, setInvalidPhone] = useState(false)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function openCreate() {
    setName('')
    setPhone('')
    setInvalidPhone(false)
    setPanel({ kind: 'create' })
  }

  function openEdit(customer: ManagementCustomer) {
    setName(customer.name)
    setPhone(customer.phone)
    setInvalidPhone(false)
    setPanel({ kind: 'edit', customer })
  }

  async function save() {
    if (panel === null || (panel.kind !== 'create' && panel.kind !== 'edit') || inFlight.current) return
    if (!isValidManagementPhone(phone)) {
      setInvalidPhone(true)
      return
    }
    inFlight.current = true
    setBusy(true)
    if (panel.kind === 'create') {
      const result = await managementBridge.customerCreate({
        name,
        ...(phone.trim().length > 0 ? { phone } : {}),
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
    const customer = panel.customer
    const patch = {
      customerId: customer.customerId,
      expectedUpdatedAt: customer.updatedAt,
      ...(name !== customer.name ? { name } : {}),
      ...(phone !== customer.phone ? { phone } : {}),
    }
    if (patch.name === undefined && patch.phone === undefined) {
      setBusy(false)
      inFlight.current = false
      setPanel(null)
      return
    }
    const result = await managementBridge.customerUpdate(patch)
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
  const editTarget = panel?.kind === 'edit' ? panel.customer : null

  return (
    <section className="card pos-card" aria-label={t('management.customers.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('management.customers.title')}</h2>
        {panel === null && (
          <Button className="action action-secondary justify-self-start" disabled={busy}
            onClick={openCreate}>{t('management.customers.new')}</Button>
        )}
      </div>
      <ul className="pos-rows" aria-label={t('management.customers.list')}>
        {(state.customers ?? []).length === 0 && <li className="pos-item-meta">{t('management.customers.empty')}</li>}
        {(state.customers ?? []).map((customer) => (
          <li key={customer.customerId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi>{customer.name}</bdi></span>
              <span className="pos-item-meta">
                {customer.phone && <bdi dir="ltr">{customer.phone}</bdi>}
                <span>{t('management.customers.balance')}: <Kwd value={customer.balance} /></span>
              </span>
            </span>
            <span className="services-row-actions">
              <Button className="action action-ghost" disabled={busy}
                onClick={() => openEdit(customer)}>{t('management.customers.edit')}</Button>
              <Button className="action action-ghost" disabled={busy}
                onClick={() => setPanel({ kind: 'statement', customer })}>
                {t('management.customers.statement')}
              </Button>
              {state.permissions.createSales && (
                <Button className="action action-ghost" disabled={busy}
                  onClick={() => setPanel({ kind: 'collect', customer })}>
                  {t('management.customers.collect')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {(create || editTarget !== null) && (
        <ManagementPanel title={create ? t('management.customers.new') : t('management.customers.edit')}
          onClose={() => setPanel(null)}>
          {invalidPhone && <Notice tone="error" message={t('management.phoneInvalid')} />}
          <TextField name="customer-name" label={t('management.customers.name')} value={name}
            onValueChange={(value) => { setName(value); setInvalidPhone(false) }} maxLength={255}
            required disabled={busy} />
          <TextField name="customer-phone" label={t('management.customers.phone')} value={phone} dir="ltr"
            inputMode="tel" maxLength={30}
            onValueChange={(value) => { setPhone(value); setInvalidPhone(false) }} disabled={busy} />
          <Button className="action action-primary justify-self-start" disabled={busy}
            onClick={() => void save()}>
            {busy ? t('common.working') : t('management.customers.save')}
          </Button>
        </ManagementPanel>
      )}
      {panel?.kind === 'statement' && (
        <StatementPanel customer={panel.customer} close={() => setPanel(null)} />
      )}
      {panel?.kind === 'collect' && (
        <CollectPanel customer={panel.customer} close={() => setPanel(null)} refresh={refresh}
          onFailure={onFailure} />
      )}
    </section>
  )
}

function StatementPanel({ customer, close }: {
  customer: ManagementCustomer
  close(): void
}) {
  const { t } = useI18n()
  const [statement, setStatement] = useState<ManagementStatement | null>(null)
  const [failed, setFailed] = useState<BridgeFailure | null>(null)

  useEffect(() => {
    let current = true
    void managementBridge.statement(customer.customerId).then((result) => {
      if (!current) return
      if (result.ok) setStatement(result.value)
      else setFailed(result.failure)
    })
    return () => { current = false }
  }, [customer.customerId])

  return (
    <ManagementPanel title={t('management.statement.title')} onClose={close}>
      {failed !== null ? <Notice tone="error" message={t(managementError(failed))} /> : (
        <>
          <p className="pos-item-name"><bdi>{customer.name}</bdi></p>
          {statement !== null && (
            <>
              <FactList label={t('management.statement.summary')}>
                <FactMoney label={t('management.customers.balance')} value={statement.balance} />
                <FactMoney label={t('management.statement.advances')} value={statement.advances} />
              </FactList>
              <ul className="pos-rows" aria-label={t('management.statement.rows')}>
                {statement.rows.length === 0
                  && <li className="pos-item-meta">{t('management.statement.empty')}</li>}
                {statement.rows.map((row) => (
                  <li key={row.invoiceId} className="pos-row">
                    <span className="pos-item-main">
                      <span className="pos-item-name"><bdi dir="ltr">{row.invoiceNo}</bdi></span>
                      <span className="pos-item-meta">
                        <bdi dir="ltr">{row.date}</bdi>
                        <bdi>{row.branchName}</bdi>
                      </span>
                    </span>
                    <span className="pos-item-meta">
                      <span>{t('management.statement.total')}: <Kwd value={row.total} /></span>
                      <span>{t('management.statement.paid')}: <Kwd value={row.paid} /></span>
                      <span>{t('management.statement.due')}: <Kwd value={row.due} /></span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </ManagementPanel>
  )
}

// The collectable options are the customer's in-scope statement rows with a
// due amount; the statement read answers them, scope-filtered by the service.
type CollectOperationInput = Omit<ManagementCollectInput, 'operationId' | 'reviewedRevision'>

function CollectPanel({ customer, close, refresh, onFailure }: {
  customer: ManagementCustomer
  close(): void
  refresh(): void
  onFailure(failure: BridgeFailure): void
}) {
  const { t } = useI18n()
  const [rows, setRows] = useState<ManagementStatementRow[] | null>(null)
  const [loadFailed, setLoadFailed] = useState<BridgeFailure | null>(null)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'cash' | 'knet' | 'card' | null>(null)
  const operation = useManagementOperation<CollectTerms, CollectReceipt, CollectOperationInput>({
    reserve: (input) => managementBridge.collect(input),
    confirm: (input) => managementBridge.collect(input),
    readOutcome: (operationId) => managementBridge.outcomeCollect(operationId),
    onCommitted: () => refresh(),
    onFailure,
  })

  useEffect(() => {
    let current = true
    void managementBridge.statement(customer.customerId).then((result) => {
      if (!current) return
      if (result.ok) {
        setRows(result.value.rows.filter((row) => (kwdMills(row.due) ?? 0) > 0))
      } else {
        setLoadFailed(result.failure)
      }
    })
    return () => { current = false }
  }, [customer.customerId])

  const amountOk = normalizeManagementAmount(amount) !== null
  const methodLabels: Record<'cash' | 'knet' | 'card', string> = {
    cash: t('payment.method.cash'),
    knet: t('payment.method.knet'),
    card: t('payment.method.card'),
  }

  async function review() {
    const collected = normalizeManagementAmount(amount)
    if (invoiceId === null || method === null || collected === null) return
    await operation.begin({
      customerId: customer.customerId,
      invoiceId,
      amount: collected,
      method,
    })
  }

  const terms = operation.phase.phase === 'review' || operation.phase.phase === 'ambiguous'
    ? operation.phase.terms : null
  const committed = operation.phase.phase === 'committed'
  const title = committed ? t('management.collect.receiptTitle') : t('management.collect.title')

  return (
    <ManagementPanel title={title} onClose={close}>
      {loadFailed !== null ? <Notice tone="error" message={t(managementError(loadFailed))} /> : operation.phase.phase === 'form' && (
        <>
          <ChoiceField label={t('management.collect.invoice')} placeholder={t('management.collect.invoice')}
            items={(rows ?? []).map((row) => ({
              value: row.invoiceId,
              label: `${row.invoiceNo} · KWD ${row.due} ${t('management.collect.due')}`,
            }))}
            value={invoiceId} onChange={setInvoiceId} />
          <TextField name="collect-amount" label={t('management.collect.amount')} value={amount} dir="ltr"
            inputMode="decimal" maxLength={10} onValueChange={setAmount} />
          <ChoiceField label={t('management.collect.method')} placeholder={t('management.collect.method')}
            items={Object.entries(methodLabels).map(([value, label]) => ({ value, label }))}
            value={method} onChange={(value) => setMethod(value === 'cash' || value === 'knet' || value === 'card'
              ? value : null)} />
          <Button className="action action-primary justify-self-start"
            disabled={invoiceId === null || method === null || !amountOk} onClick={() => void review()}>
            {t('management.collect.review')}
          </Button>
        </>
      )}
      {terms !== null && (
        <>
          <FactList label={t('management.review')}>
            <Fact label={t('management.collect.customer')} value={terms.customerName} />
            <Fact label={t('management.collect.invoice')} value={terms.invoiceNo} />
            <FactMoney label={t('management.collect.amount')} value={terms.amount} />
            <Fact label={t('management.collect.method')} value={methodLabels[terms.method]} />
            <FactMoney label={t('management.collect.remaining')} value={terms.remaining} />
            <FactMoney label={t('management.collect.advances')} value={terms.toAdvances} />
          </FactList>
          {operation.phase.phase === 'review' ? (
            <Button className="action action-primary justify-self-start"
              onClick={() => void operation.confirm()}>{t('management.collect.confirm')}</Button>
          ) : (
            <AmbiguousCheck busy={false} onCheck={() => void operation.check()} />
          )}
        </>
      )}
      {operation.phase.phase === 'committed' && (
        <FactList label={t('management.collect.receipt')}>
          <Fact label={t('management.collect.receiptNo')} value={operation.phase.result.receiptNo} />
          <Fact label={t('management.collect.customer')} value={operation.phase.result.customerName} />
          <Fact label={t('management.collect.invoice')} value={operation.phase.result.invoiceNo} />
          <FactMoney label={t('management.collect.amount')} value={operation.phase.result.amount} />
          <FactMoney label={t('management.collect.applied')} value={operation.phase.result.appliedAmount} />
          <FactMoney label={t('management.collect.advanced')} value={operation.phase.result.advancesAmount} />
          <Fact label={t('management.collect.method')} value={methodLabels[operation.phase.result.method]} />
        </FactList>
      )}
    </ManagementPanel>
  )
}
