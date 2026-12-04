import '@/components/landing/landing.css'
import { LandingShell } from '@/components/landing/shell/LandingShell'

export default function LandingLayout({ children }: { children: React.ReactNode }) {
  return <LandingShell>{children}</LandingShell>
}
