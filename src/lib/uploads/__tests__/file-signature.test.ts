/** @jest-environment node */
/**
 * B3 (2026-12-06) - the magic-byte detection module.
 *
 * The tests build real file headers so the module is exercised against the bytes a browser
 * would really send, not against hand-waved placeholders.
 */
import ExcelJS from 'exceljs'
import {
  checkDetectedFileType,
  checkUploadedFileType,
  detectFileType,
  extensionForFileType,
  extensionOf,
  MANAGED_FILE_TYPES,
} from '../file-signature'
import {
  asciiBytes as ascii,
  concatBytes as concat,
  isoBaseMedia,
  oleWithStreams,
  ooxmlZip,
  peExecutable,
  pngBytes,
  zipWithEntries,
} from '@/test-utils/file-fixtures'

const PNG = pngBytes()
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const GIF87 = concat(ascii('GIF87a'), [0x01, 0x02])
const GIF89 = concat(ascii('GIF89a'), [0x01, 0x02])
const WEBP = concat(ascii('RIFF'), [0x1a, 0x00, 0x00, 0x00], ascii('WEBP'))
const PDF = concat(ascii('%PDF-1.7'), [0x0a])
const CSV = new TextEncoder().encode('name,sku\nWidget,W-1\n')
const HTML = new TextEncoder().encode('<!DOCTYPE html><html><body>hi</body></html>')
const SVG = new TextEncoder().encode(
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
)
const EXE = peExecutable()
const MP4 = isoBaseMedia('isom')
const MOV = isoBaseMedia('qt  ')

