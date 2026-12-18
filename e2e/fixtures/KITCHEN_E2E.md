# Kitchen E2E fixtures

Environment for the restaurant kitchen suites in `e2e/tests/ui-workflows`:

- `09-order-to-kitchen.spec.ts` — send an order to the kitchen and follow it there.
- `10-order-to-kitchen-handover.spec.ts` — hand an order over and race two cashiers for one table.
- `12-browser-printing.spec.ts` — the print paths that share the same kitchen fixtures.

Every suite refuses to run against anything but a throwaway local instance: it asserts that
`KITCHEN_DISPOSABLE_ORIGIN` has the same origin as the Playwright `baseURL` and that the host is
`localhost`, `127.0.0.1` or `[::1]`. Never point these variables at a shared or production database.

## Variables

All variables are read from the environment at test start; a missing one fails the suite before
it runs. The wording of the failure is the one of the suite that reads the variable:
`09-order-to-kitchen` throws `Missing disposable kitchen fixture setting <KEY>`,
`10-order-to-kitchen-handover` throws `Missing disposable fixture <KEY>` and
`12-browser-printing` throws `Missing disposable kitchen fixture <KEY>`.

| Variable | Meaning | Example placeholder |
|---|---|---|
| `KITCHEN_DISPOSABLE_ORIGIN` | Base URL of the throwaway app the suites drive. Must match the Playwright `baseURL` and stay on loopback. | `http://localhost:3000` |
| `KITCHEN_TEST_SLUG` | Tenant slug of the restaurant company under test (the `<slug>` part of the subdomain). | `kitchen-demo` |
| `KITCHEN_CASHIER_EMAIL` | Login of the first cashier; signs in to the POS in every suite and opens `/restaurant/kitchen` in the printing suite. | `kitchen.cashier@example.test` |
| `KITCHEN_CASHIER_PASSWORD` | Password of the first cashier. | `ChangeMe-123` |
| `KITCHEN_SECOND_CASHIER_EMAIL` | Login of the second cashier; used by the handover suite to race the first one for the same table. | `kitchen.cashier2@example.test` |
| `KITCHEN_SECOND_CASHIER_PASSWORD` | Password of the second cashier. | `ChangeMe-123` |
| `KITCHEN_COOK_EMAIL` | Login of the cook/chef; the kitchen suite signs it in and follows the order in `/restaurant/kitchen`. | `kitchen.cook@example.test` |
| `KITCHEN_COOK_PASSWORD` | Password of the cook/chef. | `ChangeMe-123` |
| `KITCHEN_SALES_EMAIL` | Login of the sales user. This user must **not** have kitchen access; the suites assert `403` on `/api/kitchen-orders`. | `kitchen.sales@example.test` |
| `KITCHEN_SALES_PASSWORD` | Password of the sales user. | `ChangeMe-123` |
| `KITCHEN_MANAGER_EMAIL` | Login of the manager of the station of the restaurant. The handover suite cancels with it the bill that was already sent to the kitchen: the cashier may not cancel it. | `kitchen.manager@example.test` |
| `KITCHEN_MANAGER_PASSWORD` | Password of the manager. | `ChangeMe-123` |
| `KITCHEN_WAITER_EMAIL` | Login of the waiter. It takes the orders of the tables and of the cars and never touches a takeaway. | `kitchen.waiter@example.test` |
| `KITCHEN_WAITER_PASSWORD` | Password of the waiter. | `ChangeMe-123` |
| `KITCHEN_ITEM_ID` | Id of the menu item the suites sell. It must be the item named `Hummus` priced `1.250`. | `3f1c0d5e-7a2b-4c8d-9e10-5b6c7d8e9f01` |
| `KITCHEN_AVAILABLE_TABLE` | Id of a table that is free: status `available` and no current order. | `9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d` |
| `KITCHEN_RESERVED_TABLE` | Id of the reserved table. It must carry a confirmed reservation for today. | `1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9` |
| `KITCHEN_PRINT_RUNNING_ID` | Id of the running restaurant order the printing suite opens in the POS. | `7d8e9f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6` |
| `KITCHEN_PRINT_SETTLED_NUMBER` | Order number of the settled order the printing suite prints a copy of. | `ORD-000123` |
| `KITCHEN_PRINT_CANCELLED_NUMBER` | Order number of the cancelled order the printing suite voids. | `ORD-000124` |

### Formatting fixtures

| Variable | Meaning | Example placeholder |
|---|---|---|
| `FORMATTING_E2E_FIXTURES` | Absolute path to the JSON manifest the formatting suites (`09-formatting-responsive`, `10-formatting-channels`) read. The manifest needs a `screens` map and a `channel` entry. | `C:/tmp/pospay-formatting-fixtures.json` |

The manifest shape is enforced by `e2e/tests/ui-workflows/formatting-fixtures.ts`:

