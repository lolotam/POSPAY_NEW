import NativeModule from 'node:module'
import type { PGlite as PGliteDatabase, PGliteOptions } from '@electric-sql/pglite'

// Node's native loader keeps PGlite's dynamic import outside Jest's VM.
const Module = NativeModule as unknown as {
  _load(request: string, parent: null, isMain: false): unknown
}
const { PGlite } = Module._load(require.resolve('@electric-sql/pglite'), null, false) as typeof import('@electric-sql/pglite')
const { btree_gist } = Module._load(require.resolve('@electric-sql/pglite/contrib/btree_gist'), null, false) as
  typeof import('@electric-sql/pglite/contrib/btree_gist')

export function createReplayPglite(options?: PGliteOptions): PGliteDatabase
export function createReplayPglite(dataDir: string, options?: PGliteOptions): PGliteDatabase
export function createReplayPglite(dataDirOrOptions?: string | PGliteOptions, options?: PGliteOptions): PGliteDatabase {
  if (typeof dataDirOrOptions === 'string') {
    return new PGlite(dataDirOrOptions, { ...options, extensions: { ...options?.extensions, btree_gist } })
  }
  return new PGlite({ ...dataDirOrOptions, extensions: { ...dataDirOrOptions?.extensions, btree_gist } })
}
