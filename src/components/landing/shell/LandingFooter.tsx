'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { getDictionary } from '@/components/landing/i18n'
import {
  localeFromPathname,
  localizedHref,
  otherLocaleHref,
} from '@/components/landing/i18n/locale'
import { CONTACT_EMAILS } from '@/lib/config/contact'
import { Wordmark } from './Wordmark'

/**
 * The footer of the landing site.
 *
 * The pages, the solutions, the way to write to us and the language switch.
 * The year comes from the server layout, so a page built in one year and
 * hydrated in the next shows the same copyright line in both renders.
 * The addresses of the operator live in `src/lib/config/contact.ts`, so they
 * are never written twice.
 */
export function LandingFooter({ year }: { year: number }) {
  const pathname = usePathname() ?? '/'
  const locale = localeFromPathname(pathname)
  const dictionary = getDictionary(locale)

  const solutions = dictionary.nav.solutions_items.map((item) => ({
    ...item,
    href: localizedHref(`/${item.id}`, locale),
  }))

  return (
    <footer className="lp-footer">
      <div className="lp-footer__inner">
        <div>
          <Wordmark />
          <p className="lp-footer__tagline">{dictionary.footer.tagline}</p>
        </div>

        <div>
          <h2 className="lp-footer__title">{dictionary.footer.productTitle}</h2>
          <ul className="lp-footer__list">
            {dictionary.footer.productLinks.map((link) => (
              <li key={link.path}>
                <Link className="lp-footer__link" href={localizedHref(link.path, locale)}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="lp-footer__title">{dictionary.footer.solutionsTitle}</h2>
          <ul className="lp-footer__list">
            {solutions.map((solution) => (
              <li key={solution.id}>
                <Link className="lp-footer__link" href={solution.href}>
                  {solution.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="lp-footer__title">{dictionary.footer.companyTitle}</h2>
          <ul className="lp-footer__list">
            {dictionary.footer.companyLinks.map((link) => (
              <li key={link.path}>
                <Link className="lp-footer__link" href={localizedHref(link.path, locale)}>
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h2 className="lp-footer__title">{dictionary.footer.contactTitle}</h2>
          <ul className="lp-footer__list">
            <li>
              <a className="lp-footer__link" href={`mailto:${CONTACT_EMAILS.hello}`}>
                <bdi dir="ltr">{CONTACT_EMAILS.hello}</bdi>
              </a>
            </li>
            <li>
              <a className="lp-footer__link" href={`mailto:${CONTACT_EMAILS.support}`}>
                <bdi dir="ltr">{CONTACT_EMAILS.support}</bdi>
              </a>
            </li>
          </ul>
        </div>
      </div>

      <div className="lp-footer__bottom">
        <span>
          © {year} {dictionary.footer.copyright}
        </span>
        <nav aria-label={dictionary.footer.legalTitle}>
          {dictionary.footer.legalLinks.map((link) => (
            <Link
              key={link.path}
              className="lp-footer__link"
              href={localizedHref(link.path, locale)}
            >
              {link.label}
            </Link>
          ))}
          <Link className="lp-footer__link" href={otherLocaleHref(pathname)}>
            {dictionary.nav.otherLanguage}
          </Link>
        </nav>
      </div>
    </footer>
  )
}

export default LandingFooter
