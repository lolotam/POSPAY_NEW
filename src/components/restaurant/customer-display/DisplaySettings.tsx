'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { CheckIcon, ChevronDown, RefreshCw } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCustomerDisplayAccess } from '@/hooks/useCustomerDisplayAccess'
import {
  RESTAURANT_ORDER_TYPES,
  type RestaurantOrderType,
} from '@/lib/pos/restaurant-order-type-policy'
import {
  kitchenOutputs,
  type KitchenOutput,
  type OutputBranch,
} from '@/lib/print/output-mode'
import type {
  StaffDisplay,
  StaffDisplayPolicy,
} from '@/lib/restaurant/customer-display/contracts'
import { DisplayDevices, type DisplayBranchOption } from './DisplayDevices'
import { PairDisplay } from './PairDisplay'

const BRANCHES_URL = '/api/restaurant-customer-displays/branches'
const DISPLAYS_URL = '/api/restaurant-customer-displays'
const POLICY_URL = '/api/restaurant-customer-displays/policy'

const OUTPUT_LABELS: Record<KitchenOutput, 'kds' | 'both' | 'print' | 'cashier'> = {
  kds: 'kds',
  cashier_kds: 'both',
  kitchen_pc: 'print',
  cashier: 'cashier',
}

/** The coded refusals of `staffRefusal`: the closed allowlist for `errors.<code>`. */
const STAFF_REFUSAL_CODES = [
  'CUSTOMER_DISPLAY_INELIGIBLE',
  'CUSTOMER_DISPLAY_BRANCH_REQUIRED',
  'CUSTOMER_DISPLAY_INVALID_TYPES',
  'CUSTOMER_DISPLAY_INVALID_REQUEST',
  'CUSTOMER_DISPLAY_PAYMENT_CHECK_REQUIRED',
  'CUSTOMER_DISPLAY_FORBIDDEN',
  'CUSTOMER_DISPLAY_PICKUP_FORBIDDEN',
  'BRANCH_OUT_OF_SCOPE',
  'ORDER_TYPE_NOT_ALLOWED',
  'INSUFFICIENT_PERMISSIONS',
  'ROW_NOT_FOUND',
  'CUSTOMER_DISPLAY_DISABLED',
  'CUSTOMER_DISPLAY_KDS_REQUIRED',
  'CUSTOMER_DISPLAY_BRANCH_INACTIVE',
  'CUSTOMER_DISPLAY_CONFIGURATION_CHANGED',
  'CUSTOMER_DISPLAY_NOT_READY',
  'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
  'CUSTOMER_DISPLAY_ALREADY_PICKED_UP',
  'PAYMENT_VERIFICATION_PENDING',
  'CONFLICT',
  'SPLIT_INELIGIBLE',
] as const

type StaffRefusalCode = (typeof STAFF_REFUSAL_CODES)[number]

function isStaffRefusalCode(value: string): value is StaffRefusalCode {
  return (STAFF_REFUSAL_CODES as readonly string[]).includes(value)
}

const buttonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-pp-border px-4 text-sm font-medium text-pp-fg hover:bg-pp-surface-2 disabled:pointer-events-none disabled:opacity-50'

type PairingMaterial = { token: string; expiresAt: string }
type PairingIssuance = { display: StaffDisplay | null; pairing: PairingMaterial }
type PolicyDraft = { enabled: boolean; orderTypes: RestaurantOrderType[] }
type ScreenAlert =
  | { kind: 'validation' }
  | { kind: 'code'; code: StaffRefusalCode }
  | { kind: 'generic' }

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function isOrderType(value: unknown): value is RestaurantOrderType {
  return typeof value === 'string' && (RESTAURANT_ORDER_TYPES as readonly string[]).includes(value)
}

function asOrderTypeList(value: unknown): RestaurantOrderType[] | null {
  if (!Array.isArray(value) || !value.every(isOrderType)) return null
  return value.filter(isOrderType)
}

function asDisplay(value: unknown): StaffDisplay | null {
  const record = asRecord(value)
  if (!record) return null
  const id = asString(record.id)
  const branchId = asString(record.branchId)
  const deviceRevision = asNumber(record.deviceRevision)
  const state = record.state
  if (!id || !branchId || deviceRevision === null || typeof record.label !== 'string') return null
  if (state !== 'pending' && state !== 'active' && state !== 'expired' && state !== 'revoked') {
    return null
  }
  return { id, branchId, label: record.label, deviceRevision, state }
}

