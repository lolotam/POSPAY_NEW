'use client'

import { useTranslations } from 'next-intl'
import { PageSkeleton } from '@/components/ui/skeleton'

export type ModuleLoadingLayout = 'list' | 'detail' | 'form' | 'dashboard'

export interface ModuleLoadingProps {
  /** The shape of the module page that is loading. */
  layout?: ModuleLoadingLayout
}

/**
 * The loading state of a module page.
 *
 * Next.js shows the loading.tsx of a route on a client navigation, before the
 * server answers, so the screen never waits in silence. The wrapper keeps the
 * padding of the module pages: the shell gives the content its own padding,
 * and the list pages cancel it and pad their own sections.
 */
export function ModuleLoading({ layout = 'list' }: ModuleLoadingProps) {
  const t = useTranslations('ui')

  return (
    <div className="flex h-full flex-col -m-5">
      {/* The live region itself is never busy, so screen readers announce it at once. */}
      <span role="status" className="sr-only">{t('loading.default')}</span>
      <div aria-busy="true" className="flex-1 overflow-y-auto p-4">
        <PageSkeleton layout={layout} />
      </div>
    </div>
  )
}

export default ModuleLoading
