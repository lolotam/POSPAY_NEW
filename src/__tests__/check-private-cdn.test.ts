/** @jest-environment node */

/**
 * Station 1.9c.v (item 1): the read-only check of the public CDN.
 *
 * The check is driven with a MOCKED fetch (injected into the real module in a
 * child node process, the way the other script tests of the station do), and
 * the command itself is run against a local stub HTTP server for the exit
 * codes. Nothing here opens a database connection, talks to a bucket or
 * touches real storage.
 */

import { spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO_ROOT = path.resolve(__dirname, '../..')
const SCRIPT = path.join(REPO_ROOT, 'scripts', 'check-private-cdn.mjs')

interface ModuleAnswer<T> {
  ok: boolean
  value?: T
  error?: string
}

/** Run `body` inside a child node process that imported the script. */
function runInModule<T>(body: string): ModuleAnswer<T> {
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
    env: { ...process.env, R2_PUBLIC_URL: '' },
  })

  const out = (result.stdout ?? '').trim().split('\n').filter(Boolean).pop() ?? ''
  try {
    return JSON.parse(out) as ModuleAnswer<T>
  } catch {
    throw new Error(`The child process answered nothing usable: ${result.stdout}${result.stderr}`)
  }
}

/**
 * Run the script itself, as the runbook does.
 *
 * The child is spawned asynchronously: the stub CDN of the command tests lives
 * in this process, and a synchronous child would block the event loop that
 * answers its requests.
 */
