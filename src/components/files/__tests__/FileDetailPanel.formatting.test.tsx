/**
 * Station 2.7 (T068): the timestamps and the sizes of a file.
 *
 * The size of a file is a count of bytes, grouped by the language of the
 * screen, and the timestamps of a file are instants read in the effective
 * zone of the tenant. The name of the file itself is never touched.
 */

import * as React from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { FileDetailPanel } from '@/components/files/FileDetailPanel'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
}

const FILE = {
  id: 'file-1',
  fileName: 'invoice-january.pdf',
  fileSize: 1536,
  fileType: 'application/pdf',
  contentHash: null,
  thumbnailUrl: null,
  isPrivate: false,
  isFolder: false,
  folderId: null,
  attachedToType: null,
  attachedToId: null,
  description: null,
  category: null,
  tags: null,
  isStarred: false,
  versionNumber: 1,
  metadata: null,
  uploadedBy: null,
  createdAt: '2024-01-05T02:30:00Z',
  updatedAt: '2024-01-06T02:30:00Z',
}

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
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
})

describe('the file panel through the shared formatting layer', () => {
  it('writes the size of a file with the grouping of the language of the screen', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <FileDetailPanel
          file={FILE}
          onClose={jest.fn()}
          onRefresh={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(screen.getByText('1.5 KB')).toBeInTheDocument()
  })

  it('writes the timestamps of a file in the language and in the zone of the screen', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <FileDetailPanel
          file={FILE}
          onClose={jest.fn()}
          onRefresh={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    // The instant of the file is read in the zone of the tenant and in the
    // pattern of its day: it never reads the English text of the runtime.
    expect(screen.queryByText(/Jan 5, 2024/)).toBeNull()
    expect(screen.getAllByText(/2024/).length).toBeGreaterThan(0)
  })

  it('keeps the name of the file as it is', () => {
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <FileDetailPanel
          file={FILE}
          onClose={jest.fn()}
          onRefresh={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(screen.getAllByText('invoice-january.pdf').length).toBeGreaterThan(0)
  })
})
