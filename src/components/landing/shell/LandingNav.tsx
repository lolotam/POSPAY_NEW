'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@ui-sdk/react/dialog'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Menu as MenuIcon, X } from 'lucide-react'
import { getDictionary } from '@/components/landing/i18n'
import {
  localeFromPathname,
  localizedHref,
  otherLocaleHref,
} from '@/components/landing/i18n/locale'
import { Wordmark } from './Wordmark'
import { appHref } from './app'

/**
 * The navigation of the landing site.
 *
 * The wordmark, the five business types in a menu, the three pages that
 * matter, the language switch and the two doors into the app. On a phone the
 * same links sit in a sheet.
 */
export function LandingNav() {
  const pathname = usePathname() ?? '/'
  const locale = localeFromPathname(pathname)
  const dictionary = getDictionary(locale)
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  // A sheet left open across the breakpoint would keep the page behind it
  // locked while its own trigger is hidden, so it closes as soon as the
  // desktop layout takes over.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

    const list = window.matchMedia('(min-width: 1024px)')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMenuOpen(false)
    }

    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const links = [
    { label: dictionary.nav.features, href: localizedHref('/features', locale) },
    { label: dictionary.nav.pricing, href: localizedHref('/pricing', locale) },
    { label: dictionary.nav.contact, href: localizedHref('/contact', locale) },
  ]

  const solutions = dictionary.nav.solutions_items.map((item) => ({
    ...item,
    href: localizedHref(`/${item.id}`, locale),
  }))

  const closeMenu = () => setMenuOpen(false)

  return (
    <nav aria-label={dictionary.nav.mainLabel} className="lp-nav" data-scrolled={scrolled ? 'true' : 'false'}>
      <div className="lp-nav__inner">
        <Link href={localizedHref('/', locale)} aria-label={dictionary.common.productName}>
          <Wordmark />
        </Link>

        <div className="lp-nav__links">
          <Menu>
            <MenuTrigger>{dictionary.nav.solutions}</MenuTrigger>
            <MenuContent aria-label={dictionary.nav.solutionsLabel}>
              {solutions.map((solution) => (
                <MenuItem key={solution.id} value={solution.id} render={<Link href={solution.href} />}>
                  <span className="lp-menu__item">
                    <span className="lp-menu__label">{solution.label}</span>
                    <span className="lp-menu__description">{solution.description}</span>
                  </span>
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>

          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="lp-nav__link"
              data-active={pathname === link.href ? 'true' : undefined}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="lp-nav__actions">
          <Link
            href={otherLocaleHref(pathname)}
            className="lp-nav__language"
            aria-label={dictionary.nav.languageLabel}
          >
            {dictionary.nav.otherLanguage}
          </Link>
          <a href={appHref('/login')} className="lp-nav__link">
            {dictionary.nav.signIn}
          </a>
          <Button
            data-variant="accent"
            data-size="lg"
            render={<a href={appHref('/register')} />}
          >
            {dictionary.nav.startFreeMonth}
          </Button>
        </div>

        <Dialog open={menuOpen} onOpenChange={setMenuOpen}>
          <DialogTrigger className="lp-nav__menu-button" aria-label={dictionary.nav.openMenu}>
            <MenuIcon aria-hidden="true" size={22} />
          </DialogTrigger>
          <DialogBackdrop />
          <DialogContent>
            <div className="lp-sheet__head">
              <DialogTitle className="lp-sheet__title">{dictionary.nav.menuTitle}</DialogTitle>
              <DialogClose className="lp-sheet__close" aria-label={dictionary.nav.closeMenu}>
                <X aria-hidden="true" size={20} />
              </DialogClose>
            </div>

            <nav aria-label={dictionary.nav.solutionsLabel}>
              <p className="lp-sheet__group-title">{dictionary.nav.solutions}</p>
              {solutions.map((solution) => (
                <Link
                  key={solution.id}
                  href={solution.href}
                  className="lp-sheet__link"
                  onClick={closeMenu}
                >
                  {solution.label}
                </Link>
              ))}

              <p className="lp-sheet__group-title">{dictionary.nav.menuTitle}</p>
              {links.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="lp-sheet__link"
                  onClick={closeMenu}
                >
                  {link.label}
                </Link>
              ))}

              <Link
                href={otherLocaleHref(pathname)}
                className="lp-sheet__link"
                onClick={closeMenu}
              >
                {dictionary.nav.otherLanguage}
              </Link>
            </nav>

            <div className="lp-offer__actions lp-sheet__actions">
              <Button
                data-variant="secondary"
                data-size="lg"
                render={<a href={appHref('/login')} onClick={closeMenu} />}
              >
                {dictionary.nav.signIn}
              </Button>
              <Button
                data-variant="accent"
                data-size="lg"
                render={<a href={appHref('/register')} onClick={closeMenu} />}
              >
                {dictionary.nav.startFreeMonth}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </nav>
  )
}

export default LandingNav
