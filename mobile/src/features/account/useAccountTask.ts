import { useLayoutEffect, useRef, useState } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'

const ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  'bad-request': 'account.badRequest',
  'bridge-unavailable': 'failure.bridgeUnavailable',
  conflict: 'account.conflict',
  denied: 'account.denied',
  'invalid-credentials': 'failure.invalidCredentials',
  'invalid-link': 'account.linkInvalid',
  'invalid-response': 'failure.invalidResponse',
  'session-ended': 'notice.sessionEnded',
  throttled: 'failure.throttled',
  'unsupported-version': 'failure.unsupportedVersion',
}

export function accountError(failure: BridgeFailure): MessageKey {
  return ERRORS[failure] ?? 'failure.unreachable'
}

export function useAccountTask() {
  const { controller } = useSession()
  const active = useRef(false)
  const running = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<MessageKey | null>(null)

  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  async function run<T>(request: () => Promise<BridgeResult<T>>, onSuccess: (value: T) => void) {
    const snapshot = controller.getSnapshot()
    if (!active.current || snapshot.inactive || snapshot.busy !== null || running.current) return
    running.current = true
    setPending(true)
    setError(null)
    const result = await request()
    if (!active.current) return
    running.current = false
    setPending(false)
    if (controller.getSnapshot().revision !== snapshot.revision) return
    if (result.ok) onSuccess(result.value)
    else if (result.failure === 'session-ended' && snapshot.phase === 'authenticated') void controller.revalidate()
    else setError(accountError(result.failure))
  }

  return { run, pending, error, setError }
}

export function useNativeBack(enabled: boolean, onBack: () => void) {
  useLayoutEffect(() => {
    if (!enabled) return
    const back = (event: Event) => {
      event.preventDefault()
      onBack()
    }
    document.addEventListener('pospay-back', back)
    return () => document.removeEventListener('pospay-back', back)
  }, [enabled, onBack])
}
