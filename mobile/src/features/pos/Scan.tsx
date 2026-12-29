import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useState, type KeyboardEvent } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { INPUT_LIMITS } from '../../api/protocol'
import { posBridge, type PosItem } from '../../api/pos'
import { nativeCameraBridge } from '../../device/camera'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { accountError } from '../account/useAccountTask'
import { LoaderCircleIcon, ScanBarcodeIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'

// What adding the looked-up item did to the cart: the existing quantity rules
// answer either way, and the scanner reports it in the cashier's words.
export type ScanAddOutcome = 'added' | 'out-of-stock'

type ScanNotice = { tone: 'success' | 'info' | 'warning' | 'error'; message: string }

// Lookup refusals the scanner phrases in its own words; the rest reuse the
// shared account wording.
const LOOKUP_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  'bad-request': 'pos.scan.unreadable',
  denied: 'pos.denied',
  'not-found': 'pos.scan.notFound',
}

/**
 * Item entry through the native camera and the barcode field (037-G FR-019,
 * T043). The scan runs only behind the explicit button and reports its
 * current result as it arrives — a denial, an unsupported or unreadable
 * camera and a cancellation all leave the field in use, so an external
 * keyboard-mode scanner (typed characters plus Enter) and manual entry stay
 * available. The lookup is a live read under the current branch scope; a
 * refused barcode never changes the cart.
 */
export function ScanPanel({ disabled, onAdd, onSessionEnded }: {
  disabled: boolean
  onAdd: (item: PosItem) => ScanAddOutcome
  onSessionEnded: () => void
}) {
  const { t } = useI18n()
  const [barcode, setBarcode] = useState('')
  const [busy, setBusy] = useState<'scan' | 'lookup' | null>(null)
  const [notice, setNotice] = useState<ScanNotice | null>(null)

  const scanning = busy === 'scan'
  const locked = disabled || busy !== null

  function scanFailure(failure: BridgeFailure) {
    if (failure === 'session-ended') {
      onSessionEnded()
      return
    }
    if (failure === 'bridge-unavailable') {
      setNotice({ tone: 'warning', message: t('pos.scan.unsupported') })
      return
    }
    setNotice({ tone: 'error', message: t(accountError(failure)) })
  }

  async function runScan() {
    if (busy !== null) return
    setBusy('scan')
    setNotice(null)
    const result = await nativeCameraBridge.scan()
    setBusy(null)
    if (!result.ok) {
      scanFailure(result.failure)
      return
    }
    const scan = result.value
    switch (scan.status) {
      case 'cancelled':
        setNotice({ tone: 'info', message: t('pos.scan.cancelled') })
        return
      case 'denied':
        setNotice({ tone: 'warning', message: t('pos.scan.denied') })
        return
      case 'unsupported':
        setNotice({ tone: 'warning', message: t('pos.scan.unsupported') })
        return
      case 'unreadable':
        setNotice({ tone: 'warning', message: t('pos.scan.unreadable') })
        return
      case 'scanned':
        break
    }
    await runLookup(scan.barcode)
  }

  async function runLookup(raw: string) {
    if (busy !== null) return
    setBusy('lookup')
    setNotice(null)
    const result = await posBridge.lookup(raw)
    setBusy(null)
    if (!result.ok) {
      if (result.failure === 'session-ended') {
        onSessionEnded()
        return
      }
      const key = LOOKUP_ERRORS[result.failure] ?? accountError(result.failure)
      setNotice({ tone: result.failure === 'not-found' ? 'error' : 'warning', message: t(key) })
      return
    }
    const outcome = onAdd(result.value)
    setBarcode('')
    setNotice(outcome === 'added'
      ? { tone: 'success', message: t('pos.scan.added') }
      : { tone: 'warning', message: t('pos.scan.outOfStock') })
  }

  function submitManual() {
    if (locked) return
    if (barcode.trim().length === 0) return
    void runLookup(barcode)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    submitManual()
  }

  return (
    <section className="card pos-card" aria-labelledby="pos-scan-heading">
      <div className="pos-card-head">
        <span className="icon-tile icon-tile-teal"><ScanBarcodeIcon className="size-5" /></span>
        <h2 id="pos-scan-heading" className="text-lg font-semibold leading-snug">{t('pos.scan.title')}</h2>
      </div>
      <p className="text-pm-fg-soft">{t('pos.scan.note')}</p>
      <Button className="action action-primary justify-self-start" disabled={locked}
        data-pending={scanning ? '' : undefined} onClick={() => void runScan()}>
        {scanning && <LoaderCircleIcon className="spinner size-5" />}
        {t('pos.scan.button')}
      </Button>
      <form className="grid gap-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); submitManual() }}>
        <Field name="scanBarcode" className="form-field" disabled={locked}>
          <FieldLabel>{t('pos.scan.field')}</FieldLabel>
          <Input className="text-control text-ltr" type="text" inputMode="text" autoComplete="off" dir="ltr"
            enterKeyHint="search" spellCheck={false} maxLength={INPUT_LIMITS.barcode} value={barcode} onValueChange={setBarcode}
            onKeyDown={onKeyDown} />
        </Field>
      </form>
      {notice && <Notice tone={notice.tone} message={notice.message} />}
    </section>
  )
}
