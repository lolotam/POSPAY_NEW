/**
 * The browser test of the salon commission statement (station 4.6, task T050).
 *
 * The test runs against the isolated local fixture of the station: the local
 * server, the isolated database and the accounts of the fixture. It refuses to
 * run against anything else.
 *
 * It covers the whole lifecycle of a statement (prepare, open, approve, export,
 * settle), the two languages of the product, the four widths of the design
 * system, the scrolling of the tables inside their own box, the keyboard access
 * and the actionable error states.
 */

import { test, expect, type Page } from '@playwright/test'
import {
  TEST_TENANT,
  TEST_USER,
  TEST_USER_2,
  loginAsTestUser,
  tenantUrl,
} from '../fixtures/auth'

type Locale = 'ar' | 'en'

const BASE_URL = process.env.TEST_BASE_URL ?? 'http://localhost:3000'
const MONTH = process.env.E2E_SALON_MONTH ?? '2026-11'
const STYLIST_NAME = 'Stylist One'
const STYLIST_EMAIL = process.env.E2E_STYLIST_EMAIL ?? 'stylist@salon46-e2e.test'
const WIDTHS = [390, 820, 1024, 1440] as const
/** The width of the phone: below it the owner rule keeps every table scrolling. */
const PHONE_WIDTH = 768

const COPY = {
  en: {
    title: 'Salon commission statements',
    prepare: 'Prepare the statement',
    open: 'Open',
    draft: 'Draft',
    noActivity: 'No new activity for this month',
    detailTitle: 'The salon commission statement',
    totalsTitle: 'The totals of the statement',
    evidenceTitle: 'The evidence of the statement',
    approve: 'Approve the statement',
    confirmApproval: 'Confirm the approval',
    approvedMessage: 'The statement was approved.',
    exportAction: 'Export the statement file',
    save: 'Save the file',
    settlementTitle: 'The settlement of the statement',
    pay: 'Record the bank transfer',
    confirmSettlement: 'Confirm the settlement',
    paid: 'The statement was settled.',
    referenceRequired: 'The reference of the bank transfer is required.',
    reference: 'Bank transfer reference',
    denied: 'No access to the salon commission statements',
  },
  ar: {
    title: 'كشوف عمولات الصالون',
    prepare: 'تجهيز الكشف',
    open: 'فتح',
    draft: 'مسودة',
    noActivity: 'لا نشاط جديد في هذا الشهر',
    detailTitle: 'كشف عمولات الصالون',
    totalsTitle: 'إجماليات الكشف',
    evidenceTitle: 'أدلة الكشف',
    approve: 'اعتماد الكشف',
    confirmApproval: 'تأكيد الاعتماد',
    approvedMessage: 'تم اعتماد الكشف.',
    exportAction: 'تصدير ملف الكشف',
    save: 'حفظ الملف',
    settlementTitle: 'تسوية الكشف',
    pay: 'تسجيل التحويل البنكي',
    confirmSettlement: 'تأكيد التسوية',
    paid: 'تمت تسوية الكشف.',
    referenceRequired: 'مرجع التحويل البنكي مطلوب.',
    reference: 'مرجع التحويل البنكي',
    denied: 'لا صلاحية لكشوف عمولات الصالون',
  },
} as const

// The test only runs against the isolated fixture of the station.
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(BASE_URL)) {
  throw new Error(
    'The browser test of the station only runs against the local fixture server.',
  );
}
if (!TEST_TENANT.slug.includes('e2e')) {
  throw new Error(
    'The browser test of the station only runs against the isolated fixture company.',
  );
}

/** The statement the lifecycle test prepared, for the tests that read it. */
let preparedStatementId = '';

/**
 * A path that is never answered from the cache of the browser: the
 * language of the screen is part of the answer of the server, so the same path
 * with another language must never be answered from a cache.
 */
let navigationCounter = 0;

function freshPath(path: string): string {
  navigationCounter += 1;
  return path + (path.indexOf('?') >= 0 ? '&' : '?') + 'n=' + navigationCounter;
}

