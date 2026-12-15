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
  storageKeyOf: (url: string | null | undefined) => string | null
  canonicalStorageUrlOf: (value: string | null | undefined) => { key: string; url: string } | null
}

const originalPublicUrl = process.env.R2_PUBLIC_URL

/** The three readers, loaded against one public base of the bucket. */
function loadWithPublicBase(publicUrl: string): Loaded {
  jest.resetModules()
  process.env.R2_PUBLIC_URL = publicUrl
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const r2 = require('@/lib/files/r2') as { keyFromUrl: Loaded['keyFromUrl'] }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const lifecycle = require('@/lib/files/storage-lifecycle') as { storageKeyOf: Loaded['storageKeyOf'] }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const canonical = require('@/lib/files/url-canonical') as { canonicalStorageUrlOf: Loaded['canonicalStorageUrlOf'] }
  return {
    keyFromUrl: r2.keyFromUrl,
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
