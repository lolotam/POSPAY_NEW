import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { relative } from 'node:path';

const doc = p => /^(?:(?:docs|agents|specs)\/.*|[^/]+)\.md$/.test(p);
const test = p => /^src\/.+\.test\.tsx?$/.test(p);
const locale = p => /^messages\/(ar|en)\/[\w-]+\.json$/.test(p);
const sensitivePath = /auth|permission|tenant|branch|access|security|session|token|billing|payment|refund|checkout|money|currency|price|tax|invoice|credit|accounting|stock|inventory|ledger|costing|payroll|transaction|migration|idempot|offline|client-ip|error-reporter|write-scopes|held-sales|cache|worker|\/(?:pos|sales|db|uom|rbac|websocket|providers|ui|shared|api|http|sys-control|validation|security|config|server|middleware|jobs|queue|session|audit|auth)\//i;
const sensitiveCode = /auth|permission|tenant|companyId|branchId|branchScope|requireBranch|@Require|session|acl\b|security|password|cookie|secret|payment|amount|money|currency|kwd|price|refund|stock|inventory|ledger|decimal|transaction|idempot|drizzle|\b(?:db|tx|sql)\b|use server|dangerouslySetInnerHTML|(?:import|require)\s*\(\s*[^'"\s]/i;

const attendance = p => /^src\/(?:components|app)\/(?:.*\/)?attendance\//.test(p);
const privateSink = /localStorage|sessionStorage|indexedDB|sendBeacon|geolocation|watchPosition|MediaRecorder|toDataURL|toBlob|console\.|captureException|reportError|analytics\.|postMessage|BroadcastChannel/i;

function classify(changes) {
  if (!changes.length) return 'full';
  let level = 'docs';
  for (const { path: p, before, after } of changes) {
    if (after == null || /[\x00-\x1f\\]/.test(p)) return 'full';
    if (doc(p)) continue;
    level = 'related';
    if (sensitivePath.test(p)) return 'full';
    if (test(p) || locale(p)) continue;
    if (attendance(p) && [before, after].some(code => privateSink.test(code) ||
        (p.endsWith('/AttendanceScanner.tsx') && /fetch\s*\(|XMLHttpRequest|WebSocket|FormData/.test(code)))) return 'full';
    if (!/^src\/(?:components|lib|app)\/.+\.tsx?$/.test(p) ||
        /\/(?:index|layout|providers?|route|middleware|instrumentation)\.tsx?$|\.d\.ts$/.test(p) ||
        before == null || sensitiveCode.test(before) || sensitiveCode.test(after)) return 'full';
  }
  return level;
}

// Empty metadata isn't proof of safety. Allow only bounded UI or pure helper surfaces.
// Namespace ownership includes business consumers; changing copy does not edit their code.
const ordinary = new Set('ATT LEAVE SALQA RESTQA STOREQA SALON BOOK CAT QR REST WEB DISPLAY KDS STATION LANG LAY HR AUTO DEAL CUS DEL SUP'.split(' '));
function bounded(p, source) {
  if (!source?.packages?.length || !Array.isArray(source.boundaries) ||
      source.boundaries.some(b => b !== 'Presentation')) return false;
  if (locale(p)) return source.boundaries.includes('Presentation');
  if (sensitivePath.test(p) || !source.packages.every(id => ordinary.has(id))) return false;
  return /^src\/(?:components|app)\//.test(p) ||
    (p.startsWith('src/lib/utils/') && source.shared === false);
}

// A suite's folder and package do not identify the files it reads from disk.
// Include mapped readers across layers and message contracts across packages.
function fileContracts(paths, all, registry, read) {
  const inputs = paths.filter(p => !test(p) && !doc(p));
  if (!inputs.length) return [];
  const packages = inputs.flatMap(p => registry.sourceFiles[p]?.packages ?? []);
  const mapped = new Set(packages.flatMap(id => registry.workPackages[id]?.testPaths ?? []));
  const messages = inputs.some(locale);
  return all.filter(t => {
    const source = read(t);
    if (!/readFile|readdir|walkSourceFiles|readSource/.test(source)) return false;
    return mapped.has(t) || (messages && /messages/i.test(source)) ||
      inputs.some(p => source.includes(p));
  });
}

function select(paths, all, related, registry) {
  const discovered = new Set(all);
  const selected = new Set();
  for (const p of paths.filter(p => !doc(p))) {
    if (test(p)) {
      if (!discovered.has(p) || p.endsWith('.pg.test.ts')) return null;
      selected.add(p);
      for (const t of related[p] || []) if (discovered.has(t)) selected.add(t);
      continue;
    }
    const consumers = (related[p] || []).filter(t => discovered.has(t));
    if (!consumers.some(t => !t.endsWith('.pg.test.ts'))) return null;
    const source = registry.sourceFiles[p];
    if (!bounded(p, source)) return null;
    consumers.forEach(t => selected.add(t));
    for (const id of source.packages) {
      const suites = registry.workPackages[id]?.testPaths;
      if (!suites) return null;
      for (const t of suites) {
        if (!discovered.has(t)) continue;
        // Limit additional mapping to the affected surface. Never filter Jest consumers.
        if (p.startsWith('src/components/') && /\/(?:api|lib)\//.test(t)) continue;
        if (locale(p) && !/locale|i18n|messages|translations|copy|keys/.test(t)) continue;
        selected.add(t);
      }
    }
  }
  if (!selected.size) return null;
  // File-reading contracts are invisible to Jest's import graph.
  const ui = paths.some(p => /^src\/(?:components|app)\/.*\.tsx$/.test(p) && !test(p));
  const attendanceChange = paths.some(attendance);
  const landing = paths.some(p => /^src\/(?:components\/landing|app\/\(landing\))\//.test(p));
  for (const t of all) {
    if (attendanceChange && t === 'src/lib/attendance/__tests__/privacy.test.ts') selected.add(t);
    if (ui && t === 'src/i18n/__tests__/hardcoded-strings.test.ts') selected.add(t);
    if (landing && t === 'src/components/landing/__tests__/no-upstream-branding.test.ts') selected.add(t);
    if (/^src\/__tests__\/.*(?:ratchet|inventory|rls-coverage|plan-price|jurisdiction-copy|billing-copy|bundle|migrations-integrity)\.test\.tsx?$|\/broadcast-call-sites\.test\.ts$/.test(t)) selected.add(t);
    if (paths.some(locale) && /^src\/i18n\/__tests__\/(?:messages|plural-messages|registry)\.test\.ts$/.test(t)) selected.add(t);
  }
  return [...selected].sort();
}

function gate(level, results, expanded = false) {
  return ['docs', 'related', 'full'].includes(level) && results.changes === 'success' &&
    ['typecheck', 'lint', 'related', 'full'].every(job =>
      results[job] === (level !== 'docs' && (job === level || ['typecheck', 'lint'].includes(job) || (expanded && job === 'full')) ? 'success' : 'skipped'));
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
function diff(base, head) {
  if (![base, head].every(x => /^[a-f0-9]{40}$/.test(x))) throw Error('Missing comparison SHA');
  const paths = git('diff', '--no-renames', '--name-only', '-z', base, head).split('\0').filter(Boolean);
  if (paths.length > 20 && !paths.every(doc)) return { level: 'full', paths };
  const changes = paths.map(p => {
    if (!fs.existsSync(p) || !fs.lstatSync(p).isFile()) return { path: p, after: null };
    if (doc(p) || test(p) || locale(p)) return { path: p, after: '' };
    if (!/^src\/.+\.tsx?$/.test(p)) return { path: p, after: null };
    const before = git('ls-tree', '-z', base, '--', ':(literal)' + p) ? git('show', base + ':' + p) : null;
    return { path: p, before, after: fs.readFileSync(p, 'utf8') };
  });
  return { level: classify(changes), paths };
}

function output(name, value) {
  console.log(name + '=' + value);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');
}

if (import.meta.main) {
  const { BASE, GITHUB_SHA, GITHUB_EVENT_NAME, NEEDS } = process.env;
  if (process.argv[2] === 'gate') {
    const jobs = JSON.parse(NEEDS);
    const results = Object.fromEntries(Object.entries(jobs).map(([id, j]) => [id, j.result]));
    const level = jobs.changes.outputs.level;
    const scope = jobs.related.outputs?.scope;
    if (level === 'related' && !['related', 'full'].includes(scope)) throw Error('Missing related result');
    console.log({ level, scope, results });
    if (!gate(level, results, level === 'related' && scope === 'full')) throw Error('Required CI did not pass');
  } else {
    const plan = GITHUB_EVENT_NAME === 'pull_request' ? diff(BASE, GITHUB_SHA) : { level: 'full', paths: [] };
    output('level', plan.level);
    output('audit', plan.level === 'full' || plan.paths.some(p => doc(p) || /^(docs|\.claude|\.agents|\.specify)\//.test(p)));
  }
}

// These are existing opt-in environments, not passes in the standard Jest profile.
function unexpectedSkip(result) {
  const p = relative(process.cwd(), result.name).replaceAll('\\', '/');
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

export { classify, select, gate, git, diff, output, doc, test, locale, fileContracts, unexpectedSkip };
