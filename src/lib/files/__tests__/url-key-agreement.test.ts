/** @jest-environment node */

/**
 * One url -> key function (round-2 review of fix/body-url-lock).
 *
 * Three readers resolve the key of a stored value: the canonicaliser of a URL
 * a request body carries (url-canonical), the resolver of the bucket
 * (keyFromUrl) and the scan of a release (storageKeyOf). A writer that stores
 * a URL the others read as another key is refused although a row names the
 * object, and a release removes an object a row still names.
 *
 * The two forms the round-2 review named are the legacy `/uploads/` prefix and
 * a public base that carries a path.
 */

interface Loaded {
  keyFromUrl: (url: string) => string | null
  cdnUrl: (key: string) => string
  storageKeyOf: (url: string | null | undefined) => string | null
  canonicalStorageUrlOf: (value: string | null | undefined) => { key: string; url: string } | null
}

const originalPublicUrl = process.env.R2_PUBLIC_URL

/** The three readers, loaded against one public base of the bucket. */
function loadWithPublicBase(publicUrl: string): Loaded {
  jest.resetModules()
  process.env.R2_PUBLIC_URL = publicUrl
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const r2 = require('@/lib/files/r2') as { keyFromUrl: Loaded['keyFromUrl']; cdnUrl: Loaded['cdnUrl'] }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lifecycle = require('@/lib/files/storage-lifecycle') as { storageKeyOf: Loaded['storageKeyOf'] }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const canonical = require('@/lib/files/url-canonical') as { canonicalStorageUrlOf: Loaded['canonicalStorageUrlOf'] }
  return {
    keyFromUrl: r2.keyFromUrl,
    cdnUrl: r2.cdnUrl,
    storageKeyOf: lifecycle.storageKeyOf,
    canonicalStorageUrlOf: canonical.canonicalStorageUrlOf,
  }
}

afterEach(() => {
  if (originalPublicUrl === undefined) delete process.env.R2_PUBLIC_URL
  else process.env.R2_PUBLIC_URL = originalPublicUrl
  jest.resetModules()
})

describe('the key of a url is the same for the writer, the bucket and the release', () => {
  it('reads the legacy /uploads/ prefix as the key of the object', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com')
    const value = '/uploads/alpha-garage/ab/own.png'
    const key = 'alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/' + key })
  })

  it('reads the path of the public base as part of the base and not of the key', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const value = 'https://cdn.example.com/cdn/alpha-garage/ab/own.png'
    const key = 'alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    // The row stores the url the client sent, never the base twice.
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: value })
  })

  it('reads the legacy /uploads/ prefix under a public base that carries a path', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const value = '/uploads/alpha-garage/ab/own.png'
    const key = 'alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/cdn/' + key })
  })

  it('reads the key of an address whose host is written in another case', () => {
    // Round-3 review of fix/body-url-lock: the host of an address is
    // case-insensitive, so the same object is named by the two forms. The
    // path of the public base is read once, never kept in the key.
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const value = 'https://CDN.Example.COM/cdn/alpha-garage/ab/own.png'
    const key = 'alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/cdn/' + key })
  })

  it('reads the key of an address that carries the default port of its scheme', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const value = 'https://cdn.example.com:443/cdn/alpha-garage/ab/own.png'
    const key = 'alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/cdn/' + key })
  })

  it('strips the path of the public base exactly once', () => {
    // The key of an object may itself start with the path of the base: the
    // prefix is removed once, and the url a row stores never carries it twice.
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const value = 'https://cdn.example.com/cdn/cdn/alpha-garage/ab/own.png'
    const key = 'cdn/alpha-garage/ab/own.png'

    expect(loaded.keyFromUrl(value)).toBe(key)
    expect(loaded.storageKeyOf(value)).toBe(key)
    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/cdn/' + key })
  })

  it('resolves the key of the url a row stores back to the key of the value it was proven from', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com/cdn')
    const values = [
      '/uploads/alpha-garage/ab/own.png',
      'https://cdn.example.com/cdn/alpha-garage/ab/own.png',
      '/storage/private/alpha-garage/ab/own.png',
    ]

    for (const value of values) {
      const canonical = loaded.canonicalStorageUrlOf(value)
      expect(canonical).not.toBeNull()
      expect(loaded.storageKeyOf(canonical!.url)).toBe(canonical!.key)
      expect(loaded.storageKeyOf(value)).toBe(canonical!.key)
    }
  })
})

