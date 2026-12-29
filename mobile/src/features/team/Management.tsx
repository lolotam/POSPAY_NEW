import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { useEffect, useRef, useState } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import type {
  ManagementInvoiceDetail, ManagementRoleName, ManagementState, SalesReport, ShiftsReport,
} from '../../api/management'
import { isValidManagementDate, managementBridge, supportsManagement } from '../../api/management'
import type { MessageKey } from '../../i18n/messages/en'
import { useI18n } from '../../i18n'
import { useSession } from '../../session'
import { ChoiceField, TextField } from '../account/AccountFields'
import { BootScreen } from '../shell/BootScreen'
import { CircleCheckIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Kwd } from '../pos/Draft'
import { FactList, FactMoney, FactNumber, ManagementPanel } from '../management/Operations'
import { CatalogSection, StockSection } from '../stock/Items'
import { CustomersSection } from '../customers/Customers'

// The daily management workspace (037-F T038–T040, FR-018): team access,
// branch/day reports, catalog, stock and customers, rendered in the
// authenticated home for the current context. The gate appears only when the
// PosPayManagement bridge exists AND the branch answers the state read; a
// scope denial keeps it out of the way of the register and the other
// workspaces. The state read is read-only; every write is permission-scoped
// by the service itself and a refusal surfaces the shared denial notice
// without changing anything.
export type ManagementWorkspaceProps = {
  state: ManagementState
  refresh(): void
  onFailure(failure: BridgeFailure): void
}

export function managementError(failure: BridgeFailure): MessageKey {
  if (failure === 'denied') return 'account.denied'
  if (failure === 'shift-closed') return 'payment.shiftClosed'
  if (failure === 'conflict') return 'management.conflict'
  return 'failure.unreachable'
}

export function managementRoleLabel(role: ManagementRoleName, t: (key: MessageKey) => string): string {
  const keys: Record<ManagementRoleName, MessageKey> = {
    owner: 'role.owner',
    manager: 'role.manager',
    cashier: 'role.cashier',
    waiter: 'role.waiter',
    stock_manager: 'role.stock_manager',
  }
  return t(keys[role])
}

