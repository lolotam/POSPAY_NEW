/**
 * The measurement of the performance of the detail of a salon commission
 * statement (station 4.6, task T051, quickstart.md section 14).
 *
 * The script opens the detail of one statement of the fixture and measures
 * the time from the start of the navigation to the visible summary and the
 * first page of the evidence. It warms the build up, then measures, and it
 * writes the raw durations with the nearest-rank p95 to the file of the
 * environment.
 *
 * The connection of the fixture and the account of the manager come from the
 * environment: no URL and no password is written to a file.
 *
 * Usage:
 *   $env:TEST_BASE_URL = 'http://localhost:3000'
 *   $env:E2E_TENANT_SLUG = 'salon-46-e2e'
 *   $env:E2E_USER_EMAIL = '...'
 *   $env:E2E_USER_PASSWORD = '...'
 *   $env:E2E_PERF_OUT = 'docs/pospay/qa/....json'
 *   node e2e/scripts/measure-statement-detail.mjs
 */

import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const baseUrl = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const slug = process.env.E2E_TENANT_SLUG ?? 'salon-46-e2e'
const email = process.env.E2E_USER_EMAIL;
const password = process.env.E2E_USER_PASSWORD;
const month = process.env.E2E_SALON_MONTH ?? '2026-11';
const warmups = Number(process.env.E2E_PERF_WARMUP ?? '5');
const runs = Number(process.env.E2E_PERF_RUNS ?? '50');
const outFile = process.env.E2E_PERF_OUT;

if (!email || !password) {
  console.error('Error: E2E_USER_EMAIL and E2E_USER_PASSWORD must be set.');
  process.exit(1);
}

/** The nearest-rank p95 of a list of durations. */
function percentile95(durations) {
  const sorted = [...durations].sort((left, right) => left - right);
  const rank = Math.ceil(0.95 * sorted.length);
  return sorted[rank - 1];
}


/**
 * The sign in of the measurement.
 *
 * The build of production scopes the cookies of the session to the domain of
 * the product, so the browser of `localhost` never keeps them and the form of
 * the login can never finish. The script signs in through the API, where the
 * cookie of the token is sent by hand, and hands the session to the browser.
 */
async function signIn(context, baseUrl, slug, email, password) {
  const csrfResponse = await fetch(baseUrl + '/api/auth/csrf');
  if (!csrfResponse.ok) throw new Error('The token of the session could not be read.');
  const { csrfToken } = await csrfResponse.json();
  const csrfCookie = csrfResponse.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('company-auth.csrf-token='));
  if (!csrfCookie) throw new Error('The cookie of the token was not sent.');

  const loginResponse = await fetch(baseUrl + '/api/auth/callback/credentials', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: csrfCookie.split(';')[0],
    },
    body: new URLSearchParams({
      email,
      password,
      tenantSlug: slug,
      csrfToken,
      callbackUrl: baseUrl + '/c/' + slug + '/dashboard',
    }),
    redirect: 'manual',
  });
  const session = loginResponse.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith('company-session='));
  if (!session) {
    throw new Error('The session was not opened: ' + loginResponse.status);
  }
  const value = session.split(';')[0].slice('company-session='.length);
  await context.addCookies([
    { name: 'company-session', value, url: baseUrl, httpOnly: true, sameSite: 'Lax' },
  ]);
}

const browser = await chromium.launch();
// The service worker of the product takes control of the page and reloads it,
// so the navigation never settles. The measurement of a screen does not need
// it, and Playwright itself recommends blocking it for a deterministic run.
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();

try {
  await signIn(context, baseUrl, slug, email, password);

  // The script runs outside the test runner, so the request carries the
  // full address of the fixture.
  const listed = await page.request.get(
    baseUrl + '/api/salon-statements?month=' + month + '&currency=KWD&pageSize=100',
  );
  if (!listed.ok()) throw new Error('The statements of the fixture could not be read.');
  const items = (await listed.json()).items ?? [];
  if (items.length === 0) throw new Error('The fixture holds no statement to measure.');
  // The statement with the most events is the one of the measurement.
  const statement = items.reduce((largest, item) =>
    (item.eventCount ?? 0) > (largest.eventCount ?? 0) ? item : largest,
  );

  const detailUrl = baseUrl + '/c/' + slug + '/settings/salon-statements/' + statement.id;

  const durations = [];
  for (let index = 0; index < warmups + runs; index += 1) {
    await page.goto(detailUrl, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => {
        const headings = Array.from(document.querySelectorAll('main h2'));
        const rows = document.querySelectorAll('main table tbody tr');
        return headings.length > 0 && rows.length > 0;
      },
      undefined,
      { timeout: 180_000 },
    );
    const elapsed = await page.evaluate(() => performance.now());
    if (index >= warmups) durations.push(Math.round(elapsed));
  }

  const p95 = percentile95(durations);
  const report = {
    measuredAt: new Date().toISOString(),
    statement: { id: statement.id, number: statement.number, month: statement.month },
    events: statement.eventCount,
    browser: browser.version(),
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    warmups,
    runs,
    durations,
    p95,
    budget: 3000,
    withinBudget: p95 <= 3000,
  };

  if (outFile) {
    await mkdir(dirname(outFile), { recursive: true });
    await writeFile(outFile, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  console.log('The detail of the statement was measured');
  console.log('  statement: ' + statement.number + ' (' + statement.eventCount + ' events)');
  console.log('  browser: ' + report.browser);
  console.log('  p95: ' + p95 + ' ms (budget 3000 ms)');
  console.log('  within the budget: ' + report.withinBudget);
} finally {
  await context.close();
  await browser.close();
}
