/**
 * Magic-byte detection for uploaded files (B3, 2026-12-06).
 *
 * The client controls the MIME type and the file name it sends, so neither can be trusted.
 * This module reads the first bytes of the uploaded buffer and reports the type the content
 * really is. The upload routes then refuse anything that is not in their allow list or that
 * contradicts what the client declared, and they store the detected type instead.
 *
 * The module only uses Uint8Array and TextDecoder, so it stays free of Node-only APIs.
 */

export type DetectedFileKind = 'image' | 'document' | 'text' | 'archive' | 'media' | 'binary'

export interface DetectedFileType {
  /** Canonical MIME type of the content */
  mime: string
  /** Canonical file extension of the content */
  extension: string
  kind: DetectedFileKind
  /** MIME types a client may legitimately declare for this content */
  acceptedMimes: string[]
  /** File extensions a client may legitimately use for this content */
  acceptedExtensions: string[]
}

/** Error codes the upload routes return so the client can translate the message. */
export type FileTypeErrorCode = 'INVALID_FILE_TYPE' | 'FILE_TYPE_MISMATCH'

export type FileTypeCheckResult =
  | { valid: true; mime: string; extension: string; detected: DetectedFileType }
  | { valid: false; code: FileTypeErrorCode; error: string }

export interface UploadedFile {
  /** File name as sent by the client (never trusted for the stored type) */
  name: string
  /** MIME type as declared by the client (never trusted) */
  type: string
  /** The uploaded bytes */
  buffer: Uint8Array
}

export interface FileTypeCheckOptions {
  /**
   * Require the file name extension to match the detected type even when the client sent
   * a MIME type. Routes that dispatch on the extension (the import routes) need this;
   * the other routes only display the file name, and there the client file name is a
   * label while the stored type and extension come from the detected content.
   */
  requireExtensionMatch?: boolean
}

/**
 * MIME types the general file manager accepts.
 */
export const MANAGED_FILE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/csv',
  'text/plain',
  'video/mp4',
  'video/quicktime',
  'video/x-msvideo',
  'video/webm',
  'video/ogg',
  'application/zip',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
]

/**
 * The extension each managed MIME type is stored with. A file whose stored type is not in
 * this map (an unknown type, or SVG, which is never stored) is stored as a plain binary.
 */
const MANAGED_FILE_EXTENSIONS = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp'],
  ['application/pdf', 'pdf'],
  ['application/msword', 'doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.ms-excel', 'xls'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ['text/csv', 'csv'],
  ['text/plain', 'txt'],
  ['video/mp4', 'mp4'],
  ['video/quicktime', 'mov'],
  ['video/x-msvideo', 'avi'],
  ['video/webm', 'webm'],
  ['video/ogg', 'ogg'],
  ['application/zip', 'zip'],
  ['application/x-rar-compressed', 'rar'],
  ['application/x-7z-compressed', '7z'],
])

/**
 * The extension a file of the given stored MIME type is stored with. The stored type is
 * the one the content detection produced, never a file name the client sent.
 */
export function extensionForFileType(fileType: string | null | undefined): string {
  if (!fileType) return 'bin'
  return MANAGED_FILE_EXTENSIONS.get(normalizeMime(fileType)) ?? 'bin'
}

/** MIME types a client may declare for a plain text (CSV/TXT) upload. */
const TEXT_DECLARED_MIMES = new Set([
  'text/csv',
  'text/plain',
  'application/csv',
  'application/vnd.ms-excel',
])

/** The extensions each plain text MIME type is stored with. */
const TEXT_MIME_EXTENSIONS: Record<string, string[]> = {
  'text/csv': ['csv'],
  'text/plain': ['txt'],
}

/** How many leading bytes are inspected for the text rules. */
const TEXT_HEAD_BYTES = 64 * 1024

/**
 * Markup is refused: a scriptable document (HTML, SVG) in the inspected head is not
 * stored, and a file that starts with a tag is not plain text either. A "<" followed by
 * a space or a digit is ordinary text (a CSV cell like "< 10"), so it stays allowed.
 */
