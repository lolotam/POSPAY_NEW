/** @jest-environment node */

/**
 * Station 1.9c.iv (section 2.6, review round 1 findings 6 and 8; review round 2
 * findings 1, 2, 5 and 6): the copy and purge script.
 *
 * The tests run the real module in a child node process, so nothing here opens
 * a database connection or talks to a bucket: the guards of the script run
 * BEFORE it connects, and the helpers take their collaborators as arguments.
 */

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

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
    env: { ...process.env, DATABASE_URL: '', DATABASE_PRIVILEGED_URL: '', ...env },
  })

  const out = (result.stdout ?? '').trim().split('\n').filter(Boolean).pop() ?? ''
  try {
    return JSON.parse(out) as ModuleAnswer<T>
  } catch {
    throw new Error(`The child process answered nothing usable: ${result.stdout}${result.stderr}`)
  }
}

/** Run the script itself, as the runbook does. */
function runScript(args: string[]): { status: number | null; stderr: string; stdout: string } {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: '', DATABASE_PRIVILEGED_URL: '' },
  })
  return {
    status: result.status,
    stderr: result.stderr ?? '',
    stdout: result.stdout ?? '',
  }
}

/** The CDN base the key helpers of the script read when the module is loaded. */
const CDN = 'https://cdn.example.com'
const CDN_ENV = { R2_PUBLIC_URL: CDN }

const FORTY_DAYS_AGO = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString()

