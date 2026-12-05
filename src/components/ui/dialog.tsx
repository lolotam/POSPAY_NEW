'use client'

import * as React from 'react'
import { useCallback, useEffect, useInsertionEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
} from '@ui-sdk/react/dialog'
import { Button as SdkButton } from '@ui-sdk/react/button'
import {
  AlertTriangle,
  CheckCircle,
  Info,
  XCircle,
  X,
  HelpCircle,
  Trash2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { modalSizes, type ModalSize } from '@/lib/ui/tokens'

// ============================================
// DIALOG VARIANTS
// ============================================

export type DialogVariant = 'default' | 'danger' | 'warning' | 'success' | 'info'

const variantConfig = {
  default: {
    icon: HelpCircle,
    iconClass: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
    buttonClass: 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500',
  },
  danger: {
    icon: Trash2,
    iconClass: 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400',
    buttonClass: 'bg-red-600 hover:bg-red-700 focus:ring-red-500',
  },
  warning: {
    icon: AlertTriangle,
    iconClass: 'bg-yellow-100 text-yellow-600 dark:bg-yellow-900/30 dark:text-yellow-400',
    buttonClass: 'bg-yellow-600 hover:bg-yellow-700 focus:ring-yellow-500',
  },
  success: {
    icon: CheckCircle,
    iconClass: 'bg-green-100 text-green-600 dark:bg-green-900/30 dark:text-green-400',
    buttonClass: 'bg-green-600 hover:bg-green-700 focus:ring-green-500',
  },
  info: {
    icon: Info,
    iconClass: 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400',
    buttonClass: 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500',
  },
}

// ============================================
// SHARED DIALOG FOCUS LIFECYCLE
// ============================================

/**
 * Manages opener focus capture and initial/final focus resolution for
 * controlled Dialog overlays without delayed focus timers.
 */
function useDialogLifecycle(
  isOpen: boolean,
  initialFocusRef?: React.RefObject<HTMLElement | null>,
) {
  const contentRef = useRef<HTMLDivElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)

  const [prevOpen, setPrevOpen] = useState(isOpen)
  const [preserveInitialFocus, setPreserveInitialFocus] = useState(false)

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (!isOpen) {
      setPreserveInitialFocus(false)
    }
  }

  // Capture the active opener before React's commit phase runs child autoFocus.
  useInsertionEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const active = document.activeElement
      if (
        active instanceof HTMLElement &&
        active !== document.body &&
        !contentRef.current?.contains(active)
      ) {
        openerRef.current = active
      } else {
        openerRef.current = null
      }
    }
    wasOpenRef.current = isOpen
  }, [isOpen])

  // Preserve React commit-phase autoFocus without letting ui-sdk select() typed text.
  const setContentRef = useCallback(
    (el: HTMLDivElement | null) => {
      contentRef.current = el
      if (!el || !isOpen || initialFocusRef) return
      const active = el.ownerDocument.activeElement
      if (active instanceof HTMLElement && active !== el && el.contains(active)) {
        setPreserveInitialFocus(true)
      }
    },
    [isOpen, initialFocusRef],
  )

  useEffect(() => {
    if (!isOpen) {
      openerRef.current = null
    }
  }, [isOpen])

  const resolveInitialFocus = useCallback((): HTMLElement | undefined => {
    const content = contentRef.current
    if (!content) return undefined

    if (initialFocusRef) {
      const target = initialFocusRef.current
      if (target && !target.hasAttribute('disabled')) {
        return target
      }
      return content
    }

    // Honour explicit DOM autofocus attributes first.
    const domAutoFocus = content.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
    if (domAutoFocus) {
      return domAutoFocus
    }

    // Preserve a child focused by React's commit-phase autoFocus.
    const active = content.ownerDocument.activeElement
    if (active instanceof HTMLElement && active !== content && content.contains(active)) {
      return active
    }

    const focusableElements = content.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )
    for (const element of focusableElements) {
      if (!element.hasAttribute('aria-hidden')) {
        return element
      }
    }

    return content
  }, [initialFocusRef])

  const resolveFinalFocus = useCallback((): HTMLElement | undefined => {
    const opener = openerRef.current
    return opener && opener.isConnected ? opener : undefined
  }, [])

  return {
    setContentRef,
    initialFocus: preserveInitialFocus ? ('none' as const) : resolveInitialFocus,
    resolveFinalFocus,
  }
}

// ============================================
// BASE DIALOG COMPONENT
// ============================================

export interface DialogProps {
  isOpen: boolean
  onClose: () => void
  title?: string
  description?: string
  size?: ModalSize
  children?: React.ReactNode
  showCloseButton?: boolean
  closeOnBackdrop?: boolean
  closeOnEscape?: boolean
  className?: string
}

interface InternalDialogProps extends DialogProps {
  initialFocusRef?: React.RefObject<HTMLElement | null>
  preventClose?: boolean
}

