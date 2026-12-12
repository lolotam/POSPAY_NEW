/** @jest-environment node */

/**
 * Station 1.9c.iv (PR #147, bot P1): a row that changed between the read and
 * the update of the copy.
 *
 * `POST /api/files/[id]/versions` replaces the url, the content hash and the
 * private columns of a `files` row. The copy script reads a row in
 * `listRows`, copies its object to the private prefix and then updates the
 * row: an update that checks the id and the tenant alone records the private
 * url of the PREVIOUS content on the NEW version, and the protected read then
 * serves the old bytes with the hash, the type and the size of the new
 * version. A photo written before the unified `files` table has no hash and
 * no version column: its content is identified by `photo_url`.
 *
 * The tests run the real module in a child node process against an in-process
 * PGlite database, so the guard of the update is evaluated by Postgres itself
 * and the columns of the row are read back from the database. Nothing here
 * opens a connection to a server or talks to a bucket: the object store is a
 * stub that answers every command.
 */

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// A child process boots node and an in-process Postgres: more than the
// default five seconds of a test.
jest.setTimeout(60000)

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'migrate-private-attachments.mjs')

interface ModuleAnswer<T> {
  ok: boolean
  value?: T
  error?: string
}

/** Run `body` inside a child node process that imported the script. */
function runInModule<T>(body: string, env: Record<string, string> = {}): ModuleAnswer<T> {
  const source = [
    `const mod = await import(${JSON.stringify(pathToFileURL(SCRIPT).href)});`,
    'try {',
    `  const value = await (async () => { ${body} })();`,
    '  console.log(JSON.stringify({ ok: true, value }));',
    '} catch (error) {',
    "  console.log(JSON.stringify({ ok: false, error: String(error && error.message ? error.message : error) }));",
    '}',
  ].join('\n')

  const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    encoding: 'utf8',
    // A child that never exits must not hang the suite.
    timeout: 60000,
    env: { ...process.env, DATABASE_URL: '', DATABASE_PRIVILEGED_URL: '', ...env },
  })

  const out = (result.stdout ?? '').trim().split('\n').filter(Boolean).pop() ?? ''
  try {
    return JSON.parse(out) as ModuleAnswer<T>
  } catch {
    throw new Error(`The child process answered nothing usable: ${result.stdout}${result.stderr}`)
  }
}

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const ROW_ID = '22222222-2222-4222-8222-222222222222'
const PHOTO_ID = '33333333-3333-4333-8333-333333333333'
const OLD_URL = '/uploads/acme/ab/old.png'
const NEW_URL = '/uploads/acme/ab/new.png'
const OLD_HASH = 'a'.repeat(64)
const NEW_HASH = 'b'.repeat(64)
/** The private url of the object the copy of the OLD content writes. */
const OLD_PRIVATE_URL = '/storage/private/acme/ab/old.png'

/** The two tables the listing and the copy read, with the columns they use. */
const SCHEMA = `
  CREATE TABLE files (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    file_url text NOT NULL,
    private_file_url text,
    attached_to_type varchar(50),
    branch_id uuid,
    is_private boolean NOT NULL DEFAULT false,
    content_hash varchar(64),
    private_copied_at timestamp,
    created_at timestamp NOT NULL DEFAULT now(),
    updated_at timestamp NOT NULL DEFAULT now()
  );
  CREATE TABLE inspection_photos (
    id uuid PRIMARY KEY,
    tenant_id uuid NOT NULL,
    photo_url varchar(500) NOT NULL,
    private_photo_url text,
    private_copied_at timestamp,
    file_id uuid,
    created_at timestamp NOT NULL DEFAULT now()
  );
`

/** What a concurrent request writes between the read and the update. */
interface ConcurrentWrite {
  text: string
  values: unknown[]
}

interface Scenario {
  kind: 'file' | 'photo'
  /** The content hash of the row as the listing reads it (a file only). */
  contentHash: string | null
  /** The concurrent request, or null when the row does not change. */
  concurrent: ConcurrentWrite | null
}

/** The columns of the row after the copy, as the database holds them. */
interface RowAfter {
  file_url?: string
  photo_url?: string
  content_hash?: string | null
  private_file_url?: string | null
  private_photo_url?: string | null
  private_copied_at?: string | null
}

interface ScenarioAnswer {
  plan: string
  outcome: { state: string; reason?: string; rowId?: string; nextUrl?: string | null }
  after: RowAfter
  /** The entries of the copy log in memory. */
  copies: number
  /** False when the copy log was never written. */
  logExists: boolean
  /** The entries of the copy log on disk. */
  logEntries: number
}

