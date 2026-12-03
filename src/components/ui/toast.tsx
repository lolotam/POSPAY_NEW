'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

function toastSignature(t: Pick<Toast, 'type' | 'message'>) {
  return `${t.type}\0${t.message}`
}

// Clear module-level announcement tracking whenever a record leaves the store.
useToastStore.subscribe((state) => {
  const activeIds = new Set(state.toasts.map((t) => t.id))
  for (const id of announcedToastSignatures.keys()) {
    if (!activeIds.has(id)) {
      announcedToastSignatures.delete(id)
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
) {
  const storeIds = new Set(storeToasts.map((t) => t.id))
  const sdkMap = new Map(sdkToaster.toasts().map((t) => [t.id, t]))

  for (const sdkToast of sdkToaster.toasts()) {
    if (!storeIds.has(sdkToast.id)) {
      suppressedAnnouncementIds.delete(sdkToast.id)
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
        // Already announced by an earlier mount; render visibly without re-announcing.
        suppressedAnnouncementIds.add(t.id)
      } else {
        suppressedAnnouncementIds.delete(t.id)
        announcedToastSignatures.set(t.id, signature)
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
      announcedToastSignatures.set(t.id, signature)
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
  const align = usePanelAlign('legacy', 'right', 'end')
  const suppressStoreRemovalRef = useRef(new Set<string>())

  useLayoutEffect(() => {
    reconcileToasts(sdkToaster, toasts, suppressStoreRemovalRef.current, suppressedAnnouncementIds)
  }, [sdkToaster, toasts, suppressedAnnouncementIds])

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

        return (
          <SdkToast
            className={cn(
              'flex flex-nowrap items-center gap-2 px-3 py-2 rounded border shadow-lg animate-slide-in pointer-events-auto',
              colorMap[toastType],
            )}
          >
            <ToastExpiryTimer id={item.id} duration={duration} onExpire={removeToast} />
            <Icon size={16} className={cn('shrink-0', iconColorMap[toastType])} aria-hidden="true" />
            <SdkToastTitle
              render={<p />}
              aria-hidden={suppressedAnnouncementIds.has(item.id) ? 'true' : undefined}
              className="m-0 flex-1 text-xs font-medium"
            />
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