function DialogBase({
  isOpen,
  onClose,
  title,
  description,
  size = 'md',
  children,
  showCloseButton = true,
  closeOnBackdrop = true,
  closeOnEscape = true,
  className,
  initialFocusRef,
  preventClose = false,
}: InternalDialogProps) {
  const t = useTranslations('ui')
  const { setContentRef, initialFocus, resolveFinalFocus } = useDialogLifecycle(
    isOpen,
    initialFocusRef,
  )

  return (
    <SdkDialog
      open={isOpen}
      modal
      closeOnOutsidePress={closeOnBackdrop}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (preventClose) {
            details.cancel()
            return
          }
          if (details.reason === 'swipe' || details.reason === 'back') {
            details.cancel()
            return
          }
          if (details.reason === 'outside-press' && !closeOnBackdrop) {
            details.cancel()
            return
          }
          if (details.reason === 'escape-key' && !closeOnEscape) {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <SdkDialogBackdrop className="fixed inset-0 z-50 bg-black/50 transition-opacity" />
      <SdkDialogContent
        ref={setContentRef}
        initialFocus={initialFocus}
        finalFocus={resolveFinalFocus}
        className={cn(
          'fixed inset-0 z-50 m-auto h-fit bg-white dark:bg-gray-800 rounded shadow-xl border-0 p-0 gap-0',
          'w-[calc(100%-2rem)] transform transition-all',
          modalSizes[size],
          className,
        )}
      >
        {/* Header */}
        {(title || showCloseButton) && (
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-700">
            {title && (
              <SdkDialogTitle className="m-0 text-base font-semibold text-gray-900 dark:text-white">
                {title}
              </SdkDialogTitle>
            )}
            {showCloseButton && (
              <SdkDialogClose
                className="h-auto w-auto border-0 bg-transparent p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded transition-colors"
                aria-label={t('dialog.closeDialog')}
              >
                <X size={18} className="size-[18px]" aria-hidden="true" />
              </SdkDialogClose>
            )}
          </div>
        )}

        {/* Description (if no children) */}
        {description && !children && (
          <div className="px-4 py-3">
            <SdkDialogDescription className="m-0 text-sm text-gray-600 dark:text-gray-300">
              {description}
            </SdkDialogDescription>
          </div>
        )}

        {/* Content */}
        {children}
      </SdkDialogContent>
    </SdkDialog>
  )
}

export function Dialog(props: DialogProps) {
  return <DialogBase {...props} />
}

// ============================================
// DIALOG CONTENT COMPONENTS
// ============================================

export function DialogContent({
  className,
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={cn('px-4 py-3', className)}>
      {children}
    </div>
  )
}

export function DialogFooter({
  className,
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'flex justify-end gap-2 px-4 py-3 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 rounded-b-lg',
        className,
      )}
    >
      {children}
    </div>
  )
}

// ============================================
// CONFIRM DIALOG COMPONENT
// ============================================

export interface ConfirmDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmText?: string
  cancelText?: string
  variant?: DialogVariant
  processing?: boolean
  /** @deprecated Use `processing` instead */
  loading?: boolean
  icon?: React.ReactNode
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText,
  cancelText,
  variant = 'danger',
  processing = false,
  loading = false,
  icon,
}: ConfirmDialogProps) {
  const t = useTranslations('ui')
  const resolvedConfirmText = confirmText ?? t('dialog.confirm')
  const resolvedCancelText = cancelText ?? t('dialog.cancel')
  const isProcessing = processing || loading
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const config = variantConfig[variant]
  const Icon = config.icon

  return (
    <DialogBase
      isOpen={isOpen}
      onClose={isProcessing ? () => {} : onClose}
      title={title}
      closeOnBackdrop={!isProcessing}
      closeOnEscape={!isProcessing}
      preventClose={isProcessing}
      initialFocusRef={cancelButtonRef}
    >
      <DialogContent>
        <div className="flex items-start gap-3">
          <div className={cn('p-2 rounded-full shrink-0', config.iconClass)}>
            {icon || <Icon size={20} />}
          </div>
          <div className="flex-1 pt-0.5">
            <SdkDialogDescription className="m-0 text-sm text-gray-700 dark:text-gray-300">
              {message}
            </SdkDialogDescription>
          </div>
        </div>
      </DialogContent>

      <DialogFooter>
        <SdkButton
          ref={cancelButtonRef}
          type="button"
          data-pospay-button=""
          pendingAnnouncement=""
          onClick={() => {
            onClose()
          }}
          disabled={isProcessing}
          className="h-auto px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {resolvedCancelText}
        </SdkButton>
        <SdkButton
          type="button"
          data-pospay-button=""
          pendingAnnouncement=""
          onClick={() => {
            onConfirm()
          }}
          disabled={isProcessing}
          className={cn(
            'h-auto border-0 px-3 py-1.5 text-sm text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2',
            config.buttonClass,
          )}
        >
          {isProcessing ? t('dialog.processing') : resolvedConfirmText}
        </SdkButton>
      </DialogFooter>
    </DialogBase>
  )
}