export function ManagementGate() {
  const { t } = useI18n()
  const { controller } = useSession()
  const [snapshot, setSnapshot] = useState<BridgeResult<ManagementState> | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<MessageKey | null>(null)
  const native = supportsManagement()
  const snapshotRef = useRef<BridgeResult<ManagementState> | null>(null)

  useEffect(() => { snapshotRef.current = snapshot })

  useEffect(() => {
    if (!native) return
    let current = true
    const capture = controller.capture()
    void managementBridge.state().then((result) => {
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
  if (snapshot === null) return <BootScreen message="management.loading" />
  if (!snapshot.ok) {
    // Not a management branch for this session: the register and the other
    // workspaces own this branch, so the surface stays silent.
    if (snapshot.failure === 'denied') return null
    return <Notice tone="error" message={t('failure.unreachable')} />
  }

  function refresh() {
    setAttempt((next) => next + 1)
  }

  function onFailure(failure: BridgeFailure) {
    if (failure === 'session-ended') void controller.revalidate()
    else setError(managementError(failure))
  }

  const { permissions } = snapshot.value
  const props: ManagementWorkspaceProps = { state: snapshot.value, refresh, onFailure }
  const hasSection = permissions.manageUsers || permissions.viewReports || permissions.managePOS
    || permissions.manageItems || permissions.manageInventory || permissions.manageCustomers
  if (!hasSection) return null

  return (
    <div className="services-stack">
      {error && <Notice tone="error" message={t(error)} />}
      {permissions.manageUsers && <TeamSection {...props} />}
      {(permissions.viewReports || permissions.managePOS) && <ReportsSection {...props} />}
      {permissions.manageItems && <CatalogSection {...props} />}
      {permissions.manageInventory && <StockSection {...props} />}
      {permissions.manageCustomers && <CustomersSection {...props} />}
    </div>
  )
}

// ---- Team access (manageUsers) ----

type EditMember = {
  userId: string
  name: string
  role: ManagementRoleName
  branchIds: string[]
  version: number
}

export function TeamSection({ state, refresh, onFailure }: ManagementWorkspaceProps) {
  const { t } = useI18n()
  const [edit, setEdit] = useState<EditMember | null>(null)
  const [role, setRole] = useState<string | null>(null)
  const [branches, setBranches] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  function openEdit(member: EditMember) {
    setRole(member.role)
    setBranches(new Set(member.branchIds))
    setEdit(member)
  }

  function toggleBranch(branchId: string, checked: boolean) {
    setBranches((current) => {
      const next = new Set(current)
      if (checked) next.add(branchId)
      else next.delete(branchId)
      return next
    })
  }

  async function save() {
    if (edit === null || role === null || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    const result = await managementBridge.teamUpdate({
      staffUserId: edit.userId,
      expectedVersion: edit.version,
      role: role as ManagementRoleName,
      branchIds: state.branches.filter((branch) => branches.has(branch.id)).map((branch) => branch.id),
    })
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setEdit(null)
    refresh()
  }

  return (
    <section className="card pos-card" aria-label={t('management.team.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('management.team.title')}</h2>
      </div>
      <ul className="pos-rows" aria-label={t('management.team.roles')}>
        {(state.roles ?? []).map((preview) => (
          <li key={preview.role} className="pos-row">
            <span className="pos-item-name">{managementRoleLabel(preview.role, t)} </span>
            <span className="pos-item-meta">{preview.permissions.join(', ')}</span>
          </li>
        ))}
      </ul>
      <ul className="pos-rows" aria-label={t('management.team.members')}>
        {(state.staff ?? []).length === 0 && <li className="pos-item-meta">{t('management.team.membersEmpty')}</li>}
        {(state.staff ?? []).map((member) => (
          <li key={member.userId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi>{member.name}</bdi> </span>
              <span className="pos-item-meta">
                <span>{managementRoleLabel(member.role, t)}</span>
                {member.branchIds.map((branchId) => {
                  const branch = state.branches.find((entry) => entry.id === branchId)
                  return branch ? <bdi key={branchId}>{branch.name}</bdi> : null
                })}
              </span>
            </span>
            {member.editable && (
              <Button className="action action-ghost" disabled={busy}
                onClick={() => openEdit(member)}>{t('management.team.edit')}</Button>
            )}
          </li>
        ))}
      </ul>
      {edit !== null && (
        <ManagementPanel title={t('management.team.edit')} onClose={() => setEdit(null)}>
          <ChoiceField label={t('management.team.role')} placeholder={t('management.team.role')}
            items={state.assignableRoles.map((assignable) => ({
              value: assignable, label: managementRoleLabel(assignable, t),
            }))}
            value={role} onChange={setRole} disabled={busy} />
          <p className="pos-item-name">{t('management.team.branches')}</p>
          {state.branches.map((branch) => (
            <label key={branch.id} className="account-terms">
              <Checkbox checked={branches.has(branch.id)} disabled={busy} className="account-checkbox"
                aria-label={branch.name}
                onCheckedChange={(checked) => toggleBranch(branch.id, checked === true)}>
                <CheckboxIndicator aria-hidden="true"><CircleCheckIcon className="size-5" /></CheckboxIndicator>
              </Checkbox>
              <span>{branch.name}</span>
            </label>
          ))}
          <Button className="action action-primary justify-self-start"
            disabled={busy || role === null || branches.size === 0} onClick={() => void save()}>
            {busy ? t('common.working') : t('management.team.save')}
          </Button>
        </ManagementPanel>
      )}
    </section>
  )
}

// ---- Reports (viewReports or managePOS) ----

export function ReportsSection({ state, onFailure }: ManagementWorkspaceProps) {
  const { t } = useI18n()
  const [branchId, setBranchId] = useState<string | null>(state.branches[0]?.id ?? null)
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [sales, setSales] = useState<SalesReport | null>(null)
  const [shifts, setShifts] = useState<ShiftsReport | null>(null)
  const [invoiceId, setInvoiceId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)

  async function run(kind: 'sales' | 'shifts') {
    if (branchId === null || !isValidManagementDate(date) || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    const result = await managementBridge.report({ kind, date, branchId })
    setBusy(false)
    inFlight.current = false
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    if (result.value.kind === 'sales') setSales(result.value)
    else setShifts(result.value)
  }

  return (
    <section className="card pos-card" aria-label={t('management.reports.title')}>
      <div className="pos-card-head">
        <h2 className="text-lg font-semibold leading-snug">{t('management.reports.title')}</h2>
      </div>
      <ChoiceField label={t('management.reports.branch')} placeholder={t('management.reports.branch')}
        items={state.branches.map((branch) => ({ value: branch.id, label: branch.name }))}
        value={branchId} onChange={setBranchId} disabled={busy} />
      <TextField name="report-date" label={t('management.reports.date')} type="date" value={date}
        onValueChange={setDate} disabled={busy} />
      <div className="services-row-actions">
        {state.permissions.viewReports && (
          <Button className="action action-primary" disabled={busy || branchId === null}
            onClick={() => void run('sales')}>{t('management.reports.runSales')}</Button>
        )}
        {state.permissions.managePOS && (
          <Button className="action action-secondary" disabled={busy || branchId === null}
            onClick={() => void run('shifts')}>{t('management.reports.runShifts')}</Button>
        )}
      </div>
      {sales !== null && <SalesResult report={sales} onOpen={setInvoiceId} />}
      {shifts !== null && <ShiftsResult report={shifts} />}
      {invoiceId !== null && <InvoicePanel saleId={invoiceId} onClose={() => setInvoiceId(null)} />}
    </section>
  )
}

// The report lists keep only the latest answer, so switching the filter and
// running again replaces the rows instead of stacking them.
function SalesResult({ report, onOpen }: { report: SalesReport; onOpen: (saleId: string) => void }) {
  const { t } = useI18n()
  return (
    <>
      <ul className="pos-rows" aria-label={t('management.reports.sales')}>
        {report.invoices.length === 0 && <li className="pos-item-meta">{t('management.reports.empty')}</li>}
        {report.invoices.map((invoice) => (
          <li key={invoice.saleId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi dir="ltr">{invoice.invoiceNo}</bdi></span>
              <span className="pos-item-meta">
                <bdi>{invoice.customerName}</bdi>
                <bdi>{invoice.branchName}</bdi>
                <bdi dir="ltr">{invoice.date}</bdi>
                <Kwd value={invoice.total} />
              </span>
            </span>
            <span className="services-row-actions">
              <Button className="action action-ghost"
                onClick={() => onOpen(invoice.saleId)}>{t('management.reports.openInvoice')}</Button>
            </span>
          </li>
        ))}
      </ul>
      <FactList label={t('management.reports.salesSummary')}>
        <FactNumber label={t('management.reports.invoices')} value={String(report.count)} />
        <FactMoney label={t('management.reports.totalSales')} value={report.total} />
      </FactList>
    </>
  )
}

function ShiftsResult({ report }: { report: ShiftsReport }) {
  const { t } = useI18n()
  return (
    <>
      <ul className="pos-rows" aria-label={t('management.reports.shifts')}>
        {report.shifts.length === 0 && <li className="pos-item-meta">{t('management.reports.empty')}</li>}
        {report.shifts.map((shift) => (
          <li key={shift.shiftId} className="pos-row">
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi>{shift.cashierName}</bdi></span>
              <span className="pos-item-meta">
                <bdi>{shift.branchName}</bdi>
                <span>{t('management.stock.opening')}: <Kwd value={shift.openingCash} /></span>
                <span>{t('management.stock.expected')}: <Kwd value={shift.expectedCash} /></span>
                <span>{t('management.stock.counted')}: <Kwd value={shift.countedCash} /></span>
                <span>{t('management.stock.variance')}: <Kwd value={shift.variance} /></span>
                <span>{t(shift.status === 'closed' ? 'management.shift.closed' : 'management.shift.open')}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <FactList label={t('management.reports.shiftsSummary')}>
        <FactMoney label={t('management.reports.totalExpected')} value={report.totalExpected} />
        <FactMoney label={t('management.reports.totalCounted')} value={report.totalCounted} />
      </FactList>
    </>
  )
}

function InvoicePanel({ saleId, onClose }: {
  saleId: string
  onClose: () => void
}) {
  const { t } = useI18n()
  const [detail, setDetail] = useState<ManagementInvoiceDetail | null>(null)
  const [failed, setFailed] = useState<BridgeFailure | null>(null)

  useEffect(() => {
    let current = true
    void managementBridge.invoice(saleId).then((result) => {
      if (!current) return
      if (result.ok) setDetail(result.value)
      else setFailed(result.failure)
    })
    return () => { current = false }
  }, [saleId])

  const title = detail !== null ? `${t('management.invoice.title')} ${detail.invoiceNo}` : t('management.invoice.title')
  return (
    <ManagementPanel title={title} onClose={onClose}>
      {failed !== null ? <Notice tone="error" message={t(managementError(failed))} /> : detail !== null && (
        <>
          <dl className="workspace-scope">
            <div><dt>{t('services.customer')}</dt><dd><bdi>{detail.customerName}</bdi></dd></div>
            <div><dt>{t('workspace.branch')}</dt><dd><bdi>{detail.branchName}</bdi></dd></div>
            <div><dt>{t('services.date')}</dt><dd><bdi dir="ltr">{detail.date}</bdi></dd></div>
          </dl>
          <ul className="pos-rows" aria-label={t('management.invoice.lines')}>
            {detail.lines.map((line) => (
              <li key={line.itemId} className="pos-row">
                <span className="pos-item-name"><bdi>{line.name}</bdi></span>
                <span className="pos-item-meta">
                  <bdi dir="ltr">{`${line.quantity} × KWD ${line.price}`}</bdi>
                  <Kwd value={line.subtotal} />
                </span>
              </li>
            ))}
          </ul>
          <FactList label={t('management.invoice.summary')}>
            <FactMoney label={t('services.total')} value={detail.total} />
          </FactList>
          <ul className="pos-rows" aria-label={t('management.invoice.payments')}>
            {detail.payments.map((payment) => (
              <li key={payment.method} className="pos-row">
                <span>{t(`payment.method.${payment.method}`)}: <Kwd value={payment.amount} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </ManagementPanel>
  )
}
