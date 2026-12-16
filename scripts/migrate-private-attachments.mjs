#!/usr/bin/env node
/**
 * Station 1.9c.iv (Part A): move the objects of the branch documents to the
 * private prefix of the bucket, and purge the public originals afterwards.
 *
 * The rollout is two-phase and reversible (section 2.6 of the spec):
 *
 *   1. the code ships with the private mode off: nothing changes;
 *   2. this script copies every object of the five branch-parented types to
 *      `private/{slug}/{prefix}/{name}` and records the private object in
 *      `files.private_file_url` (`inspection_photos.private_photo_url` for a
 *      photo written before the unified `files` table). `files.file_url`
 *      KEEPS the original url for the grace period, so a rollback answers the
 *      url the client rendered before the station (review round 2, finding 2).
 *      The public original is KEPT;
 *   3. the private mode is turned on (per tenant or for the company);
 *   4. after the grace period the public originals are purged with the
 *      `purge` mode of this script.
 *
 * The script never changes anything unless `--execute` is given, and the
 * purge needs `--confirm` on top of it: the owner runs the real purge by
 * hand (owner decision OD-A4, 2026-12-10).
 *
 * It is idempotent and resumable: a row whose `private_file_url` is already
 * written is counted and skipped (and its private object is proved with a
 * HeadObject in the dry run), and the rows are processed in batches ordered
 * by id. The update of a row is conditional on the values the listing read
 * (PR #147, bot P1): a row a concurrent request changed between the read and
 * the update is skipped and reported as SOURCE_CHANGED, and no entry is
 * written for it. The log entry of a copy is written inside the transaction
 * of that update and BEFORE it is committed, so an interruption between the
 * two never loses the proof of a copy; a rerun rebuilds the entries that are
 * missing from the state of the database.
 *
 * The purge deletes ONLY the public originals the log nominated AND the
 * database proves no row names any more. The log nominates the candidate keys
 * and proves nothing: the safety of a delete is decided by a scan of the
 * CURRENT database, inside the transaction that deletes the object and under a
 * lock no writer of `files`, `file_versions`, `inspection_photos`,
 * `vehicle_documents` and `insurance_estimate_attachments` can take. Every
 * column that may hold the key is scanned, across every row of the tenant,
 * whatever the log says about the row; one remaining reference refuses the
 * delete and is reported with its key, table, column and row id. The entries
 * of the log still have to name a copy that is in the bucket and old enough: a
 * copy whose date is missing or unreadable is never old enough.
 *
 * The decision is made per STORAGE KEY: the entries of the log that nominated
 * one key are verified together, and the scan of the database decides whether
 * the key is still needed. A public original that is not in the log is never
 * deleted, because the de-duplication of the files module may share one object
 * between a private row and a public row.
 *
 * The moment a copy was verified is stored in `private_copied_at` next to the
 * copy, so a log entry that is lost is rebuilt from a date the script wrote
 * and never from the date the row happens to carry.
 *
 * Usage:
 *   node scripts/migrate-private-attachments.mjs copy  [--tenant slug]... [--all] [--execute] [--dry-run] [--batch N]
 *   node scripts/migrate-private-attachments.mjs purge --tenant slug [--execute --confirm] [--days N] [--log path]
 *   node scripts/migrate-private-attachments.mjs copy  --reverse [...]   # copy back to the public prefix
 *
 * The default of every mode is the dry run: the script prints what it would
 * do and changes nothing.
 */

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Client } from 'pg'
import { utcPostgresConfig } from '../src/lib/db/utc-postgres.cjs'
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { canonicalKey, copyAcrossBuckets, isPrivateKey } from './relocate-private-objects.mjs'

/** The minimum grace period before a public original may be deleted. */
export const MINIMUM_GRACE_DAYS = 30

/** The default log of the verified copies. */
export const DEFAULT_COPY_LOG = 'scripts/.private-attachment-copy-log.json'

// ---------------------------------------------------------------- arguments

/**
 * The options of a run.
 *
 * `--dry-run` is accepted explicitly: it keeps the dry run on even when
 * `--execute` was given, so a runbook may spell the safe mode out.
 */
export function parseArgs(argv) {
  const options = {
    mode: 'copy',
    tenants: [],
    all: false,
    execute: false,
    dryRun: false,
    confirm: false,
    reverse: false,
    batch: 100,
    days: MINIMUM_GRACE_DAYS,
    log: process.env.ATTACHMENT_COPY_LOG || DEFAULT_COPY_LOG,
  }

  const rest = []
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--tenant') {
      const value = argv[index + 1]
      if (!value) throw new Error('--tenant needs a slug')
      options.tenants.push(value)
      index += 1
      continue
    }
    if (arg === '--all') {
      options.all = true
      continue
    }
    if (arg === '--execute') {
      options.execute = true
      continue
    }
    if (arg === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (arg === '--confirm') {
      options.confirm = true
      continue
    }
    if (arg === '--reverse') {
      options.reverse = true
      continue
    }
    if (arg === '--log') {
      const value = argv[index + 1]
      if (!value) throw new Error('--log needs a path')
      options.log = value
      index += 1
      continue
    }
    if (arg === '--batch') {
      const value = Number.parseInt(argv[index + 1] ?? '', 10)
      if (!Number.isInteger(value) || value <= 0) throw new Error('--batch needs a positive number')
      options.batch = value
      index += 1
      continue
    }
    if (arg === '--days') {
      const value = Number.parseInt(argv[index + 1] ?? '', 10)
      if (!Number.isInteger(value) || value < 0) throw new Error('--days needs a number')
      options.days = value
      index += 1
      continue
    }
    if (arg === 'copy' || arg === 'purge') {
      options.mode = arg
      continue
    }
    rest.push(arg)
  }

  if (rest.length > 0) {
    throw new Error(`Unknown argument(s): ${rest.join(', ')}`)
  }

  // The dry run is the default. `--execute` turns it off, `--dry-run` keeps
  // it on even when `--execute` was given.
  options.isDryRun = !options.execute || options.dryRun
  return options
}

