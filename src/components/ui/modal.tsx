'use client'

import { useCallback, useEffect, useInsertionEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogTitle as SdkDialogTitle,
} from '@ui-sdk/react/dialog'
import {
  Drawer as SdkDrawer,
  DrawerBackdrop as SdkDrawerBackdrop,
  DrawerClose as SdkDrawerClose,
  DrawerContent as SdkDrawerContent,
  DrawerTitle as SdkDrawerTitle,
} from '@ui-sdk/react/drawer'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

// ============================================
// SHARED OVERLAY LIFECYCLE
// ============================================

/**
 * Manages bounded exit retention, opener focus capture, and initial focus
 * resolution for controlled Modal and Drawer overlays.
 */
function useOverlayLifecycle(isOpen: boolean, exitDelayMs: number) {
  const contentRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const openerRef = useRef<HTMLElement | null>(null)
  const autoFocusTargetRef = useRef<HTMLElement | null>(null)
  const wasOpenForOpenerRef = useRef(false)

  const [prevOpen, setPrevOpen] = useState(isOpen)
  const [isExiting, setIsExiting] = useState(false)
  const [preserveInitialFocus, setPreserveInitialFocus] = useState(false)

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    setIsExiting(!isOpen)
    // A quick reopen during the exit keeps the children and the field that had
    // focus. ui-sdk would select a filled input it focuses, so it is told to
    // leave focus alone and the effect below focuses that field without selecting.
    setPreserveInitialFocus(isOpen && isExiting)
  }

  // Capture the active opener before React's layout effects run child autoFocus.
  useInsertionEffect(() => {
    if (isOpen && !wasOpenForOpenerRef.current) {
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
    wasOpenForOpenerRef.current = isOpen
  }, [isOpen])

  // If React commit-phase autoFocus already focused a child field, tell ui-sdk
  // initialFocus='none' before its microtask runs so it keeps the user's caret
  // and selection untouched instead of calling select() on typed text.
  const setContentRef = useCallback(
    (el: HTMLDivElement | null) => {
      contentRef.current = el
      if (!el || !isOpen) return
      const active = el.ownerDocument.activeElement
      if (
        active instanceof HTMLElement &&
        active !== el &&
        active !== closeButtonRef.current &&
        el.contains(active)
      ) {
        autoFocusTargetRef.current = active
        setPreserveInitialFocus(true)
      }
    },
    [isOpen],
  )

  useEffect(() => {
    if (!isOpen || !preserveInitialFocus) return
    const content = contentRef.current
    if (!content) return
    const active = content.ownerDocument.activeElement
    if (active instanceof HTMLElement && active !== content && content.contains(active)) return
    const kept = autoFocusTargetRef.current
    // Same order as resolveInitialFocus: the kept field, else the X, else the dialog.
    const target =
      kept && kept.isConnected && content.contains(kept) ? kept : (closeButtonRef.current ?? content)
    target.focus({ preventScroll: true })
  }, [isOpen, preserveInitialFocus])

  useEffect(() => {
    if (!isOpen && !isExiting) {
      openerRef.current = null
      autoFocusTargetRef.current = null
    }
  }, [isOpen, isExiting])

  useEffect(() => {
    if (!isExiting) return
    const timer = setTimeout(() => {
      setIsExiting(false)
    }, exitDelayMs)
    return () => clearTimeout(timer)
  }, [isExiting, exitDelayMs])

  const resolveInitialFocus = useCallback((): HTMLElement | undefined => {
    const content = contentRef.current
    if (!content) return undefined

    // Honour explicit DOM autofocus attributes first.
    const domAutoFocus = content.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
    if (domAutoFocus) {
      autoFocusTargetRef.current = domAutoFocus
      return domAutoFocus
    }

    // React strips the DOM `autofocus` attribute and focuses during commitMount;
    // preserve that target instead of pulling focus to the header close button.
    const active = content.ownerDocument.activeElement
    if (
      active instanceof HTMLElement &&
      active !== content &&
      active !== closeButtonRef.current &&
      content.contains(active)
    ) {
      autoFocusTargetRef.current = active
      return active
    }

    // On quick reopen during exit, children stayed mounted so React does not
    // re-run autoFocus; restore to the originally auto-focused child if intact.
    if (
      autoFocusTargetRef.current &&
      autoFocusTargetRef.current.isConnected &&
      content.contains(autoFocusTargetRef.current)
    ) {
      return autoFocusTargetRef.current
    }

    return closeButtonRef.current ?? content
  }, [])

  const resolveFinalFocus = useCallback((): HTMLElement | undefined => {
    const opener = openerRef.current
    return opener && opener.isConnected ? opener : undefined
  }, [])

  return {
    setContentRef,
    closeButtonRef,
    isExiting,
    initialFocus: preserveInitialFocus ? ('none' as const) : resolveInitialFocus,
    resolveFinalFocus,
  }
}

