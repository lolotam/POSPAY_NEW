'use client'

import { useEffect, useState } from 'react'
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { Toast, ToastClose, ToastDescription, ToastRegion, ToastTitle } from '@ui-sdk/react/toast'
import { ThemeScope } from './ThemeScope'
import { ButtonsSection } from './sections/02-buttons'
import { DataSection } from './sections/05-data'
import { FormsSection } from './sections/03-forms'
import { FoundationSection } from './sections/01-foundation'
import { NavigationSection } from './sections/04-navigation'
import { OverlaysSection } from './sections/06-overlays'
import { ShellSection } from './sections/07-shell'
import { strings } from './strings'

export function DesignSystemPreview({ fontClassName }: { fontClassName?: string }) {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr')
  const [colorScheme, setColorScheme] = useState<'light' | 'dark' | undefined>(undefined)
  const t = dir === 'rtl' ? strings.ar : strings.en

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setColorScheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
  }, [])

  return (
    <main className="mx-auto w-full max-w-[1440px] px-[24px] pb-[64px]">
      <ThemeScope
        dir={dir}
        lang={dir === 'rtl' ? 'ar' : 'en'}
        fontClassName={fontClassName}
        colorScheme={colorScheme}
      />

      <div className="sticky top-0 z-20 -mx-[24px] flex flex-wrap items-center justify-between gap-[12px] border-b border-pp-border bg-pp-bg px-[24px] py-[12px]">
        <h1 className="text-pp-xl font-semibold text-pp-fg">{t.toolbar.title}</h1>

        <div className="flex flex-wrap items-center gap-[16px]">
          <div className="flex items-center gap-[8px]">
            <span className="text-pp-xs text-pp-fg-muted">{t.toolbar.theme}</span>
            <SegmentedControl
              aria-label={t.toolbar.theme}
              value={colorScheme ?? 'light'}
              onValueChange={(value) => {
                if (value === 'light' || value === 'dark') setColorScheme(value)
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="light">{t.toolbar.light}</SegmentedControlItem>
              <SegmentedControlItem value="dark">{t.toolbar.dark}</SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div className="flex items-center gap-[8px]">
            <span className="text-pp-xs text-pp-fg-muted">{t.toolbar.language}</span>
            <SegmentedControl
              aria-label={t.toolbar.language}
              value={dir}
              onValueChange={(value) => {
                if (value === 'ltr' || value === 'rtl') setDir(value)
              }}
            >
              <SegmentedControlIndicator />
              <SegmentedControlItem value="ltr">{t.toolbar.english}</SegmentedControlItem>
              <SegmentedControlItem value="rtl">{t.toolbar.arabic}</SegmentedControlItem>
            </SegmentedControl>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-[40px] pt-[32px]">
        <FoundationSection t={t} theme={colorScheme} />
        <ButtonsSection t={t} />
        <FormsSection t={t} />
        <NavigationSection t={t} />
        <DataSection t={t} />
        <OverlaysSection t={t} />
        <ShellSection t={t} />
      </div>

      <ToastRegion>
        {() => (
          <Toast>
            <ToastTitle />
            <ToastDescription />
            <ToastClose aria-label={t.buttons.close} />
          </Toast>
        )}
      </ToastRegion>
    </main>
  )
}
