/**
 * Shared byte fixtures for the upload tests (B3, 2026-12-06).
 *
 * The fixtures build real file headers, so the magic-byte detection is exercised against
 * the bytes a browser would really send.
 */

export function asciiBytes(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0) & 0xff)
}

export function utf8Bytes(text: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(text)
  const out = new Uint8Array(new ArrayBuffer(encoded.length))
  out.set(encoded)
  return out
}

export function concatBytes(...parts: number[][]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(new ArrayBuffer(total))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** A ZIP archive with the given entries, laid out the way a real archive is. */
export function zipWithEntries(entryNames: string[], comment: number[] = []): Uint8Array<ArrayBuffer> {
  const localParts: number[][] = []
  const centralParts: number[][] = []
  let localSize = 0

  for (const entryName of entryNames) {
    const name = asciiBytes(entryName)
    const data = asciiBytes('x')
    const size = data.length

    const localHeader: number[] = [
      0x50, 0x4b, 0x03, 0x04, // local file header signature
      0x14, 0x00, // version needed
      0x00, 0x00, // flags
      0x00, 0x00, // compression: stored
      0x00, 0x00, // modification time
      0x00, 0x00, // modification date
      0x00, 0x00, 0x00, 0x00, // crc32
      size & 0xff, (size >> 8) & 0xff, 0x00, 0x00, // compressed size
      size & 0xff, (size >> 8) & 0xff, 0x00, 0x00, // uncompressed size
      name.length & 0xff, (name.length >> 8) & 0xff, // file name length
      0x00, 0x00, // extra field length
      ...name,
      ...data,
    ]

    const centralHeader: number[] = [
      0x50, 0x4b, 0x01, 0x02, // central directory file header signature
      0x14, 0x00, // version made by
      0x14, 0x00, // version needed
      0x00, 0x00, // flags
      0x00, 0x00, // compression: stored
      0x00, 0x00, // modification time
      0x00, 0x00, // modification date
      0x00, 0x00, 0x00, 0x00, // crc32
      size & 0xff, (size >> 8) & 0xff, 0x00, 0x00, // compressed size
      size & 0xff, (size >> 8) & 0xff, 0x00, 0x00, // uncompressed size
      name.length & 0xff, (name.length >> 8) & 0xff, // file name length
      0x00, 0x00, // extra field length
      0x00, 0x00, // file comment length
      0x00, 0x00, // disk number start
      0x00, 0x00, // internal file attributes
      0x00, 0x00, 0x00, 0x00, // external file attributes
      0x00, 0x00, 0x00, 0x00, // relative offset of the local header
      ...name,
    ]

    localParts.push(localHeader, data)
    centralParts.push(centralHeader)
    localSize += localHeader.length + data.length
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0)
  const count = entryNames.length
  const eocd: number[] = [
    0x50, 0x4b, 0x05, 0x06, // end of central directory signature
    0x00, 0x00, // disk number
    0x00, 0x00, // disk with the central directory
    count & 0xff, (count >> 8) & 0xff, // entries on this disk
    count & 0xff, (count >> 8) & 0xff, // total entries
    centralSize & 0xff, (centralSize >> 8) & 0xff, 0x00, 0x00,
    localSize & 0xff, (localSize >> 8) & 0xff, 0x00, 0x00,
    comment.length & 0xff, (comment.length >> 8) & 0xff, // comment length
    ...comment,
  ]

  return concatBytes(...localParts, ...centralParts, eocd)
}

/** An OOXML document: the content types part plus the office part of the format. */
export function ooxmlZip(officePart: string, comment: number[] = []): Uint8Array<ArrayBuffer> {
  return zipWithEntries(['[Content_Types].xml', officePart], comment)
}

/**
 * An OLE2 container whose directory carries the given stream names.
 * The container is built the way a real one is: a 512 byte header, a FAT sector and a
 * directory sector with 128 byte entries.
 */
export function oleWithStreams(streamNames: string[]): Uint8Array<ArrayBuffer> {
  const SECTOR = 512
  const entries = ['Root Entry', ...streamNames]
  const dirSectors = Math.max(1, Math.ceil(entries.length / 4))
  // The header is not a sector: sector 0 starts right after it, so sector n sits at
  // (n + 1) * SECTOR.
  const headerSize = SECTOR
  const buffer = new Uint8Array(new ArrayBuffer(headerSize + SECTOR * (2 + dirSectors)))
  const view = new DataView(buffer.buffer)

  buffer.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0)
  view.setUint16(0x1c, 0xfffe, true) // byte order
  view.setUint16(0x1e, 9, true) // sector shift: 512 byte sectors
  view.setUint16(0x20, 6, true) // mini sector shift
  view.setUint32(0x2c, 1, true) // one FAT sector
  view.setUint32(0x30, 2, true) // the directory starts in sector 2
  view.setUint32(0x38, 4096, true) // mini stream cutoff
  view.setUint32(0x4c, 1, true) // DIFAT: the FAT lives in sector 1

  // The FAT: the FAT sector and the directory chain end with ENDOFCHAIN (0xFFFFFFFE).
  const fat = new DataView(buffer.buffer, headerSize + SECTOR, SECTOR)
  fat.setUint32(0, 0xfffffffe, true)
  fat.setUint32(4, 0xfffffffe, true)
  for (let d = 0; d < dirSectors; d++) {
    const sectorId = 2 + d
    fat.setUint32(sectorId * 4, d < dirSectors - 1 ? sectorId + 1 : 0xfffffffe, true)
  }
  for (let index = 2 + dirSectors; index < SECTOR / 4; index++) {
    fat.setUint32(index * 4, 0xffffffff, true)
  }

  // The directory: the root entry links to the streams via its child and right-sibling chain.
  const directoryOffset = headerSize + SECTOR * 2
  const dir = new DataView(buffer.buffer, directoryOffset, SECTOR * dirSectors)
  entries.forEach((name, index) => {
    const base = index * 128
    const utf16 = new Uint8Array(64)
    for (let char = 0; char < name.length; char++) {
      const code = name.charCodeAt(char)
      utf16[char * 2] = code & 0xff
      utf16[char * 2 + 1] = (code >> 8) & 0xff
    }
    buffer.set(utf16, directoryOffset + base)
    dir.setUint16(base + 0x40, (name.length + 1) * 2, true) // name length in bytes
    dir.setUint8(base + 0x42, index === 0 ? 5 : 2) // root storage / stream
    dir.setUint8(base + 0x43, 1) // black
    dir.setUint32(base + 0x44, 0xffffffff, true) // left sibling
    const rightSibling = index > 0 && index < entries.length - 1 ? index + 1 : 0xffffffff
    const child = index === 0 && entries.length > 1 ? 1 : 0xffffffff
    dir.setUint32(base + 0x48, rightSibling, true)
    dir.setUint32(base + 0x4c, child, true)
    dir.setUint32(base + 0x74, 0xfffffffe, true) // start sector
    dir.setUint32(base + 0x78, 0, true) // stream size
  })

  return buffer
}

