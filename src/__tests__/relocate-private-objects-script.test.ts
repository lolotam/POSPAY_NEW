/** @jest-environment node */
/**
 * The move of the legacy `private/` objects of the public bucket into the
 * private bucket (PR #230), and the cross-bucket copy of the migration script.
 * Both run against two in-memory buckets in a child node process that
 * imports the real scripts.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO_ROOT = path.resolve(__dirname, '../..')
const RELOCATE = pathToFileURL(path.join(REPO_ROOT, 'scripts', 'relocate-private-objects.mjs')).href
const MIGRATE = pathToFileURL(path.join(REPO_ROOT, 'scripts', 'migrate-private-attachments.mjs')).href

/** Two buckets in memory, each reached by its own client, as S3 commands see them. */
const FAKE_BUCKETS = `
const objects = { pub: new Map(), priv: new Map() };
function fakeClient(name) {
  return {
    async send(command) {
      const kind = command.constructor.name;
      const input = command.input;
      if (input.Bucket !== name) throw new Error(name + ' client cannot reach ' + input.Bucket);
      const store = objects[name];
      if (kind === 'ListObjectsV2Command') {
        return { Contents: [...store.entries()].filter(([k]) => k.startsWith(input.Prefix)).map(([Key, o]) => ({ Key, Size: o.Body.length })), IsTruncated: false };
      }
      if (kind === 'HeadObjectCommand') {
        const o = store.get(input.Key);
        if (!o) { const e = new Error('NotFound'); e.name = 'NotFound'; throw e; }
        return { ContentLength: o.Body.length };
      }
      if (kind === 'GetObjectCommand') {
        const o = store.get(input.Key);
        return { ...o.meta, Body: { transformToByteArray: async () => new Uint8Array(o.Body) } };
      }
      if (kind === 'PutObjectCommand') {
        const { Bucket, Key, Body, ...meta } = input;
        store.set(Key, { Body: Buffer.from(Body), meta });
        return {};
      }
      if (kind === 'DeleteObjectCommand') { store.delete(input.Key); return {}; }
      throw new Error('unexpected ' + kind);
    },
  };
}
const publicSide = { bucket: 'pub', client: fakeClient('pub') };
const privateSide = { bucket: 'priv', client: fakeClient('priv') };
objects.pub.set('private/acme/staff-documents/id.pdf', { Body: Buffer.from('secret'), meta: { ContentType: 'application/pdf', ContentDisposition: 'attachment', Metadata: { owner: 'acme' } } });
objects.pub.set('acme/logo.png', { Body: Buffer.from('logo'), meta: { ContentType: 'image/png' } });
const snapshot = () => ({ pub: [...objects.pub.keys()].sort(), priv: [...objects.priv.keys()].sort() });
`

function run<T>(body: string): T {
  const source = [
    `const relocate = await import(${JSON.stringify(RELOCATE)});`,
    `const migrate = await import(${JSON.stringify(MIGRATE)});`,
    FAKE_BUCKETS,
    `const value = await (async () => { ${body} })();`,
    'console.log(JSON.stringify(value));',
  ].join('\n')
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: '', DATABASE_PRIVILEGED_URL: '' },
  })
  const out = (result.stdout ?? '').trim().split('\n').filter(Boolean).pop() ?? ''
  if (!out) throw new Error(`no answer: ${result.stderr}`)
  return JSON.parse(out) as T
}

describe('scripts/relocate-private-objects.mjs', () => {
  it('a dry run copies nothing and lists what would move', () => {
    const answer = run<{ counts: Record<string, number>; after: Record<string, string[]> }>(`
      const counts = await relocate.relocatePrivateObjects({ publicSide, privateSide, log: () => {} });
      return { counts, after: snapshot() };
    `)
    expect(answer.counts).toEqual(expect.objectContaining({ listed: 1, wouldMove: 1, moved: 0 }))
    expect(answer.after.priv).toEqual([])
  })

  it('moves only the private objects, with their metadata, and keeps the source unless asked', () => {
    const answer = run<{ counts: Record<string, number>; after: Record<string, string[]>; meta: unknown }>(`
      const counts = await relocate.relocatePrivateObjects({ publicSide, privateSide, apply: true, log: () => {} });
      return { counts, after: snapshot(), meta: objects.priv.get('private/acme/staff-documents/id.pdf').meta };
    `)
    expect(answer.counts).toEqual(expect.objectContaining({ listed: 1, moved: 1, sourcesDeleted: 0, failed: 0 }))
    expect(answer.after.priv).toEqual(['private/acme/staff-documents/id.pdf'])
    expect(answer.after.pub).toContain('private/acme/staff-documents/id.pdf')
    expect(answer.meta).toEqual({ ContentType: 'application/pdf', ContentDisposition: 'attachment', Metadata: { owner: 'acme' } })
  })

  it('removes a verified source with --delete-source, and a second run finds it already there', () => {
    const answer = run<{ first: Record<string, number>; second: Record<string, number>; after: Record<string, string[]> }>(`
      const first = await relocate.relocatePrivateObjects({ publicSide, privateSide, apply: true, deleteSource: true, log: () => {} });
      objects.pub.set('private/acme/staff-documents/id.pdf', { Body: Buffer.from('secret'), meta: {} });
      const second = await relocate.relocatePrivateObjects({ publicSide, privateSide, apply: true, log: () => {} });
      return { first, second, after: snapshot() };
    `)
    expect(answer.first).toEqual(expect.objectContaining({ moved: 1, sourcesDeleted: 1 }))
    expect(answer.second).toEqual(expect.objectContaining({ alreadyThere: 1, moved: 0 }))
    expect(answer.after.pub).toEqual(['acme/logo.png', 'private/acme/staff-documents/id.pdf'])
  })
})