// ============================================
// MODAL TYPES
// ============================================

interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title: React.ReactNode
  children: React.ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | 'full'
  /** Close when clicking backdrop */
  closeOnBackdrop?: boolean
  /** Show close button in header */
  showCloseButton?: boolean
  /** Custom footer content */
  footer?: React.ReactNode
  /** Additional class for the modal content */
  className?: string
  /** Disable animations */
  disableAnimation?: boolean
}

const sizeClasses = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  '2xl': 'max-w-5xl',
  '3xl': 'max-w-6xl',
  '4xl': 'max-w-7xl',
  '5xl': 'max-w-[90dvw]',
  full: 'max-w-[95dvw]',
  mobile: 'max-w-[95dvw] w-[95dvw] mx-auto', // Mobile-optimized full width with margins
}

// ============================================
// MODAL COMPONENT
// ============================================

export function Modal({
  isOpen,
  onClose,
  title,
  children,
  size = 'md',
  closeOnBackdrop = false,
  showCloseButton = true,
  footer,
  className,
  disableAnimation = false,
}: ModalProps) {
  const t = useTranslations('ui')
  const {
    setContentRef,
    closeButtonRef,
    isExiting,
    initialFocus,
    resolveFinalFocus,
  } = useOverlayLifecycle(isOpen, disableAnimation ? 0 : 200)

  return (
    <SdkDialog
      open={isOpen}
      modal
      closeOnOutsidePress={closeOnBackdrop}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (details.reason === 'swipe' || details.reason === 'back') {
            details.cancel()
            return
          }
          if (details.reason === 'outside-press' && !closeOnBackdrop) {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <SdkDialogBackdrop
        className={cn(
          'bg-[var(--pp-overlay)]',
          !disableAnimation &&
            'transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0',
        )}
      />
      <SdkDialogContent
        ref={setContentRef}
        keepMounted={isExiting}
        initialFocus={initialFocus}
        finalFocus={resolveFinalFocus}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'fixed inset-0 z-50 m-auto bg-pp-surface text-pp-fg rounded-pp-md shadow-pp-md border-0 p-0 gap-0 overflow-hidden',
          'w-[calc(100%-1rem)] sm:w-[calc(100%-2rem)] h-fit max-h-[90dvh] flex flex-col',
          !disableAnimation
            ? 'transition-all duration-200 data-starting-style:opacity-0 data-starting-style:translate-y-4 data-ending-style:opacity-0 data-ending-style:translate-y-4'
            : 'transition-none',
          sizeClasses[size],
          className,
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-pp-border flex-shrink-0">
          <SdkDialogTitle className="m-0 text-base font-semibold text-pp-fg pe-10">
            {title}
          </SdkDialogTitle>
          {showCloseButton && (
            <SdkDialogClose
              ref={closeButtonRef}
              className="absolute top-2 end-2 inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-8 xl:min-w-8 border-0 bg-transparent p-1 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded-pp-sm transition-colors"
              aria-label={t('dialog.closeDialog')}
            >
              <X size={18} className="size-[18px]" aria-hidden="true" />
            </SdkDialogClose>
          )}
        </div>

        {/* Content - scrollable */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 text-sm text-pp-fg-soft">
          {children}
        </div>

        {/* Footer */}
        {footer && (
          <div className="px-4 py-3 border-t border-pp-border flex-shrink-0 bg-pp-surface-2 rounded-b-pp-md">
            {footer}
          </div>
        )}
      </SdkDialogContent>
    </SdkDialog>
  )
}

// ============================================
// MODAL FOOTER COMPONENT
// ============================================

interface ModalFooterProps {
  children: React.ReactNode
  className?: string
  align?: 'left' | 'center' | 'right' | 'between'
}

export function ModalFooter({ children, className, align = 'right' }: ModalFooterProps) {
  const alignClasses = {
    left: 'justify-start',
    center: 'justify-center',
    right: 'justify-end',
    between: 'justify-between',
  }

  return (
    <div className={cn('flex items-center gap-2', alignClasses[align], className)}>
      {children}
    </div>
  )
}

// ============================================
// MODAL BODY COMPONENT (for consistent spacing)
// ============================================

interface ModalBodyProps {
  children: React.ReactNode
  className?: string
}

export function ModalBody({ children, className }: ModalBodyProps) {
  return (
    <div className={cn('space-y-4', className)}>
      {children}
    </div>
  )
}

// ============================================
// DRAWER COMPONENT (slide from side)
// ============================================

interface DrawerProps {
  isOpen: boolean
  onClose: () => void
  title: React.ReactNode
  children: React.ReactNode
  position?: 'left' | 'right'
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full'
  showCloseButton?: boolean
  footer?: React.ReactNode
  className?: string
}

const drawerSizes = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  full: 'max-w-full',
}

export function Drawer({
  isOpen,
  onClose,
  title,
  children,
  position = 'right',
  size = 'md',
  showCloseButton = true,
  footer,
  className,
}: DrawerProps) {
  const t = useTranslations('ui')
  const {
    setContentRef,
    closeButtonRef,
    isExiting,
    initialFocus,
    resolveFinalFocus,
  } = useOverlayLifecycle(isOpen, 200)

  return (
    <SdkDrawer
      open={isOpen}
      modal
      closeOnOutsidePress
      side={position}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (details.reason === 'swipe' || details.reason === 'back') {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <SdkDrawerBackdrop className="bg-[var(--pp-overlay)]" />
      <SdkDrawerContent
        ref={setContentRef}
        keepMounted={isExiting}
        initialFocus={initialFocus}
        finalFocus={resolveFinalFocus}
        className={cn(
          'w-full h-full max-h-none bg-pp-surface text-pp-fg shadow-pp-md border-0 p-0 gap-0 flex flex-col',
          drawerSizes[size],
          className,
        )}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-pp-border flex-shrink-0">
          <SdkDrawerTitle className="m-0 text-base font-semibold text-pp-fg">
            {title}
          </SdkDrawerTitle>
          {showCloseButton && (
            <SdkDrawerClose
              ref={closeButtonRef}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-8 xl:min-w-8 border-0 bg-transparent p-1 text-pp-fg-muted hover:text-pp-fg hover:bg-pp-surface-2 rounded-pp-sm transition-colors"
              aria-label={t('dialog.closeDrawer')}
            >
              <X size={18} className="size-[18px]" aria-hidden="true" />
            </SdkDrawerClose>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
          {children}
        </div>

        {/* Footer */}
        {footer && (
          <div className="px-4 py-3 border-t border-pp-border flex-shrink-0">
            {footer}
          </div>
        )}
      </SdkDrawerContent>
    </SdkDrawer>
  )
}
