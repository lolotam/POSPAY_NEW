'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import {
  Toast as SdkToast,
  ToastClose as SdkToastClose,
  ToastRegion as SdkToastRegion,
  ToastTitle as SdkToastTitle,
  createToaster,
  type Toaster,
} from '@ui-sdk/react/toast'
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import { usePanelAlign } from '@/lib/ui/use-panel-align'

type ToastType = 'success' | 'error' | 'warning' | 'info'

interface Toast {
  id: string
  type: ToastType
  message: string
  duration?: number
}

interface ToastStore {
  toasts: Toast[]
  addToast: (type: ToastType, message: string, duration?: number) => void
  removeToast: (id: string) => void
}

let nextToastSuffix = 0

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],
  addToast: (type, message, duration = 4000) => {
    set((state) => {
      let id = Math.random().toString(36).substring(2, 9)
      if (state.toasts.some((t) => t.id === id)) {
        id = `${id}-${++nextToastSuffix}`
      }
      return {
        toasts: [...state.toasts, { id, type, message, duration }],
      }
    })
  },
  removeToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }))
  },
}))

const announcedToastSignatures = new Map<string, string>()
const reconciledToastSignatures = new Map<string, string>()
const deliveredListeners = new Set<() => void>()
const hookedAnnouncers = new WeakSet<Element>()
let announcerBodyObserver: MutationObserver | null = null

function toastSignature(t: Pick<Toast, 'type' | 'message'>) {
  return `${t.type}\0${t.message}`
}

function joinSentences(texts: string[]): string {
  return texts.reduce(
    (all, text) => (all ? `${all}${/[.!?…。！？]$/u.test(all) ? ' ' : '. '}${text}` : text),
    '',
  )
}

/**
 * Matches a delivered live-region string back to reconciled, unannounced store
 * records in SDK announcement order (newest first, falling back to oldest for
 * identical single messages).
 */
function matchDeliveredToasts(deliveredText: string, candidates: Toast[]): Toast[] {
  const trimmed = deliveredText.trim()
  if (!trimmed || candidates.length === 0) return []

  const exactSingle = candidates.find((t) => t.message.trim() === trimmed)
  if (exactSingle) return [exactSingle]

  const newestFirst = [...candidates].reverse()
  if (joinSentences(newestFirst.map((t) => t.message.trim())) === trimmed) {
    return candidates
  }

  function findSubset(idx: number, built: string, chosen: Toast[]): Toast[] | null {
    if (built === trimmed) return chosen
    if (idx >= newestFirst.length || built.length >= trimmed.length) return null

    // Prefer older matching records first when newer duplicates were queued later.
    const withoutCurrent = findSubset(idx + 1, built, chosen)
    if (withoutCurrent) return withoutCurrent

    const msg = newestFirst[idx].message.trim()
    const nextBuilt = built
      ? `${built}${/[.!?…。！？]$/u.test(built) ? ' ' : '. '}${msg}`
      : msg
    const boundary = trimmed[nextBuilt.length]
    if (
      trimmed.startsWith(nextBuilt) &&
      (nextBuilt.length === trimmed.length || boundary === '.' || boundary === ' ')
    ) {
      return findSubset(idx + 1, nextBuilt, [...chosen, newestFirst[idx]])
    }
    return null
  }

  return findSubset(0, '', []) ?? []
}

function markDeliveredAnnouncement(deliveredText: string) {
  const candidates = useToastStore.getState().toasts.filter((t) => {
    const signature = toastSignature(t)
    return (
      reconciledToastSignatures.get(t.id) === signature &&
      announcedToastSignatures.get(t.id) !== signature &&
      t.message.trim().length > 0
    )
  })

  const matched = matchDeliveredToasts(deliveredText, candidates)
  if (matched.length === 0) return

  for (const t of matched) {
    announcedToastSignatures.set(t.id, toastSignature(t))
  }
  for (const listener of deliveredListeners) {
    listener()
  }
}

function hookAnnouncerNode(node: Element) {
  if (hookedAnnouncers.has(node)) return
  hookedAnnouncers.add(node)

  const protoDesc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')
  if (!protoDesc?.get || !protoDesc?.set) return

  // Intercept in the exact tick the SDK writes live-region text so remounts
  // before or between deferred timers cannot double-announce or drop delivery.
  Object.defineProperty(node, 'textContent', {
    configurable: true,
    get() {
      return protoDesc.get!.call(this)
    },
    set(value: string) {
      protoDesc.set!.call(this, value)
      if (typeof value === 'string' && value.trim()) {
        markDeliveredAnnouncement(value)
      }
    },
  })
}