/** The language of the product is chosen by a cookie of the browser. */
async function setLocale(page: Page, locale: Locale): Promise<void> {
  await page.context().addCookies([{ name: 'pp_locale', value: locale, url: BASE_URL }]);
}

/** The list of the statements, in the language of the test. */
async function openStatements(page: Page, locale: Locale): Promise<void> {
  await setLocale(page, locale);
  await page.goto(freshPath(tenantUrl('/settings/salon-statements')));
  await expect(
    page.getByRole('heading', { level: 1, name: COPY[locale].title, exact: true }),
  ).toBeVisible();
}

/** The filters of the preparation, filled for the performer of the fixture. */
async function fillPreparationFilters(page: Page): Promise<void> {
  const selects = page.locator('main select');
  const staff = selects.nth(0);
  const option = staff.locator('option', { hasText: STYLIST_NAME }).first();
  await expect(option).toHaveCount(1);
  await staff.selectOption((await option.getAttribute('value')) ?? '');
  await page.locator('main input[type="month"]').fill(MONTH);
  await selects.nth(1).selectOption('KWD');
}

/** The horizontal overflow of the page itself: it never scrolls sideways. */
async function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** The box that holds a table, and what it does with the width it does not fit. */
interface TableBox {
  overflowX: string;
  scrollWidth: number;
  clientWidth: number;
}

async function tableBox(page: Page, position: number): Promise<TableBox | null> {
  return page.evaluate((index) => {
    const tables = Array.from(document.querySelectorAll('main table'));
    const table = tables[index];
    const container = table?.parentElement;
    if (!container) return null;
    return {
      overflowX: window.getComputedStyle(container).overflowX,
      scrollWidth: container.scrollWidth,
      clientWidth: container.clientWidth,
    };
  }, position);
}

/**
 * The reach of the columns of a table that does not fit its box.
 *
 * The owner rule (2026-12-03) keeps every column of a table on a phone and
 * lets the table scroll inside its own box. The box is read from both of its
 * ends: the first column is the one the reader meets without scrolling, and
 * the last column must come into the sight once the box reached its far end.
 *
 * The direction of the screen decides the sign of the scroll: in Arabic the
 * content of a box goes to the left, so the far end of the scroll is
 * negative. The check reads the direction instead of assuming Latin.
 */
interface ColumnReach {
  /** The number of the columns of the table. */
  count: number;
  /** The table fits its box: nothing has to be scrolled. */
  fits: boolean;
  /** The box moved to its far end. */
  moved: boolean;
  /** The first column is in the sight without scrolling. */
  firstInside: boolean;
  /** The last column is in the sight at the far end of the box. */
  lastInside: boolean;
}

async function columnReach(page: Page, position: number): Promise<ColumnReach | null> {
  return page.evaluate((index) => {
    const tables = Array.from(document.querySelectorAll('main table'));
    const table = tables[index];
    const container = table?.parentElement;
    if (!table || !container) return null;

    const headers = Array.from(table.querySelectorAll('thead th'));
    const box = container.getBoundingClientRect();
    const inside = (element: Element | undefined) => {
      if (!element) return false;
      const rect = element.getBoundingClientRect();
      return rect.right <= box.right + 1 && rect.left >= box.left - 1;
    };

    // The first column is the one the reader meets without scrolling.
    const firstInside = inside(headers[0]);
    const fits = container.scrollWidth <= container.clientWidth;

    // The far end of the box: to the right in Latin, to the left in Arabic.
    const rtl = window.getComputedStyle(container).direction === 'rtl';
    container.scrollLeft = rtl ? -container.scrollWidth : container.scrollWidth;
    const moved = Math.abs(container.scrollLeft) > 0;

    return {
      count: headers.length,
      fits,
      moved,
      firstInside,
      lastInside: inside(headers[headers.length - 1]),
    };
  }, position);
}

/**
 * The targets of the touch of a screen: below 1024 px they are never smaller
 * than 44 px, so a finger finds them.
 */
