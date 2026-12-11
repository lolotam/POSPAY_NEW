import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

/**
 * The consent dialog of the AI features.
 *
 * The dialog has one owner, and two screens open it: the settings of the
 * company and the creation of a company. The dialog is the real one here, in
 * English and in Arabic, so a change of the owner is caught.
 */

import { AIConsentModal } from '../AIConsentModal'

// jsdom lacks the Web Animations API, CSS.supports, ResizeObserver and the
// paint entries that the ui-sdk controls use.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

describe('the consent dialog of the AI features', () => {
  it('shows the consent of the company in English', async () => {
    const onClose = jest.fn()
    renderWithIntl(<AIConsentModal isOpen onClose={onClose} onAgree={jest.fn()} />, { locale: 'en' })

    expect(await screen.findByRole('heading', { name: 'Enable AI Features' })).toBeInTheDocument()
    expect(screen.getByText('How your data is used')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Privacy Policy/ })).toHaveAttribute(
      'href',
      '/privacy',
    )
    expect(
      screen.getByText(/I understand that business data may be processed/),
    ).toBeInTheDocument()
  })

  it('shows the consent of the company in Arabic', async () => {
    renderWithIntl(<AIConsentModal isOpen onClose={jest.fn()} onAgree={jest.fn()} />, {
      locale: 'ar',
    })

    expect(
      await screen.findByRole('heading', { name: 'تفعيل ميزات الذكاء الاصطناعي' }),
    ).toBeInTheDocument()
    expect(screen.getByText('كيف تُستخدم بياناتك')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /سياسة الخصوصية/ })).toHaveAttribute(
      'href',
      '/privacy',
    )
  })

  it('keeps the names of the providers inside an LTR isolate', async () => {
    renderWithIntl(<AIConsentModal isOpen onClose={jest.fn()} onAgree={jest.fn()} />, {
      locale: 'ar',
    })

    await screen.findByRole('heading', { name: 'تفعيل ميزات الذكاء الاصطناعي' })
    // The dialog is portaled, so the isolates live outside the render container.
    const isolates = Array.from(document.body.querySelectorAll('bdi[dir="ltr"]')).map(
      (node) => node.textContent,
    )
    expect(isolates).toEqual(expect.arrayContaining(['Google Gemini', 'DeepSeek']))
  })

  it('gates the consent behind the checkbox and calls the caller', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const onAgree = jest.fn()

    renderWithIntl(<AIConsentModal isOpen onClose={onClose} onAgree={onAgree} />, { locale: 'en' })

    const agree = await screen.findByRole('button', { name: 'I Agree & Enable' })
    expect(agree).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onAgree).not.toHaveBeenCalled()

    await user.click(screen.getByRole('checkbox'))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'I Agree & Enable' })).toBeEnabled()
    })

    await user.click(screen.getByRole('button', { name: 'I Agree & Enable' }))
    expect(onAgree).toHaveBeenCalledTimes(1)
  })

  it('shows the caller the state of a running consent', async () => {
    renderWithIntl(
      <AIConsentModal isOpen onClose={jest.fn()} onAgree={jest.fn()} processing />,
      { locale: 'en' },
    )

    expect(await screen.findByRole('button', { name: 'Enabling...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
  })
})
