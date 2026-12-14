'use client'

import Link from 'next/link'
import { useSession, signOut } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { ChevronDown, LogOut, Settings, User } from 'lucide-react'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { broadcastAuthEvent } from '@/lib/auth/events'

/** The user menu of the account area: profile, settings and sign out. */
export function AccountUserMenu() {
  const { data: session } = useSession()
  const t = useTranslations('account')
  const userName = session?.user?.name || t('header.userFallback')

  return (
    <Menu modal={false}>
      <MenuTrigger
        aria-label={userName}
        className="h-auto min-h-[44px] min-w-[44px] gap-[8px] border-0 bg-transparent p-[6px] font-normal text-inherit hover:bg-pp-surface-2 xl:min-h-[36px]"
      >
        <span className="flex size-[28px] items-center justify-center rounded-full bg-pp-surface-2 text-pp-sm font-medium text-pp-fg-soft">
          {session?.user?.name?.charAt(0)?.toUpperCase() || 'U'}
        </span>
        <span className="hidden max-w-[120px] truncate text-pp-sm text-pp-fg-soft xl:inline">{userName}</span>
        <ChevronDown aria-hidden="true" className="hidden size-[14px] text-pp-fg-muted xl:inline" />
      </MenuTrigger>
      <MenuContent side="bottom" align="end" sideOffset={8} className="min-w-[220px]">
        <div className="px-[12px] py-[8px]">
          <p className="truncate text-pp-sm font-medium text-pp-fg">{session?.user?.name}</p>
          <p className="truncate text-pp-xs text-pp-fg-muted">
            <bdi dir="ltr">{session?.user?.email}</bdi>
          </p>
        </div>
        <MenuSeparator />
        <MenuItem className="min-h-[44px]" render={<Link href="/account/profile" />}>
          <User aria-hidden="true" className="size-[14px]" />
          {t('header.profile')}
        </MenuItem>
        <MenuItem className="min-h-[44px]" render={<Link href="/account/settings" />}>
          <Settings aria-hidden="true" className="size-[14px]" />
          {t('header.settings')}
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          className="min-h-[44px]"
          onSelect={() => {
            broadcastAuthEvent('logout', 'account')
            signOut({ callbackUrl: '/login' })
          }}
        >
          <LogOut aria-hidden="true" className="size-[14px] rtl:-scale-x-100" />
          {t('header.signOut')}
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}
