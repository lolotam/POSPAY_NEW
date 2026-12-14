/** @jest-environment node */
/**
 * The private bucket: a key under `private/` is read, written, listed and
 * deleted only in R2_PRIVATE_BUCKET_NAME with its own credentials, and every
 * such call refuses (PrivateStorageUnavailableError) when the bucket or one of
 * its credentials is missing, never falling back to the public bucket.
 */
const sent: Array<{ client: number; command: string; input: Record<string, unknown> }> = []
let clientCount = 0
const createdClients: Array<Record<string, unknown>> = []

jest.mock('@aws-sdk/client-s3', () => {
  class Command {
    constructor(public input: Record<string, unknown>) {}
  }
  const named = (name: string) =>
    class extends Command {
      static commandName = name
    }
  return {
    S3Client: class {
      id = ++clientCount
      constructor(public config: Record<string, unknown>) {
        createdClients.push(config)
      }
      async send(command: Command) {
        sent.push({
          client: this.id,
          command: (command.constructor as unknown as { commandName: string }).commandName,
          input: command.input,
        })
        if ((command.constructor as unknown as { commandName: string }).commandName === 'GetObjectCommand') {
          return { Body: { transformToByteArray: async () => new Uint8Array([1]) }, ContentType: 'image/png' }
        }
        if ((command.constructor as unknown as { commandName: string }).commandName === 'ListObjectsV2Command') {
          return { Contents: [], IsTruncated: false }
        }
        return {}
      }
    },
    PutObjectCommand: named('PutObjectCommand'),
    GetObjectCommand: named('GetObjectCommand'),
    DeleteObjectCommand: named('DeleteObjectCommand'),
    DeleteObjectsCommand: named('DeleteObjectsCommand'),
    HeadObjectCommand: named('HeadObjectCommand'),
    ListObjectsV2Command: named('ListObjectsV2Command'),
  }
})

const PRIVATE_ENV = {
  R2_PRIVATE_BUCKET_NAME: 'pospay-private',
  R2_PRIVATE_ACCESS_KEY_ID: 'private-key-id',
  R2_PRIVATE_SECRET_ACCESS_KEY: 'private-secret',
}

function setPrivateEnv(values: Partial<typeof PRIVATE_ENV>) {
  for (const name of Object.keys(PRIVATE_ENV)) delete process.env[name]
  Object.assign(process.env, values)
}

async function loadR2() {
  jest.resetModules()
  process.env.R2_BUCKET_NAME = 'pospay-uploads'
  return import('../r2')
}

beforeEach(() => {
  sent.length = 0
  clientCount = 0
})

const ORIGINAL_ENV = { ...process.env }
afterAll(() => {
  for (const name of [...Object.keys(PRIVATE_ENV), 'R2_ENDPOINT', 'R2_BUCKET_NAME']) {
    if (ORIGINAL_ENV[name] === undefined) delete process.env[name]
    else process.env[name] = ORIGINAL_ENV[name]
  }
})

describe('private keys live in the private bucket', () => {
  it('writes, reads, deletes and lists a private key in the private bucket with its own client', async () => {
    setPrivateEnv(PRIVATE_ENV)
    const r2 = await loadR2()

    await r2.putPrivateObjectToR2('private/acme/doc.pdf', Buffer.from('x'), 'application/pdf')
    await r2.getFromR2('private/acme/doc.pdf')
    await r2.deleteFromR2('private/acme/doc.pdf')
    await r2.listByPrefix('private/acme/')

    expect(sent.map((s) => s.input.Bucket)).toEqual(['pospay-private', 'pospay-private', 'pospay-private', 'pospay-private'])
    const publicClient = 1 // the module-level client is created first
    expect(sent.every((s) => s.client !== publicClient)).toBe(true)
  })

  it('keeps a public key in the public bucket with the public client', async () => {
    setPrivateEnv(PRIVATE_ENV)
    const r2 = await loadR2()

    await r2.uploadToR2('acme/logo.png', Buffer.from('x'), 'image/png')

    expect(sent).toEqual([expect.objectContaining({ client: 1, input: expect.objectContaining({ Bucket: 'pospay-uploads' }) })])
  })

  it('groups a large batch by bucket in linear time', async () => {
    setPrivateEnv(PRIVATE_ENV)
    const r2 = await loadR2()
    const keys = Array.from({ length: 50_000 }, (_, i) => (i % 2 ? 'private/acme/' : 'acme/') + i + '.bin')

    const started = Date.now()
    await r2.deleteManyFromR2(keys)
    const elapsed = Date.now() - started

    const batches = sent.filter((s) => s.command === 'DeleteObjectsCommand')
    const counted = batches.reduce((sum, s) => sum + ((s.input.Delete as { Objects: unknown[] }).Objects.length), 0)
    expect(counted).toBe(50_000)
    expect(batches.every((s) => (s.input.Delete as { Objects: unknown[] }).Objects.length <= 1000)).toBe(true)
    // A grouping that copied the bucket array on every key grew quadratically.
    expect(elapsed).toBeLessThan(5000)
  })

  it('splits a batch delete by bucket', async () => {
    setPrivateEnv(PRIVATE_ENV)
    const r2 = await loadR2()

    await r2.deleteManyFromR2(['acme/a.png', 'private/acme/b.pdf'])

    const buckets = sent.filter((s) => s.command === 'DeleteObjectsCommand').map((s) => s.input.Bucket)
    expect(buckets.sort()).toEqual(['pospay-private', 'pospay-uploads'])
  })
})