async function smallTouchTargets(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('main:has(h1)') ?? document.querySelector('main');
    if (!root) return ['the screen has no main element'];
    const failures: string[] = [];
    const nodes = Array.from(
      root.querySelectorAll('button, a[href], input, select, textarea'),
    );
    for (const node of nodes) {
      const element = node as HTMLElement;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = window.getComputedStyle(element);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (rect.height < 44 || rect.width < 44) {
        const name = (element.getAttribute('aria-label') ?? element.textContent ?? '')
          .trim()
          .slice(0, 40);
        failures.push(
          element.tagName.toLowerCase() +
            ' "' +
            name +
            '" ' +
            Math.round(rect.width) +
            'x' +
            Math.round(rect.height),
        );
      }
    }
    return failures;
  });
}

/** The digits of a screen: Arabic keeps the Latin digits of the product. */
async function arabicIndicDigits(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector('main:has(h1)') ?? document.body;
    const found = root.textContent ?? '';
    const matches = found.match(/[\u0660-\u0669\u06f0-\u06f9]/g);
    return matches ? Array.from(new Set(matches)) : [];
  });
}

test.describe('The salon commission statement (station 4.6)', () => {
  test('the whole lifecycle of a statement, in English', async ({ page }) => {
    test.setTimeout(120_000);
    await loginAsTestUser(page, TEST_USER);
    await openStatements(page, 'en');

    // The preparation of the statement of the performer of the fixture.
    await fillPreparationFilters(page);
    await page.getByRole('button', { name: COPY.en.prepare, exact: true }).click();

    const table = page.locator('main table');
    const noActivity = page.getByRole('heading', { level: 2, name: COPY.en.noActivity, exact: true });
    await expect(table.or(noActivity).first()).toBeVisible();
    if ((await noActivity.count()) > 0) {
      throw new Error(
        'The fixture of the station holds no unclaimed event: run' +
          ' e2e/scripts/seed-salon-station.ts again before this test.',
      );
    }
    const row = table.locator('tbody tr').filter({ hasText: COPY.en.draft }).first();
    await expect(row).toBeVisible();
    const number = (await row.locator('td').first().innerText()).trim();
    expect(number).not.toBe('');

    // The statement opens with its totals and with its evidence.
    await row.getByRole('link', { name: COPY.en.open, exact: true }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: COPY.en.detailTitle, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: COPY.en.totalsTitle, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: COPY.en.evidenceTitle, exact: true }),
    ).toBeVisible();

    const evidence = page.locator('main table');
    await expect(evidence.locator('thead th')).toHaveCount(6);
    await expect(evidence.locator('tbody tr').first()).toBeVisible();

    preparedStatementId = new URL(page.url()).pathname.split('/').pop() ?? '';
    expect(preparedStatementId).not.toBe('');

    // The approval of the statement.
    await page.getByRole('button', { name: COPY.en.approve, exact: true }).click();
    await page.getByRole('button', { name: COPY.en.confirmApproval, exact: true }).click();
    await expect(page.getByText(COPY.en.approvedMessage, { exact: true }).first()).toBeVisible();

    // The export of the statement.
    await page.getByRole('button', { name: COPY.en.exportAction, exact: true }).click();
    const save = page.getByRole('link', { name: COPY.en.save, exact: true });
    await expect(save).toBeVisible();
    await expect(save).toHaveAttribute('download', /\.csv$/);

    // The file of the statement itself.
    const response = await page.request.get('/api/salon-statements/' + preparedStatementId + '/export');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/csv');
    const file = await response.text();
    expect(file).toContain(number);
    expect(file).toContain(MONTH);
    expect(file).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
  });

  test('the screens answer at the four widths, in both languages', async ({ page }) => {
    test.setTimeout(300_000);
    await loginAsTestUser(page, TEST_USER);

    const failures: string[] = [];

    for (const locale of ['en', 'ar'] as const) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        const where = locale + ' at ' + width + ' px';

        await openStatements(page, locale);

        // The page never scrolls sideways.
        const overflow = await pageOverflow(page);
        if (overflow > 1) failures.push(where + ': the page overflows by ' + overflow + ' px');

        // The direction of the screen follows the language of the reader.
        const direction = await page.evaluate(() => document.documentElement.dir);
        const expected = locale === 'ar' ? 'rtl' : 'ltr';
        if (direction !== expected) {
          failures.push(where + ': the direction is ' + direction + ', expected ' + expected);
        }

        // The table of the list scrolls inside its own box.
        const list = await tableBox(page, 0);
        if (list === null) {
          failures.push(where + ': the list of the statements has no table');
        } else {
          if (list.overflowX !== 'auto') {
            failures.push(where + ': the table of the list does not scroll inside its box');
          }
          // On a phone the owner rule asks the table to keep its columns and
          // to scroll inside its own box, so it never fits the width of the
          // screen. A tablet is wider: the table may fit there.
          if (width < PHONE_WIDTH && list.scrollWidth <= list.clientWidth) {
            failures.push(where + ': the table of the list does not need to scroll');
          }
        }

        // Every column of the list stays reachable inside its own box.
        const listReach = await columnReach(page, 0);
        if (listReach === null) {
          failures.push(where + ' (list): the list has no table to scroll');
        } else {
          if (!listReach.firstInside) {
            failures.push(where + ' (list): the first column of the list stays out of sight');
          }
          if (!listReach.fits) {
            if (!listReach.moved) {
              failures.push(where + ' (list): the list did not scroll to its end');
            }
            if (!listReach.lastInside) {
              failures.push(where + ' (list): the last column of the list stays out of sight');
            }
          }
        }

        // The touch targets of the list are never smaller than 44 px.
        if (width < 1024) {
          for (const target of await smallTouchTargets(page)) {
            failures.push(where + ' (list): ' + target);
          }
        }

        // The digits of the screen stay the Latin ones of the product.
        for (const digit of await arabicIndicDigits(page)) {
          failures.push(where + ': the screen holds the Arabic-Indic digit ' + digit);
        }

        // The detail of the statement answers the same way.
        const open = page.locator('main table tbody tr').first().getByRole('link', {
          name: COPY[locale].open,
          exact: true,
        });
        const detailPath = await open.getAttribute('href');
        expect(detailPath).not.toBeNull();
        await page.goto(freshPath(detailPath ?? ''));
        await expect(
          page.getByRole('heading', { level: 1, name: COPY[locale].detailTitle, exact: true }),
        ).toBeVisible();

        const detailOverflow = await pageOverflow(page);
        if (detailOverflow > 1) {
          failures.push(where + ' (detail): the page overflows by ' + detailOverflow + ' px');
        }

        // The evidence of the statement is read before its box is measured.
        await expect(page.locator('main table tbody tr').first()).toBeVisible();

        const evidence = await tableBox(page, 0);
        if (evidence === null) {
          failures.push(where + ' (detail): the evidence has no table');
        } else {
          if (evidence.overflowX !== 'auto') {
            failures.push(where + ' (detail): the evidence does not scroll inside its box');
          }
          if (width < PHONE_WIDTH && evidence.scrollWidth <= evidence.clientWidth) {
            failures.push(where + ' (detail): the evidence does not need to scroll');
          }
        }

        // Every column of the evidence stays reachable inside the box.
        const reach = await columnReach(page, 0);
        if (reach === null) {
          failures.push(where + ' (detail): the evidence has no table to scroll');
        } else {
          if (reach.count !== 6) {
            failures.push(where + ' (detail): the evidence holds ' + reach.count + ' columns, expected 6');
          }
          if (!reach.firstInside) {
            failures.push(where + ' (detail): the first column of the evidence stays out of sight');
          }
          if (!reach.fits) {
            if (!reach.moved) {
              failures.push(where + ' (detail): the evidence did not scroll to its end');
            }
            if (!reach.lastInside) {
              failures.push(where + ' (detail): the last column of the evidence stays out of sight');
            }
          }
        }

        // The dates of the evidence are the Gregorian ones of the product.
        const dates = await page.locator('main table tbody tr td:nth-child(2)').allInnerTexts();
        if (dates.length === 0) {
          failures.push(where + ' (detail): the evidence holds no event');
        }
        for (const date of dates) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
            failures.push(where + ' (detail): the business date "' + date.trim() + '" is not a Gregorian date');
          }
        }

        if (width < 1024) {
          for (const target of await smallTouchTargets(page)) {
            failures.push(where + ' (detail): ' + target);
          }
        }
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('the keyboard reaches the actions, and the payer is told what is missing', async ({
    browser,
    page,
  }) => {
    test.setTimeout(120_000);
    await loginAsTestUser(page, TEST_USER);
    await openStatements(page, 'ar');

    // The statement is opened with the keyboard alone.
    const open = page.locator('main table tbody tr').first().getByRole('link', {
      name: COPY.ar.open,
      exact: true,
    });
    await open.focus();
    await expect(open).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { level: 1, name: COPY.ar.detailTitle, exact: true }),
    ).toBeVisible();

    // The export is prepared with the keyboard alone.
    const exportButton = page.getByRole('button', { name: COPY.ar.exportAction, exact: true });
    await exportButton.focus();
    await expect(exportButton).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('link', { name: COPY.ar.save, exact: true })).toBeVisible();

    // The settlement of the statement, by the person who pays.
    const context = await browser.newContext();
    const payer = await context.newPage();
    await loginAsTestUser(payer, TEST_USER_2);
    await payer.goto(tenantUrl('/accounting/commission-settlements'));
    await expect(
      payer.getByRole('heading', { level: 1, name: COPY.ar.settlementTitle, exact: true }),
    ).toBeVisible();

    const payable = payer.locator('main table tbody tr').first();
    await expect(payable).toBeVisible();
    await payable.getByRole('button', { name: COPY.ar.open, exact: true }).click();

    await payer.getByRole('button', { name: COPY.ar.pay, exact: true }).click();
    // An empty reference is refused with a sentence that names what is missing.
    await payer.getByRole('button', { name: COPY.ar.confirmSettlement, exact: true }).click();
    await expect(
      payer.getByText(COPY.ar.referenceRequired, { exact: true }).first(),
    ).toBeVisible();

    // The reference is then recorded, and the statement is settled.
    await payer.getByLabel(COPY.ar.reference).fill('E2E-TRANSFER-0001');
    await payer.getByRole('button', { name: COPY.ar.confirmSettlement, exact: true }).click();
    await expect(payer.getByText(COPY.ar.paid, { exact: true }).first()).toBeVisible();

    await context.close();
  });

  test('a person without the permission of the station is refused', async ({ browser }) => {
    test.setTimeout(120_000);

    // The manager of the fixture names the statement of the refusal.
    const managerContext = await browser.newContext();
    const managerPage = await managerContext.newPage();
    await loginAsTestUser(managerPage, TEST_USER);
    const listed = await managerPage.request.get('/api/salon-statements');
    expect(listed.status()).toBe(200);
    const items = ((await listed.json()) as { items?: Array<{ id: string }> }).items ?? [];
    expect(items.length).toBeGreaterThan(0);
    const statementId = items[0]?.id ?? '';
    await managerContext.close();

    // The performer of the fixture holds no permission of the station.
    const context = await browser.newContext();
    const page = await context.newPage();
    await loginAsTestUser(page, {
      email: STYLIST_EMAIL,
      password: process.env.E2E_USER_PASSWORD ?? '',
    });
    await openStatements(page, 'en');
    await expect(
      page.getByRole('heading', { level: 2, name: COPY.en.denied, exact: true }),
    ).toBeVisible();

    // The detail of a statement is refused as well.
    await page.goto(tenantUrl('/settings/salon-statements/' + statementId));
    await expect(
      page.getByRole('alert').filter({ hasText: COPY.en.denied }),
    ).toBeVisible();
    await context.close();
  });
});