```json
{
  "screens": {
    "<screen name>": {
      "business": "retail",
      "path": "/c/{slug}/items",
      "ready": "h1:text-is(\"Items\")",
      "touchTargets": "button:text-is(\"Add item\")",
      "tables": [
        { "selector": "table", "columns": 6, "rowText": "SKU-1", "scrollOnPhone": true }
      ]
    }
  },
  "channel": {
    "business": "retail",
    "saleId": "<sale id>",
    "invoiceNo": "INV-000042",
    "itemName": "Sample item",
    "total": "1234.567",
    "createdAt": "2026-12-01T10:00:00.000Z"
  }
}
```

`ready`, `touchTargets` and `tables[].selector` are Playwright selectors and not plain text:
the suites pass them to `page.locator(...)`. The `path` is a path of the app under test
(`/c/{slug}/items`, `/c/{slug}/pos`, `/c/{slug}/sales/<id>`, ...), and the row of a table has to
carry an Arabic and a Latin text, because the suites assert both scripts in the row.

The `channel` entry describes the canonical sale of the company, and it has to be a **return**:
`isReturn: true` with one item of the quantity `-1.000` and the item total `-1234.567`. The
`total` of the manifest stays `1234.567`; the sign of the return is added by the presentation.

The formatting suites also read the company credentials from the shared `e2e/.ui-test-state.json`
state file, so that company has to exist before they run.

## Do not leave another dev server on port 3000

`playwright.config.ts` starts the app with `reuseExistingServer: true`, so a dev server that is
already listening on port 3000 is reused instead of a new one. The `webServer.env` of the config
(`NEXT_PUBLIC_APP_DOMAIN` and `NEXT_PUBLIC_LANDING_DOMAIN` empty) is applied only to the server
that Playwright starts itself. A server that was already running keeps the domains of the `.env`
of the repo, the login redirects to `app.localhost`, the suites never reach the tenant pages and
every failure then looks like a broken test instead of the environment it is.

Before a run, check that port 3000 is free and stop the process that holds it:

    # PowerShell
    Get-NetTCPConnection -LocalPort 3000 -State Listen | Select-Object LocalAddress, LocalPort, OwningProcess
    Stop-Process -Id <OwningProcess>

The same goes for a server that was started with `npm run dev` in another terminal of the same
machine: stop it and let Playwright start its own.

## Prerequisites

The disposable company has to be provisioned with the following before the suites run. The
seed below prepares the people, the item, the tables, the reservation and the shifts; the list
says what the suites expect of them.

1. **Users** — all in the same company:
   - one cashier (POS access),
   - a second cashier (POS access),
   - a cook/chef with kitchen access,
   - a sales user without kitchen access,
   - a manager of the station of the restaurant (`manageRestaurantOrders`),
   - a waiter of the tables and of the cars (POS access).
2. **Menu item** — `Hummus`, priced `1.250`, sellable through the restaurant POS and reachable by
   the item search of the product grid.
3. **An available table** — free, with no current order, used for the handover and the claim race.
4. **A reserved table** — carries a confirmed reservation for today, so the handover suite can close
   the bill against a reservation without breaking it.
5. **Open shifts** — both cashiers need an open POS shift (opening entry), because the handover suite
   reads `/api/pos-opening-entries?current=true` and posts a sale with that warehouse and shift.

## Seeding the fixtures (local only)

`e2e/fixtures/kitchen-seed.ts` prepares the rows the suites need and writes the `KITCHEN_*`
keys into a local env file. It is a local convenience only: it is never part of CI, it writes
only into the throwaway database, and the suites still require the variables above to be present
in the environment.

    npx tsx e2e/fixtures/kitchen-seed.ts seed
    npx tsx e2e/fixtures/kitchen-seed.ts reset

`seed` (idempotent, one transaction):

- the six people of the fixture (`cashier.<slug>@e2e-kitchen.test`,
  `second_cashier.<slug>@e2e-kitchen.test`, `cook.<slug>@e2e-kitchen.test`,
  `sales.<slug>@e2e-kitchen.test`, `manager.<slug>@e2e-kitchen.test` and
  `waiter.<slug>@e2e-kitchen.test`;
  the slug keeps two seeded companies from sharing accounts),
  with random passwords hashed with bcrypt; every run rotates the
  passwords and rewrites the env file, so the file always holds the passwords that work;
- the menu item `Hummus`, sku `E2E-HUMMUS`, price `1.250`, in the first category of the
  company (a category named `E2E Menu` is created when the company has none). The item is a
  dish of the menu: it carries no tax template (the tax of the company applies) and its stock
  is not tracked, so it is always sellable in the POS;
- the two tables `E2E-T1` (free) and `E2E-T2` (reserved), in the first branch of the company;
- a confirmed reservation for today on `E2E-T2`, so the release of a table gives back
  `reserved` (`src/lib/pos/restaurant-bill.ts` looks for a reservation of the day of the
  company);