function ensureAnnouncerObserver() {
  if (typeof document === 'undefined') return
  document.querySelectorAll('[data-ui-sdk-announcer]').forEach(hookAnnouncerNode)
  if (!announcerBodyObserver && document.body && typeof MutationObserver !== 'undefined') {
    announcerBodyObserver = new MutationObserver((records) => {
      for (const record of records) {
        for (const added of Array.from(record.addedNodes)) {
          if (added.nodeType === 1) {
            const el = added as Element
            if (el.hasAttribute('data-ui-sdk-announcer')) {
              hookAnnouncerNode(el)
            }
            el.querySelectorAll('[data-ui-sdk-announcer]').forEach(hookAnnouncerNode)
          }
        }
      }
    })
    announcerBodyObserver.observe(document.body, { childList: true })
  }
}

// Clear module-level announcement tracking whenever a record leaves the store.
useToastStore.subscribe((state) => {
  const activeIds = new Set(state.toasts.map((t) => t.id))
  for (const id of announcedToastSignatures.keys()) {
    if (!activeIds.has(id)) {
      announcedToastSignatures.delete(id)
    }
  }
  for (const id of reconciledToastSignatures.keys()) {
    if (!activeIds.has(id)) {
      reconciledToastSignatures.delete(id)
    }
  }
})

// Helper functions for easy access
export const toast = {
  success: (message: string, duration?: number) => useToastStore.getState().addToast('success', message, duration),
  error: (message: string, duration?: number) => useToastStore.getState().addToast('error', message, duration),
  warning: (message: string, duration?: number) => useToastStore.getState().addToast('warning', message, duration),
  info: (message: string, duration?: number) => useToastStore.getState().addToast('info', message, duration),
}

const iconMap = {
  success: CheckCircle,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
}

const colorMap = {
  success: 'bg-green-50 dark:bg-green-900/30 border-green-200 dark:border-green-800 text-green-800 dark:text-green-200',
  error: 'bg-red-50 dark:bg-red-900/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200',
  warning: 'bg-yellow-50 dark:bg-yellow-900/30 border-yellow-200 dark:border-yellow-800 text-yellow-800 dark:text-yellow-200',
  info: 'bg-blue-50 dark:bg-blue-900/30 border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-200',
}

const iconColorMap = {
  success: 'text-green-500 dark:text-green-400',
  error: 'text-red-500 dark:text-red-400',
  warning: 'text-yellow-500 dark:text-yellow-400',
  info: 'text-blue-500 dark:text-blue-400',
}

/**
 * Reconciles the authoritative Zustand toast queue into a dedicated ui-sdk
 * toaster using infinite SDK duration so legacy mount timers remain sole owner
 * of wall-clock expiry.
 */
function reconcileToasts(
  sdkToaster: Toaster<React.ReactNode>,
  storeToasts: Toast[],
  suppressStoreRemoval: Set<string>,
  suppressedAnnouncementIds: Set<string>,
  awaitingExternalDeliveryIds: Set<string>,
) {
  const storeIds = new Set(storeToasts.map((t) => t.id))
  const sdkMap = new Map(sdkToaster.toasts().map((t) => [t.id, t]))

  for (const sdkToast of sdkToaster.toasts()) {
    if (!storeIds.has(sdkToast.id)) {
      suppressedAnnouncementIds.delete(sdkToast.id)
      awaitingExternalDeliveryIds.delete(sdkToast.id)
      suppressStoreRemoval.add(sdkToast.id)
      try {
        sdkToaster.dismiss(sdkToast.id)
      } finally {
        suppressStoreRemoval.delete(sdkToast.id)
      }
    }
  }

  for (const t of storeToasts) {
    const signature = toastSignature(t)
    const existing = sdkMap.get(t.id)
    if (!existing) {
      if (announcedToastSignatures.get(t.id) === signature) {
        // Already delivered by an earlier mount; render visibly without re-announcing.
        suppressedAnnouncementIds.add(t.id)
        awaitingExternalDeliveryIds.delete(t.id)
      } else {
        suppressedAnnouncementIds.delete(t.id)
        if (reconciledToastSignatures.get(t.id) === signature) {
          // An earlier mount already reconciled this record and may still deliver it.
          awaitingExternalDeliveryIds.add(t.id)
        } else {
          awaitingExternalDeliveryIds.delete(t.id)
          reconciledToastSignatures.set(t.id, signature)
        }
      }
      sdkToaster[t.type](t.message, {
        id: t.id,
        duration: Infinity,
        priority: 'assertive',
        onDismiss: ({ reason }) => {
          if (reason === 'imperative' || suppressStoreRemoval.has(t.id)) {
            return
          }
          useToastStore.getState().removeToast(t.id)
        },
      })
    } else if (existing.title !== t.message || existing.type !== t.type) {
      suppressedAnnouncementIds.delete(t.id)
      awaitingExternalDeliveryIds.delete(t.id)
      reconciledToastSignatures.set(t.id, signature)
      sdkToaster.update(t.id, {
        title: t.message,
        type: t.type,
        duration: Infinity,
        priority: 'assertive',
      })
    }
  }
}

