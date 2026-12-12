/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.5): the ratchet of the public URL of an
 * attachment.
 *
 * The leak of station 1.9c is that a person who passes the check of the parent
 * receives a public CDN URL, and the object behind that URL is readable by
 * anyone who has it. The rules below keep the fix in place:
 *
 * 1. every screen that renders an attachment of a branch document reads
 *    `contentUrl` (the route that streams the object) and never the legacy
 *    `filePath` / `photoUrl` of the row;
 * 2. the screens that render a LIST of attachments resolve the URL through the
 *    one helper `attachmentUrlOf`, so the rollback of the private mode is a
 *    real rollback and not a page of broken images;
 * 3. every route that answers an attachment goes through the one serializer,
 *    so no route can answer the URL of the object by forgetting it;
 * 4. the route that serves the object never redirects to the CDN, and it
 *    serves the photos written before the unified `files` table as well;
 * 5. the download route and the thumbnail route of the file manager never
 *    redirect a row of a branch document to the CDN;
 * 6. the upload of a branch document stores the object privately and stamps
 *    the branch of the parent;
 * 7. the generic routes of the file manager refuse what they cannot stamp: an
 *    upload that claims a branch-parented type, and a change of the privacy of
 *    such a row;
 * 8. the de-duplication reuses the object of another row only when the object
 *    is in the class the new row needs;
 * 9. the screens of the file manager read `contentUrl` before the URL of the
 *    object.
 *
 * The file manager (`/files`, `/settings/files`) and the master data of R-A6
 * are not in the list of rule 1: they are company-wide screens that may render
 * the rows of the file manager itself, which station 1.9c.iv leaves public on
 * purpose (OD-A5, option 1).
 */

import fs from 'node:fs'
import path from 'node:path'

const REPO_ROOT = path.resolve(__dirname, '../..')

/**
 * The screens that render an attachment of a branch document.
 *
 * The five branch-parented types are `purchase`, `purchase-order`,
 * `work_order`, `inspection` and `estimate` (OD-A5).
 */
const BRANCH_PARENTED_SCREENS = [
  'src/components/documents/DocumentAttachments.tsx',
  'src/components/estimates/AttachmentBrowserModal.tsx',
  'src/components/inspection/InspectionModal.tsx',
  'src/components/ui/document-viewer.tsx',
  'src/components/ui/document-viewer-context.tsx',
  'src/components/viewers/DocxViewer.tsx',
  'src/components/viewers/ExcelViewer.tsx',
  'src/components/viewers/TextViewer.tsx',
  'src/components/viewers/VideoPlayer.tsx',
  'src/app/(dashboard)/purchases/[id]/page.tsx',
  'src/app/(dashboard)/purchase-orders/[id]/page.tsx',
  'src/app/(dashboard)/insurance-estimates/[id]/page.tsx',
  'src/app/(dashboard)/work-orders/[id]/inspection/[type]/page.tsx',
  'src/app/c/[slug]/insurance-estimates/[id]/page.tsx',
  'src/app/c/[slug]/work-orders/[id]/inspection/[type]/page.tsx',
]

/** The screens that render a list of attachments of a branch document. */
const ATTACHMENT_LIST_SCREENS = [
  'src/components/documents/DocumentAttachments.tsx',
  'src/components/estimates/AttachmentBrowserModal.tsx',
  'src/components/inspection/InspectionModal.tsx',
  'src/app/(dashboard)/purchases/[id]/page.tsx',
  'src/app/(dashboard)/purchase-orders/[id]/page.tsx',
  'src/app/(dashboard)/insurance-estimates/[id]/page.tsx',
  'src/app/(dashboard)/work-orders/[id]/inspection/[type]/page.tsx',
  'src/app/c/[slug]/insurance-estimates/[id]/page.tsx',
  'src/app/c/[slug]/work-orders/[id]/inspection/[type]/page.tsx',
]

/** The routes that answer an attachment of a document. */
const ATTACHMENT_ANSWER_ROUTES = [
  'src/lib/api/attachment-handler.ts',
  'src/app/api/insurance-estimates/[id]/attachments/route.ts',
  'src/app/api/insurance-estimates/attachments/browse/route.ts',
  'src/app/api/work-orders/[id]/inspections/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/damage-marks/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/responses/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts',
  'src/app/api/files/route.ts',
  'src/app/api/files/search/route.ts',
  'src/app/api/files/[id]/route.ts',
]

/** The calls of the one serializer. */
const SERIALIZER_CALL =
  /serialize(AttachmentRow|FileManagerRow|InspectionAnswer|InspectionList|InspectionPhotos|InspectionPhoto)\(/

/** The routes that reuse the object of another row with the same bytes. */
const DEDUP_ROUTES = [
  'src/lib/api/attachment-handler.ts',
  'src/app/api/files/route.ts',
  'src/app/api/insurance-estimates/[id]/attachments/route.ts',
  'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts',
  'src/app/api/vehicle-types/[id]/diagram/route.ts',
]

/** The screens of the file manager. */
const FILE_MANAGER_SCREENS = [
  'src/app/c/[slug]/files/page.tsx',
  'src/app/(dashboard)/settings/files/page.tsx',
  'src/components/files/FileDetailPanel.tsx',
]

/** The route that streams the object of an attachment (R-A2). */
const SERVING_ROUTE = 'src/app/api/attachments/[fileId]/route.ts'

/** The routes of the file manager that may redirect to the CDN (R-A4). */
const REDIRECT_ROUTES = [
  'src/app/api/files/[id]/download/route.ts',
  'src/app/api/files/[id]/thumbnail/route.ts',
]

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8')
}

