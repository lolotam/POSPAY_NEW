'use client'

import { useTranslations } from 'next-intl'
import Image from 'next/image'
import { ShieldCheck } from 'lucide-react'
import { Logo } from '@/components/ui/logo'

interface AuthVisualFrameProps {
  /**
   * The marketing column: the hero, the feature cards and the trust row.
   * Login and register each pass their own branded copy, and the frame
   * keeps the column, the rhythm and the breakpoints identical for both.
   */
  marketing: React.ReactNode
  /**
   * The form column: everything inside the glass card.
   */
  form: React.ReactNode
}

/**
 * The shared visual frame of the signed-out screens.
 *
 * The Kuwait twilight photograph, the gradient, the header logo, the two
 * column grid and the secure footer live here once, so /login and /register
 * render the same scene pixel for pixel. The language switch is NOT part of
 * this frame: the auth layout already renders it once at top-3 end-3.
 */
export function AuthVisualFrame({ marketing, form }: AuthVisualFrameProps) {
  const t = useTranslations('auth')

  return (
    <div className="relative min-h-dvh w-full overflow-x-clip flex flex-col justify-between text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <Image
          src="/images/login-kuwait-twilight.jpg"
          alt=""
          fill
          preload
          sizes="100vw"
          quality={85}
          className="object-cover object-center"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/80 via-slate-950/65 to-slate-950/80" />
      </div>

      {/* AuthLayout renders LanguageSwitch once at top-3 end-3. */}
      <header className="relative z-10 flex min-w-0 items-center justify-between ps-5 pe-40 pt-4 sm:ps-8 sm:pe-44 sm:pt-6 lg:ps-12 lg:pe-44">
        <Logo variant="full" size={40} onDark subtitle={t('common.pointOfSaleSystem')} />
      </header>

      <div className="relative z-10 flex-1 flex items-end sm:items-center justify-center px-0 pt-6 sm:px-6 sm:py-8 lg:px-12">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,430px)] items-center gap-6 lg:gap-12">
          <section className="px-5 sm:px-0 max-w-xl">{marketing}</section>

          <section className="w-full sm:max-w-md sm:mx-auto lg:max-w-none">
            <div className="rounded-t-3xl sm:rounded-3xl border-t border-x-0 border-b-0 sm:border-x sm:border-b border-white/20 bg-slate-950/65 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-8 shadow-2xl shadow-black/50 backdrop-blur-2xl">
              {form}
              <div className="mt-5 flex sm:hidden items-center justify-center gap-2 text-slate-200/90">
                <ShieldCheck size={14} aria-hidden="true" />
                <span className="text-xs">{t('common.secureBadge')}</span>
              </div>
            </div>
          </section>
        </div>
      </div>

      <footer className="relative z-10 hidden sm:flex items-center justify-center gap-2 pb-5 text-slate-200/90">
        <ShieldCheck size={14} aria-hidden="true" />
        <span className="text-xs">{t('common.secureBadge')}</span>
      </footer>
    </div>
  )
}
