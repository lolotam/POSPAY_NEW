#!/usr/bin/env node
/**
 * Move the objects that still sit under `private/` in the PUBLIC bucket into
 * the private bucket (POSPAY private R2 bucket, PR #230).
 *
 * Before the private bucket existed, every private object (staff documents,
 * private attachments, private thumbnails) was written under the `private/`
 * prefix of the one public bucket. The app now reads and writes that prefix
 * only in R2_PRIVATE_BUCKET_NAME, so an object left behind would answer 404.
 * This script copies each such object across, with its metadata, and proves
 * the copy (same size) before it counts it. It opens no database connection.
 *
 * Usage:
 *   node scripts/relocate-private-objects.mjs                 # dry run: lists what would move
 *   node scripts/relocate-private-objects.mjs --apply         # copies, verifies, keeps the source
 *   node scripts/relocate-private-objects.mjs --apply --delete-source
 *                                                             # also removes each verified source
 *
 * Needs R2_ENDPOINT, R2_BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and
 * R2_PRIVATE_BUCKET_NAME, R2_PRIVATE_ACCESS_KEY_ID, R2_PRIVATE_SECRET_ACCESS_KEY.
 */
import { pathToFileURL } from 'node:url'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

export const PRIVATE_PREFIX = 'private/'

/** The metadata of an object that a copy between two buckets carries over. */
export function copiedMetadataOf(read) {
  const fields = {
    ContentType: read.ContentType,
    ContentDisposition: read.ContentDisposition,
    ContentEncoding: read.ContentEncoding,
    ContentLanguage: read.ContentLanguage,
    CacheControl: read.CacheControl,
    Metadata: read.Metadata,
  }
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
}

/**
 * Copies one object from a bucket to another one reached with another
 * client: a read from the source, a write to the target with the metadata of
 * the source, and a HeadObject that proves the copy has the size of the source.
 */
export async function copyAcrossBuckets({ source, target, sourceKey, targetKey }) {
  const read = await source.client.send(new GetObjectCommand({ Bucket: source.bucket, Key: sourceKey }))
  const body = Buffer.from(await read.Body.transformToByteArray())
  await target.client.send(
    new PutObjectCommand({ Bucket: target.bucket, Key: targetKey, Body: body, ...copiedMetadataOf(read) })
  )
  const head = await target.client.send(new HeadObjectCommand({ Bucket: target.bucket, Key: targetKey }))
  if (Number(head.ContentLength) !== body.length) {
    throw new Error(`the copy of ${sourceKey} has ${head.ContentLength} bytes, the source ${body.length}`)
  }
  return body.length
}

async function sizeIn(side, key) {
  try {
    const head = await side.client.send(new HeadObjectCommand({ Bucket: side.bucket, Key: key }))
    return Number(head.ContentLength)
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === 'NotFound') return null
    throw error
  }
}

/**
 * Moves every `private/` object of the public side to the private side.
 * Returns the counts of the run; an object already in the private bucket with
 * the same size is not copied again.
 */
export async function relocatePrivateObjects({ publicSide, privateSide, apply = false, deleteSource = false, log = console.log }) {
  const counts = { listed: 0, alreadyThere: 0, wouldMove: 0, moved: 0, sourcesDeleted: 0, failed: 0 }
  let continuationToken
  do {
    const page = await publicSide.client.send(
      new ListObjectsV2Command({ Bucket: publicSide.bucket, Prefix: PRIVATE_PREFIX, ContinuationToken: continuationToken })
    )
    for (const object of page.Contents ?? []) {
      const key = object.Key
      if (!key) continue
      counts.listed++
      try {
        const existing = await sizeIn(privateSide, key)
        let verified = existing !== null && existing === Number(object.Size)
        if (verified) {
          counts.alreadyThere++
        } else if (!apply) {
          counts.wouldMove++
          log(`  would move ${key}`)
          continue
        } else {
          await copyAcrossBuckets({ source: publicSide, target: privateSide, sourceKey: key, targetKey: key })
          counts.moved++
          verified = true
          log(`  moved ${key}`)
        }
        if (apply && deleteSource && verified) {
          await publicSide.client.send(new DeleteObjectCommand({ Bucket: publicSide.bucket, Key: key }))
          counts.sourcesDeleted++
        }
      } catch (error) {
        counts.failed++
        log(`  ! ${key}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (continuationToken)
  return counts
}

function required(name) {
  const value = (process.env[name] || '').trim()
  if (!value) throw new Error(`Set ${name} before running this script.`)
  return value
}

async function main() {
  const args = new Set(process.argv.slice(2))
  const apply = args.has('--apply')
  const deleteSource = args.has('--delete-source')
  if (deleteSource && !apply) throw new Error('--delete-source needs --apply.')

  const endpoint = required('R2_ENDPOINT')
  const publicBucket = required('R2_BUCKET_NAME')
  const privateBucket = required('R2_PRIVATE_BUCKET_NAME')
  if (publicBucket === privateBucket) throw new Error('R2_PRIVATE_BUCKET_NAME must differ from R2_BUCKET_NAME.')

  const client = (accessKeyId, secretAccessKey) =>
    new S3Client({ region: 'auto', endpoint, credentials: { accessKeyId, secretAccessKey } })
  const publicSide = { bucket: publicBucket, client: client(required('R2_ACCESS_KEY_ID'), required('R2_SECRET_ACCESS_KEY')) }
  const privateSide = {
    bucket: privateBucket,
    client: client(required('R2_PRIVATE_ACCESS_KEY_ID'), required('R2_PRIVATE_SECRET_ACCESS_KEY')),
  }

  console.log(apply ? 'Relocating private objects...' : 'Dry run: nothing is copied.')
  const counts = await relocatePrivateObjects({ publicSide, privateSide, apply, deleteSource })
  console.log(JSON.stringify(counts))
  if (counts.failed > 0) process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
