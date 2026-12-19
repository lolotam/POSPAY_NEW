'use client'

import { useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { create } from 'zustand'
import {
  Toast as SdkToast,
  ToastClose as SdkToastClose,
  ToastRegion as SdkToastRegion,
  ToastTitle as SdkToastTitle,
  createToaster,
} from '@ui-sdk/react/toast'
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react'
import { cn } from '@/lib/utils'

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

// Module-level toaster + store reconciliation so each store record is added once
// and removed when it leaves the store. SdkToastRegion tracks announced IDs per
// mounted region instance, so remounting ToastContainer re-announces active
// records (matching legacy role="alert" remount behaviour) without interception.
const sdkToaster = createToaster<React.ReactNode>()
const suppressStoreRemoval = new Set<string>()
const closingFromSdk = new Set<string>()

function reconcileToasts(storeToasts: Toast[]) {
  const storeIds = new Set(storeToasts.map((t) => t.id))
  const sdkMap = new Map(sdkToaster.toasts().map((t) => [t.id, t]))

  for (const sdkToast of sdkToaster.toasts()) {
    if (!storeIds.has(sdkToast.id) && !closingFromSdk.has(sdkToast.id)) {
      suppressStoreRemoval.add(sdkToast.id)
      try {
        sdkToaster.dismiss(sdkToast.id)
      } finally {
        suppressStoreRemoval.delete(sdkToast.id)
      }
    }
  }

  for (const t of storeToasts) {
    // The SDK is still removing its record with this id; the follow-up pass
    // queued in `onDismiss` adds the store record once that removal is done.
    if (closingFromSdk.has(t.id)) continue
    const existing = sdkMap.get(t.id)
    if (!existing) {
      sdkToaster[t.type](t.message, {
        id: t.id,
        duration: Infinity,
        priority: 'assertive',
        onDismiss: ({ reason }) => {
          if (reason === 'imperative' || suppressStoreRemoval.has(t.id)) {
            return
          }
          closingFromSdk.add(t.id)
          try {
            useToastStore.getState().removeToast(t.id)
          } finally {
            // Reconcile again after the SDK has removed its record, so a store
            // record re-added under the same id during this dismissal shows.
            queueMicrotask(() => {
              closingFromSdk.delete(t.id)
              reconcileToasts(useToastStore.getState().toasts)
            })
          }
        },
      })
    } else if (existing.title !== t.message || existing.type !== t.type) {
      sdkToaster.update(t.id, {
        title: t.message,
        type: t.type,
        duration: Infinity,
        priority: 'assertive',
      })
    }
  }
}

reconcileToasts(useToastStore.getState().toasts)
useToastStore.subscribe((state) => {
  reconcileToasts(state.toasts)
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
    if (duration === undefined || duration === 0) return
    // Legacy passed the duration straight to setTimeout, which runs a
    // non-finite delay (Infinity, NaN) at once; only `0` persists.
    const delay = Number.isFinite(duration) ? Math.max(0, duration) : 0
    const timer = setTimeout(() => {
      onExpire(id)
    }, delay)
    return () => clearTimeout(timer)
  }, [id, duration, onExpire])

  return null
}

export function ToastContainer() {
  const t = useTranslations('ui')
  const toasts = useToastStore((state) => state.toasts)
  const removeToast = useToastStore((state) => state.removeToast)
  const durationById = new Map(toasts.map((t) => [t.id, t.duration]))

  return (
    <SdkToastRegion
      toaster={sdkToaster}
      side="bottom"
      align="end"
      expanded
      maxVisible={Number.MAX_SAFE_INTEGER}
      // On a phone the toast sits at the top: at the bottom it covered the
      // actions of the cart (Pay Bill), which is the one button the person
      // of the register has to press (round 9). From the tablet upwards the
      // region stays at the bottom, where it was.
      className="fixed top-3 bottom-auto end-4 start-auto m-0 w-[calc(100vw-2rem)] max-w-sm z-[100] pointer-events-none md:top-auto md:bottom-4"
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
              className="m-0 flex-1 text-xs font-medium"
            />
            <SdkToastClose
              aria-label={t('toast.dismiss')}
              onMouseDown={(e) => e.preventDefault()}
              className="relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-0.5 text-current hover:text-current hover:bg-black/5 rounded transition-colors"
            >
              <X size={14} aria-hidden="true" />
            </SdkToastClose>
          </SdkToast>
        )
      }}
    </SdkToastRegion>
  )
}
