import { Field, FieldLabel } from '@ui-sdk/react/field'
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import { useI18n } from '../../i18n'
import { LOCALES, isLocale, type Locale } from '../../i18n/locale'
import type { MessageKey } from '../../i18n/messages/en'
import { THEME_CHOICES, isThemeChoice, useTheme, type ThemeChoice } from '../../theme/ThemeProvider'

const LOCALE_NAMES: Record<Locale, string> = { ar: 'العربية', en: 'English' }
const THEME_LABELS: Record<ThemeChoice, MessageKey> = {
  system: 'common.theme.system',
  light: 'common.theme.light',
  dark: 'common.theme.dark',
}

export function DisplayControls({ onLocaleChange, localeDisabled }: {
  onLocaleChange?: (locale: Locale) => void
  localeDisabled?: boolean
}) {
  const { t, locale, setLocale } = useI18n()
  const { choice, setChoice } = useTheme()

  return (
    <div className="display-controls">
      <Field className="display-field">
        <FieldLabel className="text-pm-ink-muted">{t('common.language')}</FieldLabel>
        <SegmentedControl
          className="control-ink"
          value={locale}
          disabled={localeDisabled}
          onValueChange={(next) => {
            if (isLocale(next)) (onLocaleChange ?? setLocale)(next)
          }}
        >
          {LOCALES.map((code) => (
            <SegmentedControlItem key={code} value={code} lang={code} className="grow-0">
              {LOCALE_NAMES[code]}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </Field>
      <Field className="display-field">
        <FieldLabel className="text-pm-ink-muted">{t('common.theme')}</FieldLabel>
        <SegmentedControl
          className="control-ink"
          value={choice}
          onValueChange={(next) => {
            if (isThemeChoice(next)) setChoice(next)
          }}
        >
          {THEME_CHOICES.map((option) => (
            <SegmentedControlItem key={option} value={option} className="grow-0">
              {t(THEME_LABELS[option])}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </Field>
    </div>
  )
}