function asPolicy(value: unknown): StaffDisplayPolicy | null {
  const record = asRecord(value)
  if (!record) return null
  const branchId = asString(record.branchId)
  const revision = asNumber(record.revision)
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : null
  const orderTypes = asOrderTypeList(record.orderTypes)
  if (!branchId || revision === null || enabled === null || orderTypes === null) return null
  return { branchId, enabled, orderTypes, revision }
}

function asBranch(value: unknown): OutputBranch | null {
  const record = asRecord(value)
  if (!record) return null
  const id = asString(record.id)
  const name = typeof record.name === 'string' ? record.name : null
  const nameAr = typeof record.nameAr === 'string' ? record.nameAr : null
  const mode = asRecord(record.outputMode)
  const kitchenRaw = mode?.kitchen
  const kitchen =
    typeof kitchenRaw === 'string' && (kitchenOutputs as readonly string[]).includes(kitchenRaw)
      ? (kitchenRaw as KitchenOutput)
      : null
  if (!id || name === null || kitchen === null || mode?.receipt !== 'browser') return null
  return { id, name, nameAr, outputMode: { kitchen, receipt: 'browser' } }
}

function asPairingIssuance(body: unknown): PairingIssuance | null {
  const record = asRecord(body)
  if (!record) return null
  const token = asString(record.pairing)
  const expiresAt = asString(record.pairingExpiresAt)
  if (!token || !expiresAt) return null
  return {
    display: record.display === undefined ? null : asDisplay(record.display),
    pairing: { token, expiresAt },
  }
}

function upsertDisplay(list: StaffDisplay[], display: StaffDisplay): StaffDisplay[] {
  const existing = list.findIndex(item => item.id === display.id)
  if (existing === -1) return [...list, display]
  return list.map((item, index) => (index === existing ? display : item))
}

/** Only a pairing whose window is still open may ever reach the screen. */
function upcomingPairing(expiresAt: string): boolean {
  const deadline = Date.parse(expiresAt)
  return Number.isFinite(deadline) && deadline > Date.now()
}

type RequestResult = { ok: boolean; code: StaffRefusalCode | null; body: unknown }

/**
 * One JSON request. Only a known `staffRefusal` code survives; an arbitrary
 * server value never becomes a translation key, and raw bodies never reach
 * the screen.
 */
async function requestJson(url: string, init?: RequestInit): Promise<RequestResult> {
  try {
    const response = await fetch(url, { cache: 'no-store', ...init })
    let body: unknown = null
    if (response.headers.get('content-type')?.includes('application/json')) {
      body = (await response.json().catch(() => null)) as unknown
    }
    if (response.ok) return { ok: true, code: null, body }
    const code = asString(asRecord(body)?.code)
    return { ok: false, code: code !== null && isStaffRefusalCode(code) ? code : null, body }
  } catch {
    return { ok: false, code: null, body: null }
  }
}

/**
 * The staff management screen of the restaurant customer display (station 021,
 * plan §13.1). Fails closed until effective `manageRestaurantOrders` resolves,
 * independent of pickup authority. A change of tenant, of the permission
 * answer or of the chosen branch bumps one generation counter: no response or
 * command confirmation read before the change may touch the screen after it.
 */