describe('Station 1.9c.iv: the ratchet of the public URL of an attachment', () => {
  it('1. every screen of a branch-parented attachment reads contentUrl and never the legacy field', () => {
    const violations: string[] = []

    for (const relPath of BRANCH_PARENTED_SCREENS) {
      const content = readSource(relPath)

      if (/\.filePath\b/.test(content)) {
        violations.push(`${relPath}: reads .filePath of an attachment`)
      }
      if (/\.photoUrl\b/.test(content)) {
        violations.push(`${relPath}: reads .photoUrl of an attachment`)
      }
      if (!content.includes('contentUrl')) {
        violations.push(`${relPath}: does not read contentUrl`)
      }
    }

    expect(violations).toEqual([])
  })

  it('2. every screen that renders a list of attachments resolves the URL through attachmentUrlOf', () => {
    const violations: string[] = []

    for (const relPath of ATTACHMENT_LIST_SCREENS) {
      const content = readSource(relPath)

      if (!content.includes("from '@/lib/files/attachment-url'")) {
        violations.push(`${relPath}: does not import the helper of the URL`)
      }
      if (!content.includes('attachmentUrlOf(')) {
        violations.push(`${relPath}: does not resolve the URL through attachmentUrlOf`)
      }
      if (/\.fileUrl\b/.test(content)) {
        violations.push(`${relPath}: reads .fileUrl of an attachment`)
      }
    }

    expect(violations).toEqual([])
  })

  it('3. every route that answers an attachment goes through the one serializer', () => {
    const violations: string[] = []

    for (const relPath of ATTACHMENT_ANSWER_ROUTES) {
      const content = readSource(relPath)

      if (!content.includes("from '@/lib/files/attachment-serialize'")) {
        violations.push(`${relPath}: does not import the one serializer`)
      }
      if (!SERIALIZER_CALL.test(content)) {
        violations.push(`${relPath}: does not call the one serializer`)
      }
      // No route of the family builds the URL of a public object itself.
      if (content.includes('cdnUrl(')) {
        violations.push(`${relPath}: builds a CDN URL`)
      }
    }

    expect(violations).toEqual([])
  })

  it('4. the serving route never redirects to the CDN and serves the legacy photos too', () => {
    const content = readSource(SERVING_ROUTE)

    expect(content).not.toContain('NextResponse.redirect')
    // The route streams the object: it never hands out the URL of the object.
    expect(content).toContain('getFromR2')
    expect(content).toContain('private, no-store')
    // A photo written before the unified files table is served here as well.
    expect(content).toContain('inspectionPhotos')
  })

  it('5. the download and thumbnail routes never redirect a row of a branch document to the CDN', () => {
    const violations: string[] = []

    for (const relPath of REDIRECT_ROUTES) {
      const content = readSource(relPath)

      if (!content.includes('isBranchParentedAttachmentType')) {
        violations.push(`${relPath}: does not check the type of the parent`)
      }

      const pattern = /NextResponse\.redirect\(/g
      let match: RegExpExecArray | null
      while ((match = pattern.exec(content)) !== null) {
        // The guard of the redirect has to name the branch check.
        const window = content.slice(Math.max(0, match.index - 400), match.index)
        if (!window.includes('branchParented')) {
          violations.push(`${relPath}: ${content.slice(Math.max(0, match.index - 120), match.index + 40)}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('6. the upload of a branch document stores the object privately and stamps the branch', () => {
    const violations: string[] = []

    const uploadSources = [
      'src/lib/api/attachment-handler.ts',
      'src/app/api/work-orders/[id]/inspections/[inspectionId]/photos/route.ts',
      'src/app/api/insurance-estimates/[id]/attachments/route.ts',
    ]

    for (const relPath of uploadSources) {
      const content = readSource(relPath)
      if (!content.includes('isPrivate: storePrivate') && !content.includes('isPrivate: privateMode')) {
        violations.push(`${relPath}: does not store the object privately`)
      }
      if (!content.includes('branchId:')) {
        violations.push(`${relPath}: does not stamp the branch of the parent`)
      }
    }

    expect(violations).toEqual([])
  })

  it('7. the generic routes of the file manager refuse what they cannot stamp', () => {
    const upload = readSource('src/app/api/files/route.ts')
    expect(upload).toContain('isBranchParentedAttachmentType')
    expect(upload).toContain('BRANCH_ATTACHMENT_NOT_ALLOWED')

    const update = readSource('src/app/api/files/[id]/route.ts')
    expect(update).toContain('isBranchParentedAttachmentType')
    expect(update).toContain('BRANCH_ATTACHMENT_PRIVACY_LOCKED')
  })

  it('8. the de-duplication reuses an object only in its own class', () => {
    const violations: string[] = []

    for (const relPath of DEDUP_ROUTES) {
      const content = readSource(relPath)
      if (!content.includes('canReuseStoredObject(')) {
        violations.push(`${relPath}: reuses an object without checking its class`)
      }
    }

    // The diagram of a vehicle type is master data every branch renders: it
    // may reuse a public object only.
    const diagram = readSource('src/app/api/vehicle-types/[id]/diagram/route.ts')
    expect(diagram).toContain('canReuseStoredObject(existingFile, false)')

    expect(violations).toEqual([])
  })

  it('9. the screens of the file manager read contentUrl before the URL of the object', () => {
    const violations: string[] = []

    for (const relPath of FILE_MANAGER_SCREENS) {
      const content = readSource(relPath)
      const lines = content.split(/\r?\n/)

      lines.forEach((line, index) => {
        if (!/\.fileUrl\b/.test(line)) return
        // The URL of the object is the fallback of the route that streams it.
        const window = lines.slice(Math.max(0, index - 3), index + 1).join('\n')
        if (!window.includes('contentUrl')) {
          violations.push(`${relPath}:${index + 1}: ${line.trim()}`)
        }
      })
    }

    expect(violations).toEqual([])
  })
})