const TEXT_REFUSAL_PATTERNS = [
  /^<[a-z!?/]/i,
  /<script/i,
  /<svg/i,
  /<html/i,
  /<\?xml/i,
]

/** How many central directory entries of a ZIP are read. */
const MAX_ZIP_ENTRIES = 4096

/** How many bytes of the central directory of a ZIP are read. */
const MAX_ZIP_DIRECTORY_BYTES = 1024 * 1024

/** How many directory sectors of an OLE2 container are read. */
const MAX_OLE_DIRECTORY_SECTORS = 1024

/** How many entry names of an OLE2 container are collected. */
const MAX_OLE_ENTRY_NAMES = 4096

/** The ISO base media brands that carry an MP4 video stream. */
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'dash',
  'M4V ',
])

function detected(
  mime: string,
  extension: string,
  kind: DetectedFileKind,
  acceptedMimes: string[],
  acceptedExtensions: string[]
): DetectedFileType {
  return { mime, extension, kind, acceptedMimes, acceptedExtensions }
}

function hasBytes(buffer: Uint8Array, bytes: number[]): boolean {
  if (buffer.length < bytes.length) return false
  return bytes.every((byte, index) => buffer[index] === byte)
}

/** The bytes of an ASCII string, for the signature comparisons. */
function asciiBytes(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0) & 0xff)
}

/**
 * The buffer as one latin1 string, so a byte sequence can be looked up with the native
 * string search instead of a JavaScript loop over every byte.
 */
function latin1(buffer: Uint8Array): string {
  return new TextDecoder('latin1').decode(buffer)
}

function isZipHeader(buffer: Uint8Array): boolean {
  if (buffer.length < 4) return false
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false
  const third = buffer[2]
  const fourth = buffer[3]
  return (
    (third === 0x03 && fourth === 0x04) ||
    (third === 0x05 && fourth === 0x06) ||
    (third === 0x07 && fourth === 0x08)
  )
}

/**
 * The offsets of the end-of-central-directory candidates, from the end of the buffer
 * backwards. A ZIP comment may carry bytes that look like an EOCD record, so the
 * candidates are not trusted on their signature alone: each one is tried in turn and the
 * first one whose central directory really parses is the record of the archive.
 */
function zipEocdCandidates(buffer: Uint8Array): number[] {
  const minOffset = Math.max(0, buffer.length - 22 - 0xffff)
  const candidates: number[] = []
  for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
    if (
      buffer[offset] === 0x50 &&
      buffer[offset + 1] === 0x4b &&
      buffer[offset + 2] === 0x05 &&
      buffer[offset + 3] === 0x06
    ) {
      candidates.push(offset)
    }
  }
  return candidates
}

/**
 * The cheap bounds of an end-of-central-directory candidate: its central directory has to
 * fit before it, its comment has to reach the end of the buffer, and the directory has to
 * stay inside the limits.
 */
