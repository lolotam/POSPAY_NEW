'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Switch, SwitchThumb } from '@ui-sdk/react/switch'
import { CreditCard, Loader2, Plug, ShieldAlert, Trash2 } from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { toast } from '@/components/ui/toast'
import type { TenantConnectorErrorCode } from '@/lib/payments/tenant-connectors/errors'

/**
 * The payment connectors of the company.
 *
 * The page shows one card per provider: whether the provider is offered, the
 * connection of the company when it has one, the credentials of the sandbox
 * and of the live mode, and the result of the last test.
 *
 * A credential is never shown back. The page says "set" and the last four
 * characters of the key, and the field of the key starts empty every time: a
 * key that is on the screen is a key that is in a screenshot.
 *
 * The page itself is a thin server component: it asks whether the person is
 * the owner of the company, and it renders this part only when it is.
 */

/** The failures the routes of the connectors answer with. */
const CONNECTOR_ERROR_CODES: readonly TenantConnectorErrorCode[] = [
  'PROVIDER_HIDDEN',
  'PROVIDER_VISIBILITY_UNKNOWN',
  'CONNECTION_EXISTS',
  'CONNECTION_NOT_FOUND',
  'LIVE_NOT_CONFIGURED',
  'INVALID_CREDENTIALS',
  'INVALID_MODE',
  'INVALID_CURRENCY',
  'RATE_LIMITED',
  'SECRETS_KEY_MISSING',
  'SECRETS_UNREADABLE',
]

/** The key of the message of a failure, when the failure is one of ours. */
function errorMessageKey(code: unknown): string | null {
  if (typeof code !== 'string') return null
  if (!CONNECTOR_ERROR_CODES.includes(code as TenantConnectorErrorCode)) return null
  return 'paymentConnectors.errors.' + code
}

interface ConnectorModeState {
  configured: boolean
  last4: string | null
}

interface ConnectorSummary {
  id: string
  provider: string
  mode: 'sandbox' | 'live'
  label: string | null
  baseCurrency: string
  createdAt: string
  sandbox: ConnectorModeState
  live: ConnectorModeState
  lastTestedAt: string | null
  lastTestOk: boolean | null
  lastTestMode: 'sandbox' | 'live' | null
}

interface ProviderEntry {
  provider: string
  visible: boolean
  visibilityUnknown: boolean
  connection: ConnectorSummary | null
}

type Mode = 'sandbox' | 'live'

interface ModeDraft {
  apiKey: string
  webhookSecret: string
  merchantId: string
}

const EMPTY_DRAFT: ModeDraft = { apiKey: '', webhookSecret: '', merchantId: '' }

function providerName(provider: string): string {
  if (provider === 'myfatoorah') return 'MyFatoorah'
  if (provider === 'tap') return 'Tap'
  if (provider === 'upayments') return 'UPayments'
  return provider
}

