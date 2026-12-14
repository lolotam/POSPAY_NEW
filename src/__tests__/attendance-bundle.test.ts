/** @jest-environment node */
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

test('only the active fallback imports the pinned Apache decoder', () => {
  const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  expect(json('package.json').dependencies.jsqr).toBe('1.4.0')
  const { packages } = json('package-lock.json')
  expect(packages[''].dependencies.jsqr).toBe('1.4.0')
  expect(packages['node_modules/jsqr']).toMatchObject({ version: '1.4.0', integrity: expect.stringMatching(/^sha512-/) })
  expect(json('node_modules/jsqr/package.json')).toMatchObject({ version: '1.4.0', license: 'Apache-2.0' })
  const mentions = readdirSync('src', { recursive: true, encoding: 'utf8' })
    .filter(file => /\.[jt]sx?$/.test(file) && !file.includes('__tests__'))
    .flatMap(file => readFileSync('src/' + file, 'utf8').split('\n')
      .filter(line => /['"`]jsqr(?:\/|['"`])/.test(line)).map(line => [file.replaceAll('\\', '/'), line]))
  expect(mentions).toEqual([['components/attendance/AttendanceScanner.tsx', expect.stringContaining("await import('jsqr')")]])
})

test.each([['deferred', 0], ['initial', 1], ['missing', 1], ['unknown', 1], ['eager', 1]] as const)(
  'production ownership %s', (kind, status) => {
    const stats = { chunks: [{ id: 1, initial: true }, { id: 2, initial: false }],
      modules: kind === 'missing' ? [] : [{ name: './node_modules/jsqr/dist/jsQR.js',
        reasons: [{ type: kind === 'eager' ? 'harmony import specifier' : 'import()' }],
        chunks: kind === 'unknown' ? [] : kind === 'initial' ? [1, 2] : [2] }] }
    const check = spawnSync(process.execPath, ['scripts/check-attendance-bundle.mjs', '-'], { input: JSON.stringify(stats) })
    expect(check.status).toBe(status)
  })