function runScript(
  args: string[],
  env: Record<string, string> = {}
): Promise<{ status: number | null; stderr: string; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, R2_PUBLIC_URL: '', DATABASE_URL: '', ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

interface ProbeResult {
  url: string
  key: string
  method: string
  status: number | null
  refused: boolean
  exposed: boolean
  location: string | null
  error: string | null
}

interface Report {
  ok: boolean
  results: ProbeResult[]
  exposed: ProbeResult[]
  notRefused: ProbeResult[]
}

interface FetchCall {
  url: string
  method: string
  headers: Record<string, string>
  redirect: string
}

/**
 * The check with a mocked fetch: `answers` maps a URL to the status the fake
 * CDN answers, or to `'network-error'`.
 */
function runCheck(
  answers: Record<string, number | 'network-error'>,
  keys: string[],
  options: { method?: string; timeoutMs?: number } = {}
): ModuleAnswer<{ report: Report; calls: FetchCall[] }> {
  const body = [
    'const calls = [];',
    `const answers = ${JSON.stringify(answers)};`,
    'const fakeFetch = async (url, init) => {',
    '  calls.push({ url, method: init?.method, headers: init?.headers ?? {}, redirect: init?.redirect });',
    '  const answer = answers[url];',
    "  if (answer === 'network-error') throw new Error('connect ECONNREFUSED ' + url);",
    `  const location = ${JSON.stringify(answers.__location ?? null)};`,
    "  return { status: answer, headers: { get: (name) => (name === 'location' ? location : null) } };",
    '};',
    `const report = await mod.checkPrivateCdn({ baseUrl: ${JSON.stringify(CDN)}, keys: ${JSON.stringify(keys)}, fetchImpl: fakeFetch${options.method ? `, method: ${JSON.stringify(options.method)}` : ''}${options.timeoutMs ? `, timeoutMs: ${options.timeoutMs}` : ''} });`,
    'return { report, calls };',
  ].join('\n')
  return runInModule(body)
}

const CDN = 'https://cdn.example.com'
const KEY_A = 'private/acme/ab/a.png'
const KEY_B = 'private/acme/ab/b.png'
const URL_A = `${CDN}/${KEY_A}`
const URL_B = `${CDN}/${KEY_B}`

describe('Station 1.9c.v: the read-only check of the public CDN', () => {
  describe('with a mocked fetch', () => {
    it('passes when every request is refused', () => {
      const answer = runCheck({ [URL_A]: 403, [URL_B]: 403 }, [KEY_A, KEY_B])
      expect(answer.ok).toBe(true)

      const { report, calls } = answer.value!
      expect(report.ok).toBe(true)
      expect(report.exposed).toEqual([])
      expect(report.notRefused).toEqual([])
      expect(report.results.map((result) => result.refused)).toEqual([true, true])

      // The request of a stranger: no credential, no redirect followed, a
      // one-byte range so a served object is not downloaded.
      expect(calls).toHaveLength(2)
      for (const call of calls) {
        expect(call.method).toBe('GET')
        expect(call.redirect).toBe('manual')
        expect(Object.keys(call.headers).map((name) => name.toLowerCase())).toEqual([
          'cache-control',
          'range',
        ])
      }
      expect(calls[0].headers.Range).toBe('bytes=0-0')
    })

    it('passes with the three refused statuses mixed', () => {
      const answer = runCheck({ [URL_A]: 401, [URL_B]: 404 }, [KEY_A, KEY_B])
      expect(answer.value!.report.ok).toBe(true)
      expect(answer.value!.report.results.map((result) => result.status)).toEqual([401, 404])
    })

    it('fails and lists the URL when a key is served', () => {
      const answer = runCheck({ [URL_A]: 200, [URL_B]: 403 }, [KEY_A, KEY_B])
      const { report } = answer.value!

      expect(report.ok).toBe(false)
      expect(report.exposed.map((result) => result.url)).toEqual([URL_A])
      expect(report.notRefused.map((result) => result.url)).toEqual([URL_A])
      // The refused key is still reported as refused.
      expect(report.results[1].refused).toBe(true)
    })

    it('fails on a partial answer (206): the object is served', () => {
      const answer = runCheck({ [URL_A]: 206 }, [KEY_A])
      expect(answer.value!.report.ok).toBe(false)
      expect(answer.value!.report.exposed.map((result) => result.url)).toEqual([URL_A])
    })

    it('fails on a network error: an answer that never arrived proves nothing', () => {
      const answer = runCheck({ [URL_A]: 'network-error' }, [KEY_A])
      const { report } = answer.value!

      expect(report.ok).toBe(false)
      expect(report.results[0].refused).toBe(false)
      expect(report.results[0].exposed).toBe(false)
      expect(report.results[0].status).toBeNull()
      expect(report.results[0].error).toContain('ECONNREFUSED')
      expect(report.notRefused).toHaveLength(1)
    })

    it('fails on a status that is not a refusal (500)', () => {
      const answer = runCheck({ [URL_A]: 500 }, [KEY_A])
      const { report } = answer.value!

      expect(report.ok).toBe(false)
      expect(report.exposed).toEqual([])
      expect(report.notRefused.map((result) => result.status)).toEqual([500])
    })

    it('fails on a redirect and reports where it leads', () => {
      const answer = runInModule<{ report: Report }>(
        [
          'const fakeFetch = async () => ({ status: 302, headers: { get: () => "https://cdn.example.com/public.png" } });',
          `const report = await mod.checkPrivateCdn({ baseUrl: ${JSON.stringify(CDN)}, keys: [${JSON.stringify(KEY_A)}], fetchImpl: fakeFetch });`,
          'return { report };',
        ].join('\n')
      )
      const { report } = answer.value!

      expect(report.ok).toBe(false)
      expect(report.results[0].status).toBe(302)
      expect(report.results[0].refused).toBe(false)
      expect(report.results[0].location).toBe('https://cdn.example.com/public.png')
    })

    it('sends a HEAD request when the method is head', () => {
      const answer = runCheck({ [URL_A]: 403 }, [KEY_A], { method: 'HEAD' })
      expect(answer.value!.report.ok).toBe(true)
      expect(answer.value!.calls[0].method).toBe('HEAD')
      expect(answer.value!.calls[0].headers.Range).toBeUndefined()
    })
  })

  describe('the keys', () => {
    it('reads a key and the stored path of a key', () => {
      const answer = runInModule<Record<string, string | null>>(
        [
          'return {',
          "  key: mod.normalizeKey('private/acme/ab/a.png'),",
          "  stored: mod.normalizeKey('/storage/private/acme/ab/a.png'),",
          "  spaced: mod.normalizeKey('  private/acme/ab/a.png  '),",
          "  publicPath: mod.normalizeKey('/uploads/acme/ab/a.png'),",
          "  publicKey: mod.normalizeKey('acme/ab/a.png'),",
          "  url: mod.normalizeKey('https://cdn.example.com/private/acme/ab/a.png'),",
          "  empty: mod.normalizeKey(''),",
          '  missing: mod.normalizeKey(undefined),',
          '};',
        ].join('\n')
      )
      expect(answer.value).toEqual({
        key: 'private/acme/ab/a.png',
        stored: 'private/acme/ab/a.png',
        spaced: 'private/acme/ab/a.png',
        publicPath: null,
        publicKey: null,
        url: null,
        empty: null,
        missing: null,
      })
    })

    it('builds the URLs on the CDN base', () => {
      const answer = runInModule<{ urls: string[]; error: string | null }>(
        [
          `const urls = mod.probeUrls(${JSON.stringify('https://cdn.example.com/')}, ['private/a.png', 'private/b.png']);`,
          'let error = null;',
          "try { mod.probeUrls('', ['private/a.png']) } catch (caught) { error = caught.message }",
          'return { urls, error };',
        ].join('\n')
      )
      expect(answer.value!.urls).toEqual([
        'https://cdn.example.com/private/a.png',
        'https://cdn.example.com/private/b.png',
      ])
      expect(answer.value!.error).toContain('R2_PUBLIC_URL')
    })

    it('refuses to run without a key', () => {
      const answer = runInModule<string>(
        `await mod.checkPrivateCdn({ baseUrl: ${JSON.stringify(CDN)}, keys: [], fetchImpl: async () => ({ status: 403 }) }); return 'ran';`
      )
      expect(answer.ok).toBe(false)
      expect(answer.error).toContain('No key to probe')
    })
  })

  describe('the command', () => {
    let server: http.Server
    let base: string

    beforeAll(async () => {
      // A stub CDN: it serves the keys whose path contains `served` and
      // refuses every other one.
      server = http.createServer((request, response) => {
        if ((request.url ?? '').includes('served')) {
          response.writeHead(200, { 'Content-Type': 'image/png' })
          response.end('bytes')
          return
        }
        response.writeHead(403)
        response.end()
      })
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address() as AddressInfo
      base = `http://127.0.0.1:${address.port}`
    })

    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    })

    it('exits 0 when every probed key is refused', async () => {
      const result = await runScript(['private/acme/ab/a.png', '/storage/private/acme/ab/b.png', '--base', base])
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('PASS')
      expect(result.stdout).toContain(`${base}/private/acme/ab/a.png`)
      expect(result.stdout).toContain(`${base}/private/acme/ab/b.png`)
      expect(result.stdout).not.toContain('synthetic')
    })

    it('exits 1 and lists the URLs when a private key is served', async () => {
      const result = await runScript(['private/acme/ab/served.png', 'private/acme/ab/a.png', '--base', base])
      expect(result.status).toBe(1)
      expect(result.stdout).toContain('FAIL')
      expect(result.stdout).toContain(`${base}/private/acme/ab/served.png`)
      expect(result.stdout).toContain('served 1 private key')
    })

    it('exits 1 when the CDN never answers', async () => {
      // A port nothing listens on: the connection is refused.
      const result = await runScript([
        'private/acme/ab/a.png',
        '--base',
        'http://127.0.0.1:9',
        '--timeout',
        '3000',
      ])
      expect(result.status).toBe(1)
      expect(result.stdout).toContain('FAIL')
      expect(result.stdout).toContain('network error')
    })

    it('probes a synthetic key and says so when no key is given', async () => {
      const result = await runScript(['--base', base])
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('PASS')
      expect(result.stdout).toContain('the key was synthetic')
      expect(result.stdout).toContain('private/__cdn-check__/')
    })

    it('reads the CDN base from R2_PUBLIC_URL, the base the storage layer uses', async () => {
      const result = await runScript(['private/acme/ab/a.png'], { R2_PUBLIC_URL: base })
      expect(result.status).toBe(0)
      expect(result.stdout).toContain(`${base}/private/acme/ab/a.png`)
    })

    it('exits 2 when no CDN base is configured', async () => {
      const result = await runScript(['private/acme/ab/a.png'])
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('R2_PUBLIC_URL')
    })

    it('exits 2 and probes nothing when a key is not under private/', async () => {
      const result = await runScript(['acme/ab/a.png', '--base', base])
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('Refusing to probe')
      expect(result.stdout).not.toContain('Probed')
    })

    it('exits 2 on an unknown argument', async () => {
      const result = await runScript(['--nope', '--base', base])
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('Unknown argument')
    })

    it('prints the usage and exits 0 with --help', async () => {
      const result = await runScript(['--help'])
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('Usage:')
    })
  })
})
