/**
 * #243 review, P1: a writer that names an object copied from another row
 * locks that row in its own transaction before it writes (see
 * src/lib/files/reuse-lock.ts). This ratchet fails when a file inserts a row
 * of the files module that reuses the object of another row and takes none of
 * the locks of the project.
 *
 * Blind spots: the scan reads the source text. A reuse written through a
 * helper of another file, or under a variable name the patterns below do not
 * know, is not seen; a lock taken in a branch the reuse does not follow is
 * counted. The real two-connection race is not exercised anywhere.
 */

import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.join(__dirname, '..')

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

/** The source without its comments. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

/** Writes a row of the files module. */
const INSERTS_FILE_ROW = /\.insert\((files|fileVersions)\)/
/** Takes the object of another row: the de-duplication guard, or a url copied from a row read before. */
const REUSES_OBJECT = /canReuseStoredObject\(|(fileUrl|privateFileUrl|thumbnailUrl)\s*[:=]\s*(src|source|originalFile|existing\w*)\.(fileUrl|privateFileUrl|thumbnailUrl)/
/** The locks of the project for a reused source. */
const LOCKS_SOURCE = /lockRowForReuse\(|findReusableObject\(|lockReferences\(|\.for\('(share|update|no key update)'/

describe('a writer that reuses a stored object locks its source (#243 review, P1)', () => {
  const offenders = sourceFiles(path.join(ROOT, 'app')).concat(sourceFiles(path.join(ROOT, 'lib')))
    .filter((file) => {
      // Comments are dropped: a lock named in a comment is not a lock.
      const text = withoutComments(fs.readFileSync(file, 'utf8'))
      return INSERTS_FILE_ROW.test(text) && REUSES_OBJECT.test(text) && !LOCKS_SOURCE.test(text)
    })
    .map((file) => path.relative(ROOT, file).replace(/\\/g, '/'))

  it('finds no writer that reuses an object without a lock', () => {
    expect(offenders).toEqual([])
  })

  it('still sees the writers it guards', () => {
    const guarded = ['app/api/files/route.ts', 'app/api/files/bulk-copy/route.ts', 'app/api/files/[id]/versions/route.ts',
      'lib/api/attachment-handler.ts', 'app/api/vehicle-types/[id]/diagram/route.ts']
    for (const file of guarded) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
      expect([file, INSERTS_FILE_ROW.test(text) && REUSES_OBJECT.test(text)]).toEqual([file, true])
    }
  })
})