export default function PaymentConnectorsClient({ allowed }: { allowed: boolean }) {
  const t = useTranslations('settings')

  const [entries, setEntries] = useState<ProviderEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [forbidden, setForbidden] = useState(false)

  // The server component has asked whether the person is the owner of the
  // company: the client never asks the question a second time, and it never
  // loads the connectors of a company it may not see.
  const canManage = allowed

  const load = useCallback(async () => {
    if (!canManage) return
    try {
      const res = await fetch('/api/settings/payment-connectors')
      if (res.ok) {
        const data = await res.json()
        setEntries(data.providers ?? [])
        setLoadError(null)
        setForbidden(false)
      } else if (res.status === 403) {
        setForbidden(true)
      } else {
        setLoadError(t('paymentConnectors.loadError'))
      }
    } catch {
      setLoadError(t('common.networkError'))
    } finally {
      setLoading(false)
    }
  }, [canManage, t])

  useEffect(() => {
    if (!canManage) {
      setLoading(false)
      return
    }
    void load()
  }, [canManage, load])

  if (!canManage) {
    return (
      <div className="rounded-[var(--pp-radius-md)] border border-pp-danger/40 bg-pp-danger-soft p-4">
        <h1 className="text-pp-lg font-semibold text-pp-danger">
          {t('common.accessDeniedTitle')}
        </h1>
        <p className="mt-1 text-pp-sm text-pp-fg-soft">
          {t('paymentConnectors.forbiddenDescription')}
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold text-pp-fg">{t('paymentConnectors.title')}</h1>
        <p className="text-sm text-pp-fg-muted">{t('paymentConnectors.description')}</p>
      </header>

      {loading && (
        <div className="flex items-center gap-2 text-pp-sm text-pp-fg-muted">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      )}

      {loadError && (
        <p role="alert" className="text-pp-sm text-pp-danger">
          {loadError}
        </p>
      )}

      {forbidden && (
        <p role="alert" className="text-pp-sm text-pp-danger">
          {t('common.forbiddenError')}
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {entries.map((entry) => (
          <ProviderCard key={entry.provider} entry={entry} onChanged={load} />
        ))}
      </div>
    </div>
  )
}

function ProviderCard({ entry, onChanged }: { entry: ProviderEntry; onChanged: () => Promise<void> }) {
  const t = useTranslations('settings')
  const [label, setLabel] = useState(entry.connection?.label ?? '')
  const [drafts, setDrafts] = useState<Record<Mode, ModeDraft>>({
    sandbox: { ...EMPTY_DRAFT },
    live: { ...EMPTY_DRAFT },
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<string | null>(null)

  const connection = entry.connection
  const mode: Mode = connection?.mode ?? 'sandbox'

  // The badge tells that the environment the company runs with has its
  // credentials. A connection whose keys were cleared is not connected any
  // more, and the other environment says nothing about this one.
  const modeConfigured = connection
    ? mode === 'live'
      ? connection.live.configured
      : connection.sandbox.configured
    : false

  async function call(path: string, init: RequestInit): Promise<boolean> {
    const res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    })
    if (res.ok) return true

    const payload = await res.json().catch(() => null)
    const key = errorMessageKey(payload?.code)
    const message = key
      ? t(key as Parameters<typeof t>[0])
      : typeof payload?.error === 'string'
        ? payload.error
        : t('common.unknownError')
    toast.error(message)
    return false
  }

  async function handleConnect() {
    setBusy('connect')
    try {
      const ok = await call('/api/settings/payment-connectors', {
        method: 'POST',
        body: JSON.stringify({ provider: entry.provider, label: label.trim() || undefined }),
      })
      if (ok) {
        // The connection carries no key yet: the message says what was done,
        // and not that the company can pay already.
        toast.success(t('paymentConnectors.connectionCreated'))
        await onChanged()
      }
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function handleSaveLabel() {
    if (!connection) return
    setBusy('label')
    try {
      const ok = await call(`/api/settings/payment-connectors/${connection.id}`, {
        method: 'PUT',
        body: JSON.stringify({ label: label.trim() }),
      })
      if (ok) {
        toast.success(t('common.save'))
        await onChanged()
      }
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function handleModeChange(next: boolean) {
    if (!connection) return
    setBusy('mode')
    try {
      const ok = await call(`/api/settings/payment-connectors/${connection.id}/mode`, {
        method: 'PUT',
        body: JSON.stringify({ mode: next ? 'live' : 'sandbox' }),
      })
      if (ok) {
        toast.success(t('common.save'))
        await onChanged()
      }
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function handleSaveCredentials(target: Mode) {
    if (!connection) return
    const draft = drafts[target]
    setBusy(`credentials-${target}`)
    try {
      const ok = await call(`/api/settings/payment-connectors/${connection.id}/credentials`, {
        method: 'PUT',
        body: JSON.stringify({
          mode: target,
          apiKey: draft.apiKey.trim() || undefined,
          webhookSecret: draft.webhookSecret.trim() || undefined,
          merchantId: draft.merchantId.trim() || undefined,
        }),
      })
      if (ok) {
        toast.success(t('paymentConnectors.saved'))
        // A result of a test belongs to the credentials it tested: new ones are untested.
        setTestResult(null)
        setDrafts((current) => ({ ...current, [target]: { ...EMPTY_DRAFT } }))
        await onChanged()
      }
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function handleClearCredentials(target: Mode) {
    if (!connection) return
    setBusy(`clear-${target}`)
    try {
      const ok = await call(
        `/api/settings/payment-connectors/${connection.id}/credentials?mode=${target}`,
        { method: 'DELETE' },
      )
      if (ok) {
        toast.success(t('paymentConnectors.cleared'))
        setTestResult(null)
        setDrafts((current) => ({ ...current, [target]: { ...EMPTY_DRAFT } }))
        await onChanged()
      }
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  async function handleTest(target: Mode) {
    if (!connection) return
    setBusy(`test-${target}`)
    setTestResult(null)
    try {
      const res = await fetch(`/api/settings/payment-connectors/${connection.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: target }),
      })
      const payload = await res.json().catch(() => null)
      if (!res.ok) {
        const key = errorMessageKey(payload?.code)
        toast.error(
          key
            ? t(key as Parameters<typeof t>[0])
            : typeof payload?.error === 'string'
              ? payload.error
              : t('paymentConnectors.testError'),
        )
        return
      }
      if (payload?.outcome === 'accepted') {
        setTestResult(t('paymentConnectors.testAccepted'))
      } else if (payload?.outcome === 'rejected') {
        setTestResult(t('paymentConnectors.testRejected'))
      } else {
        setTestResult(t('paymentConnectors.testNotVerified'))
      }
      await onChanged()
    } catch {
      toast.error(t('common.networkError'))
    } finally {
      setBusy(null)
    }
  }

  const blocked = !entry.visible || entry.visibilityUnknown

  // The result of the last test, in the words of the screen: the answer of
  // the provider is never shown, only what it meant.
  const lastTestOutcomeLabel =
    connection?.lastTestOk === true
      ? t('paymentConnectors.lastTestOutcome.accepted')
      : connection?.lastTestOk === false
        ? t('paymentConnectors.lastTestOutcome.rejected')
        : t('paymentConnectors.lastTestOutcome.notVerified')

  return (
    <section className="rounded-[var(--pp-radius-lg)] border border-pp-border bg-pp-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[var(--pp-radius-md)] bg-pp-accent-soft text-pp-accent-soft-fg">
            <CreditCard className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 className="text-pp-base font-semibold text-pp-fg">
              {providerName(entry.provider)}
            </h2>
            <p className="text-pp-xs text-pp-fg-muted">
              {t(`paymentConnectors.providers.${entry.provider}.description` as Parameters<typeof t>[0])}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {entry.visibilityUnknown ? (
            <Badge tone="warning" dot>
              {t('paymentConnectors.visibilityUnknown')}
            </Badge>
          ) : entry.visible ? (
            <Badge tone="success" dot>
              {t('paymentConnectors.available')}
            </Badge>
          ) : (
            <Badge tone="neutral" dot>
              {t('paymentConnectors.hidden')}
            </Badge>
          )}
          {connection && modeConfigured && (
            <Badge tone="accent">{t('paymentConnectors.connected')}</Badge>
          )}
        </div>
      </div>

      {entry.visibilityUnknown && (
        <p
          role="status"
          className="mt-3 flex items-start gap-2 rounded-[var(--pp-radius-md)] border border-pp-warning bg-pp-warning-soft px-3 py-2 text-pp-xs text-pp-warning"
        >
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('paymentConnectors.visibilityUnknownDescription')}</span>
        </p>
      )}

      {!entry.visible && !entry.visibilityUnknown && (
        <p
          role="status"
          className="mt-3 flex items-start gap-2 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2 px-3 py-2 text-pp-xs text-pp-fg-muted"
        >
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('paymentConnectors.hiddenDescription')}</span>
        </p>
      )}

      {!connection ? (
        <div className="mt-4 space-y-3">
          <Field>
            <FieldLabel>{t('paymentConnectors.label')}</FieldLabel>
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('paymentConnectors.labelPlaceholder')}
              maxLength={100}
              disabled={blocked}
            />
            <FieldDescription>{t('paymentConnectors.labelDescription')}</FieldDescription>
          </Field>

          <Button
            type="button"
            onClick={() => void handleConnect()}
            disabled={blocked || busy === 'connect'}
            className="min-h-[44px] w-full sm:w-auto"
          >
            {busy === 'connect' ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <Plug className="size-4" aria-hidden="true" />
            )}
            <span>{t('paymentConnectors.connect')}</span>
          </Button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <Field>
            <FieldLabel>{t('paymentConnectors.label')}</FieldLabel>
            <Input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('paymentConnectors.labelPlaceholder')}
              maxLength={100}
            />
            <FieldDescription>{t('paymentConnectors.labelDescription')}</FieldDescription>
          </Field>
          <Button
            type="button"
            data-variant="secondary"
            onClick={() => void handleSaveLabel()}
            disabled={busy === 'label'}
            className="min-h-[44px]"
          >
            <span>{t('paymentConnectors.saveLabel')}</span>
          </Button>

          {/* The mode the company runs with. */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--pp-radius-md)] border border-pp-border bg-pp-surface-2 px-3 py-3">
            <div className="min-w-0">
              <p className="text-pp-sm font-medium text-pp-fg">{t('paymentConnectors.liveEnvironment')}</p>
              <p className="text-pp-xs text-pp-fg-muted">
                {t('paymentConnectors.liveEnvironmentDescription')}
              </p>
            </div>
            <Switch
              checked={mode === 'live'}
              onCheckedChange={(next) => void handleModeChange(next)}
              disabled={busy === 'mode'}
              aria-label={t('paymentConnectors.liveEnvironment')}
              className="min-h-[44px] min-w-[44px] shrink-0"
            >
              <SwitchThumb />
            </Switch>
          </div>

          <p className="text-pp-xs text-pp-fg-muted">
            {t('paymentConnectors.baseCurrency')}: <bdi dir="ltr">{connection.baseCurrency}</bdi>
          </p>

          {(['sandbox', 'live'] as Mode[]).map((target) => (
            <ModeSection
              key={target}
              target={target}
              provider={entry.provider}
              state={target === 'live' ? connection.live : connection.sandbox}
              draft={drafts[target]}
              onDraftChange={(next) =>
                setDrafts((current) => ({ ...current, [target]: next }))
              }
              busy={busy}
              onSave={() => void handleSaveCredentials(target)}
              onClear={() => void handleClearCredentials(target)}
              onTest={() => void handleTest(target)}
            />
          ))}

          {testResult && (
            <p role="status" className="text-pp-xs text-pp-fg-soft">
              {testResult}
            </p>
          )}

          {connection.lastTestedAt && (
            <p className="text-pp-xs text-pp-fg-muted">
              {t('paymentConnectors.lastTest')}:{' '}
              <bdi dir="ltr">{new Date(connection.lastTestedAt).toLocaleString()}</bdi>
              {' · '}
              {lastTestOutcomeLabel}
              {' · '}
              {connection.lastTestMode === 'live'
                ? t('paymentConnectors.mode.live')
                : t('paymentConnectors.mode.sandbox')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

function ModeSection({
  target,
  provider,
  state,
  draft,
  onDraftChange,
  busy,
  onSave,
  onClear,
  onTest,
}: {
  target: Mode
  provider: string
  state: ConnectorModeState
  draft: ModeDraft
  onDraftChange: (draft: ModeDraft) => void
  busy: string | null
  onSave: () => void
  onClear: () => void
  onTest: () => void
}) {
  const t = useTranslations('settings')
  const title = target === 'live' ? t('paymentConnectors.mode.live') : t('paymentConnectors.mode.sandbox')
  const needsWebhookSecret = provider !== 'tap'

  return (
    <div className="space-y-3 rounded-[var(--pp-radius-md)] border border-pp-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-pp-sm font-semibold text-pp-fg">{title}</h3>
        <Badge tone={state.configured ? 'success' : 'neutral'} dot>
          {state.configured ? (
            state.last4 ? (
              <span>
                {t('paymentConnectors.set')} · <bdi dir="ltr">••••{state.last4}</bdi>
              </span>
            ) : (
              t('paymentConnectors.set')
            )
          ) : (
            t('paymentConnectors.notSet')
          )}
        </Badge>
      </div>

      <Field>
        <FieldLabel>{t('paymentConnectors.apiKey')}</FieldLabel>
        <Input
          type="password"
          autoComplete="off"
          value={draft.apiKey}
          onChange={(event) => onDraftChange({ ...draft, apiKey: event.target.value })}
          placeholder={state.configured ? t('paymentConnectors.keepValue') : ''}
        />
        <FieldDescription>{t('paymentConnectors.apiKeyDescription')}</FieldDescription>
        <FieldError />
      </Field>

      {needsWebhookSecret && (
        <Field>
          <FieldLabel>{t('paymentConnectors.webhookSecret')}</FieldLabel>
          <Input
            type="password"
            autoComplete="off"
            value={draft.webhookSecret}
            onChange={(event) =>
              onDraftChange({ ...draft, webhookSecret: event.target.value })
            }
            placeholder={state.configured ? t('paymentConnectors.keepValue') : ''}
          />
          <FieldDescription>{t('paymentConnectors.webhookSecretDescription')}</FieldDescription>
          <FieldError />
        </Field>
      )}

      <Field>
        <FieldLabel>{t('paymentConnectors.merchantId')}</FieldLabel>
        <Input
          value={draft.merchantId}
          onChange={(event) => onDraftChange({ ...draft, merchantId: event.target.value })}
          placeholder={t('paymentConnectors.optional')}
        />
        <FieldDescription>{t('paymentConnectors.merchantIdDescription')}</FieldDescription>
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={onSave}
          disabled={busy === `credentials-${target}`}
          className="min-h-[44px]"
        >
          <span>{t('paymentConnectors.saveCredentials')}</span>
        </Button>
        <Button
          type="button"
          data-variant="secondary"
          onClick={onTest}
          disabled={!state.configured || busy === `test-${target}`}
          className="min-h-[44px]"
        >
          <span>{t('paymentConnectors.test')}</span>
        </Button>
        <Button
          type="button"
          data-variant="secondary"
          onClick={onClear}
          disabled={!state.configured || busy === `clear-${target}`}
          className="min-h-[44px]"
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          <span>{t('paymentConnectors.clear')}</span>
        </Button>
      </div>
    </div>
  )
}