/**
 * The guards of a run.
 *
 * They run BEFORE the script opens a database connection or talks to the
 * bucket, so a refused command never touches anything.
 *
 * @throws Error when the options may not run
 */
export function assertOptions(options) {
  if (options.mode !== 'purge') return

  // The purge deletes objects: it may only run for the tenants the owner
  // named. `--all` would delete for the whole platform at once.
  if (options.all) {
    throw new Error('The purge refuses --all: name the tenants with --tenant <slug>.')
  }
  if (options.tenants.length === 0) {
    throw new Error('The purge needs --tenant <slug> (repeatable).')
  }
  if (options.days < MINIMUM_GRACE_DAYS) {
    throw new Error(`The purge needs --days >= ${MINIMUM_GRACE_DAYS}: the grace period is the fallback of the rollback.`)
  }
  if (!options.isDryRun && !options.confirm) {
    throw new Error('The purge needs --confirm: the owner runs the real purge by hand (OD-A4).')
  }
}

// ------------------------------------------------------------------ the keys

const PUBLIC_URL = (process.env.R2_PUBLIC_URL || '').replace(/\/+$/, '')
const BUCKET = process.env.R2_BUCKET_NAME || 'retailsmart-uploads'

/** The object key of a stored URL, or null when the URL is not one of ours. */
export function keyFromUrl(url) {
  if (!url) return null
  if (PUBLIC_URL && url.startsWith(PUBLIC_URL + '/')) return url.slice(PUBLIC_URL.length + 1)
  if (url.startsWith('/uploads/')) return url.slice('/uploads/'.length)
  if (url.startsWith('/storage/private/')) return 'private/' + url.slice('/storage/private/'.length)
  return null
}

/** The private key of a public key: `private/{slug}/{prefix}/{name}`. */
export function privateKeyOf(publicKey) {
  if (publicKey.startsWith('private/')) return publicKey
  return 'private/' + publicKey
}

/** The public key of a private key. */
export function publicKeyOf(privateKey) {
  return privateKey.startsWith('private/') ? privateKey.slice('private/'.length) : privateKey
}

/** The stored URL of a private key. */
export function privateUrlOf(privateKey) {
  return '/storage/private/' + privateKey.slice('private/'.length)
}

/** The stored URL of a public key. */
export function publicUrlOf(publicKey) {
  return PUBLIC_URL ? PUBLIC_URL + '/' + publicKey : '/uploads/' + publicKey
}

/**
 * Every stored URL form that points at an object key.
 *
 * A reference is counted by STORAGE KEY (review round 2, finding 1): the
 * three tables that may hold the url of an object store it in the form the
 * storage layer wrote — the CDN url, the legacy `/uploads/` path, the
 * `/storage/private/` path or the bare key.
 */
export function storedUrlsOfKey(key) {
  const urls = new Set([key, `/uploads/${key}`])
  if (PUBLIC_URL) urls.add(`${PUBLIC_URL}/${key}`)
  if (key.startsWith('private/')) {
    urls.add(`/storage/private/${key.slice('private/'.length)}`)
  }
  return [...urls]
}

// ------------------------------------------------------------ the copy log

/** The log of the copies this script verified. */
function readCopyLog(logPath) {
  try {
    const raw = fs.readFileSync(logPath, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed?.copies) ? parsed.copies : []
  } catch {
    return []
  }
}

/** Write the log atomically, so an interrupted run never leaves half a file. */
function writeCopyLog(logPath, copies) {
  const dir = path.dirname(logPath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${logPath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, copies }, null, 2))
  fs.renameSync(tmp, logPath)
}

// ------------------------------------------------------------------ the rows

/** The five branch-parented types of OD-A5. */
const BRANCH_PARENTED_TYPES = ['purchase', 'purchase-order', 'work_order', 'inspection', 'estimate']

async function listTenants(client) {
  const result = await client.query('SELECT id, slug FROM tenants ORDER BY slug')
  return result.rows
}

/**
 * The rows a run may copy: the attachments of the five branch-parented types,
 * and the photos of an inspection written before the unified `files` table
 * (review round 2, finding 6). Such a photo has no row of its own: its object
 * is copied to the private prefix and recorded in
 * `inspection_photos.private_photo_url`, so the protected read keeps working
 * after the public original was purged.
 *
 * The content hash of a file is read WITH the row: the update of a copy is
 * conditional on the url and the hash the listing read (PR #147, bot P1). A
 * photo has no hash, so its column is null.
 */