// ============================================
// ALERT DIALOG COMPONENT
// ============================================

export interface AlertDialogProps {
  isOpen: boolean
  onClose: () => void
  title: string
  message: string
  variant?: 'error' | 'success' | 'warning' | 'info'
  buttonText?: string
  icon?: React.ReactNode
}

const alertVariantMap: Record<string, DialogVariant> = {
  error: 'danger',
  success: 'success',
  warning: 'warning',
  info: 'info',
}

const alertIconMap: Record<string, React.ComponentType<{ size: number }>> = {
  error: XCircle,
  success: CheckCircle,
  warning: AlertTriangle,
  info: Info,
}

export function AlertDialog({
  isOpen,
  onClose,
  title,
  message,
  variant = 'info',
  buttonText,
  icon,
}: AlertDialogProps) {
  const t = useTranslations('ui')
  const resolvedButtonText = buttonText ?? t('dialog.ok')
  const dialogVariant = alertVariantMap[variant] || 'info'
  const config = variantConfig[dialogVariant]
  const Icon = alertIconMap[variant] || Info

  return (
    <Dialog isOpen={isOpen} onClose={onClose} title={title}>
      <DialogContent>
        <div className="flex items-start gap-3">
          <div className={cn('p-2 rounded-full shrink-0', config.iconClass)}>
            {icon || <Icon size={20} />}
          </div>
          <div className="flex-1 pt-0.5">
            <SdkDialogDescription className="m-0 text-sm text-gray-700 dark:text-gray-300">
              {message}
            </SdkDialogDescription>
          </div>
        </div>
      </DialogContent>

      <DialogFooter>
        <SdkButton
          type="button"
          data-pospay-button=""
          pendingAnnouncement=""
          onClick={() => {
            onClose()
          }}
          className={cn(
            'h-auto border-0 px-3 py-1.5 text-sm text-white rounded transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2',
            config.buttonClass,
          )}
        >
          {resolvedButtonText}
        </SdkButton>
      </DialogFooter>
    </Dialog>
  )
}

// ============================================
// FORM DIALOG COMPONENT
// ============================================

export interface FormDialogProps {
  isOpen: boolean
  onClose: () => void
  onSubmit: (e: React.FormEvent) => void
  title: string
  size?: ModalSize
  children: React.ReactNode
  submitText?: string
  cancelText?: string
  processing?: boolean
  submitDisabled?: boolean
  showFooter?: boolean
  className?: string
}

export function FormDialog({
  isOpen,
  onClose,
  onSubmit,
  title,
  size = 'lg',
  children,
  submitText,
  cancelText,
  processing = false,
  submitDisabled = false,
  showFooter = true,
  className,
}: FormDialogProps) {
  const t = useTranslations('ui')
  const resolvedSubmitText = submitText ?? t('dialog.save')
  const resolvedCancelText = cancelText ?? t('dialog.cancel')
  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault()
      onSubmit(e)
    },
    [onSubmit],
  )

  return (
    <DialogBase
      isOpen={isOpen}
      onClose={processing ? () => {} : onClose}
      title={title}
      size={size}
      closeOnBackdrop={!processing}
      closeOnEscape={!processing}
      preventClose={processing}
      className={className}
    >
      <form onSubmit={handleSubmit}>
        <DialogContent className="max-h-[calc(100vh-200px)] overflow-y-auto">
          {children}
        </DialogContent>

        {showFooter && (
          <DialogFooter>
            <SdkButton
              type="button"
              data-pospay-button=""
              pendingAnnouncement=""
              onClick={() => {
                onClose()
              }}
              disabled={processing}
              className="h-auto px-3 py-1.5 text-sm border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {resolvedCancelText}
            </SdkButton>
            <SdkButton
              type="submit"
              data-pospay-button=""
              pendingAnnouncement=""
              disabled={processing || submitDisabled}
              className="h-auto border-0 px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
            >
              {processing ? t('dialog.saving') : resolvedSubmitText}
            </SdkButton>
          </DialogFooter>
        )}
      </form>
    </DialogBase>
  )
}

// ============================================
// DELETE DIALOG COMPONENT
// ============================================

export interface DeleteDialogProps {
  isOpen: boolean
  onClose: () => void
  onConfirm: () => void
  title?: string
  itemName?: string
  processing?: boolean
}

export function DeleteDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  itemName,
  processing = false,
}: DeleteDialogProps) {
  const t = useTranslations('ui')
  return (
    <ConfirmDialog
      isOpen={isOpen}
      onClose={onClose}
      onConfirm={onConfirm}
      title={title ?? t('dialog.deleteTitle')}
      message={
        itemName
          ? t('dialog.deleteMessageNamed', { itemName })
          : t('dialog.deleteMessageUnnamed')
      }
      confirmText={t('dialog.deleteConfirm')}
      variant="danger"
      processing={processing}
    />
  )
}
