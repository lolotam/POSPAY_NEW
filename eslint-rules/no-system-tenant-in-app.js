/**
 * ESLint rule: no-system-tenant-in-app
 *
 * A route under src/app acts for a person: it must pass the company session to the
 * tenant transaction, so the branch scope of that person is loaded and applied.
 *
 * The system tenant context (src/lib/db/system-tenant.ts) is for the paths that have
 * no company session at all: the setup wizard, the password reset of a staff member,
 * the account usage breakdown and the other system paths. A route that needs it says
 * so in the allowlist below, with the reason next to it.
 *
 * @type {import('eslint').Rule.RuleModule}
 */
const SYSTEM_TENANT_MODULE = '@/lib/db/system-tenant'

/**
 * The routes of src/app that act for the system, with the reason of each one.
 */
const ALLOWED_FILES = {
  // The company is found by its slug, so there is no session of a person yet.
  'src/app/api/c/[slug]/info/route.ts': 'the company setup finds the company by its slug',
  'src/app/api/c/[slug]/setup-status/route.ts': 'the company setup wizard has no company session',
  'src/app/api/c/[slug]/setup/ai-suggest/route.ts': 'the company setup wizard has no company session',
  'src/app/api/c/[slug]/setup/progress/route.ts': 'the company setup wizard has no company session',
  'src/app/api/c/[slug]/setup/reset/route.ts': 'the company setup wizard has no company session',
  'src/app/api/c/[slug]/setup/step/[stepIndex]/route.ts': 'the company setup wizard has no company session',
  // The setup layout reads the company of the slug, before any session exists.
  'src/app/c/[slug]/layout.tsx': 'the company setup layout finds the company by its slug',
  // The staff password reset runs on the tenant of the token or of the payload.
  'src/app/api/auth/staff-forgot-password/route.ts': 'the staff password reset finds the tenant by its token',
  'src/app/api/auth/staff-reset-password/route.ts': 'the staff password reset takes the tenant from the payload',
  // The transfer token is minted from the account portal, which has no company
  // session: the version of the sessions of the person is read on the company of
  // the slug.
  // account portal, no company session; auth = accountAuth + active membership
  'src/app/api/account-auth/transfer/route.ts': 'the transfer token is minted from the account portal, which has no company session',
  // The account usage breakdown reads the storage of a company of the account.
  'src/app/api/account/usage/[tenantId]/breakdown/route.ts': 'the account usage breakdown has no company session',
  // The client error report may arrive without a tenant at all.
  'src/app/api/client-errors/route.ts': 'the client error report may have no tenant',
  // The scheduler of the expiry of the staff file has no session of a person:
  // it visits every company in the tenant context of that company.
  'src/app/api/cron/staff-document-expiry/route.ts': 'the scheduler of the staff file has no company session; it visits every company in its own tenant context',
  // The test builds its fixture with the system tenant: it seeds rows of the
  // company without a person, so the scope of a person does not apply.
  'src/app/api/__tests__/payment-connectors.pglite.test.ts': 'the test fixture seeds the company without a person',
  // The delivery-hours test builds its fixture and decision transactions with the
  // system tenant: it seeds rows of the company without a person.
  'src/app/api/__tests__/restaurant-delivery-hours.pglite.test.ts': 'the test fixture seeds the company without a person',
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow the system tenant context in the routes of src/app, except the files listed in the rule',
    },
    messages: {
      noSystemTenant:
        'This route acts for the system. Pass the company session to withTenant, so the branch ' +
        'scope of the person is loaded. If this route really has no company session, add it to the ' +
        'allowlist of the rule no-system-tenant-in-app with the reason.',
    },
    schema: [],
  },

  create(context) {
    const filename = (context.filename || context.getFilename() || '').replace(/\\/g, '/')

    // The rule only covers the routes of the application.
    const marker = filename.indexOf('/src/app/')
    if (marker < 0) return {}
    const relativePath = filename.slice(marker + 1)

    // A file of the allowlist may use the system context.
    const allowed = Object.prototype.hasOwnProperty.call(ALLOWED_FILES, relativePath)

    return {
      ImportDeclaration(node) {
        if (allowed) return {}
        if (node.source.value !== SYSTEM_TENANT_MODULE) return {}

        context.report({
          node,
          messageId: 'noSystemTenant',
        })
      },
    }
  },
}
