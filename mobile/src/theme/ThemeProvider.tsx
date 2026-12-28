import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

export const THEME_CHOICES = ['system', 'light', 'dark'] as const

export type ThemeChoice = (typeof THEME_CHOICES)[number]

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return THEME_CHOICES.includes(value as ThemeChoice)
}

interface Theme {
  choice: ThemeChoice
  setChoice: (choice: ThemeChoice) => void
}

const ThemeContext = createContext<Theme | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoice] = useState<ThemeChoice>('system')

  // `system` leaves no attribute, so the stylesheet's own media query decides.
  useLayoutEffect(() => {
    if (choice === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', choice)
  }, [choice])

  const value = useMemo(() => ({ choice, setChoice }), [choice])
  return <ThemeContext value={value}>{children}</ThemeContext>
}

export function useTheme(): Theme {
  const value = useContext(ThemeContext)
  if (value === null) throw new Error('useTheme must be used inside ThemeProvider')
  return value
}