describe('a value whose path carries a dot segment is not an address of the storage', () => {
  // Round-3 review of fix/body-url-lock: the parser of a URL and the client
  // that fetches an address remove `.` and `..` from a path, while the key of
  // the bucket keeps them. A value that names one object and resolves to
  // another is refused, in every form of the dot segment.
  const values = [
    'https://cdn.example.com/alpha-garage/ab/../other-co/own.png',
    'https://cdn.example.com/alpha-garage/ab/./own.png',
    'https://cdn.example.com/alpha-garage/ab/%2e%2e/other-co/own.png',
    'https://cdn.example.com/alpha-garage/ab/%2E%2E/other-co/own.png',
    'https://cdn.example.com/alpha-garage/ab/.%2e/other-co/own.png',
    'https://cdn.example.com/alpha-garage/ab%2f..%2fother-co/own.png',
    '/uploads/alpha-garage/ab/../other-co/own.png',
    '/storage/private/alpha-garage/ab/../other-co/own.png',
  ]

  it.each(values)('refuses %s', (value) => {
    const loaded = loadWithPublicBase('https://cdn.example.com')

    expect(loaded.canonicalStorageUrlOf(value)).toBeNull()
  })

  it('keeps a key whose segments merely contain a dot', () => {
    const loaded = loadWithPublicBase('https://cdn.example.com')
    const value = 'https://cdn.example.com/alpha-garage/ab/own.v2.png'
    const key = 'alpha-garage/ab/own.v2.png'

    expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: 'https://cdn.example.com/' + key })
  })
})

describe('a value whose path carries a backslash is not an address of the storage', () => {
  // The canonical key of the bucket reads a backslash as a slash
  // (normalizeObjectKey), so a path that carries one names one object for the
  // key and another for the address the client fetches. Refused, never
  // normalised, in every form the backslash can be written in.
  const values = [
    '/items-image/..\\other-tenant/x.webp',
    'https://cdn.example.com/items-image/..\\other-tenant/x.webp',
    'https://cdn.example.com/a%5c..%5cb',
    'https://cdn.example.com/a%5C..%5Cb',
  ]

  it.each(values)('refuses %s', (value) => {
    const loaded = loadWithPublicBase('https://cdn.example.com')

    expect(loaded.canonicalStorageUrlOf(value)).toBeNull()
  })
})

describe('the path of a public base that carries characters outside ASCII', () => {
  it('reads the same key for the base path written raw and percent-encoded', () => {
    const loaded = loadWithPublicBase('https://cdn.test/café')
    const key = 'a/b.webp'

    for (const value of ['https://cdn.test/café/a/b.webp', 'https://cdn.test/caf%C3%A9/a/b.webp']) {
      expect(loaded.keyFromUrl(value)).toBe(key)
      expect(loaded.storageKeyOf(value)).toBe(key)
      expect(loaded.canonicalStorageUrlOf(value)).toEqual({ key, url: loaded.cdnUrl(key) })
      expect(loaded.keyFromUrl(loaded.cdnUrl(key))).toBe(key)
    }
  })

  it('strips the path of the base exactly once', () => {
    const loaded = loadWithPublicBase('https://cdn.test/café')
    const key = 'café/a/b.webp'

    expect(loaded.keyFromUrl('https://cdn.test/café/café/a/b.webp')).toBe(key)
    expect(loaded.keyFromUrl(loaded.cdnUrl(key))).toBe(key)
  })
})