export async function listRows(client, tenantId, limit, offset) {
  const result = await client.query(
    `SELECT 'file' AS kind, f.id, f.file_url, f.private_file_url, f.attached_to_type,
            f.branch_id, f.is_private, f.created_at, f.private_copied_at, f.content_hash
       FROM files f
      WHERE f.tenant_id = $1
        AND f.attached_to_type = ANY($2::text[])
     UNION ALL
     SELECT 'photo' AS kind, p.id, p.photo_url AS file_url, p.private_photo_url AS private_file_url,
            'inspection' AS attached_to_type, NULL::uuid AS branch_id, false AS is_private,
            p.created_at, p.private_copied_at, NULL::varchar AS content_hash
       FROM inspection_photos p
      WHERE p.tenant_id = $1
        AND p.file_id IS NULL
      ORDER BY id
      LIMIT $3 OFFSET $4`,
    [tenantId, BRANCH_PARENTED_TYPES, limit, offset]
  )
  return result.rows
}

/** The rows whose branch could not be resolved, counted per type. */
async function unresolvedByType(client, tenantId) {
  const result = await client.query(
    `SELECT attached_to_type, COUNT(*)::int AS count
       FROM files
      WHERE tenant_id = $1
        AND attached_to_type = ANY($2::text[])
        AND branch_id IS NULL
      GROUP BY attached_to_type
      ORDER BY attached_to_type`,
    [tenantId, BRANCH_PARENTED_TYPES]
  )
  return result.rows
}

// ------------------------------------------------------------------- the run

/**
 * The two buckets behind one `send`: a key under `private/` lives in the
 * private bucket (its own scoped token), every other key in the public one.
 * The commands of this script name the public bucket; the router rewrites the
 * bucket of a private key, and a copy between the two buckets becomes a read
 * from one and a write to the other (one token cannot reach both).
 */
/** A private target key that is not in canonical form: the row is skipped as a conflict. */
export class NonCanonicalPrivateKeyError extends Error {
  constructor(key) {
    super(`the private key ${key} is not canonical: skipped as a conflict`)
    this.name = 'NonCanonicalPrivateKeyError'
    this.key = key
  }
}

export function createRoutedStorage({ publicClient, publicBucket, privateClient, privateBucket }) {
  // The bucket is decided on the canonical key, as the app decides it. A
  // private key that is not already canonical is refused, never rewritten:
  // two different sources (`acme/x.pdf`, `acme//x.pdf`) would otherwise land
  // on one object and the second copy would replace the first.
  //
  // A read (Head, Get, the source of a copy) of a non-canonical private key
  // reads the canonical object, the one the app reads; a write or a removal
  // under a non-canonical private key is refused.
  const route = (key, { write = false } = {}) => {
    if (!isPrivateKey(key)) return { client: publicClient, bucket: publicBucket, key }
    const canonical = canonicalKey(key)
    if (write && canonical !== key) throw new NonCanonicalPrivateKeyError(key)
    return { client: privateClient, bucket: privateBucket, key: canonical }
  }
  const READS = new Set(['HeadObjectCommand', 'GetObjectCommand'])

  return {
    async send(command) {
      const input = command.input
      if (command instanceof CopyObjectCommand) {
        const sourceKey = String(input.CopySource).slice(`${publicBucket}/`.length)
        const source = route(sourceKey)
        const target = route(input.Key, { write: true })
        if (source.bucket === target.bucket) {
          return target.client.send(
            new CopyObjectCommand({ ...input, Bucket: target.bucket, Key: target.key, CopySource: `${source.bucket}/${source.key}` })
          )
        }
        // One token cannot reach both buckets: a read from one and a write to
        // the other, with the metadata of the source and a proof of the size.
        await copyAcrossBuckets({ source, target, sourceKey: source.key, targetKey: target.key })
        return {}
      }
      const target = route(input.Key, { write: !READS.has(command.constructor.name) })
      const Rebuilt = command.constructor
      return target.client.send(new Rebuilt({ ...input, Bucket: target.bucket, Key: target.key }))
    },
  }
}

/** True when the object exists in the bucket. */
async function objectExists(s3, key) {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
    return true
  } catch {
    return false
  }
}

/**
 * Copy one object and prove the copy before the row is rewritten.
 *
 * A row that points at an object that does not exist is a broken image, so
 * the source is checked with a HeadObject in the dry run as well: a dry run
 * that counted a missing object as "copied" would print a clean report for a
 * file that cannot be copied.
 */
export async function copyObject(s3, sourceKey, targetKey, isDryRun) {
  if (isDryRun) {
    const exists = await objectExists(s3, sourceKey)
    return exists
      ? { state: 'wouldCopy', targetKey, nextUrl: null }
      : { state: 'missing', targetKey, nextUrl: null }
  }

  await s3.send(
    new CopyObjectCommand({
      Bucket: BUCKET,
      Key: targetKey,
      CopySource: `${BUCKET}/${sourceKey}`,
    })
  )
  await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: targetKey }))
  return {
    state: 'copied',
    targetKey,
    nextUrl: targetKey.startsWith('private/') ? privateUrlOf(targetKey) : publicUrlOf(targetKey),
  }
}

// ------------------------------------------------------------- the copy run

