import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input, InputClear, InputGroup } from '@ui-sdk/react/input'
import { useState } from 'react'
import { stripControlCharacters } from '../../api/bridge'
import { INPUT_LIMITS } from '../../api/protocol'
import { nativeCameraBridge } from '../../device/camera'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { CameraIcon, LoaderCircleIcon, ScanBarcodeIcon, XIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Panel } from '../shell/Panel'

type PermissionMessage = Extract<MessageKey, 'camera.granted' | 'camera.denied' | 'camera.unavailable'>

export function DeviceCheck() {
  const { t } = useI18n()
  const { controller } = useSession()
  const [permission, setPermission] = useState<PermissionMessage | null>(null)
  const [barcode, setBarcode] = useState('')

  async function requestCamera() {
    const isCurrentSession = controller.capture()
    if (!isCurrentSession()) return
    setPermission(null)
    const result = await nativeCameraBridge.requestPermission()
    if (!isCurrentSession()) return
    setPermission(result.ok ? (result.value.granted ? 'camera.granted' : 'camera.denied') : 'camera.unavailable')
  }

  return (
    <div className="device-grid">
      <Panel title={t('camera.title')} description={t('camera.description')} icon={<CameraIcon className="size-6" />} tone="orange">
        <Button
          className="action action-secondary self-start"
          onClick={requestCamera}
          pendingAnnouncement={t('camera.requesting')}
          data-agent-confirm={t('camera.action')}
        >
          <CameraIcon data-show="idle" className="size-5" />
          <LoaderCircleIcon data-show="pending" className="spinner size-5" />
          {t('camera.action')}
        </Button>
        {permission && <Notice tone={permission === 'camera.granted' ? 'success' : 'warning'} message={t(permission)} />}
      </Panel>
      <Panel title={t('manual.title')} description={t('manual.description')} icon={<ScanBarcodeIcon className="size-6" />}>
        <Field name="barcode" className="form-field">
          <FieldLabel>{t('manual.field')}</FieldLabel>
          <InputGroup className="text-group">
            <Input
              className="text-control"
              dir="ltr"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              maxLength={INPUT_LIMITS.barcode}
              value={barcode}
              onValueChange={(value) => setBarcode(stripControlCharacters(value).slice(0, INPUT_LIMITS.barcode))}
            />
            <InputClear className="input-action" aria-label={t('manual.clear')}>
              <XIcon className="size-5" />
            </InputClear>
          </InputGroup>
        </Field>
      </Panel>
    </div>
  )
}