describe('the private client and the canonical key', () => {
  it('builds the private client from the private credentials and the shared endpoint', async () => {
    setPrivateEnv(PRIVATE_ENV)
    process.env.R2_ENDPOINT = 'https://account.r2.example'
    const r2 = await loadR2()

    await r2.getFromR2('private/acme/doc.pdf')

    expect(createdClients.at(-1)).toEqual(
      expect.objectContaining({
        endpoint: 'https://account.r2.example',
        credentials: { accessKeyId: 'private-key-id', secretAccessKey: 'private-secret' },
      }),
    )
  })

  it.each(['private', '/private/acme/x', '//private//acme', '\\private\\acme'])('treats %s as private', async (key) => {
    const r2 = await loadR2()
    expect(r2.isPrivateKey(key)).toBe(true)
  })

  it.each(['privatex/a', 'acme/private/a', ''])('treats %s as public', async (key) => {
    const r2 = await loadR2()
    expect(r2.isPrivateKey(key)).toBe(false)
  })

  it('maps a legacy url with doubled slashes to the canonical private key', async () => {
    const r2 = await loadR2()
    expect(r2.keyFromUrl('/uploads//private/acme/doc.pdf')).toBe('private/acme/doc.pdf')
  })
})

describe('urlNamesPrivateObject', () => {
  it.each([
    'private/acme/x.pdf',
    '/storage/private/acme/x.pdf',
    '/uploads/private/acme/x.pdf',
    '/uploads/private%2Facme%2Fx.pdf',
    'https://old-cdn.example/private/acme/x.pdf',
  ])('reads %s as private', async (url) => {
    const r2 = await loadR2()
    expect(r2.urlNamesPrivateObject(url)).toBe(true)
  })

  it.each(['acme/logo.png', '/uploads/acme/logo.png', 'https://cdn.example/acme/logo.png'])('reads %s as public', async (url) => {
    const r2 = await loadR2()
    expect(r2.urlNamesPrivateObject(url)).toBe(false)
  })
})

it('reads a public url of a CDN base that ends in /private by its key, not its full path', async () => {
  process.env.R2_PUBLIC_URL = 'https://cdn.example/private'
  try {
    const r2 = await loadR2()
    expect(r2.urlNamesPrivateObject('https://cdn.example/private/acme/logo.png')).toBe(false)
  } finally {
    delete process.env.R2_PUBLIC_URL
  }
})

describe('fails closed without the private bucket', () => {
  it.each([
    ['no private variables', {}],
    ['no bucket name', { ...PRIVATE_ENV, R2_PRIVATE_BUCKET_NAME: '' }],
    ['no access key id', { ...PRIVATE_ENV, R2_PRIVATE_ACCESS_KEY_ID: '' }],
    ['no secret', { ...PRIVATE_ENV, R2_PRIVATE_SECRET_ACCESS_KEY: '' }],
    ['the public bucket as private', { ...PRIVATE_ENV, R2_PRIVATE_BUCKET_NAME: 'pospay-uploads' }],
  ])('refuses every private call with %s, and sends nothing', async (_label, env) => {
    setPrivateEnv(env)
    const r2 = await loadR2()
    const key = 'private/acme/doc.pdf'

    await expect(r2.putPrivateObjectToR2(key, Buffer.from('x'), 'application/pdf')).rejects.toBeInstanceOf(
      r2.PrivateStorageUnavailableError,
    )
    await expect(r2.uploadToR2(key, Buffer.from('x'), 'application/pdf')).rejects.toBeInstanceOf(
      r2.PrivateStorageUnavailableError,
    )
    await expect(r2.getFromR2(key)).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    await expect(r2.deleteFromR2(key)).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    await expect(r2.existsInR2(key)).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    await expect(r2.listByPrefix('private/acme/')).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    await expect(r2.deleteManyFromR2([key])).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    await expect(r2.listObjectPage('private/acme/')).rejects.toBeInstanceOf(r2.PrivateStorageUnavailableError)
    expect(() => r2.assertPrivateStorageConfigured()).toThrow(r2.PrivateStorageUnavailableError)

    expect(sent).toEqual([])
  })

  it('still serves public keys without the private bucket', async () => {
    setPrivateEnv({})
    const r2 = await loadR2()

    await r2.uploadToR2('acme/logo.png', Buffer.from('x'), 'image/png')

    expect(sent).toHaveLength(1)
    expect(sent[0].input.Bucket).toBe('pospay-uploads')
  })
})
