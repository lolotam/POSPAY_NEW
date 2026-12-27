import Link from 'next/link'
import type { LucideIcon } from 'lucide-react'

export interface AccountTopNavItem {
  href: string
  label: string
  icon: LucideIcon
}

interface AccountTopNavProps {
  /** The accessible name of the strip; the account area name. */
  label: string
  items: AccountTopNavItem[]
  /** The active href matcher of the shell, so deep routes mark their tab. */
  isActive: (href: string) => boolean
}

/**
 * The horizontal navigation of the Executive design.
 *
 * The executive shell has no desktop sidebar, so every account page sits in
 * one strip under the top bar. It is the same visual language as the group
 * strip the shell already renders — the executive tabs — widened to the whole
 * navigation, and it scrolls horizontally when a narrow screen cannot fit it.
 * The phone keeps the drawer.
 */
export function AccountTopNav({ label, items, isActive }: AccountTopNavProps) {
  return (
    <nav aria-label={label} className="account-executive-topnav flex items-center gap-1 overflow-x-auto px-4 sm:px-5">
      {items.map((item) => {
        const active = isActive(item.href)
        const Icon = item.icon
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className="account-executive-tab min-h-[44px] no-underline"
          >
            <Icon aria-hidden="true" className="size-[15px] shrink-0" />
            <span>{item.label}</span>
          </Link>
        )
      })}
    </nav>
  )
}