- an open POS shift for each of the two cashiers and for the waiter on the register of the
  company, with a number of the daily series of the shifts (`POS-YYYYMMDD-NNN`). The waiter
  carries the POS profile of the register like the cashiers, so it can open the register.

`reset` (between two runs of the suites):

- cancels the open and closed restaurant orders of `E2E-T1` and `E2E-T2` (and their kitchen
  batches);
- puts `E2E-T1` back to `available` and `E2E-T2` back to `reserved`, with
  `current_order_id` empty;
- makes sure the confirmed reservation of today is still there;
- opens the POS shift of every cashier that has none (the handover suite posts a sale with it);
- rewrites the env file with the ids of the item and of the two tables.

Nothing is deleted and nothing is truncated: every row is looked up on a stable key (the email of
the person, the sku of the item, the name of the table) and then written with an insert or an
update, and no row of anybody else is touched. Only the counter of the daily series of the shifts
(`document_counters`) is written with an `ON CONFLICT` clause.

### The refusals

The script refuses to run when:

- `DATABASE_URL` is not a `postgres:`/`postgresql:` URL, or it points at a host that is not
  `localhost`, `127.0.0.1` or `::1`. The host is read with `new URL()`, never with a pattern on
  the raw string; any port and any database name are allowed. The parameters of the query string
  that can move the connection elsewhere (`host`, `hostaddr`, `service`) are refused, and the
  host the pg client really uses is checked again before it connects;
- `NODE_ENV` is `production`;
- the company of `KITCHEN_TEST_SLUG` does not exist in the database. The script never creates a
  company: register a restaurant company locally first, because the registration writes the
  branch, the stock location and the register that the suites need.

The connection string comes from `DATABASE_URL`, or from the `DATABASE_URL` line of the
`.env` file of the repo root or of the working directory.

### The env file

The script writes the keys into `KITCHEN_ENV_OUT` (default `.env.kitchen-e2e.local` in the
repo root, which the `.env*` rule of `.gitignore` covers). It prints the names of the keys it
wrote, never their values and never a password. The file holds the passwords of the seeded
people, so it is written with the mode `0600`: only the user of the machine may read it.

Load the file into the shell before running the suites:

    # PowerShell
    Get-Content .env.kitchen-e2e.local | ForEach-Object {
      if ($_ -match '^(?<key>[A-Z0-9_]+)=(?<value>.*)$') {
        [Environment]::SetEnvironmentVariable($Matches.key, $Matches.value, 'Process')
      }
    }

    # bash
    set -a; . ./.env.kitchen-e2e.local; set +a

### The role of the people of the fixture

The cashier holds `takeRestaurantOrders`, so it opens an order, closes it and tips it. The
waiter holds the same permission, but it takes the orders of the tables and of the cars only.
The manager holds `manageRestaurantOrders`, so it cancels an order that was already sent to the
kitchen: the handover suite signs it in and cancels with it.

### The role of the cashiers

`seed` gives the two cashiers the real role `cashier`, which holds `takeRestaurantOrders`
(`src/lib/auth/roles.ts`), so both can open a restaurant order and take payment.

The script warns when the role it wrote cannot open a restaurant order. The warning reads
the role the database really stores for the two cashiers (`users.role` and
`account_tenants.role`), not the default of the environment: a run in the mode `reset` writes
no role at all, and the role of a person can also be changed in the product itself. The role that
is stored is printed in the summary of the run (`cashier role (stored): ...`).

### What the seed does not write

The printing suite (`12-browser-printing.spec.ts`) reads three more keys:
`KITCHEN_PRINT_RUNNING_ID`, `KITCHEN_PRINT_SETTLED_NUMBER` and
`KITCHEN_PRINT_CANCELLED_NUMBER`. They point at a running order, a settled order and a
cancelled order with their kitchen batches, which this script does not build; provision them by
hand before running that suite.

## Timing on the dev server

- Spec 09 waits at most `KITCHEN_E2E_DELIVERY_MS` (default `2000`) for a confirmed send to show on the kitchen screen: SC-001 in `specs/002-order-to-kitchen-integrity/spec.md` requires 2 seconds. A run against `next dev` may set it to `5000`. Report such a pass as "pass with relaxed timing", not as a pass.
- Before its tests, spec 09 warms the dev server once: it opens the register and the kitchen pages and calls the kitchen-orders, items and send routes, so the first compile of a route is never counted inside a timed step.
- The Playwright web server runs with `PLAYWRIGHT_E2E=1` (`playwright.config.ts`), which turns off the Next dev indicator badge (`devIndicators: false` in `next.config.ts`). On a 390px screen the badge covered buttons such as Pay Bill. It exists only in `next dev`, so a pass without it is a normal pass. If you reuse a dev server you started yourself, give it the whole `webServer.env` of `playwright.config.ts` (`PLAYWRIGHT_E2E=1` and empty `NEXT_PUBLIC_APP_DOMAIN` and `NEXT_PUBLIC_LANDING_DOMAIN`; see "Do not leave another dev server on port 3000").