describe('Station 1.9c.iv: the copy and purge script', () => {
  describe('the arguments', () => {
    it('accepts --dry-run explicitly', () => {
      const answer = runInModule<{ isDryRun: boolean; dryRun: boolean }>(
        "return mod.parseArgs(['copy', '--tenant', 'acme', '--dry-run'])"
      )
      expect(answer.ok).toBe(true)
      expect(answer.value).toMatchObject({ mode: 'copy', isDryRun: true, dryRun: true })

      // --dry-run keeps the safe mode on even next to --execute.
      const both = runInModule<{ isDryRun: boolean }>(
        "return mod.parseArgs(['copy', '--tenant', 'acme', '--execute', '--dry-run'])"
      )
      expect(both.value).toMatchObject({ isDryRun: true })
    })

    it('runs the script with --dry-run without an unknown-argument error', () => {
      const result = runScript(['copy', '--tenant', 'acme', '--dry-run'])
      expect(result.stderr).not.toContain('Unknown argument')
      // No database is configured in the child: the script stops at the
      // connection check, which proves --dry-run was understood.
      expect(result.stderr).toContain('Set DATABASE_URL')
    })

    it('refuses the purge without a named tenant', () => {
      const answer = runInModule<string>(
        "mod.assertOptions(mod.parseArgs(['purge'])); return 'accepted'"
      )
      expect(answer.ok).toBe(false)
      expect(answer.error).toContain('--tenant')
    })

    it('refuses the purge with --all', () => {
      const answer = runInModule<string>(
        "mod.assertOptions(mod.parseArgs(['purge', '--all'])); return 'accepted'"
      )
      expect(answer.ok).toBe(false)
      expect(answer.error).toContain('--all')
    })

    it('refuses a grace period under 30 days', () => {
      for (const days of ['0', '7', '29']) {
        const answer = runInModule<string>(
          `mod.assertOptions(mod.parseArgs(['purge', '--tenant', 'acme', '--days', '${days}'])); return 'accepted'`
        )
        expect(answer.ok).toBe(false)
        expect(answer.error).toContain('30')
      }
    })

    it('refuses an executing purge without --confirm', () => {
      const answer = runInModule<string>(
        "mod.assertOptions(mod.parseArgs(['purge', '--tenant', 'acme', '--execute'])); return 'accepted'"
      )
      expect(answer.ok).toBe(false)
      expect(answer.error).toContain('--confirm')
    })

    it('accepts a dry-run purge of a named tenant after the grace period', () => {
      const answer = runInModule<string>(
        "mod.assertOptions(mod.parseArgs(['purge', '--tenant', 'acme', '--days', '30'])); return 'accepted'"
      )
      expect(answer).toMatchObject({ ok: true, value: 'accepted' })
    })

    it('refuses the command before it opens a connection', () => {
      const result = runScript(['purge', '--tenant', 'acme', '--days', '0'])
      expect(result.status).toBe(1)
      // The message of the guard, not the message of the missing database.
      expect(result.stderr).toContain('--days >= 30')
      expect(result.stderr).not.toContain('Set DATABASE_URL')
    })
  })

  describe('the dry run of the copy', () => {
    it('checks the source object and counts it apart from the copies', async () => {
      const answer = runInModule<{ state: string; commands: string[] }>(
        `const commands = [];
         const s3 = { send: async (command) => { commands.push(command.constructor.name); if (command.constructor.name === 'HeadObjectCommand' && command.input.Key === 'acme/ab/missing.png') throw new Error('NotFound'); return {} } };
         const present = await mod.copyObject(s3, 'acme/ab/present.png', 'private/acme/ab/present.png', true);
         const missing = await mod.copyObject(s3, 'acme/ab/missing.png', 'private/acme/ab/missing.png', true);
         return { state: present.state + '|' + missing.state, commands };`
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.state).toBe('wouldCopy|missing')
      // A dry run never copies; it only looks at the source.
      expect(answer.value?.commands).toEqual(['HeadObjectCommand', 'HeadObjectCommand'])
    })

    it('copies and proves the copy when it executes', () => {
      const answer = runInModule<{ state: string; nextUrl: string; commands: string[] }>(
        `const commands = [];
         const s3 = { send: async (command) => { commands.push(command.constructor.name); return {} } };
         const outcome = await mod.copyObject(s3, 'acme/ab/x.png', 'private/acme/ab/x.png', false);
         return { state: outcome.state, nextUrl: outcome.nextUrl, commands };`
      )

      expect(answer.value?.state).toBe('copied')
      expect(answer.value?.nextUrl).toBe('/storage/private/acme/ab/x.png')
      expect(answer.value?.commands).toEqual(['CopyObjectCommand', 'HeadObjectCommand'])
    })
  })

  describe('a row that was already copied (review round 2, finding 5)', () => {
    it('proves the private destination in the dry run and counts a missing object', () => {
      const answer = runInModule<{ present: string; missing: string; keys: string[] }>(
        `const keys = [];
         const s3 = { send: async (command) => {
           if (command.constructor.name !== 'HeadObjectCommand') return {};
           keys.push(command.input.Key);
           if (command.input.Key === 'private/acme/ab/missing.png') throw new Error('NotFound');
           return {};
         } };
         const present = await mod.planCopyRow(s3, { kind: 'file', id: 'f1', file_url: '${CDN}/acme/ab/present.png', private_file_url: '/storage/private/acme/ab/present.png' }, { isDryRun: true });
         const missing = await mod.planCopyRow(s3, { kind: 'file', id: 'f2', file_url: '${CDN}/acme/ab/missing.png', private_file_url: '/storage/private/acme/ab/missing.png' }, { isDryRun: true });
         return { present: present.state, missing: missing.state + ':' + missing.missing, keys };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.present).toBe('alreadyPrivate')
      // A row whose private object is missing is a broken attachment: it may
      // not be counted as "already private".
      expect(answer.value?.missing).toBe('missing:destination')
      expect(answer.value?.keys).toEqual([
        'private/acme/ab/present.png',
        'private/acme/ab/missing.png',
      ])
    })
  })

  describe('the copy of a row (review round 2, findings 2 and 5)', () => {
    it('keeps the original url and records the private object in its own column', () => {
      const answer = runInModule<{ statements: string[] }>(
        `const os = await import('node:os');
         const nodePath = await import('node:path');
         const logPath = nodePath.join(os.tmpdir(), 'copy-statement-' + Date.now() + '.json');
         const statements = [];
         // The conditional update answers the row it changed (RETURNING id).
         const client = { query: async (text) => { statements.push(text); return { rows: [{ id: 'f1' }] } } };
         const s3 = { send: async () => ({}) };
         const row = { kind: 'file', id: 'f1', file_url: '${CDN}/acme/ab/x.png', private_file_url: null };
         const plan = await mod.planCopyRow(s3, row, { isDryRun: false });
         await mod.applyCopyRow({ client, s3, row, tenant: { id: 't1', slug: 'acme' }, plan, copies: [], logPath, reverse: false });
         return { statements };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      const update = answer.value?.statements.find((text) => text.startsWith('UPDATE')) ?? ''
      // The rollback answers the url the client rendered before the station:
      // file_url is never rewritten to /storage/private/...
      expect(update).toContain('private_file_url = $1')
      expect(update).not.toContain('SET file_url')
      // The moment the copy was verified is stored with it (review round 3,
      // finding 4), so a lost log entry is rebuilt from a date the script
      // wrote.
      expect(update).toContain('private_copied_at = now()')
    })

    it('writes the log entry before the row update is committed', () => {
      const answer = runInModule<{ entries: number; publicKey: string; privateKey: string; error: string }>(
        `const fs = await import('node:fs');
         const os = await import('node:os');
         const nodePath = await import('node:path');
         const logPath = nodePath.join(os.tmpdir(), 'copy-log-' + Date.now() + '.json');
         const client = { query: async (text) => {
           // The conditional update matched the row; the connection is lost
           // before that update is committed.
           if (text === 'COMMIT') throw new Error('connection lost');
           return { rows: [{ id: 'f1' }] };
         } };
         const s3 = { send: async () => ({}) };
         const row = { kind: 'file', id: 'f1', file_url: '${CDN}/acme/ab/x.png', private_file_url: null };
         const plan = await mod.planCopyRow(s3, row, { isDryRun: false });
         const copies = [];
         let error = '';
         try {
           await mod.applyCopyRow({ client, s3, row, tenant: { id: 't1', slug: 'acme' }, plan, copies, logPath, reverse: false });
         } catch (thrown) { error = String(thrown.message); }
         const written = JSON.parse(fs.readFileSync(logPath, 'utf8'));
         return { entries: written.copies.length, publicKey: written.copies[0]?.publicKey, privateKey: written.copies[0]?.privateKey, error };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      // The run was interrupted before the row update was committed, and the
      // proof of the copy is already on disk: a rerun never loses it.
      expect(answer.value?.error).toContain('connection lost')
      expect(answer.value?.entries).toBe(1)
      expect(answer.value?.publicKey).toBe('acme/ab/x.png')
      expect(answer.value?.privateKey).toBe('private/acme/ab/x.png')
    })

    it('rebuilds the entry of a row that was copied but whose entry was lost', () => {
      const answer = runInModule<{
        recovered: Record<string, unknown>
        undated: Record<string, unknown>
      }>(
        `const row = { kind: 'file', id: 'f1', file_url: '${CDN}/acme/ab/x.png', private_file_url: '/storage/private/acme/ab/x.png', private_copied_at: '2026-11-01T10:00:00.000Z' };
         const undated = { kind: 'file', id: 'f2', file_url: '${CDN}/acme/ab/y.png', private_file_url: '/storage/private/acme/ab/y.png', private_copied_at: null };
         return {
           recovered: mod.recoverCopyEntry(row, { id: 't1', slug: 'acme' }),
           undated: mod.recoverCopyEntry(undated, { id: 't1', slug: 'acme' }),
         };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.recovered).toMatchObject({
        fileId: 'f1',
        publicKey: 'acme/ab/x.png',
        privateKey: 'private/acme/ab/x.png',
        copiedAt: '2026-11-01T10:00:00.000Z',
        recovered: true,
      })
      // A row without a readable date is recovered without a date, and the
      // purge refuses an entry without a date.
      expect(answer.value?.undated.copiedAt).toBeNull()
    })
  })

  describe('the decision of the purge', () => {
    const copy = {
      kind: 'file',
      fileId: 'f1',
      publicKey: 'acme/ab/x.png',
      privateKey: 'private/acme/ab/x.png',
      copiedAt: FORTY_DAYS_AGO,
    }

    /** What one entry of the log has to prove for the key it nominated. */
    function nominate(overrides: Record<string, unknown>): string {
      const payload = JSON.stringify({ copy, copyExists: true, days: 30, ...overrides })
      const answer = runInModule<string>('return mod.purgeDecision(' + payload + ').reason', CDN_ENV)
      if (!answer.ok) throw new Error(answer.error)
      return answer.value as string
    }

    it('nominates a copy that is in the bucket and old enough', () => {
      expect(nominate({})).toBe('OK')
    })

    it('never purges when the private copy is not in the bucket', () => {
      expect(nominate({ copyExists: false })).toBe('COPY_MISSING')
    })

    it('never purges before the grace period', () => {
      expect(nominate({ copy: { ...copy, copiedAt: new Date().toISOString() } })).toBe('TOO_YOUNG')
    })

    it('never treats an entry without a readable date as an old copy', () => {
      expect(nominate({ copy: { ...copy, copiedAt: null } })).toBe('COPY_DATE_INVALID')
      expect(nominate({ copy: { ...copy, copiedAt: '' } })).toBe('COPY_DATE_INVALID')
      expect(nominate({ copy: { ...copy, copiedAt: 'not-a-date' } })).toBe('COPY_DATE_INVALID')
    })
  })

  describe('the decision of the purge for one nominated key (review round 5, finding 1)', () => {
    const copy = {
      kind: 'file',
      fileId: 'f1',
      publicKey: 'acme/ab/x.png',
      privateKey: 'private/acme/ab/x.png',
      copiedAt: FORTY_DAYS_AGO,
    }

    function decideKey(overrides: Record<string, unknown>) {
      const payload = JSON.stringify({
        members: [{ copy, copyExists: true }],
        references: [],
        publicKey: copy.publicKey,
        days: 30,
        ...overrides,
      })
      const answer = runInModule<{ action: string; reason: string; references: unknown[] }>(
        'return mod.purgeKeyDecision(' + payload + ')',
        CDN_ENV
      )
      if (!answer.ok) throw new Error(answer.error)
      return answer.value!
    }

    it('deletes a key no row names when every entry is an old enough copy', () => {
      expect(decideKey({})).toMatchObject({ action: 'purge', reason: 'OK', references: [] })
    })

    it('refuses and reports every row that still names the key', () => {
      const references = [
        { key: 'acme/ab/x.png', table: 'inspection_photos', column: 'photo_url', rowId: 'p1' },
        { key: 'acme/ab/x.png', table: 'files', column: 'file_url', rowId: 'f1' },
      ]
      expect(decideKey({ references })).toMatchObject({
        action: 'skip',
        reason: 'REFERENCES_REMAIN',
        references,
      })
    })

    it('still refuses an entry whose copy is missing or too young', () => {
      expect(decideKey({ members: [{ copy, copyExists: false }] })).toMatchObject({
        action: 'skip',
        reason: 'COPY_MISSING',
      })
      expect(
        decideKey({
          members: [{ copy: { ...copy, copiedAt: new Date().toISOString() }, copyExists: true }],
        })
      ).toMatchObject({ action: 'skip', reason: 'TOO_YOUNG' })
    })

    it('groups the entries of the log by the key they nominated', () => {
      const answer = runInModule<Array<[string, number]>>(
        "const groups = mod.groupCopiesByPublicKey([{ publicKey: 'a', fileId: 'f1' }, { publicKey: 'a', fileId: 'f2' }, { publicKey: 'b', fileId: 'f3' }]);" +
          ' return [...groups.entries()].map(([key, list]) => [key, list.length])'
      )
      expect(answer.value).toEqual([
        ['a', 2],
        ['b', 1],
      ])
    })
  })

  describe('the recovery of the log of a photo (review round 3, finding 4)', () => {
    it('reads the moment of the copy from the column the script wrote, never from the dates of the row', () => {
      const answer = runInModule<{ dated: string | null; undated: string | null; purge: string }>(
        `const dated = mod.recoverCopyEntry({ kind: 'photo', id: 'p1', file_url: '${CDN}/acme/ab/legacy.png', private_file_url: '/storage/private/acme/ab/legacy.png', created_at: '2025-01-01T00:00:00.000Z', private_copied_at: '2026-11-01T10:00:00.000Z' }, { id: 't1', slug: 'acme' });
         const undated = mod.recoverCopyEntry({ kind: 'photo', id: 'p2', file_url: '${CDN}/acme/ab/older.png', private_file_url: '/storage/private/acme/ab/older.png', created_at: '2025-01-01T00:00:00.000Z', updated_at: '2025-01-01T00:00:00.000Z', private_copied_at: null }, { id: 't1', slug: 'acme' });
         const purge = mod.purgeDecision({ copy: undated, rowExists: true, rowFileUrl: '${CDN}/acme/ab/older.png', rowPrivateUrl: '/storage/private/acme/ab/older.png', publicReferences: 0, copyExists: true, days: 30 }).reason;
         return { dated: dated.copiedAt, undated: undated.copiedAt, purge };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      expect(answer.value?.dated).toBe('2026-11-01T10:00:00.000Z')
      // A photo whose moment of copy is unknown is recovered without a date:
      // the age of the photo itself is never read as the age of its copy.
      expect(answer.value?.undated).toBeNull()
      expect(answer.value?.purge).toBe('COPY_DATE_INVALID')
    })
  })

  describe('the reverse of a photo (review round 3, finding 7)', () => {
    it('clears the private copy, so the next run copies the object again', () => {
      const answer = runInModule<{ reverse: string[]; next: string }>(
        `const os = await import('node:os');
         const nodePath = await import('node:path');
         const logPath = nodePath.join(os.tmpdir(), 'reverse-photo-' + Date.now() + '.json');
         const statements = [];
         // The conditional update answers the row it changed (RETURNING id).
         const client = { query: async (text) => { statements.push(text); return { rows: [{ id: 'p1' }] } } };
         const s3 = { send: async () => ({}) };
         // The row as the script lists it: the private copy of a photo is read
         // from the same field as the private copy of a file.
         const row = { kind: 'photo', id: 'p1', file_url: '${CDN}/acme/ab/legacy.png', private_file_url: null };
         const forward = await mod.planCopyRow(s3, row, { isDryRun: false });
         await mod.applyCopyRow({ client, s3, row, tenant: { id: 't1', slug: 'acme' }, plan: forward, copies: [], logPath, reverse: false });
         statements.splice(0);
         const copied = { ...row, private_file_url: '/storage/private/acme/ab/legacy.png' };
         const back = await mod.planCopyRow(s3, copied, { reverse: true, isDryRun: false });
         await mod.applyCopyRow({ client, s3, row: copied, tenant: { id: 't1', slug: 'acme' }, plan: back, copies: [], logPath, reverse: true });
         const reverse = statements.splice(0);
         // The row as the database holds it after the reverse.
         const cleared = reverse.some((text) => /private_photo_url = NULL/.test(text));
         const afterReverse = cleared
           ? { ...row, private_file_url: null }
           : { ...row, private_file_url: mod.publicUrlOf('acme/ab/legacy.png') };
         const next = await mod.planCopyRow(s3, afterReverse, { isDryRun: false });
         return { reverse, next: next.state };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      // The public destination is not a private copy: writing it into the
      // column made the next run count the photo as already private, and the
      // protected read served the public object.
      expect(answer.value?.reverse.join(' ')).toContain('private_photo_url = NULL')
      expect(answer.value?.next).toBe('copy')
    })
  })

  describe('the reverse of a photo (review round 4, finding 3)', () => {
    it('writes the destination url into photo_url and clears both private columns in one update', () => {
      const answer = runInModule<{
        updates: Array<{ text: string; values: unknown[] }>
        nextUrl: string
      }>(
        `const os = await import('node:os');
         const nodePath = await import('node:path');
         const logPath = nodePath.join(os.tmpdir(), 'reverse-photo-url-' + Date.now() + '.json');
         const updates = [];
         const client = { query: async (text, values) => {
           if (text.trim().startsWith('UPDATE')) updates.push({ text, values });
           return { rows: [] };
         } };
         const s3 = { send: async () => ({}) };
         // The photo as the script lists it: its object was copied to the private prefix and the row kept the legacy public path of the original.
         const row = { kind: 'photo', id: 'p1', file_url: '/uploads/acme/ab/legacy.png', private_file_url: '/storage/private/acme/ab/legacy.png' };
         const plan = await mod.planCopyRow(s3, row, { reverse: true, isDryRun: false });
         const outcome = await mod.applyCopyRow({ client, s3, row, tenant: { id: 't1', slug: 'acme' }, plan, copies: [], logPath, reverse: true });
         return { updates, nextUrl: outcome.nextUrl };`,
        CDN_ENV
      )

      expect(answer.ok).toBe(true)
      // The destination of the reverse is the url the object really has now,
      // and it differs from the legacy path the row carried.
      expect(answer.value?.nextUrl).toBe(`${CDN}/acme/ab/legacy.png`)

      // One statement writes the destination url and clears both private
      // columns: a row left on the old path answers a url that no longer names
      // the object once the private mode is off.
      expect(answer.value?.updates).toHaveLength(1)
      const [update] = answer.value!.updates
      expect(update.text).toContain('photo_url = $1')
      expect(update.text).toContain('private_photo_url = NULL')
      expect(update.text).toContain('private_copied_at = NULL')
      expect(update.values).toEqual([`${CDN}/acme/ab/legacy.png`, 'p1', 't1'])
    })
  })
})