/**
 * Preserves the legacy wall-clock expiry timer per mounted toast item without
 * pausing on hover or focus.
 */
function ToastExpiryTimer({
  id,
  duration,
  onExpire,
}: {
  id: string
  duration: number | undefined
  onExpire: (id: string) => void
}) {
  useEffect(() => {
    if (duration === undefined || duration === 0 || !Number.isFinite(duration)) return
    const timer = setTimeout(() => {
      onExpire(id)
    }, Math.max(0, duration))
    return () => clearTimeout(timer)
  }, [id, duration, onExpire])

  return null
}

export function ToastContainer() {
  const toasts = useToastStore((state) => state.toasts)
  const removeToast = useToastStore((state) => state.removeToast)
  const [sdkToaster] = useState(() => createToaster<React.ReactNode>())
  const [suppressedAnnouncementIds] = useState(() => new Set<string>())
  const [awaitingExternalDeliveryIds] = useState(() => new Set<string>())
  const [, setAnnouncementTick] = useState(0)
  const align = usePanelAlign('legacy', 'right', 'end')
  const suppressStoreRemovalRef = useRef(new Set<string>())

  useLayoutEffect(() => {
    const onDelivered = () => {
      let changed = false
      const currentToasts = useToastStore.getState().toasts
      for (const id of awaitingExternalDeliveryIds) {
        const storeToast = currentToasts.find((t) => t.id === id)
        if (storeToast && announcedToastSignatures.get(id) === toastSignature(storeToast)) {
          suppressedAnnouncementIds.add(id)
          awaitingExternalDeliveryIds.delete(id)
          changed = true
        }
      }
      if (changed) {
        flushSync(() => {
          setAnnouncementTick((tick) => tick + 1)
        })
      }
    }
    deliveredListeners.add(onDelivered)
    return () => {
      deliveredListeners.delete(onDelivered)
    }
  }, [awaitingExternalDeliveryIds, suppressedAnnouncementIds])

  useLayoutEffect(() => {
    ensureAnnouncerObserver()
    reconcileToasts(
      sdkToaster,
      toasts,
      suppressStoreRemovalRef.current,
      suppressedAnnouncementIds,
      awaitingExternalDeliveryIds,
    )
  }, [sdkToaster, toasts, suppressedAnnouncementIds, awaitingExternalDeliveryIds])

  const durationById = new Map(toasts.map((t) => [t.id, t.duration]))

  return (
    <SdkToastRegion
      toaster={sdkToaster}
      side="bottom"
      align={align}
      expanded
      maxVisible={Number.MAX_SAFE_INTEGER}
      className="fixed bottom-4 right-4 left-auto m-0 w-[calc(100vw-2rem)] max-w-sm z-[100] pointer-events-none"
    >
      {(item) => {
        const toastType = (item.type in iconMap ? item.type : 'info') as ToastType
        const Icon = iconMap[toastType]
        const duration = durationById.get(item.id)
        const isSuppressed = suppressedAnnouncementIds.has(item.id)
        const titleId = `toast-title-${item.id}`

        return (
          <SdkToast
            aria-labelledby={isSuppressed ? titleId : undefined}
            className={cn(
              'flex flex-nowrap items-center gap-2 px-3 py-2 rounded border shadow-lg animate-slide-in pointer-events-auto',
              colorMap[toastType],
            )}
          >
            <ToastExpiryTimer id={item.id} duration={duration} onExpire={removeToast} />
            <Icon size={16} className={cn('shrink-0', iconColorMap[toastType])} aria-hidden="true" />
            {isSuppressed ? (
              <>
                <SdkToastTitle render={<span />} style={{ display: 'none' }}>
                  {''}
                </SdkToastTitle>
                <p id={titleId} className="m-0 flex-1 text-xs font-medium">
                  {item.title}
                </p>
              </>
            ) : (
              <SdkToastTitle
                render={<p />}
                className="m-0 flex-1 text-xs font-medium"
              />
            )}
            <SdkToastClose
              aria-label="Dismiss notification"
              onMouseDown={(e) => e.preventDefault()}
              className="relative h-auto w-auto p-0.5 text-current hover:text-current hover:bg-black/5 rounded transition-colors"
            >
              <X size={14} aria-hidden="true" />
            </SdkToastClose>
          </SdkToast>
        )
      }}
    </SdkToastRegion>
  )
}