/**
 * What a row needs, and the proof of a dry run.
 *
 * A row that was already copied is counted as such, and in a dry run its
 * private destination is proved with a HeadObject (review round 2, finding 5):
 * a row whose private object is missing is a broken attachment, and a dry run
 * that counted it as "already private" would print a clean report for it.
 *
 * @returns one of `unknownUrl`, `alreadyPrivate`, `missing`, `wouldCopy`, `copy`
 */
export async function planCopyRow(s3, row, { reverse = false, isDryRun = false } = {}) {
  const currentKey = keyFromUrl(row.file_url)
  if (!currentKey) return { state: 'unknownUrl' }

  const storedPrivateKey = keyFromUrl(row.private_file_url)
  const sourceKey = reverse ? (storedPrivateKey ?? currentKey) : currentKey
  const targetKey = reverse ? publicKeyOf(sourceKey) : privateKeyOf(sourceKey)

  if (!reverse && storedPrivateKey) {
    if (isDryRun) {
      const exists = await objectExists(s3, storedPrivateKey)
      return exists
        ? { state: 'alreadyPrivate', privateKey: storedPrivateKey }
        : { state: 'missing', missing: 'destination', privateKey: storedPrivateKey }
    }
    return { state: 'alreadyPrivate', privateKey: storedPrivateKey }
  }

  if (targetKey === sourceKey) return { state: 'alreadyPrivate', privateKey: sourceKey }

  // The apply run refuses a non-canonical private target key: the dry run
  // reports the same conflict instead of counting it as a copy.
  if (isPrivateKey(targetKey) && canonicalKey(targetKey) !== targetKey) {
    return { state: 'conflict', targetKey }
  }

  if (isDryRun) {
    const exists = await objectExists(s3, sourceKey)
    return exists
      ? { state: 'wouldCopy', sourceKey, targetKey }
      : { state: 'missing', missing: 'source', sourceKey, targetKey }
  }

  return { state: 'copy', sourceKey, targetKey }
}

/** The identity of a row in the copy log. */
function entryIdentity(row) {
  return row.kind === 'photo'
    ? { kind: 'photo', photoId: row.id, fileId: null }
    : { kind: 'file', fileId: row.id, photoId: null }
}

/** True when the log already holds an entry for this row. */
function hasCopyEntry(copies, row) {
  const identity = entryIdentity(row)
  return copies.some(
    (copy) =>
      (copy.kind ?? 'file') === identity.kind &&
      (copy.fileId ?? copy.photoId) === (identity.fileId ?? identity.photoId)
  )
}

/**
 * Append an entry to the copy log and write the log to disk.
 *
 * The log is written per row and BEFORE the update of the row is committed
 * (review round 2, finding 5): an interruption between the two would
 * otherwise leave a copied row without its proof, and the purge only deletes
 * what the log proves. It is written only for a row the conditional update
 * really changed (PR #147, bot P1).
 */
export function appendCopyEntry(copies, entry, logPath) {
  const index = copies.findIndex(
    (copy) =>
      (copy.kind ?? 'file') === (entry.kind ?? 'file') &&
      (copy.fileId ?? copy.photoId) === (entry.fileId ?? entry.photoId)
  )
  if (index >= 0) copies[index] = entry
  else copies.push(entry)
  writeCopyLog(logPath, copies)
  return copies
}

/**
 * The moment a copy was verified, as an ISO string, or null when it is unknown.
 *
 * A date that is missing or unreadable is NEVER guessed: the purge refuses an
 * entry without a date (fail closed).
 */