/**
 * The body of the child process: it creates the row, builds it the way the
 * listing reads it, plans the copy, lets a concurrent request change the row
 * before the first statement of the copy, runs the copy and reads the row
 * back from the database.
 */
function scenarioBody(scenario: Scenario): string {
  return `
const { PGlite } = await import('@electric-sql/pglite');
const fs = await import('node:fs');
const os = await import('node:os');
const nodePath = await import('node:path');

const isPhoto = ${JSON.stringify(scenario.kind)} === 'photo';
const contentHash = ${JSON.stringify(scenario.contentHash)};
const concurrent = ${JSON.stringify(scenario.concurrent)};
const TENANT_ID = ${JSON.stringify(TENANT_ID)};
const ROW_ID = ${JSON.stringify(ROW_ID)};
const OLD_URL = ${JSON.stringify(OLD_URL)};

const db = new PGlite();
await db.exec(${JSON.stringify(SCHEMA)});
if (isPhoto) {
  await db.query('INSERT INTO inspection_photos (id, tenant_id, photo_url) VALUES ($1, $2, $3)', [ROW_ID, TENANT_ID, OLD_URL]);
} else {
  await db.query('INSERT INTO files (id, tenant_id, file_url, attached_to_type, content_hash) VALUES ($1, $2, $3, $4, $5)', [ROW_ID, TENANT_ID, OLD_URL, 'purchase', contentHash]);
}

// The row as the listing read it, before the concurrent request.
const row = isPhoto
  ? { kind: 'photo', id: ROW_ID, file_url: OLD_URL, private_file_url: null, content_hash: null }
  : { kind: 'file', id: ROW_ID, file_url: OLD_URL, private_file_url: null, content_hash: contentHash };

const s3 = { send: async () => ({}) };
const plan = await mod.planCopyRow(s3, row, { isDryRun: false });
const logPath = nodePath.join(os.tmpdir(), 'source-changed-' + (isPhoto ? 'photo' : 'file') + '-' + Date.now() + '.json');
const copies = [];

let raced = false;
const client = {
  query: async (text, values) => {
    // The concurrent request lands after the read and before the first
    // statement of the copy.
    if (concurrent && !raced) {
      raced = true;
      await db.query(concurrent.text, concurrent.values);
    }
    return db.query(text, values);
  },
};

const outcome = await mod.applyCopyRow({ client, s3, row, tenant: { id: TENANT_ID, slug: 'acme' }, plan, copies, logPath, reverse: false });

const after = (await db.query(
  isPhoto
    ? 'SELECT photo_url, private_photo_url, private_copied_at FROM inspection_photos WHERE id = $1'
    : 'SELECT file_url, content_hash, private_file_url, private_copied_at FROM files WHERE id = $1',
  [ROW_ID]
)).rows[0];

let logExists = true;
let logEntries = 0;
try {
  logEntries = JSON.parse(fs.readFileSync(logPath, 'utf8')).copies.length;
} catch {
  logExists = false;
}

await db.close();
return { plan: plan.state, outcome, after, copies: copies.length, logExists, logEntries };
`
}

