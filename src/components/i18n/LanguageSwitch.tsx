'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import { Check } from 'lucide-react'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { MenuGroup, MenuGroupLabel, MenuItemIndicator, MenuRadioGroup, MenuRadioItem } from '@ui-sdk/react/menu'
import { dirOf, isAppLocale, type AppLocale } from '@/i18n/config'
import { markLocaleChosen, writeLocaleCookie } from '@/i18n/cookie'
import { cn } from '@/lib/utils'

interface LanguageChoiceProps {
  /**
   * Also save the choice on the signed-in account. Best effort: a company user
   * without an account session keeps the cookie only.
   */
  saveToAccount?: boolean
}

async function saveAccountLanguage(locale: AppLocale): Promise<void> {
  try {
    await fetch('/api/account/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ language: locale }),
    })
  } catch {
    // The cookie already holds the choice; the account copy is a convenience.
  }
}

/** The current language and a function that switches it. */
export function useLanguageChange({ saveToAccount = false }: LanguageChoiceProps = {}) {
  const locale = useLocale()
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function change(value: unknown) {
    if (!isAppLocale(value) || value === locale) return
    writeLocaleCookie(value)
    markLocaleChosen()
    document.documentElement.lang = value
    document.documentElement.dir = dirOf(value)
    startTransition(async () => {
      if (saveToAccount) await saveAccountLanguage(value)
      router.refresh()
    })
  }

  return { locale, change, pending }
}

/** Arabic / English switch. Each option is written in its own language. */
export function LanguageSwitch({ saveToAccount, className }: LanguageChoiceProps & { className?: string }) {
  const t = useTranslations()
  const { locale, change, pending } = useLanguageChange({ saveToAccount })

  return (
    <SegmentedControl
      aria-label={t('nav.language')}
      value={locale}
      onValueChange={change}
      aria-busy={pending || undefined}
      className={cn(className)}
    >
      <SegmentedControlIndicator />
      <SegmentedControlItem value="ar" lang="ar" className="max-xl:min-h-[44px] max-xl:min-w-[44px]">
        {t('common.arabic')}
      </SegmentedControlItem>
      <SegmentedControlItem value="en" lang="en" className="max-xl:min-h-[44px] max-xl:min-w-[44px]">
        {t('common.english')}
      </SegmentedControlItem>
    </SegmentedControl>
  )
}

/** The same choice as radio items inside an open ui-sdk menu. */
export function LanguageMenuGroup({ saveToAccount }: LanguageChoiceProps) {
  const t = useTranslations()
  const { locale, change } = useLanguageChange({ saveToAccount })

  return (
    <MenuGroup>
      <MenuGroupLabel className="text-pp-xs text-pp-fg-muted">{t('nav.language')}</MenuGroupLabel>
      <MenuRadioGroup value={locale} onValueChange={change}>
        <MenuRadioItem className="min-h-[44px]" value="ar" lang="ar">
          <MenuItemIndicator keepMounted>
            <Check aria-hidden="true" className="size-[14px]" />
          </MenuItemIndicator>
          {t('common.arabic')}
        </MenuRadioItem>
        <MenuRadioItem className="min-h-[44px]" value="en" lang="en">
          <MenuItemIndicator keepMounted>
            <Check aria-hidden="true" className="size-[14px]" />
          </MenuItemIndicator>
          {t('common.english')}
        </MenuRadioItem>
      </MenuRadioGroup>
    </MenuGroup>
  )
}