describe('detectFileType', () => {
  test.each([
    ['JPEG', JPEG, 'image/jpeg', 'jpg'],
    ['PNG', PNG, 'image/png', 'png'],
    ['GIF87a', GIF87, 'image/gif', 'gif'],
    ['GIF89a', GIF89, 'image/gif', 'gif'],
    ['WEBP', WEBP, 'image/webp', 'webp'],
    ['PDF', PDF, 'application/pdf', 'pdf'],
    [
      'DOCX (OOXML zip)',
      ooxmlZip('word/document.xml'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'docx',
    ],
    [
      'XLSX (OOXML zip)',
      ooxmlZip('xl/workbook.xml'),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'xlsx',
    ],
    [
      'PPTX (OOXML zip)',
      ooxmlZip('ppt/presentation.xml'),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'pptx',
    ],
    ['plain ZIP', zipWithEntries(['misc/data.bin']), 'application/zip', 'zip'],
    ['legacy DOC (OLE2)', oleWithStreams(['WordDocument']), 'application/msword', 'doc'],
    ['legacy XLS (OLE2)', oleWithStreams(['Workbook']), 'application/vnd.ms-excel', 'xls'],
    [
      'legacy PPT (OLE2)',
      oleWithStreams(['PowerPoint Document']),
      'application/vnd.ms-powerpoint',
      'ppt',
    ],
    [
      'encrypted OOXML (OLE2)',
      oleWithStreams(['EncryptedPackage', 'EncryptionInfo']),
      'application/x-encrypted-ooxml',
      'ole',
    ],
    [
      'unknown OLE2 storage',
      oleWithStreams(['SomeOtherStream']),
      'application/x-ole-storage',
      'ole',
    ],
    ['CSV text', CSV, 'text/plain', 'txt'],
    ['MP4 (ISO base media)', MP4, 'video/mp4', 'mp4'],
    ['QuickTime (ISO base media)', MOV, 'video/quicktime', 'mov'],
    ['Windows executable', EXE, 'application/x-msdownload', 'exe'],
  ])('detects %s from its magic bytes', (_label, buffer, mime, extension) => {
    const detected = detectFileType(buffer)
    expect(detected).not.toBeNull()
    expect(detected?.mime).toBe(mime)
    expect(detected?.extension).toBe(extension)
  })

  it('returns null for an empty buffer', () => {
    expect(detectFileType(new Uint8Array(0))).toBeNull()
  })

  it('reports content without a NUL byte and without a known signature as text', () => {
    // Text has no signature, so anything that is not binary is text (B3, 2026-12-06).
    expect(detectFileType(new Uint8Array([0x13, 0x37, 0x42, 0x99, 0xab, 0xcd]))?.mime).toBe('text/plain')
  })

  it('treats a truncated PNG header as text, not as a PNG', () => {
    const detected = detectFileType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
    expect(detected?.mime).not.toBe('image/png')
  })

  it('treats text with a NUL byte as binary', () => {
    const withNul = concat(ascii('name,sku'), [0x00], ascii('\n'))
    expect(detectFileType(withNul)).toBeNull()
  })

  it('refuses markup: HTML and SVG are not identified at all', () => {
    // A scriptable document must never be stored, and a file that starts with a tag is not
    // plain text either.
    expect(detectFileType(HTML)).toBeNull()
    expect(detectFileType(SVG)).toBeNull()
  })

  it('refuses text that carries a script tag or an XML declaration', () => {
    expect(detectFileType(new TextEncoder().encode('name,sku\n<scr' + 'ipt>alert(1)</scr' + 'ipt>'))).toBeNull()
    expect(detectFileType(new TextEncoder().encode('<?xml version="1.0"?><root/>'))).toBeNull()
    expect(detectFileType(new TextEncoder().encode('<html><body>hi</body></html>'))).toBeNull()
  })

  it('keeps a cell that starts with a smaller-than sign as text', () => {
    const csv = new TextEncoder().encode('name,amount\nWidget,< 10\n')
    expect(detectFileType(csv)?.mime).toBe('text/plain')
  })

  it('refuses a HEIC file: the brand is not one this application accepts', () => {
    expect(detectFileType(isoBaseMedia('heic'))).toBeNull()
    expect(detectFileType(isoBaseMedia('avif'))).toBeNull()
  })

  it('refuses a truncated ftyp box when buffer.length < boxSize', () => {
    const truncated = isoBaseMedia('isom')
    new DataView(truncated.buffer).setUint32(0, 64, false)
    expect(detectFileType(truncated)).toBeNull()
  })

  it('reads a CSV whose header only looks like an ISO base media box as text', () => {
    // "sku,ftype,price" carries an 'ftyp' at the right place, but the brand is unknown.
    const csv = new TextEncoder().encode('sku,ftype,price\nA-1,10,3.5\n')
    expect(detectFileType(csv)?.mime).toBe('text/plain')
  })

  it('does not treat an MZ header without a PE header as an executable', () => {
    const csv = new TextEncoder().encode('MZ-code,name\nMZ-1,Widget\n')
    expect(detectFileType(csv)?.mime).toBe('text/plain')
  })

  it('does not identify a ZIP whose central directory cannot be read', () => {
    const truncated = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
    expect(detectFileType(truncated)).toBeNull()
  })

  it('rejects an OOXML ZIP whose central directory size is too small for its entries', () => {
    const zip = ooxmlZip('xl/workbook.xml')
    const view = new DataView(zip.buffer)
    const eocdOffset = zip.length - 22
    // Shrink cdSize to fewer bytes than the two central directory entries occupy.
    view.setUint32(eocdOffset + 12, 20, true)
    expect(detectFileType(zip)).toBeNull()
  })

  it('parses a valid OOXML ZIP even when EOCD-looking bytes appear inside its comment', () => {
    const fakeEocdInComment = [
      0x50, 0x4b, 0x05, 0x06,
      0x00, 0x00, 0x00, 0x00,
      0x01, 0x00, 0x01, 0x00,
      0x10, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00,
      0x00, 0x00, 0xaa, 0xbb,
    ]
    const zip = ooxmlZip('xl/workbook.xml', fakeEocdInComment)
    expect(detectFileType(zip)?.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
  })

  it('reads a valid OOXML ZIP whose comment carries a plausible EOCD record', () => {
    // The record inside the comment is plausible: its comment length reaches the end of
    // the buffer and its central directory fits before it, so only the directory itself
    // tells it apart from the real record. The scan has to go on to the real one.
    const plausibleEocdInComment = [
      0x50, 0x4b, 0x05, 0x06, // end of central directory signature
      0x00, 0x00, // disk number
      0x00, 0x00, // disk with the central directory
      0x01, 0x00, // entries on this disk
      0x01, 0x00, // total entries
      0x10, 0x00, 0x00, 0x00, // central directory size
      0x00, 0x00, 0x00, 0x00, // central directory offset
      0x02, 0x00, // comment length: the record reaches the end of the buffer
      0x00, 0x00, // the rest of the comment
    ]
    const zip = ooxmlZip('xl/workbook.xml', plausibleEocdInComment)
    expect(detectFileType(zip)?.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(detectFileType(zip)?.extension).toBe('xlsx')
  })

  it('reads a valid OOXML ZIP whose comment carries a fake EOCD that declares no entries', () => {
    // The fake record declares zero entries and a zero central directory, so a walk that
    // only counts the entries it reads would take it for the record of the archive: it
    // must not hide the real record of the XLSX.
    const fakeEocdWithoutEntries = [
      0x50, 0x4b, 0x05, 0x06, // end of central directory signature
      0x00, 0x00, // disk number
      0x00, 0x00, // disk with the central directory
      0x00, 0x00, // entries on this disk: zero
      0x00, 0x00, // total entries: zero
      0x00, 0x00, 0x00, 0x00, // central directory size: zero
      0x00, 0x00, 0x00, 0x00, // central directory offset: zero
      0x00, 0x00, // comment length: zero, so the record reaches the end of the buffer
    ]
    const zip = ooxmlZip('xl/workbook.xml', fakeEocdWithoutEntries)
    const detected = detectFileType(zip)
    expect(detected?.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(detected?.extension).toBe('xlsx')
  })

  it('reads a valid OOXML ZIP whose comment carries more fake EOCD records than a cap allows', () => {
    // 40 fake records, each of them inside the bounds but none of them describing a real
    // central directory: the scan has to walk past all of them to reach the real record.
    const FAKE_COUNT = 40
    const fakeRecords: number[] = []
    for (let index = 0; index < FAKE_COUNT; index++) {
      fakeRecords.push(
        0x50, 0x4b, 0x05, 0x06, // end of central directory signature
        0x00, 0x00, // disk number
        0x00, 0x00, // disk with the central directory
        0x01, 0x00, // entries on this disk
        0x01, 0x00, // total entries
        0x14, 0x00, 0x00, 0x00, // central directory size: 20 bytes
        0x00, 0x00, 0x00, 0x00, // central directory offset: zero
        0x00, 0x00 // comment length: patched below
      )
    }
    const zip = ooxmlZip('xl/workbook.xml', fakeRecords)
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const commentStart = zip.length - fakeRecords.length - 22
    for (let index = 0; index < FAKE_COUNT; index++) {
      const fakeOffset = commentStart + index * 22
      // The comment of a fake record has to reach the end of the buffer.
      view.setUint16(fakeOffset + 20, zip.length - fakeOffset - 22, true)
    }
    const detected = detectFileType(zip)
    expect(detected?.mime).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(detected?.extension).toBe('xlsx')
  })

  it('reads a ZIP that carries a folder-like name as a plain ZIP', () => {
    const zip = zipWithEntries(['word/notes.txt'])
    expect(detectFileType(zip)?.mime).toBe('application/zip')
  })

  it('does not identify a malformed OLE2 container', () => {
    const malformed = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
    expect(detectFileType(malformed)).toBeNull()
  })

  it('does not detect an unlinked Workbook entry as xls', () => {
    const ole = oleWithStreams(['SomeOtherStream', 'Workbook'])
    const dirView = new DataView(ole.buffer, 512 * 3, 512)
    // Unlink entry 2 ("Workbook") from entry 1 ("SomeOtherStream").
    dirView.setUint32(128 + 0x48, 0xffffffff, true)
    const detected = detectFileType(ole)
    expect(detected?.mime).toBe('application/x-ole-storage')
    expect(detected?.extension).not.toBe('xls')

    // Unlink all children from root storage -> no reachable entries -> null.
    dirView.setUint32(0x4c, 0xffffffff, true)
    expect(detectFileType(ole)).toBeNull()
  })

  it('returns null when an OLE2 directory chain ends in FREESECT instead of ENDOFCHAIN', () => {
    const ole = oleWithStreams(['Workbook'])
    const fatView = new DataView(ole.buffer, 512 * 2, 512)
    // Directory sector 2 ends with FREESECT (0xFFFFFFFF) instead of ENDOFCHAIN (0xFFFFFFFE).
    fatView.setUint32(2 * 4, 0xffffffff, true)
    expect(detectFileType(ole)).toBeNull()
  })

  it('does not read a storage named Workbook as a legacy xls workbook', () => {
    // A document marker counts only when it is a stream: a storage of the same name is
    // not the workbook of a legacy .xls file.
    const ole = oleWithStreams(['Workbook'])
    const dirView = new DataView(ole.buffer, 512 * 3, 512)
    dirView.setUint8(128 + 0x42, 1) // object type 1 = storage
    const detected = detectFileType(ole)
    expect(detected?.mime).toBe('application/x-ole-storage')
    expect(detected?.extension).not.toBe('xls')
  })

  it('does not read a workbook that lives inside a nested storage as a legacy xls file', () => {
    // Only the direct children of the root storage count, so the workbook of a storage
    // that lives inside another storage is not the workbook of a legacy .xls file.
    const ole = oleWithStreams(['SubStorage', 'Workbook'])
    const dirView = new DataView(ole.buffer, 512 * 3, 512)
    // Make entry 1 a storage (objectType = 1) whose child is entry 2 ("Workbook"), not a sibling.
    dirView.setUint8(128 + 0x42, 1)
    dirView.setUint32(128 + 0x48, 0xffffffff, true)
    dirView.setUint32(128 + 0x4c, 2, true)
    const detected = detectFileType(ole)
    expect(detected?.mime).toBe('application/x-ole-storage')
    expect(detected?.extension).not.toBe('xls')
  })
})

describe('checkUploadedFileType', () => {
  test.each([
    ['a PNG named .png', 'photo.png', 'image/png', PNG, 'image/png', 'png'],
    ['a JPEG named .jpg', 'photo.jpg', 'image/jpeg', JPEG, 'image/jpeg', 'jpg'],
    ['a JPEG named .jpeg', 'photo.jpeg', 'image/jpeg', JPEG, 'image/jpeg', 'jpg'],
    ['a GIF named .gif', 'anim.gif', 'image/gif', GIF89, 'image/gif', 'gif'],
    ['a WEBP named .webp', 'pic.webp', 'image/webp', WEBP, 'image/webp', 'webp'],
    ['a PDF named .pdf', 'doc.pdf', 'application/pdf', PDF, 'application/pdf', 'pdf'],
  ])('accepts %s', (_label, name, declared, buffer, mime, extension) => {
    const result = checkUploadedFileType({ name, type: declared, buffer }, MANAGED_FILE_TYPES)
    expect(result.valid).toBe(true)
    if (result.valid) {
      expect(result.mime).toBe(mime)
      expect(result.extension).toBe(extension)
    }
  })

  it('accepts a CSV whose bytes are text', () => {
    const result = checkUploadedFileType(
      { name: 'items.csv', type: 'text/csv', buffer: CSV },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
    if (result.valid) {
      expect(result.mime).toBe('text/csv')
      expect(result.extension).toBe('csv')
    }
  })

  it('accepts a CSV when the browser sends no MIME type at all', () => {
    const result = checkUploadedFileType(
      { name: 'items.csv', type: '', buffer: CSV },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
  })

  it('reads a CSV declared as text/plain as a plain text file', () => {
    // The extension tells a CSV from a TXT file; the declared type only has to agree.
    const result = checkUploadedFileType(
      { name: 'notes.txt', type: 'text/plain', buffer: CSV },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
    if (result.valid) {
      expect(result.mime).toBe('text/plain')
      expect(result.extension).toBe('txt')
    }
  })

  it('rejects HTML bytes declared as a PNG', () => {
    const result = checkUploadedFileType(
      { name: 'evil.png', type: 'image/png', buffer: HTML },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_FILE_TYPE')
    }
  })

  it('rejects executable bytes declared as a PNG', () => {
    const result = checkUploadedFileType(
      { name: 'evil.png', type: 'image/png', buffer: EXE },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_FILE_TYPE')
    }
  })

  it('rejects PNG bytes the client declared as a GIF', () => {
    const result = checkUploadedFileType(
      { name: 'photo.gif', type: 'image/gif', buffer: PNG },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
    }
  })

  it('rejects a PNG declared as a JPEG', () => {
    const result = checkUploadedFileType(
      { name: 'photo.jpg', type: 'image/jpeg', buffer: PNG },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
    }
  })

  it('rejects a file whose detected type is not in the route allow list', () => {
    const result = checkUploadedFileType(
      {
        name: 'sheet.xlsx',
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: ooxmlZip('xl/workbook.xml'),
      },
      ['image/png', 'image/jpeg']
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_FILE_TYPE')
    }
  })

  it('rejects a file with no detectable type', () => {
    const result = checkUploadedFileType(
      { name: 'photo.png', type: 'image/png', buffer: new Uint8Array(0) },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_FILE_TYPE')
    }
  })

  it('rejects a PNG with a truncated header on an image-only route', () => {
    const result = checkUploadedFileType(
      { name: 'photo.png', type: 'image/png', buffer: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
      ['image/png', 'image/jpeg']
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('INVALID_FILE_TYPE')
    }
  })

  it('accepts the application/octet-stream declaration browsers send for unknown files', () => {
    const result = checkUploadedFileType(
      { name: 'photo.png', type: 'application/octet-stream', buffer: PNG },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
  })

  it('treats the client file name as a label: the stored extension comes from the content', () => {
    // The client file name is never trusted (owner decision 2026-12-02): a PNG named
    // "evil.html" is stored as a PNG.
    const result = checkUploadedFileType(
      { name: 'evil.html', type: 'image/png', buffer: PNG },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
    if (result.valid) {
      expect(result.extension).toBe('png')
    }
  })

  it('rejects a file whose name extension contradicts the bytes when the route needs it', () => {
    const result = checkUploadedFileType(
      { name: 'items.csv', type: 'text/csv', buffer: PNG },
      MANAGED_FILE_TYPES,
      { requireExtensionMatch: true }
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
    }
  })

  it('rejects a file whose name extension contradicts the bytes when the client sent no type', () => {
    const result = checkUploadedFileType(
      { name: 'items.csv', type: '', buffer: PNG },
      MANAGED_FILE_TYPES,
      { requireExtensionMatch: true }
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
    }
  })

  it('rejects a file without an extension when the route needs the extension', () => {
    // ".csv" has no extension to speak of: the route cannot tell what the file is.
    const result = checkUploadedFileType(
      { name: '.csv', type: 'text/csv', buffer: CSV },
      MANAGED_FILE_TYPES,
      { requireExtensionMatch: true }
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
      expect(result.error).toContain('no extension')
    }
  })

  it('treats application/octet-stream like no declared type: the extension still has to match', () => {
    const result = checkUploadedFileType(
      { name: 'items.csv', type: 'application/octet-stream', buffer: PNG },
      MANAGED_FILE_TYPES,
      { requireExtensionMatch: true }
    )
    expect(result.valid).toBe(false)
    if (!result.valid) {
      expect(result.code).toBe('FILE_TYPE_MISMATCH')
    }
  })

  it('checks an already detected type without detecting the bytes twice', () => {
    const detected = detectFileType(PNG)
    const result = checkDetectedFileType(
      detected,
      { name: 'photo.png', type: 'image/png', buffer: PNG },
      MANAGED_FILE_TYPES
    )
    expect(result.valid).toBe(true)
  })
})

describe('extensionForFileType', () => {
  test.each([
    ['image/png', 'png'],
    ['image/jpeg', 'jpg'],
    ['text/csv', 'csv'],
    ['text/plain', 'txt'],
    ['application/x-ole-storage', 'bin'],
    ['image/svg+xml', 'bin'],
    ['__proto__', 'bin'],
    ['constructor', 'bin'],
    ['toString', 'bin'],
    [null, 'bin'],
  ])('the stored type %s is stored as .%s', (fileType, extension) => {
    expect(extensionForFileType(fileType)).toBe(extension)
  })
})

describe('detectFileType on a real workbook', () => {
  it('detects an ExcelJS workbook as an XLSX', async () => {
    const workbook = new ExcelJS.Workbook()
    workbook.addWorksheet('Sheet1').addRow(['name', 'sku'])
    const raw = await workbook.xlsx.writeBuffer()
    const bytes = new Uint8Array(raw instanceof ArrayBuffer ? raw : new Uint8Array(raw).buffer)

    const detected = detectFileType(bytes)
    expect(detected?.mime).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(detected?.extension).toBe('xlsx')
  })
})

describe('extensionOf', () => {
  test.each([
    ['photo.PNG', 'png'],
    ['photo.tar.gz', 'gz'],
    ['noextension', ''],
    ['.hidden', ''],
    ['dir/photo.jpg', 'jpg'],
  ])('extensionOf(%s) is "%s"', (name, extension) => {
    expect(extensionOf(name)).toBe(extension)
  })
})
