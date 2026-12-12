import { SessionProvider } from 'next-auth/react'
import { AppIntlProvider } from '@/components/i18n/AppIntlProvider'
import { InstallPromptPopup } from '@/components/ui/install-prompt-popup'
import { LanguageSwitch } from '@/components/i18n/LanguageSwitch'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppIntlProvider>
      <SessionProvider basePath="/api/account-auth" refetchInterval={840}>
        <main className="auth-root">
          <div className="fixed inset-0 -z-50 bg-[#09090b]" aria-hidden="true" />
          {/*
            A signed-out visitor picks the language here, before the first code
            is sent. The choice stays in the cookie; there is no account yet to
            save it on.
          */}
          <div className="fixed top-3 end-3 z-40">
            <LanguageSwitch />
          </div>
          {children}
          <InstallPromptPopup />
        </main>
      </SessionProvider>
    </AppIntlProvider>
  )
}