function copiedAtOf(value) {
  if (value === null || value === undefined || value === '') return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

/**
 * The entry of a row that was copied but whose log entry is missing.
 *
 * The keys are read from the state of the database, and the moment of the copy
 * from the column the script wrote when it verified the copy
 * (`private_copied_at`, review round 3, finding 4). Nothing else is read as a
 * date: a photo written before the unified `files` table has no `updated_at`
 * of its own, and reading its `created_at` as the moment of the copy made a
 * photo older than the grace period eligible for the purge right after the log
 * was rebuilt. A row whose date is unknown is recovered without one, and the
 * purge refuses a null date (fail closed).
 */
export function recoverCopyEntry(row, tenant) {
  const publicKey = keyFromUrl(row.file_url)
  const privateKey = keyFromUrl(row.private_file_url)
  if (!publicKey || !privateKey) return null

  const identity = entryIdentity(row)
  return {
    ...identity,
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    publicKey,
    privateKey,
    copiedAt: copiedAtOf(row.private_copied_at),
    recovered: true,
  }
}

/**
 * Copy the object of a row, prove the copy, update the row and write the log.
 *
 * The original url stays in `file_url` (review round 2, finding 2): the
 * private object is recorded in its own column, so the rollback answers the
 * url the client rendered before the station.
 *
 * The update of a row is CONDITIONAL (PR #147, bot P1): it runs only while the
 * row is still the row the listing read. A version uploaded by a concurrent
 * `POST /api/files/[id]/versions` between the read and the update replaces
 * the url and the content hash of the row, and an update that checks the id
 * and the tenant alone records the private url of the PREVIOUS content on the
 * new version: the protected read then serves the old bytes with the hash, the
 * type and the size of the new version. A photo written before the unified
 * `files` table has no hash and no version column: its content is identified
 * by `photo_url`, and the guard keeps the private column and the legacy shape
 * (`file_id IS NULL`) the listing read as well.
 *
 * A row that changed is skipped and reported as SOURCE_CHANGED: no column is
 * written and no entry is added to the copy log, so no private object is
 * recorded for a row that does not point at it. The object that was copied
 * stays in the bucket: nothing names it, and the purge only deletes public
 * originals.
 *
 * The conditional update and the log entry share ONE transaction: the entry
 * is written only for a row the update really changed, and it is on disk
 * before the update is committed, so an interruption between the two never
 * loses the proof of a copy (review round 2, finding 5). The reverse writes
 * no entry and is left as it was.
 */
export async function applyCopyRow({ client, s3, row, tenant, plan, copies, logPath, reverse = false }) {
  const outcome = await copyObject(s3, plan.sourceKey, plan.targetKey, false)
  if (outcome.state !== 'copied') return outcome

  if (reverse) {
    if (row.kind === 'photo') {
      // The public destination is NOT a private copy (review round 3, finding
      // 7): writing it into `private_photo_url` made the next copy run count
      // the photo as already private, and the protected read then served the
      // public object. The reverse clears the column, so a copy run after a
      // reverse copies the object again.
      //
      // The destination url is written into `photo_url` in the same statement
      // (review round 4, finding 3): a photo whose original was a legacy
      // `/uploads/` path and whose object now answers on the CDN url kept the
      // old path, so the rollback answered a url that no longer names the
      // object. Both private columns are cleared with it.
      await client.query(
        'UPDATE inspection_photos SET photo_url = $1, private_photo_url = NULL, private_copied_at = NULL WHERE id = $2 AND tenant_id = $3',
        [outcome.nextUrl, row.id, tenant.id]
      )
    } else {
      await client.query(
        'UPDATE files SET file_url = $1, private_file_url = NULL, private_copied_at = NULL, updated_at = now() WHERE id = $2 AND tenant_id = $3',
        [outcome.nextUrl, row.id, tenant.id]
      )
    }
    return outcome
  }

  const isPhoto = row.kind === 'photo'
  // The moment the copy was verified is stored with the copy (review round 3,
  // finding 4), so a log entry that is lost later is rebuilt from a date the
  // script wrote and never from the date the row happens to carry.
  //
  // `IS NOT DISTINCT FROM` compares a column that may be NULL with the value
  // the listing read: a row whose hash is NULL is still the row that was read.
  const statement = isPhoto
    ? 'UPDATE inspection_photos SET private_photo_url = $1, private_copied_at = now() WHERE id = $2 AND tenant_id = $3 AND photo_url = $4 AND private_photo_url IS NOT DISTINCT FROM $5 AND file_id IS NULL RETURNING id'
    : 'UPDATE files SET private_file_url = $1, private_copied_at = now(), updated_at = now() WHERE id = $2 AND tenant_id = $3 AND file_url = $4 AND content_hash IS NOT DISTINCT FROM $5 RETURNING id'
  const values = [
    outcome.nextUrl,
    row.id,
    tenant.id,
    row.file_url,
    isPhoto ? (row.private_file_url ?? null) : (row.content_hash ?? null),
  ]

  await client.query('BEGIN')
  try {
    const updated = await client.query(statement, values)

    // No row matched: the row changed after the listing read it. Nothing is
    // written for it, neither in the row nor in the copy log.
    if (!updated.rows || updated.rows.length !== 1) {
      await client.query('ROLLBACK')
      return {
        state: 'sourceChanged',
        reason: 'SOURCE_CHANGED',
        rowId: row.id,
        targetKey: plan.targetKey,
        nextUrl: null,
      }
    }

    appendCopyEntry(
      copies,
      {
        ...entryIdentity(row),
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        publicKey: plan.sourceKey,
        privateKey: plan.targetKey,
        copiedAt: new Date().toISOString(),
      },
      logPath
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }

  return outcome
}

// ------------------------------------------------------------ the purge run

/**
 * Every column the script knows that may hold the url of an object of a tenant.
 *
 * The purge re-reads the database and never trusts the copy log: a key is
 * deleted only when no row of the tenant names it in one of these columns
 * (review round 5, finding 1).
 */
export const REFERENCE_COLUMNS = [
  { table: 'files', column: 'file_url' },
  { table: 'files', column: 'private_file_url' },
  { table: 'file_versions', column: 'file_url' },
  { table: 'inspection_photos', column: 'photo_url' },
  { table: 'inspection_photos', column: 'private_photo_url' },
  { table: 'vehicle_documents', column: 'file_url' },
  { table: 'insurance_estimate_attachments', column: 'file_path' },
]

/**
 * Every row of the tenant that names a key, in every column that may hold it.
 *
 * NOTHING is excluded: not the rows of the copy log, not the photos linked to
 * them, not a row that holds the private copy of the very object. The log
 * nominates the candidate keys and proves nothing about them (review round 5,
 * finding 1): a row that still names the key refuses the delete whatever the
 * log says about it, and whatever the script knows about its own copies.
 *
 * @returns the references, each with the key, the table, the column and the row
 */
export async function scanReferences(client, tenantId, key) {
  const urls = storedUrlsOfKey(key)
  const query = REFERENCE_COLUMNS.map(
    ({ table, column }) =>
      `SELECT '${table}' AS table_name, '${column}' AS column_name, t.id AS row_id
         FROM ${table} t
        WHERE t.tenant_id = $1 AND t.${column} = ANY($2::text[])`
  ).join('\n         UNION ALL\n')

  const result = await client.query(query, [tenantId, urls])
  return (result.rows ?? []).map((row) => ({
    key,
    table: row.table_name,
    column: row.column_name,
    rowId: row.row_id,
  }))
}

/**
 * What one entry of the log has to prove for the key it nominated.
 *
 * The entry is a nomination, not a proof of safety (review round 5, finding
 * 1): it has to name a copy that is still in the bucket, and the grace period
 * has to have passed since that copy was verified. A copy whose date is
 * missing or unreadable is NEVER old enough: an entry without a date is a copy
 * nobody can prove the age of.
 *
 * @param input - What the purge re-read at the moment of the delete
 */
export function purgeDecision({ copy, copyExists, days }) {
  if (!copyExists) return { action: 'skip', reason: 'COPY_MISSING' }

  const age = ageInDays(copy.copiedAt)
  if (age === null) return { action: 'skip', reason: 'COPY_DATE_INVALID' }
  if (age < days) return { action: 'skip', reason: 'TOO_YOUNG' }

  return { action: 'purge', reason: 'OK' }
}

/**
 * The age of a copy in days, measured from the moment it was verified.
 *
 * null means the date is missing or unreadable: the entry is never treated as
 * an old copy (review round 2, finding 1).
 */
function ageInDays(copiedAt) {
  if (typeof copiedAt !== 'string' || copiedAt.trim() === '') return null
  const time = new Date(copiedAt).getTime()
  if (!Number.isFinite(time)) return null
  return (Date.now() - time) / (24 * 60 * 60 * 1000)
}

/**
 * The entries of a log, grouped by the public key they were written for.
 *
 * The purge decides per STORAGE KEY (review round 3, finding 5): the
 * de-duplication of the files module may share one public object between
 * several rows, and every row of the log that points at that key is decided
 * together.
 */
export function groupCopiesByPublicKey(copies) {
  const groups = new Map()
  for (const copy of copies) {
    const list = groups.get(copy.publicKey) ?? []
    list.push(copy)
    groups.set(copy.publicKey, list)
  }
  return groups
}

/**
 * The decision of the purge for one nominated key.
 *
 * The DATABASE decides (review round 5, finding 1): the key is deleted only
 * when no row of the tenant names it any more, in any column that may hold it.
 * `references` is what the scan of the current database found under the lock
 * of the delete; one reference refuses the delete and is reported with it.
 *
 * The entries of the log only nominated the key: every one of them still has
 * to name a copy that is in the bucket and old enough.
 *
 * @param input - What the purge re-read at the moment of the delete
 */
export function purgeKeyDecision({ members = [], references = [], publicKey, days }) {
  if (references.length > 0) {
    return { action: 'skip', reason: 'REFERENCES_REMAIN', publicKey, references }
  }

  for (const member of members) {
    const state = purgeDecision({ copy: member.copy, copyExists: member.copyExists, days })
    if (state.action !== 'purge') return { ...state, publicKey, references: [] }
  }

  return { action: 'purge', reason: 'OK', publicKey, references: [] }
}

/**
 * Re-check one nominated key and delete it.
 *
 * The check and the delete happen in ONE transaction, under a lock no writer
 * of the five tables that may hold the url of an object may take (review round
 * 2, finding 1): a reference added between the check and the delete would
 * otherwise be deleted with the object.
 * The object is deleted while the lock is still held, so nothing can point at
 * a key that no longer exists.
 *
 * `siblings` are the other entries of the log that nominated the same key:
 * every entry has to name a copy that is in the bucket and old enough. The
 * entries decide nothing about the rows: the scan of the database does.
 */
export async function purgeEntry({
  client,
  s3,
  copy,
  siblings = [],
  tenantId,
  days,
  isDryRun,
  bucket = BUCKET,
}) {
  const entries = [copy, ...siblings].filter(
    (entry) => entry && entry.publicKey === copy.publicKey
  )

  await client.query('BEGIN')
  try {
    await client.query(
      'LOCK TABLE files, file_versions, inspection_photos, vehicle_documents, insurance_estimate_attachments IN SHARE ROW EXCLUSIVE MODE'
    )

    // Every entry that nominated the key: its copy has to be in the bucket
    // and old enough. Nothing here decides whether the key is still needed.
    const members = []
    for (const entry of entries) {
      members.push({ copy: entry, copyExists: false })
    }

    // The database decides: every row of the tenant that names the key, in
    // every column that may hold it, whatever the log says about the row
    // (review round 5, finding 1).
    const references = await scanReferences(client, tenantId, copy.publicKey)

    for (const member of members) {
      member.copyExists = await objectExists(s3, member.copy.privateKey)
    }

    const decision = purgeKeyDecision({
      members,
      references,
      publicKey: copy.publicKey,
      days,
    })

    if (decision.action === 'purge' && !isDryRun) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: copy.publicKey }))
    }

    await client.query('COMMIT')
    return decision
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  // The guards run first: a refused command opens no connection.
  assertOptions(options)

  const databaseUrl = process.env.DATABASE_PRIVILEGED_URL || process.env.DATABASE_URL
  if (!databaseUrl) {
    throw new Error('Set DATABASE_URL (or DATABASE_PRIVILEGED_URL) before running this script.')
  }
  if (!PUBLIC_URL) {
    console.warn('R2_PUBLIC_URL is not set: the legacy /uploads/ paths are read as public keys.')
  }

  // The private objects live in their own bucket with their own token: the
  // script refuses to run without them rather than write a private object
  // into the public bucket.
  const privateBucket = (process.env.R2_PRIVATE_BUCKET_NAME || '').trim()
  const privateAccessKeyId = (process.env.R2_PRIVATE_ACCESS_KEY_ID || '').trim()
  const privateSecret = (process.env.R2_PRIVATE_SECRET_ACCESS_KEY || '').trim()
  if (!privateBucket || !privateAccessKeyId || !privateSecret || privateBucket === BUCKET) {
    throw new Error(
      'Set R2_PRIVATE_BUCKET_NAME, R2_PRIVATE_ACCESS_KEY_ID and R2_PRIVATE_SECRET_ACCESS_KEY (a bucket other than R2_BUCKET_NAME) before running this script.'
    )
  }
  const s3 = createRoutedStorage({
    publicClient: new S3Client({
      region: 'auto',
      endpoint: process.env.R2_ENDPOINT,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
      },
    }),
    publicBucket: BUCKET,
    privateClient: new S3Client({
      region: 'auto',
      endpoint: process.env.R2_ENDPOINT,
      credentials: { accessKeyId: privateAccessKeyId, secretAccessKey: privateSecret },
    }),
    privateBucket,
  })

  const client = new Client(utcPostgresConfig(databaseUrl))
  await client.connect()

  try {
    const tenants = await listTenants(client)

    if (!options.all && options.tenants.length === 0) {
      console.log('No tenant selected. The script works per tenant (owner decision OD-A4).')
      console.log('Known tenants:')
      for (const tenant of tenants) console.log(`  - ${tenant.slug}`)
      console.log('')
      console.log('Pass --tenant <slug> (repeatable) or --all.')
      return
    }

    const selected = options.all
      ? tenants
      : tenants.filter((tenant) => options.tenants.includes(tenant.slug))

    if (selected.length === 0) {
      console.log('No tenant of the list was found.')
      return
    }

    console.log(
      `Mode: ${options.mode}${options.reverse ? ' (reverse)' : ''} | ${options.isDryRun ? 'DRY RUN' : 'EXECUTE'} | batch ${options.batch}`
    )
    if (options.mode === 'purge') {
      console.log(`Grace period: ${options.days} days | log: ${options.log}`)
    }
    console.log('')

    const totals = {
      copied: 0,
      wouldCopy: 0,
      wouldPurge: 0,
      purged: 0,
      alreadyPrivate: 0,
      missingObject: 0,
      unresolvedBranch: 0,
      unknownUrl: 0,
      sourceChanged: 0,
      conflicts: 0,
      notPrivate: 0,
      skipped: 0,
    }

    const copies = readCopyLog(options.log)

    for (const tenant of selected) {
      const counts = {
        copied: 0,
        wouldCopy: 0,
        wouldPurge: 0,
        purged: 0,
        alreadyPrivate: 0,
        missingObject: 0,
        unknownUrl: 0,
        sourceChanged: 0,
        conflicts: 0,
        notPrivate: 0,
        unresolved: 0,
        skipped: 0,
        recoveredLog: 0,
      }

      if (options.mode === 'copy') {
        let offset = 0
        for (;;) {
          const rows = await listRows(client, tenant.id, options.batch, offset)
          if (rows.length === 0) break
          offset += rows.length

          for (const row of rows) {
            try {
              // A row that was copied but whose log entry was lost is rebuilt
              // from the state of the database (review round 2, finding 5), so
              // a rerun never loses the proof of a copy.
              if (
                !options.isDryRun &&
                !options.reverse &&
                row.private_file_url &&
                !hasCopyEntry(copies, row)
              ) {
                const recovered = recoverCopyEntry(row, tenant)
                if (recovered) {
                  appendCopyEntry(copies, recovered, options.log)
                  counts.recoveredLog += 1
                }
              }

              const plan = await planCopyRow(s3, row, {
                reverse: options.reverse,
                isDryRun: options.isDryRun,
              })

              if (plan.state === 'unknownUrl') {
                counts.unknownUrl += 1
                continue
              }
              if (plan.state === 'conflict') {
                counts.conflicts += 1
                console.log(`  ! ${row.id}: the private key ${plan.targetKey} is not canonical: skipped as a conflict`)
                continue
              }
              if (plan.state === 'alreadyPrivate') {
                counts.alreadyPrivate += 1
                continue
              }
              if (plan.state === 'missing') {
                counts.missingObject += 1
                const key = plan.missing === 'destination' ? plan.privateKey : plan.sourceKey
                console.log(`  ! ${row.id}: the ${plan.missing} object ${key} is not in the bucket`)
                continue
              }
              if (plan.state === 'wouldCopy') {
                counts.wouldCopy += 1
                continue
              }

              const outcome = await applyCopyRow({
                client,
                s3,
                row,
                tenant,
                plan,
                copies,
                logPath: options.log,
                reverse: options.reverse,
              })
              // The row changed after the listing read it: it was skipped and
              // nothing was written for it (PR #147, bot P1).
              if (outcome.state === 'sourceChanged') {
                counts.sourceChanged += 1
                console.log(
                  `  ! ${outcome.rowId}: skipped (${outcome.reason}): the row changed after it was read; nothing was written`
                )
                continue
              }
              counts.copied += 1
            } catch (error) {
              // A non-canonical private target key is a conflict: the row is
              // skipped and nothing is written for it.
              if (error instanceof NonCanonicalPrivateKeyError) {
                counts.conflicts += 1
                console.log(`  ! ${row.id}: ${error.message}`)
                continue
              }
              counts.missingObject += 1
              console.log(`  ! ${row.id}: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        }
      } else {
        // The purge mode: only the copies of the log, re-checked now.
        const tenantCopies = copies.filter((copy) => copy.tenantId === tenant.id)
        if (tenantCopies.length === 0) {
          console.log(`Tenant ${tenant.slug}: no verified copy in ${options.log}; nothing to purge.`)
        }

        // The decision is made per STORAGE KEY (review round 3, finding 5): the
        // rows of the log that share one public object are verified together,
        // so two copied rows of the same object no longer keep each other from
        // ever being purged.
        for (const [publicKey, entries] of groupCopiesByPublicKey(tenantCopies)) {
          // Everything is re-read INSIDE the transaction that deletes the
          // object, under a lock no writer of the five tables may take
          // (review round 2, finding 1).
          const decision = await purgeEntry({
            client,
            s3,
            copy: entries[0],
            siblings: entries.slice(1),
            tenantId: tenant.id,
            days: options.days,
            isDryRun: options.isDryRun,
          })

          const label = entries
            .map((entry) => (entry.kind === 'photo' ? entry.photoId : entry.fileId))
            .join(', ')
          if (decision.action === 'skip') {
            if (decision.reason === 'COPY_MISSING') counts.missingObject += 1
            else counts.skipped += 1
            console.log(`  ! ${publicKey} (${label}): skipped (${decision.reason})`)
            // Every row that still names the key, so the owner sees what keeps
            // the object alive.
            for (const reference of decision.references ?? []) {
              console.log(
                `      - ${reference.key}: ${reference.table}.${reference.column} of row ${reference.rowId}`
              )
            }
            continue
          }

          if (options.isDryRun) {
            counts.wouldPurge += 1
            console.log(`  - would purge ${publicKey}`)
            continue
          }

          counts.purged += 1
        }
      }

      const unresolved = await unresolvedByType(client, tenant.id)
      counts.unresolved = unresolved.reduce((sum, row) => sum + row.count, 0)

      console.log(`Tenant ${tenant.slug} (${tenant.id})`)
      console.log(`  copied:            ${counts.copied}`)
      console.log(`  would copy:        ${counts.wouldCopy}`)
      console.log(`  would purge:       ${counts.wouldPurge}`)
      console.log(`  purged:            ${counts.purged}`)
      console.log(`  already private:   ${counts.alreadyPrivate}`)
      console.log(`  missing object:    ${counts.missingObject}`)
      console.log(`  unknown url:       ${counts.unknownUrl}`)
      if (counts.sourceChanged) console.log(`  source changed:    ${counts.sourceChanged}`)
      if (counts.conflicts) console.log(`  conflicts:         ${counts.conflicts}`)
      if (counts.notPrivate) console.log(`  not private yet:   ${counts.notPrivate}`)
      if (counts.skipped) console.log(`  skipped:           ${counts.skipped}`)
      if (counts.recoveredLog) console.log(`  recovered log:    ${counts.recoveredLog}`)
      console.log(`  unresolved branch: ${counts.unresolved}`)
      for (const row of unresolved) {
        console.log(`    - ${row.attached_to_type}: ${row.count}`)
      }
      console.log('')

      totals.copied += counts.copied
      totals.wouldCopy += counts.wouldCopy
      totals.wouldPurge += counts.wouldPurge
      totals.purged += counts.purged
      totals.alreadyPrivate += counts.alreadyPrivate
      totals.missingObject += counts.missingObject
      totals.unknownUrl += counts.unknownUrl
      totals.sourceChanged += counts.sourceChanged
      totals.conflicts += counts.conflicts
      totals.notPrivate += counts.notPrivate
      totals.skipped += counts.skipped
      totals.unresolvedBranch += counts.unresolved
    }

    console.log('Totals')
    console.log(`  copied:            ${totals.copied}`)
    console.log(`  would copy:        ${totals.wouldCopy}`)
    console.log(`  would purge:       ${totals.wouldPurge}`)
    console.log(`  purged:            ${totals.purged}`)
    console.log(`  already private:   ${totals.alreadyPrivate}`)
    console.log(`  missing object:    ${totals.missingObject}`)
    console.log(`  unknown url:       ${totals.unknownUrl}`)
    if (totals.sourceChanged) console.log(`  source changed:    ${totals.sourceChanged}`)
    if (totals.conflicts) console.log(`  conflicts:         ${totals.conflicts}`)
    if (totals.notPrivate) console.log(`  not private yet:   ${totals.notPrivate}`)
    if (totals.skipped) console.log(`  skipped:           ${totals.skipped}`)
    console.log(`  unresolved branch: ${totals.unresolvedBranch}`)
    console.log('')
    console.log(options.isDryRun ? 'Dry run: nothing was changed.' : 'Done.')
  } finally {
    await client.end()
  }
}

// The module is importable (the tests read the guards and the key helpers
// without running anything): the run starts only when the file is the entry
// point of the process.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