export function DisplaySettings() {
  const t = useTranslations('restaurant.customerDisplay')
  const locale = useLocale()
  const company = useCompany()
  const access = useCustomerDisplayAccess()
  const accessOpen = access.canManage && !access.pending

  const [branches, setBranches] = useState<OutputBranch[] | null>(null)
  const [branchesState, setBranchesState] = useState<'loading' | 'idle' | 'failed'>('idle')
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null)
  const [policy, setPolicy] = useState<StaffDisplayPolicy | null>(null)
  const [draft, setDraft] = useState<PolicyDraft | null>(null)
  const [displays, setDisplays] = useState<StaffDisplay[] | null>(null)
  const [branchDataState, setBranchDataState] = useState<'loading' | 'idle' | 'failed'>('idle')
  const [pairing, setPairing] = useState<PairingMaterial | null>(null)
  const [screenAlert, setScreenAlert] = useState<ScreenAlert | null>(null)
  const [policySaving, setPolicySaving] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [busyDeviceId, setBusyDeviceId] = useState<string | null>(null)
  const [deviceLabel, setDeviceLabel] = useState('')

  const branchesRequestRef = useRef(0)
  const dataRequestRef = useRef(0)
  const generationRef = useRef(0)

  // A new tenant or a reopened permission answer leaves nothing of the
  // previous context on the screen: the branch list itself, every result of
  // an earlier generation, and the busy and saving flags all reset at once.
  // The branch list reloads and the panel stays closed until a branch of the
  // new context is chosen again.
  useEffect(() => {
    generationRef.current += 1
    setBranches(null)
    setBranchesState('idle')
    setSelectedBranchId(null)
    setPolicy(null)
    setDraft(null)
    setDisplays(null)
    setPairing(null)
    setScreenAlert(null)
    setDeviceLabel('')
    setBranchDataState('idle')
    setBusyDeviceId(null)
    setPolicySaving(false)
    setRegistering(false)
  }, [company.tenantId, accessOpen])

  const loadBranches = useCallback(async () => {
    const seq = ++branchesRequestRef.current
    const generation = generationRef.current
    setBranchesState('loading')
    const result = await requestJson(BRANCHES_URL)
    if (branchesRequestRef.current !== seq || generationRef.current !== generation) return
    if (!result.ok) {
      setBranches(null)
      setBranchesState('failed')
      return
    }
    const list = asRecord(result.body)?.branches
    const parsed = Array.isArray(list)
      ? list.map(asBranch).filter((branch): branch is OutputBranch => branch !== null)
      : []
    setBranches(parsed)
    setBranchesState('idle')
  }, [])

  useEffect(() => {
    if (accessOpen) void loadBranches()
  }, [accessOpen, loadBranches, company.tenantId])

  const loadBranchData = useCallback(async (branchId: string) => {
    const seq = ++dataRequestRef.current
    const generation = generationRef.current
    setBranchDataState('loading')
    const result = await requestJson(`${DISPLAYS_URL}?branchId=${encodeURIComponent(branchId)}`)
    if (dataRequestRef.current !== seq || generationRef.current !== generation) return
    const record = asRecord(result.body)
    const rawDisplays = record && Array.isArray(record.displays) ? record.displays : []
    const loadedDisplays = rawDisplays
      .map(asDisplay)
      .filter((display): display is StaffDisplay => display !== null)
    const loaded = asPolicy(record?.policy)
    if (!result.ok || !loaded || loaded.branchId !== branchId) {
      setPolicy(null)
      setDraft(null)
      setDisplays(null)
      setBranchDataState('failed')
      return
    }
    setPolicy(loaded)
    setDraft({ enabled: loaded.enabled, orderTypes: [...loaded.orderTypes] })
    setDisplays(loadedDisplays)
    setBranchDataState('idle')
  }, [])

  useEffect(() => {
    if (selectedBranchId) void loadBranchData(selectedBranchId)
  }, [selectedBranchId, loadBranchData])

  const selectBranch = useCallback((branchId: string) => {
    // The new choice invalidates every read and write in flight of the
    // previous branch, and its panel material and busy flags leave the
    // screen at once.
    generationRef.current += 1
    setSelectedBranchId(branchId)
    setPolicy(null)
    setDraft(null)
    setDisplays(null)
    setPairing(null)
    setScreenAlert(null)
    setDeviceLabel('')
    setBusyDeviceId(null)
    setPolicySaving(false)
    setRegistering(false)
  }, [])

  const refresh = useCallback(() => {
    setScreenAlert(null)
    setPairing(null)
    if (selectedBranchId) void loadBranchData(selectedBranchId)
    else void loadBranches()
  }, [selectedBranchId, loadBranchData, loadBranches])

  const setEnabled = useCallback((enabled: boolean) => {
    setDraft(previous => (previous ? { ...previous, enabled } : previous))
  }, [])

  // The published selection is kept in the canonical type order so the
  // request body never depends on the order the boxes were pressed in.
  const toggleOrderType = useCallback((orderType: RestaurantOrderType, checked: boolean) => {
    setDraft(previous => {
      if (!previous) return previous
      const selected = new Set(previous.orderTypes)
      if (checked) selected.add(orderType)
      else selected.delete(orderType)
      return {
        ...previous,
        orderTypes: RESTAURANT_ORDER_TYPES.filter(item => selected.has(item)),
      }
    })
  }, [])

  const selectedBranch = branches?.find(branch => branch.id === selectedBranchId) ?? null
  const eligibleBranch =
    selectedBranch !== null && selectedBranch.outputMode.kitchen !== 'cashier'
  // The persisted policy is the authority: an unsaved enabled draft never
  // opens registration or pairing.
  const publicationActive = eligibleBranch && policy !== null && policy.enabled

  const savePolicy = useCallback(async () => {
    if (!draft || !policy || !selectedBranchId) return
    if (draft.enabled && draft.orderTypes.length === 0) {
      setScreenAlert({ kind: 'validation' })
      return
    }
    const generation = generationRef.current
    setScreenAlert(null)
    setPolicySaving(true)
    try {
      const result = await requestJson(POLICY_URL, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          branchId: selectedBranchId,
          enabled: draft.enabled,
          orderTypes: draft.orderTypes,
          expectedRevision: policy.revision,
        }),
      })
      if (generationRef.current !== generation) return
      if (!result.ok) {
        setScreenAlert(result.code ? { kind: 'code', code: result.code } : { kind: 'generic' })
        return
      }
      const saved = asPolicy(result.body)
      if (!saved || saved.branchId !== selectedBranchId) {
        setScreenAlert({ kind: 'generic' })
        return
      }
      setPolicy(saved)
      setDraft({ enabled: saved.enabled, orderTypes: [...saved.orderTypes] })
      // Disabling publication invalidates every live pairing of the branch.
      if (!saved.enabled) setPairing(null)
    } finally {
      // A stale command never touches the flags of the current context.
      if (generationRef.current === generation) setPolicySaving(false)
    }
  }, [draft, policy, selectedBranchId])

  const registerDisplay = useCallback(async () => {
    const label = deviceLabel.trim()
    if (!label || !policy || !selectedBranchId || !publicationActive) return
    const generation = generationRef.current
    setScreenAlert(null)
    setRegistering(true)
    try {
      const result = await requestJson(DISPLAYS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          branchId: selectedBranchId,
          label,
          expectedPolicyRevision: policy.revision,
        }),
      })
      if (generationRef.current !== generation) return
      if (!result.ok) {
        setScreenAlert(result.code ? { kind: 'code', code: result.code } : { kind: 'generic' })
        return
      }
      const issued = asPairingIssuance(result.body)
      if (!issued) {
        setScreenAlert({ kind: 'generic' })
        return
      }
      setDeviceLabel('')
      setScreenAlert(null)
      if (issued.display) {
        setDisplays(previous =>
          previous ? upsertDisplay(previous, issued.display as StaffDisplay) : previous,
        )
      }
      if (upcomingPairing(issued.pairing.expiresAt)) setPairing(issued.pairing)
    } finally {
      if (generationRef.current === generation) setRegistering(false)
    }
  }, [deviceLabel, policy, selectedBranchId, publicationActive])

  const runDeviceCommand = useCallback(
    async (display: StaffDisplay, path: 'pair' | 'reassign' | 'revoke', targetBranchId?: string) => {
      if (!selectedBranchId || busyDeviceId !== null) return
      if (path === 'reassign' && !targetBranchId) return
      const generation = generationRef.current
      setBusyDeviceId(display.id)
      setScreenAlert(null)
      const body =
        path === 'pair'
          ? { branchId: selectedBranchId, expectedDeviceRevision: display.deviceRevision }
          : path === 'reassign'
            ? {
                branchId: selectedBranchId,
                targetBranchId,
                expectedDeviceRevision: display.deviceRevision,
              }
            : { branchId: selectedBranchId, expectedDeviceRevision: display.deviceRevision }
      try {
        const result = await requestJson(
          `${DISPLAYS_URL}/${encodeURIComponent(display.id)}/${path}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
        )
        if (generationRef.current !== generation) return
        if (!result.ok) {
          setScreenAlert(result.code ? { kind: 'code', code: result.code } : { kind: 'generic' })
          return
        }
        if (path === 'revoke') {
          const revoked = asDisplay(result.body)
          if (!revoked) {
            setScreenAlert({ kind: 'generic' })
            return
          }
          setDisplays(previous => (previous ? upsertDisplay(previous, revoked) : previous))
          setPairing(null)
          return
        }
        const issued = asPairingIssuance(result.body)
        if (!issued) {
          setScreenAlert({ kind: 'generic' })
          return
        }
        setScreenAlert(null)
        if (path === 'reassign') {
          // The display now belongs to the destination branch; it leaves the
          // current list and its new pairing is shown once.
          setDisplays(previous =>
            previous ? previous.filter(item => item.id !== display.id) : previous,
          )
        } else if (issued.display) {
          setDisplays(previous =>
            previous ? upsertDisplay(previous, issued.display as StaffDisplay) : previous,
          )
        }
        if (upcomingPairing(issued.pairing.expiresAt)) setPairing(issued.pairing)
      } finally {
        if (generationRef.current === generation) setBusyDeviceId(null)
      }
    },
    [selectedBranchId, busyDeviceId],
  )

  const pairDevice = useCallback(
    (display: StaffDisplay) => void runDeviceCommand(display, 'pair'),
    [runDeviceCommand],
  )
  const reassignDevice = useCallback(
    (display: StaffDisplay, targetBranchId: string) =>
      void runDeviceCommand(display, 'reassign', targetBranchId),
    [runDeviceCommand],
  )
  const revokeDevice = useCallback(
    (display: StaffDisplay) => void runDeviceCommand(display, 'revoke'),
    [runDeviceCommand],
  )
  const dismissPairing = useCallback(() => setPairing(null), [])

  const branchOptions: DisplayBranchOption[] = (branches ?? []).map(branch => ({
    id: branch.id,
    label: locale === 'ar' && branch.nameAr ? branch.nameAr : branch.name,
  }))
  const branchItems = branchOptions.map(option => ({ value: option.id, label: option.label }))
  const alertMessage =
    screenAlert === null
      ? ''
      : screenAlert.kind === 'validation'
        ? t('invalidTypes')
        : screenAlert.kind === 'generic'
          ? t('errors.generic')
          : t(`errors.${screenAlert.code}`)

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-6">
      <header>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('title')}</h1>
        <p className="mt-1 text-sm text-pp-fg-soft">{t('description')}</p>
      </header>

      {access.pending ? (
        <p className="text-sm text-pp-fg-soft">{t('loading')}</p>
      ) : !accessOpen ? (
        <p className="text-sm text-pp-fg-soft">{t('forbidden')}</p>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex justify-end">
            <Button type="button" className={buttonClass} onClick={refresh}>
              <RefreshCw aria-hidden="true" className="size-4" />
              {t('refresh')}
            </Button>
          </div>

          {branchesState === 'failed' || branchDataState === 'failed' ? (
            <p className="text-sm text-pp-fg-soft">{t('loadFailed')}</p>
          ) : null}
          {branches !== null && branches.length === 0 ? (
            <p className="text-sm text-pp-fg-soft">{t('noBranches')}</p>
          ) : null}

          {branchOptions.length > 0 ? (
            <>
              <Select
                items={branchItems}
                value={selectedBranchId}
                onValueChange={value => {
                  if (value !== null) selectBranch(value)
                }}
              >
                <SelectTrigger
                  aria-label={t('branch')}
                  className="min-h-11 w-full max-w-xs rounded-lg border border-pp-border bg-transparent px-3 text-sm"
                >
                  <SelectValue placeholder={t('branch')} />
                  <ChevronDown aria-hidden="true" className="size-[14px]" />
                </SelectTrigger>
                <SelectContent className="min-w-(--anchor-width) rounded-lg border border-pp-border bg-pp-surface-2 p-1">
                  {branchOptions.map(option => (
                    <SelectItem
                      key={option.id}
                      value={option.id}
                      className="min-h-11 rounded-md px-3 text-sm data-highlighted:bg-pp-surface-3"
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {selectedBranch ? (
                <div className="flex flex-col gap-4">
                  <p className="text-sm text-pp-fg-soft">
                    {t('kitchenOutput')}
                    <span className="ms-2 font-medium text-pp-fg">
                      {t(`output.${OUTPUT_LABELS[selectedBranch.outputMode.kitchen]}`)}
                    </span>
                  </p>
                  {eligibleBranch ? null : (
                    <p className="text-sm text-pp-danger">{t('ineligibleOutput')}</p>
                  )}

                  <div className="flex flex-col gap-3 rounded-xl border border-pp-border p-4">
                    <div className="flex min-h-11 items-center justify-between gap-4">
                      <span className="text-sm font-medium text-pp-fg">{t('enabled')}</span>
                      <Switch
                        aria-label={t('enabled')}
                        checked={draft?.enabled ?? false}
                        disabled={!eligibleBranch || draft === null || policySaving}
                        onCheckedChange={setEnabled}
                      >
                        <SwitchThumb className="block size-6 rounded-full bg-pp-fg-soft transition-colors data-checked:bg-pp-success" />
                      </Switch>
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      {RESTAURANT_ORDER_TYPES.map(orderType => (
                        <label
                          key={orderType}
                          className="flex min-h-11 items-center gap-3 text-sm text-pp-fg"
                        >
                          <Checkbox
                            aria-label={t(`orderTypes.${orderType}`)}
                            checked={draft?.orderTypes.includes(orderType) ?? false}
                            disabled={!eligibleBranch || draft === null || policySaving}
                            onCheckedChange={checked => toggleOrderType(orderType, checked === true)}
                          >
                            <CheckboxIndicator>
                              <CheckIcon aria-hidden="true" className="size-[12px]" />
                            </CheckboxIndicator>
                          </Checkbox>
                          {t(`orderTypes.${orderType}`)}
                        </label>
                      ))}
                    </div>

                    {screenAlert ? (
                      <p
                        role="alert"
                        className="rounded-lg border border-pp-danger bg-pp-danger-soft px-3 py-2 text-sm text-pp-fg"
                      >
                        {alertMessage}
                      </p>
                    ) : null}

                    <div className="flex items-center gap-3">
                      <Button
                        type="button"
                        className={buttonClass}
                        disabled={
                          !eligibleBranch ||
                          draft === null ||
                          policySaving ||
                          registering ||
                          busyDeviceId !== null
                        }
                        onClick={() => void savePolicy()}
                      >
                        {t('savePolicy')}
                      </Button>
                      {policySaving ? (
                        <span className="text-sm text-pp-fg-soft">{t('saving')}</span>
                      ) : null}
                    </div>
                  </div>

                  {displays !== null ? (
                    <DisplayDevices
                      displays={displays}
                      branchOptions={branchOptions}
                      publicationActive={publicationActive}
                      busyDeviceId={busyDeviceId}
                      onPair={pairDevice}
                      onReassign={reassignDevice}
                      onRevoke={revokeDevice}
                    />
                  ) : null}

                  <div className="flex flex-col gap-3 rounded-xl border border-pp-border p-4 sm:flex-row sm:items-end">
                    <div className="flex flex-1 flex-col gap-1">
                      <label
                        htmlFor="customer-display-device-label"
                        className="text-sm font-medium text-pp-fg"
                      >
                        {t('deviceLabel')}
                      </label>
                      <Input
                        id="customer-display-device-label"
                        aria-label={t('deviceLabel')}
                        value={deviceLabel}
                        maxLength={80}
                        onChange={event => setDeviceLabel(event.target.value)}
                        className="min-h-11 rounded-lg border border-pp-border bg-transparent px-3 text-sm"
                      />
                    </div>
                    <Button
                      type="button"
                      className={buttonClass}
                      disabled={
                        !publicationActive ||
                        deviceLabel.trim().length === 0 ||
                        policySaving ||
                        registering ||
                        busyDeviceId !== null
                      }
                      onClick={() => void registerDisplay()}
                    >
                      {t('registerDisplay')}
                    </Button>
                  </div>

                  {pairing ? (
                    <PairDisplay
                      token={pairing.token}
                      expiresAt={pairing.expiresAt}
                      onDismiss={dismissPairing}
                    />
                  ) : null}
                </div>
              ) : null}

              <section className="rounded-xl border border-pp-border p-4">
                <h2 className="text-sm font-semibold text-pp-fg">{t('audioSetup')}</h2>
                <p className="mt-1 text-sm text-pp-fg-soft">{t('audioSetupInstructions')}</p>
              </section>
            </>
          ) : null}
        </div>
      )}
    </section>
  )
}