/** A DOS/Windows executable: the MZ header points at a PE header inside the file. */
export function peExecutable(): Uint8Array<ArrayBuffer> {
  const buffer = new Uint8Array(new ArrayBuffer(160))
  buffer.set(asciiBytes('MZ'), 0)
  const view = new DataView(buffer.buffer)
  view.setUint32(0x3c, 0x80, true) // e_lfanew
  buffer.set([0x50, 0x45, 0x00, 0x00], 0x80) // 'PE\0\0'
  return buffer
}

/** An ISO base media file: a 20-byte box size, the 'ftyp' type and the brand of the file. */
export function isoBaseMedia(brand: string): Uint8Array<ArrayBuffer> {
  return concatBytes(
    [0x00, 0x00, 0x00, 0x14], // box size (20 bytes)
    asciiBytes('ftyp'),
    asciiBytes(brand),
    [0x00, 0x00, 0x00, 0x00],
    asciiBytes('isom')
  )
}

function uint32Be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function crc32(bytes: number[]): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: number[]): number[] {
  const body = [...asciiBytes(type), ...data]
  return [...uint32Be(data.length), ...body, ...uint32Be(crc32(body))]
}

/** A valid minimal 1x1 RGBA PNG: signature, IHDR, IDAT, and IEND with real CRCs. */
export function pngBytes(): Uint8Array<ArrayBuffer> {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  const ihdr = pngChunk('IHDR', [
    0x00, 0x00, 0x00, 0x01, // width: 1
    0x00, 0x00, 0x00, 0x01, // height: 1
    0x08, // bit depth: 8
    0x06, // color type: RGBA
    0x00, // compression
    0x00, // filter
    0x00, // interlace
  ])
  const idat = pngChunk('IDAT', [
    0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0xf0, 0x1f, 0x00, 0x05, 0x00, 0x01, 0xff,
  ])
  const iend = pngChunk('IEND', [])
  return concatBytes(signature, ihdr, idat, iend)
}

/** HTML bytes dressed up as an image. */
export function htmlBytes(): Uint8Array<ArrayBuffer> {
  return utf8Bytes(
    '<!DOCTYPE html><html><head><script>alert(document.cookie)</script></head><body>evil</body></html>'
  )
}

/**
 * A minimal PDF document: the signature and the end of the file. The content
 * detection of B3 reads the leading bytes only, so the body may be short.
 */
export function pdfBytes(): Uint8Array<ArrayBuffer> {
  return concatBytes(
    asciiBytes('%PDF-1.7'),
    asciiBytes('\n1 0 obj\n<< /Type /Catalog >>\nendobj\n'),
    asciiBytes('trailer\n<< /Root 1 0 R >>\n%%EOF\n'),
  )
}

/**
 * A minimal JPEG image: the signature of the format and an empty frame.
 */
export function jpegBytes(): Uint8Array<ArrayBuffer> {
  return concatBytes(
    [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01],
    [0xff, 0xd9],
  )
}

/**
 * Bytes of an exact length, starting with the signature of a PDF. The suite
 * of the station uses them for the boundaries of the largest file.
 */
export function pdfBytesOfSize(size: number): Uint8Array<ArrayBuffer> {
  const head = pdfBytes()
  if (size <= head.length) return head.slice(0, size) as Uint8Array<ArrayBuffer>
  const out = new Uint8Array(new ArrayBuffer(size))
  out.set(head, 0)
  for (let index = head.length; index < size; index += 1) {
    out[index] = 0x20
  }
  return out
}