function isZipEocdCandidate(buffer: Uint8Array, view: DataView, eocd: number): boolean {
  const entryCount = view.getUint16(eocd + 10, true)
  const cdSize = view.getUint32(eocd + 12, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  const commentLength = view.getUint16(eocd + 20, true)
  if (cdOffset + cdSize > eocd) return false
  if (eocd + 22 + commentLength !== buffer.length) return false
  if (entryCount > MAX_ZIP_ENTRIES) return false
  if (cdSize > MAX_ZIP_DIRECTORY_BYTES) return false
  return true
}

/**
 * The entry names of the central directory of one end-of-central-directory candidate.
 * The candidate counts only when it declares at least one entry, its central directory
 * fits before it, its comment reaches exactly the end of the buffer, and the directory
 * itself parses: the walk reads exactly the declared number of entries, every entry header
 * has to be inside the directory and carry the central directory signature, and the walk
 * has to consume the declared directory size exactly.
 * Returns null when the candidate does not hold a readable directory.
 */
function readZipCentralDirectory(
  buffer: Uint8Array,
  view: DataView,
  eocd: number
): string[] | null {
  if (!isZipEocdCandidate(buffer, view, eocd)) return null

  const entryCount = view.getUint16(eocd + 10, true)
  const cdSize = view.getUint32(eocd + 12, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  const cdEnd = cdOffset + cdSize
  // A real archive holds entries: a record that declares none is not the record of the
  // archive, so it is skipped like every other record that does not parse.
  if (entryCount === 0) return null
  const decoder = new TextDecoder('utf-8')
  const names: string[] = []
  let cursor = cdOffset
  for (let entry = 0; entry < entryCount; entry++) {
    if (cursor + 46 > cdEnd) return null
    // Central directory file header signature: 50 4B 01 02
    if (!hasBytes(buffer.subarray(cursor), [0x50, 0x4b, 0x01, 0x02])) return null
    const nameLength = view.getUint16(cursor + 28, true)
    const extraLength = view.getUint16(cursor + 30, true)
    const commentLength = view.getUint16(cursor + 32, true)
    const nameStart = cursor + 46
    const nextCursor = nameStart + nameLength + extraLength + commentLength
    if (nextCursor > cdEnd) return null
    names.push(decoder.decode(buffer.subarray(nameStart, nameStart + nameLength)))
    cursor = nextCursor
  }
  // The walk has to consume the declared directory size exactly: a record that leaves bytes
  // over, or that stops short of it, does not describe the archive.
  if (cursor !== cdEnd) return null
  return names
}

/**
 * The entry names of a ZIP archive, read from its central directory.
 * Every end-of-central-directory candidate is tried in turn, so a record that only looks
 * like one (a plausible record inside the ZIP comment) cannot hide the real one.
 * Returns null when no candidate holds a readable directory.
 */
function zipEntryNames(buffer: Uint8Array): string[] | null {
  if (buffer.length < 22) return null
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  // Every candidate in the window is tried: the window itself (the last 22 + 0xFFFF bytes)
  // is what bounds the scan, so no cap on the number of candidates is needed.
  for (const eocd of zipEocdCandidates(buffer)) {
    if (!isZipEocdCandidate(buffer, view, eocd)) continue
    const names = readZipCentralDirectory(buffer, view, eocd)
    if (names) return names
  }
  return null
}

const OLE_ENDOFCHAIN = 0xfffffffe
const OLE_NOSTREAM = 0xffffffff

interface OleDirectoryEntry {
  name: string
  objectType: number
  left: number
  right: number
  child: number
}

/** A directory entry of an OLE2 container, with the type of the object it names. */
interface OleEntry {
  name: string
  /** 1 = storage, 2 = stream */
  objectType: number
}

/**
 * Collect the entries that are direct children of the root storage (SID 0).
 * Only the child tree of the root is walked: the children of a nested storage are not
 * reached, so a stream that lives inside a sub-storage is not a child of the root.
 * Returns null when the root has no reachable child.
 */
function collectRootChildEntries(entries: OleDirectoryEntry[]): OleEntry[] | null {
  if (entries.length === 0 || entries[0].objectType !== 5) return null

  const collected: OleEntry[] = []
  const visited = new Set<number>([0])
  const stack: number[] = []
  if (entries[0].child !== OLE_NOSTREAM) {
    stack.push(entries[0].child)
  }

  while (stack.length > 0) {
    const sid = stack.pop()!
    if (sid === OLE_NOSTREAM || visited.has(sid) || sid >= entries.length) continue
    if (visited.size >= MAX_OLE_ENTRY_NAMES) return null
    visited.add(sid)

    const entry = entries[sid]
    if (entry.objectType !== 1 && entry.objectType !== 2) continue
    if (entry.name.length > 0) {
      collected.push({ name: entry.name, objectType: entry.objectType })
    }
    // Only the siblings of the entry are walked: the child pointer of a storage leads
    // to the entries of that storage, which are not children of the root storage.
    if (entry.left !== OLE_NOSTREAM) stack.push(entry.left)
    if (entry.right !== OLE_NOSTREAM) stack.push(entry.right)
  }

  return collected.length > 0 ? collected : null
}

/**
 * The directory entries of an OLE2 container that are direct children of the root storage.
 * The directory is a stream of 128 byte entries whose name is UTF-16LE; the chain of
 * sectors is walked through the FAT and must terminate with ENDOFCHAIN (0xFFFFFFFE).
 * Returns null when the container is malformed.
 */
function oleRootEntries(buffer: Uint8Array): OleEntry[] | null {
  if (buffer.length < 512) return null

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const sectorShift = view.getUint16(0x1e, true)
  if (sectorShift !== 9 && sectorShift !== 12) return null
  const sectorSize = 1 << sectorShift
  const entriesPerFatSector = sectorSize / 4
  const firstDirectorySector = view.getUint32(0x30, true)

  // The DIFAT in the header lists the sectors of the FAT.
  const fatSectors: number[] = []
  for (let index = 0; index < 109; index++) {
    const sector = view.getUint32(0x4c + index * 4, true)
    if (sector === OLE_NOSTREAM || sector === OLE_ENDOFCHAIN) break
    fatSectors.push(sector)
  }
  if (fatSectors.length === 0) return null

  const nextSector = (sector: number): number | null => {
    const fatSector = fatSectors[Math.floor(sector / entriesPerFatSector)]
    if (fatSector === undefined) return null
    const offset = (fatSector + 1) * sectorSize + (sector % entriesPerFatSector) * 4
    if (offset + 4 > buffer.length) return null
    return view.getUint32(offset, true)
  }

  const decoder = new TextDecoder('utf-16le')
  const entries: OleDirectoryEntry[] = []
  const visitedSectors = new Set<number>()
  let sector = firstDirectorySector
  while (sector !== OLE_ENDOFCHAIN) {
    if (sector >= 0xfffffffc || visitedSectors.has(sector)) return null
    if (visitedSectors.size >= MAX_OLE_DIRECTORY_SECTORS) return null
    visitedSectors.add(sector)

    const base = (sector + 1) * sectorSize
    if (base + sectorSize > buffer.length) return null
    for (let offset = 0; offset + 128 <= sectorSize; offset += 128) {
      if (entries.length >= MAX_OLE_ENTRY_NAMES) return null
      const entryStart = base + offset
      const nameLength = view.getUint16(entryStart + 0x40, true)
      const name =
        nameLength >= 4 && nameLength <= 64 && nameLength % 2 === 0
          ? decoder.decode(buffer.subarray(entryStart, entryStart + nameLength - 2)).replace(/\0+$/, '')
          : ''
      entries.push({
        name,
        objectType: view.getUint8(entryStart + 0x42),
        left: view.getUint32(entryStart + 0x44, true),
        right: view.getUint32(entryStart + 0x48, true),
        child: view.getUint32(entryStart + 0x4c, true),
      })
    }

    const next = nextSector(sector)
    if (next === null) return null
    sector = next
  }

  return collectRootChildEntries(entries)
}

/**
 * Detect the real type of an uploaded file from its leading bytes.
 * Returns null when the content is binary and matches no known signature.
 */
export function detectFileType(buffer: Uint8Array): DetectedFileType | null {
  if (!buffer || buffer.length === 0) return null

  // JPEG: FF D8 FF
  if (hasBytes(buffer, [0xff, 0xd8, 0xff])) {
    return detected(
      'image/jpeg',
      'jpg',
      'image',
      ['image/jpeg', 'image/jpg', 'image/pjpeg'],
      ['jpg', 'jpeg']
    )
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (hasBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return detected('image/png', 'png', 'image', ['image/png', 'image/x-png'], ['png'])
  }

  // GIF87a / GIF89a
  if (hasBytes(buffer, asciiBytes('GIF87a')) || hasBytes(buffer, asciiBytes('GIF89a'))) {
    return detected('image/gif', 'gif', 'image', ['image/gif'], ['gif'])
  }

  // RIFF containers: WEBP (image) and AVI (video)
  if (hasBytes(buffer, asciiBytes('RIFF'))) {
    if (hasBytes(buffer.subarray(8), asciiBytes('WEBP'))) {
      return detected('image/webp', 'webp', 'image', ['image/webp'], ['webp'])
    }
    if (hasBytes(buffer.subarray(8), asciiBytes('AVI '))) {
      return detected(
        'video/x-msvideo',
        'avi',
        'media',
        ['video/x-msvideo', 'video/avi', 'video/msvideo'],
        ['avi']
      )
    }
  }

  // PDF: %PDF-
  if (hasBytes(buffer, asciiBytes('%PDF-'))) {
    return detected(
      'application/pdf',
      'pdf',
      'document',
      ['application/pdf', 'application/x-pdf'],
      ['pdf']
    )
  }

  // Legacy OLE2 container: .doc / .xls / .ppt, or a password-protected OOXML file
  if (hasBytes(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return detectOleType(buffer)
  }

  // ZIP container: an OOXML document or a plain zip
  if (isZipHeader(buffer)) {
    return detectZipType(buffer)
  }

  // RAR
  if (hasBytes(buffer, asciiBytes('Rar!\u001a\u0007'))) {
    return detected(
      'application/x-rar-compressed',
      'rar',
      'archive',
      ['application/x-rar-compressed', 'application/vnd.rar'],
      ['rar']
    )
  }

  // 7-Zip
  if (hasBytes(buffer, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return detected(
      'application/x-7z-compressed',
      '7z',
      'archive',
      ['application/x-7z-compressed'],
      ['7z']
    )
  }

  // ISO base media: MP4 and QuickTime
  const isoMedia = detectIsoBaseMedia(buffer)
  if (isoMedia) return isoMedia

  // Matroska / WebM
  if (hasBytes(buffer, [0x1a, 0x45, 0xdf, 0xa3])) {
    return detected('video/webm', 'webm', 'media', ['video/webm', 'audio/webm'], ['webm'])
  }

  // Ogg
  if (hasBytes(buffer, asciiBytes('OggS'))) {
    return detected(
      'video/ogg',
      'ogg',
      'media',
      ['video/ogg', 'audio/ogg', 'application/ogg'],
      ['ogg']
    )
  }

  // DOS / Windows executable: the PE header has to be there as well
  if (hasBytes(buffer, asciiBytes('MZ')) && isPortableExecutable(buffer)) {
    return detected(
      'application/x-msdownload',
      'exe',
      'binary',
      ['application/x-msdownload', 'application/x-dosexec'],
      ['exe']
    )
  }

  return detectTextType(buffer)
}

/**
 * A ZIP holds an OOXML document when its central directory carries the content types part
 * and the office part of one of the three office formats. The entry names are read from
 * the central directory only: a ZIP whose central directory cannot be read is not
 * identified at all.
 */
function detectZipType(buffer: Uint8Array): DetectedFileType | null {
  const names = zipEntryNames(buffer)
  if (!names) return null

  const lowerNames = names.map((name) => name.toLowerCase())
  const has = (name: string) => lowerNames.includes(name)

  if (has('[content_types].xml')) {
    if (has('word/document.xml')) {
      const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      return detected(mime, 'docx', 'document', [mime], ['docx'])
    }
    if (has('xl/workbook.xml')) {
      const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      return detected(
        mime,
        'xlsx',
        'document',
        [mime, 'application/vnd.ms-excel', 'application/zip'],
        ['xlsx']
      )
    }
    if (has('ppt/presentation.xml')) {
      const mime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      return detected(mime, 'pptx', 'document', [mime], ['pptx'])
    }
  }

  return detected(
    'application/zip',
    'zip',
    'archive',
    ['application/zip', 'application/x-zip-compressed'],
    ['zip']
  )
}

/**
 * An OLE2 container is a legacy .doc, .xls or .ppt; the entry names tell them apart.
 * A container with an encrypted package is a password-protected OOXML file.
 *
 * A marker only counts when it is a stream that is a direct child of the root storage:
 * a storage of the same name, or a stream that lives inside a nested storage, is not a
 * marker and the container stays an unknown OLE storage.
 */
function detectOleType(buffer: Uint8Array): DetectedFileType | null {
  const entries = oleRootEntries(buffer)
  if (!entries) return null
  const streams = new Set(
    entries.filter((entry) => entry.objectType === 2).map((entry) => entry.name)
  )
  const has = (name: string) => streams.has(name)

  if (has('WordDocument')) {
    return detected(
      'application/msword',
      'doc',
      'document',
      ['application/msword', 'application/doc'],
      ['doc']
    )
  }
  if (has('Workbook') || has('Book')) {
    return detected(
      'application/vnd.ms-excel',
      'xls',
      'document',
      ['application/vnd.ms-excel', 'application/x-msexcel', 'application/excel'],
      ['xls']
    )
  }
  if (has('PowerPoint Document')) {
    return detected(
      'application/vnd.ms-powerpoint',
      'ppt',
      'document',
      ['application/vnd.ms-powerpoint'],
      ['ppt']
    )
  }
  if (has('EncryptedPackage') || has('EncryptionInfo')) {
    return detected(
      'application/x-encrypted-ooxml',
      'ole',
      'document',
      ['application/x-encrypted-ooxml'],
      ['ole']
    )
  }
  return detected(
    'application/x-ole-storage',
    'ole',
    'document',
    ['application/x-ole-storage'],
    ['ole']
  )
}

/**
 * An ISO base media file starts with a box whose size is at least 16 bytes, followed by
 * the "ftyp" box type and the brand of the file. A brand this application does not accept
 * (HEIC, AVIF, ...) is not identified at all; an unknown brand is not an ISO media file
 * either, so the bytes are read as text.
 */
function detectIsoBaseMedia(buffer: Uint8Array): DetectedFileType | null {
  if (buffer.length < 16) return null
  if (!hasBytes(buffer.subarray(4), asciiBytes('ftyp'))) return null

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const boxSize = view.getUint32(0, false)
  if (boxSize < 16 || buffer.length < boxSize) return null

  const brand = latin1(buffer.subarray(8, 12))
  if (brand === 'qt  ') {
    return detected(
      'video/quicktime',
      'mov',
      'media',
      ['video/quicktime', 'video/mov'],
      ['mov']
    )
  }
  if (MP4_BRANDS.has(brand)) {
    return detected('video/mp4', 'mp4', 'media', ['video/mp4', 'application/mp4'], ['mp4'])
  }
  return null
}

/**
 * A DOS/Windows executable points at its PE header through e_lfanew; the header has to be
 * inside the uploaded bytes for the file to be an executable.
 */
function isPortableExecutable(buffer: Uint8Array): boolean {
  if (buffer.length < 0x40) return false
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const peOffset = view.getUint32(0x3c, true)
  if (peOffset + 4 > buffer.length) return false
  return hasBytes(buffer.subarray(peOffset), [0x50, 0x45, 0x00, 0x00])
}

/**
 * Text has no signature, so it is recognised by what it is not: the bytes carry no NUL and
 * no known binary signature. Only the first 64 KiB are inspected, so the rules of this
 * check cover that head of the file. Markup is refused: a scriptable document (HTML, SVG)
 * in that head is not stored, and a file that starts with a tag is not plain text either.
 */
function detectTextType(buffer: Uint8Array): DetectedFileType | null {
  const head = buffer.subarray(0, TEXT_HEAD_BYTES)
  if (head.length === 0) return null
  // A NUL byte means the content is binary, not text.
  if (head.includes(0)) return null

  const text = new TextDecoder('utf-8').decode(head).trimStart()
  if (TEXT_REFUSAL_PATTERNS.some((pattern) => pattern.test(text))) return null

  return detected(
    'text/plain',
    'txt',
    'text',
    ['text/plain', 'text/csv', 'application/csv'],
    ['txt', 'csv']
  )
}

/** `image/jpg` is the same type as `image/jpeg`; `application/csv` is `text/csv`. */
function normalizeMime(mime: string): string {
  const clean = (mime || '').split(';')[0].trim().toLowerCase()
  if (clean === 'image/jpg') return 'image/jpeg'
  if (clean === 'application/csv') return 'text/csv'
  return clean
}

/** The lower case extension of a file name, or an empty string when it has none. */
export function extensionOf(fileName: string): string {
  const base = (fileName || '').split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return ''
  return base.slice(dot + 1).toLowerCase()
}

/**
 * Check an uploaded file against the allow list of the route that received it.
 *
 * The detected type has to be allowed and it has to agree with the MIME type the client
 * declared. The client file name is a label: the stored MIME type and the stored extension
 * come from the detected content. Only the routes that dispatch on the extension (the
 * import routes) require the extension to match as well.
 */
export function checkUploadedFileType(
  file: UploadedFile,
  allowedTypes: string[],
  options?: FileTypeCheckOptions
): FileTypeCheckResult {
  return checkDetectedFileType(detectFileType(file.buffer), file, allowedTypes, options)
}

/**
 * Check an uploaded file whose type was already detected, so a caller that needs the
 * detection for its own decision does not detect the bytes twice.
 */
export function checkDetectedFileType(
  detectedType: DetectedFileType | null,
  file: UploadedFile,
  allowedTypes: string[],
  options?: FileTypeCheckOptions
): FileTypeCheckResult {
  if (!detectedType) {
    return {
      valid: false,
      code: 'INVALID_FILE_TYPE',
      error: 'The file type could not be identified from its content.',
    }
  }

  const allowed = new Set(allowedTypes.map(normalizeMime))
  const declared = normalizeMime(file.type)
  const extension = extensionOf(file.name)
  // The client file name is only a label unless the route dispatches on the extension.
  const extensionMustMatch = options?.requireExtensionMatch === true

  // Plain text: CSV and TXT share one signature-free rule, the extension tells them apart.
  if (detectedType.kind === 'text') {
    const mime = extension === 'csv' || declared === 'text/csv' ? 'text/csv' : 'text/plain'
    if (!allowed.has(mime)) {
      return {
        valid: false,
        code: 'INVALID_FILE_TYPE',
        error: `File type ${mime} is not allowed`,
      }
    }
    if (declared && declared !== 'application/octet-stream' && !TEXT_DECLARED_MIMES.has(declared)) {
      return {
        valid: false,
        code: 'FILE_TYPE_MISMATCH',
        error: `File content is ${mime} but was declared as ${declared}`,
      }
    }
    if (extensionMustMatch) {
      if (!extension) {
        return {
          valid: false,
          code: 'FILE_TYPE_MISMATCH',
          error: 'The file name has no extension',
        }
      }
      const accepted = TEXT_MIME_EXTENSIONS[mime] ?? []
      if (!accepted.includes(extension)) {
        return {
          valid: false,
          code: 'FILE_TYPE_MISMATCH',
          error: `File extension .${extension} does not match the detected file type ${mime}`,
        }
      }
    }
    return {
      valid: true,
      mime,
      extension: mime === 'text/csv' ? 'csv' : 'txt',
      detected: detectedType,
    }
  }

  if (!allowed.has(detectedType.mime)) {
    return {
      valid: false,
      code: 'INVALID_FILE_TYPE',
      error: `File type ${detectedType.mime} is not allowed`,
    }
  }

  if (
    declared &&
    declared !== 'application/octet-stream' &&
    !detectedType.acceptedMimes.includes(declared)
  ) {
    return {
      valid: false,
      code: 'FILE_TYPE_MISMATCH',
      error: `File content is ${detectedType.mime} but was declared as ${declared}`,
    }
  }

  if (extensionMustMatch) {
    if (!extension) {
      return {
        valid: false,
        code: 'FILE_TYPE_MISMATCH',
        error: 'The file name has no extension',
      }
    }
    if (!detectedType.acceptedExtensions.includes(extension)) {
      return {
        valid: false,
        code: 'FILE_TYPE_MISMATCH',
        error: `File extension .${extension} does not match the detected file type ${detectedType.mime}`,
      }
    }
  }

  return {
    valid: true,
    mime: detectedType.mime,
    extension: detectedType.extension,
    detected: detectedType,
  }
}
