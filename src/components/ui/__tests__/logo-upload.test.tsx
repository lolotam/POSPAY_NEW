import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

const mockToastSuccess = jest.fn()
const mockToastError = jest.fn()

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

import { LogoUpload } from '@/components/ui/logo-upload'

describe('LogoUpload on ui-sdk FileInput', () => {
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalFetch = global.fetch
  const originalImage = global.Image

  beforeEach(() => {
    jest.clearAllMocks()
    let urlSeq = 0
    URL.createObjectURL = jest.fn(() => `blob:preview-${++urlSeq}`)
    URL.revokeObjectURL = jest.fn()
    global.fetch = jest.fn()
  })

  afterEach(() => {
    cleanup()
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    global.fetch = originalFetch
    global.Image = originalImage
  })

  it('sets custom accept on picker input while preserving MIME validation on drop', async () => {
    const { container } = renderWithIntl(
      <LogoUpload onLogoUploaded={jest.fn()} accept="image/png" />,
    )

    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).toHaveAttribute('accept', 'image/png')

    const dropzone = container.querySelector('[data-slot="file-input-dropzone"]') as HTMLElement

    // Dropping a valid JPEG still succeeds via MIME validation even with custom picker accept
    const jpegFile = new File(['img'], 'logo.jpg', { type: 'image/jpeg' })
    await act(async () => {
      fireEvent.drop(dropzone, {
        dataTransfer: { files: [jpegFile], types: ['Files'] },
      })
    })
    expect(screen.getByText('logo.jpg')).toBeInTheDocument()

    // Dropping an invalid MIME type (even if custom accept were svg) is rejected
    const { container: svgContainer } = renderWithIntl(
      <LogoUpload onLogoUploaded={jest.fn()} accept="image/svg+xml" />,
    )
    const svgDropzone = svgContainer.querySelector('[data-slot="file-input-dropzone"]') as HTMLElement
    const svgFile = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })
    await act(async () => {
      fireEvent.drop(svgDropzone, {
        dataTransfer: { files: [svgFile], types: ['Files'] },
      })
    })
    expect(mockToastError).toHaveBeenCalledWith('Invalid file type. Allowed: PNG, JPEG, WebP')
  })

  it('rejects a multi-file drop when the first file is invalid without selecting the second', async () => {
    const { container } = renderWithIntl(<LogoUpload onLogoUploaded={jest.fn()} />)
    const dropzone = container.querySelector('[data-slot="file-input-dropzone"]') as HTMLElement

    const invalidFirst = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    const validSecond = new File(['png'], 'valid.png', { type: 'image/png' })

    await act(async () => {
      fireEvent.drop(dropzone, {
        dataTransfer: { files: [invalidFirst, validSecond], types: ['Files'] },
      })
    })

    expect(mockToastError).toHaveBeenCalledWith('Invalid file type. Allowed: PNG, JPEG, WebP')
    expect(screen.queryByText('valid.png')).toBeNull()
    expect(screen.queryByRole('button', { name: /Upload Logo/i })).toBeNull()
  })

  it('opens picker via FileInputTrigger and uploads selected file manually with POST field logo', async () => {
    const user = userEvent.setup()
    const onLogoUploaded = jest.fn()
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ logoUrl: '/uploads/logo.png' }),
    })

    const { container, unmount } = renderWithIntl(<LogoUpload onLogoUploaded={onLogoUploaded} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    const clickSpy = jest.spyOn(input, 'click').mockImplementation(() => {})

    await user.click(screen.getByRole('button', { name: /Choose Different File/i }))
    expect(clickSpy).toHaveBeenCalled()
    clickSpy.mockRestore()

    const png = new File(['png-bytes'], 'brand.png', { type: 'image/png' })
    await act(async () => {
      fireEvent.change(input, { target: { files: [png] } })
    })

    expect(screen.getByText('brand.png')).toBeInTheDocument()
    expect(URL.createObjectURL).toHaveBeenCalledWith(png)

    await user.click(screen.getByRole('button', { name: /Upload Logo/i }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0]
    expect(url).toBe('/api/settings/logo')
    expect(init.method).toBe('POST')
    expect((init.body as FormData).get('logo')).toBeInstanceOf(File)
    expect(onLogoUploaded).toHaveBeenCalledWith('/uploads/logo.png')
    expect(mockToastSuccess).toHaveBeenCalledWith('Logo uploaded successfully!')

    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1')
  })

  it('resizes >2MB image to max 500px longest side before auto-upload instead of rejecting', async () => {
    const onLogoUploaded = jest.fn()
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({ logoUrl: '/uploads/resized.png' }),
    })

    const drawImage = jest.fn()
    const getContextSpy = jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
    const toBlobSpy = jest
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb, type) => {
        cb(new Blob(['small-resized'], { type: type || 'image/png' }))
      })

    class MockImage {
      width = 1000
      height = 500
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      private _src = ''
      get src() {
        return this._src
      }
      set src(val: string) {
        this._src = val
        queueMicrotask(() => this.onload?.())
      }
    }
    global.Image = MockImage as unknown as typeof Image

    const { container } = renderWithIntl(
      <LogoUpload onLogoUploaded={onLogoUploaded} autoUpload />,
    )
    const input = container.querySelector('input[type="file"]') as HTMLInputElement

    const bigFile = new File([new Uint8Array(2 * 1024 * 1024 + 100)], 'huge.png', {
      type: 'image/png',
    })

    await act(async () => {
      fireEvent.change(input, { target: { files: [bigFile] } })
    })

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 500, 250)
    const uploaded = ((global.fetch as jest.Mock).mock.calls[0][1].body as FormData).get('logo') as File
    expect(uploaded.name).toBe('huge.png')
    expect(uploaded.size).toBeLessThan(bigFile.size)
    expect(onLogoUploaded).toHaveBeenCalledWith('/uploads/resized.png')

    getContextSpy.mockRestore()
    toBlobSpy.mockRestore()
  })

  it('calls DELETE and onLogoRemoved when removing existing logo', async () => {
    const user = userEvent.setup()
    const onLogoRemoved = jest.fn()
    ;(global.fetch as jest.Mock).mockResolvedValue({ ok: true })

    renderWithIntl(
      <LogoUpload
        currentLogoUrl="/uploads/existing.png"
        onLogoUploaded={jest.fn()}
        onLogoRemoved={onLogoRemoved}
      />,
    )

    await user.click(screen.getByRole('button', { name: /Remove Logo/i }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith('/api/settings/logo', { method: 'DELETE' })
    })
    expect(onLogoRemoved).toHaveBeenCalledTimes(1)
    expect(mockToastSuccess).toHaveBeenCalledWith('Logo removed successfully!')
  })
})