describe('Station 1.9c.iv: a row that changed between the read and the update (PR #147, bot P1)', () => {
  describe('a file whose new version landed in between', () => {
    it('leaves the new version untouched, writes no log entry and reports SOURCE_CHANGED', () => {
      const answer = runInModule<ScenarioAnswer>(
        scenarioBody({
          kind: 'file',
          contentHash: OLD_HASH,
          // What POST /api/files/[id]/versions writes on the row.
          concurrent: {
            text: 'UPDATE files SET file_url = $1, content_hash = $2, private_file_url = NULL, private_copied_at = NULL, updated_at = now() WHERE id = $3',
            values: [NEW_URL, NEW_HASH, ROW_ID],
          },
        })
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.plan).toBe('copy')
      // The columns of the new version are the ones the concurrent request
      // wrote: the private url of the previous content is nowhere.
      expect(answer.value?.after).toMatchObject({
        file_url: NEW_URL,
        content_hash: NEW_HASH,
        private_file_url: null,
        private_copied_at: null,
      })
      // No private object is recorded for the row: neither in memory nor in
      // the copy log, which was never written.
      expect(answer.value?.copies).toBe(0)
      expect(answer.value?.logEntries).toBe(0)
      expect(answer.value?.logExists).toBe(false)
      // The row is skipped and reported with its id and the reason.
      expect(answer.value?.outcome).toMatchObject({
        state: 'sourceChanged',
        reason: 'SOURCE_CHANGED',
        rowId: ROW_ID,
      })
    })
  })

  describe('a photo whose object changed in between', () => {
    it('leaves the new photo untouched, writes no log entry and reports SOURCE_CHANGED', () => {
      const answer = runInModule<ScenarioAnswer>(
        scenarioBody({
          kind: 'photo',
          contentHash: null,
          concurrent: {
            text: 'UPDATE inspection_photos SET photo_url = $1 WHERE id = $2',
            values: [NEW_URL, ROW_ID],
          },
        })
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.plan).toBe('copy')
      expect(answer.value?.after).toMatchObject({
        photo_url: NEW_URL,
        private_photo_url: null,
        private_copied_at: null,
      })
      expect(answer.value?.copies).toBe(0)
      expect(answer.value?.logEntries).toBe(0)
      expect(answer.value?.logExists).toBe(false)
      expect(answer.value?.outcome).toMatchObject({
        state: 'sourceChanged',
        reason: 'SOURCE_CHANGED',
        rowId: ROW_ID,
      })
    })
  })

  describe('a row that did not change', () => {
    it('copies a file, records the private object and writes the log entry', () => {
      const answer = runInModule<ScenarioAnswer>(
        scenarioBody({ kind: 'file', contentHash: OLD_HASH, concurrent: null })
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.outcome).toMatchObject({ state: 'copied', nextUrl: OLD_PRIVATE_URL })
      expect(answer.value?.after).toMatchObject({
        file_url: OLD_URL,
        content_hash: OLD_HASH,
        private_file_url: OLD_PRIVATE_URL,
      })
      expect(answer.value?.after.private_copied_at).toBeTruthy()
      expect(answer.value?.copies).toBe(1)
      expect(answer.value?.logExists).toBe(true)
      expect(answer.value?.logEntries).toBe(1)
    })

    it('copies a file whose content hash is null', () => {
      const answer = runInModule<ScenarioAnswer>(
        scenarioBody({ kind: 'file', contentHash: null, concurrent: null })
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.outcome).toMatchObject({ state: 'copied', nextUrl: OLD_PRIVATE_URL })
      expect(answer.value?.after).toMatchObject({
        content_hash: null,
        private_file_url: OLD_PRIVATE_URL,
      })
      expect(answer.value?.copies).toBe(1)
      expect(answer.value?.logEntries).toBe(1)
    })

    it('copies a photo written before the unified files table', () => {
      const answer = runInModule<ScenarioAnswer>(
        scenarioBody({ kind: 'photo', contentHash: null, concurrent: null })
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.outcome).toMatchObject({ state: 'copied', nextUrl: OLD_PRIVATE_URL })
      expect(answer.value?.after).toMatchObject({
        photo_url: OLD_URL,
        private_photo_url: OLD_PRIVATE_URL,
      })
      expect(answer.value?.after.private_copied_at).toBeTruthy()
      expect(answer.value?.copies).toBe(1)
      expect(answer.value?.logEntries).toBe(1)
    })
  })

  describe('the row the listing hands to the copy', () => {
    it('carries the content hash of a file, and null for a photo', () => {
      const answer = runInModule<{ file: Record<string, unknown>; photo: Record<string, unknown> }>(`
const { PGlite } = await import('@electric-sql/pglite');
const db = new PGlite();
await db.exec(${JSON.stringify(SCHEMA)});
await db.query('INSERT INTO files (id, tenant_id, file_url, attached_to_type, content_hash) VALUES ($1, $2, $3, $4, $5)', [${JSON.stringify(ROW_ID)}, ${JSON.stringify(TENANT_ID)}, ${JSON.stringify(OLD_URL)}, 'purchase', ${JSON.stringify(OLD_HASH)}]);
await db.query('INSERT INTO inspection_photos (id, tenant_id, photo_url) VALUES ($1, $2, $3)', [${JSON.stringify(PHOTO_ID)}, ${JSON.stringify(TENANT_ID)}, ${JSON.stringify(OLD_URL)}]);
const rows = await mod.listRows(db, ${JSON.stringify(TENANT_ID)}, 100, 0);
await db.close();
return { file: rows.find((row) => row.kind === 'file'), photo: rows.find((row) => row.kind === 'photo') };
`)

      // The message of the child process is part of the failure when the
      // listing does not answer.
      expect(answer).toMatchObject({ ok: true })
      expect(answer.value?.file).toMatchObject({
        kind: 'file',
        id: ROW_ID,
        file_url: OLD_URL,
        content_hash: OLD_HASH,
      })
      expect(answer.value?.photo).toMatchObject({
        kind: 'photo',
        id: PHOTO_ID,
        file_url: OLD_URL,
        content_hash: null,
      })
    })
  })
})