describe('scripts/relocate-private-objects.mjs: proofs by content', () => {
  it('never removes a source when the private bucket holds a different object of the same size', () => {
    const answer = run<{ counts: Record<string, number>; pub: string[]; privBody: string }>(`
      objects.priv.set('private/acme/staff-documents/id.pdf', { Body: Buffer.from('SECRET'), meta: {} });
      const counts = await relocate.relocatePrivateObjects({ publicSide, privateSide, apply: true, deleteSource: true, log: () => {} });
      return { counts, pub: snapshot().pub, privBody: objects.priv.get('private/acme/staff-documents/id.pdf').Body.toString() };
    `)
    expect(answer.counts).toEqual(expect.objectContaining({ conflicts: 1, failed: 1, sourcesDeleted: 0, moved: 0 }))
    expect(answer.pub).toContain('private/acme/staff-documents/id.pdf')
    expect(answer.privBody).toBe('SECRET')
  })

  it('writes the copy under the canonical key the app reads', () => {
    const answer = run<{ priv: string[] }>(`
      objects.pub.set('private//acme//x.pdf', { Body: Buffer.from('x'), meta: {} });
      await relocate.relocatePrivateObjects({ publicSide, privateSide, apply: true, log: () => {} });
      return { priv: snapshot().priv };
    `)
    expect(answer.priv).toContain('private/acme/x.pdf')
  })
})

describe('scripts/migrate-private-attachments.mjs createRoutedStorage', () => {
  it('turns a public-to-private copy into a read from one bucket and a write to the other', () => {
    const answer = run<{ after: Record<string, string[]>; meta: unknown }>(`
      const { CopyObjectCommand, HeadObjectCommand } = await import('@aws-sdk/client-s3');
      const storage = migrate.createRoutedStorage({ publicClient: publicSide.client, publicBucket: 'pub', privateClient: privateSide.client, privateBucket: 'priv' });
      objects.pub.set('acme/br/doc.pdf', { Body: Buffer.from('doc'), meta: { ContentType: 'application/pdf', CacheControl: 'private' } });
      await storage.send(new CopyObjectCommand({ Bucket: 'pub', Key: 'private/acme/br/doc.pdf', CopySource: 'pub/acme/br/doc.pdf' }));
      await storage.send(new HeadObjectCommand({ Bucket: 'pub', Key: 'private/acme/br/doc.pdf' }));
      return { after: snapshot(), meta: objects.priv.get('private/acme/br/doc.pdf').meta };
    `)
    expect(answer.after.priv).toEqual(['private/acme/br/doc.pdf'])
    expect(answer.meta).toEqual({ ContentType: 'application/pdf', CacheControl: 'private' })
  })

  it('refuses a private target key that is not canonical, and writes nothing', () => {
    const answer = run<{ error: string; priv: string[] }>(`
      const { CopyObjectCommand } = await import('@aws-sdk/client-s3');
      const storage = migrate.createRoutedStorage({ publicClient: publicSide.client, publicBucket: 'pub', privateClient: privateSide.client, privateBucket: 'priv' });
      objects.pub.set('acme//item.pdf', { Body: Buffer.from('b'), meta: {} });
      let error = '';
      try {
        await storage.send(new CopyObjectCommand({ Bucket: 'pub', Key: 'private/acme//item.pdf', CopySource: 'pub/acme//item.pdf' }));
      } catch (e) { error = e.name; }
      return { error, priv: snapshot().priv };
    `)
    expect(answer.error).toBe('NonCanonicalPrivateKeyError')
    expect(answer.priv).toEqual([])
  })

  it('reads a non-canonical private key as the canonical object (rollback reads), and plans a non-canonical target as a conflict', () => {
    const answer = run<{ head: number; plan: string }>(`
      const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
      const storage = migrate.createRoutedStorage({ publicClient: publicSide.client, publicBucket: 'pub', privateClient: privateSide.client, privateBucket: 'priv' });
      objects.priv.set('private/acme/item.pdf', { Body: Buffer.from('abc'), meta: {} });
      const head = await storage.send(new HeadObjectCommand({ Bucket: 'pub', Key: 'private/acme//item.pdf' }));
      objects.pub.set('acme//item.pdf', { Body: Buffer.from('b'), meta: {} });
      const plan = await migrate.planCopyRow(storage, { kind: 'file', id: 'f1', file_url: '/uploads/acme//item.pdf', private_file_url: null }, { isDryRun: true });
      return { head: head.ContentLength, plan: plan.state };
    `)
    expect(answer.head).toBe(3)
    expect(answer.plan).toBe('conflict')
  })
})
