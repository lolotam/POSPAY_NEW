import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { relative, join } from 'node:path';
import { git, diff, select, output, doc, test } from './impact.mjs';
const jest = fileURLToPath(import.meta.resolve('jest/bin/jest'));
const registry = 'docs/management/PROJECT-STATUS.json';
const normalize = p => relative(process.cwd(), p).replaceAll('\\', '/');
const cache = process.env.RUNNER_TEMP ? ['--cacheDirectory', join(process.env.RUNNER_TEMP, 'jest-cache')] : [];
const list = (...args) => JSON.parse(execFileSync(process.execPath,
  [jest, ...cache, '--listTests', '--runInBand', '--json', ...args], { maxBuffer: 16 << 20 })).map(normalize);

function plan(paths, index) {
  const all = list();
  const related = {};
  for (const p of paths.filter(p => !doc(p))) {
    related[p] = list('--findRelatedTests', p);
    if (test(p) && !related[p].includes(p)) return null;
  }
  const suites = select(paths, all, related, index);
  // Fall back before exceeding the Windows command-line limit.
  if (suites && suites.join(' ').length > 28000) return null;
  return suites;
}

// These are existing opt-in environments, not passes in the standard Jest profile.
function unexpectedSkip(result) {
  const p = normalize(result.name);
  if (p.endsWith('.pg.test.ts')) return false;
  return result.assertionResults.some(({ status, title, ancestorTitles }) => {
    if (status !== 'pending' && status !== 'skipped') return false;
    if (p === 'src/components/print/__tests__/receipt-widths.test.tsx')
      return !ancestorTitles.includes('thermal printable bounds in Chromium (T037/T080)') ||
        !/^fits every signed and fractional amount on thermal_(58|80)mm in (ar|en)$/.test(title);
    if (p === 'src/app/api/__tests__/restaurant-bill-split.pglite.test.ts')
      return title !== '100 measured requests per operation and maximum mode';
    if (p === 'src/app/api/__tests__/restaurant-delivery-quote-performance.pglite.test.ts')
      return !/^measures \d+ warm-ups and \d+ sequential quotes when \w+=1$/.test(title);
    return true;
  });
}

function run(suites, args, index, paths) {
  if (!suites.length) throw Error('Empty Jest discovery');
  const file = join(mkdtempSync(join(tmpdir(), 'pospay-')), 'jest.json');
  console.log('Expected suites:', suites.length);
  const child = spawnSync(process.execPath,
    [jest, ...cache, '--ci', '--maxWorkers=3', '--json', '--outputFile', file, ...args], { stdio: 'inherit' });
  if (child.error) throw child.error;
  const results = JSON.parse(readFileSync(file, 'utf8'));
  const actual = new Set(results.testResults.map(t => normalize(t.name)));
  const missing = suites.filter(p => !actual.has(p));
  const failed = results.testResults.filter(t => t.status === 'failed').map(t => normalize(t.name));
  const skipped = results.testResults.filter(t => t.status === 'skipped').map(t => normalize(t.name));
  // Real PG has its own environment gate. It never counts as PGlite coverage.
  const unexpected = [...new Set([
    ...skipped.filter(t => !t.endsWith('.pg.test.ts') || paths.includes(t)),
    ...results.testResults.filter(unexpectedSkip).map(t => normalize(t.name)),
  ])];
  const faults = [...missing, ...failed, ...unexpected];
  const report = {
    sha: process.env.GITHUB_SHA, expected: suites.length, discovered: actual.size,
    passed: results.numPassedTests, pending: results.numPendingTests, todo: results.numTodoTests,
    skippedSuites: skipped.length, missing, failed, unexpected,
    triage: faults.map(suite => {
      const packages = index.testFiles[suite]?.packages || [];
      const modules = [...new Set(packages.map(id => index.workPackages[id]?.module).filter(Boolean))];
      const agents = [...new Set(packages.map(id =>
        ['PROV', 'PERF', 'AI'].includes(id) ? 'PM' :
        ['UOFF', 'LEDGER', 'FIFO', 'PROD', 'VAR', 'PLAT', 'QR'].includes(id) ? 'Agent 1' : 'Agent 2'))];
      return { suite, modules, packages, owners: agents.length ? agents : ['PM'] };
    }),
  };
  if (process.env.RUNNER_TEMP) writeFileSync(join(process.env.RUNNER_TEMP, 'suites.json'), JSON.stringify(report));
  console.log(JSON.stringify(report));
  if (child.status !== 0 || !results.success || !results.numPassedTests ||
      faults.length || actual.size !== suites.length || results.numTotalTestSuites !== suites.length)
    throw Error('Jest failure or incomplete selection');
}

if (import.meta.main) {
  const { BASE, GITHUB_SHA, SHARD } = process.env;
  if (SHARD) {
    const args = ['--shard=' + SHARD];
    run(list(...args), args, JSON.parse(readFileSync(registry, 'utf8')), []);
  } else {
    const { level, paths } = diff(BASE, GITHUB_SHA);
    if (level !== 'related') throw Error('Unexpected scope');
    const index = JSON.parse(git('show', BASE + ':' + registry));
    const suites = plan(paths, index);
    if (suites) run(suites, ['--runTestsByPath', ...suites], index, paths);
    output('scope', suites ? 'related' : 'full');
  }
}

export { plan, run, unexpectedSkip };
