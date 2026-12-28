// Test-only synthetic Capacitor bridge for the isolated onboarding suite (T012).
//
// The packaged client (mobile/dist) is loaded from loopback. At the native
// boundary we replace the Capacitor bridge with an in-page script that answers
// the same versioned plugin methods the Android plugins expose
// (PosPayApi/PosPayAccount/PosPayDevice/PosPaySale), against an in-memory
// seeded fixture. No real account, database, HTTPS origin or production path is
// touched. This proves the client flows; it is not a native run.

export const TENANT_ALPHA = {
  id: '37000000-0000-4000-8000-000000000021',
  name: 'Alpha Fixture',
  role: 'owner',
  branchId: '37000000-0000-4000-8000-000000000041',
  branchName: 'Alpha Main',
}
export const TENANT_BETA = {
  id: '37000000-0000-4000-8000-000000000022',
  name: 'Beta Fixture',
  role: 'cashier',
  branchId: '37000000-0000-4000-8000-000000000044',
  branchName: 'Beta Main',
}

export type OnboardingSeed = {
  configured?: boolean
  authenticated?: boolean
  language?: 'ar' | 'en'
  /** Companies for the authenticated account, as the context read returns. */
  companies?: Array<{ id: string; name: string; role: string; branches: Array<{ id: string; name: string }> }>
  tenantId?: string | null
  branchId?: string | null
  landing?: 'account' | 'pos' | 'summary' | 'workspace'
  canManageUsers?: boolean
  /** Eligibility answer for a company-less account; defaults to the eligible trial flow. */
  eligibility?: { canCreateCompany: boolean; reason: string; nextCompanyFlow: 'trial' | 'credit' | 'paid' | null }
  /** What the in-memory inbox holds: 'none' | 'invite' | 'reset'. */
  pendingLink?: 'none' | 'invite' | 'reset'
  /** The account the pending reset link belongs to (the native layer holds the token). */
  resetTarget?: string
  /** Stored accounts by email for login/reset/register. */
  accounts?: Array<{ email: string; password: string; language?: 'ar' | 'en' }>
}

export function defaultSeed(): OnboardingSeed {
  return {
    configured: true,
    authenticated: false,
    language: 'en',
    pendingLink: 'none',
    companies: [],
    accounts: [{ email: 'owner@example.test', password: 'Synthetic-Pass-037', language: 'en' }],
  }
}

// Runs in the page before the app bundle. Installs window.Capacitor with a
// native platform, the plugin headers the client looks for, and a nativePromise
// dispatcher backed by the seed state in window.__pospaySeed.
export const syntheticBridgeInit = String.raw`
(() => {
  const seed = window.__pospaySeed || {};
  const state = {
    configured: seed.configured !== false,
    authenticated: seed.authenticated === true,
    language: seed.language || 'en',
    companies: seed.companies || [],
    tenantId: seed.tenantId ?? null,
    branchId: seed.branchId ?? null,
    landing: seed.landing || 'account',
    canManageUsers: seed.canManageUsers === true,
    eligibility: seed.eligibility || null,
    pendingLink: seed.pendingLink || 'none',
    resetTarget: seed.resetTarget || null,
    accounts: seed.accounts || [],
    pendingRegister: null,
    calls: [],
  };
  window.__pospayState = state;

  const fail = (code, status) => { const e = new Error(code); e.code = code; if (status) e.data = { status }; throw e; };
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const strong = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 128 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);

  function context() {
    return {
      language: state.language,
      companies: state.companies,
      tenantId: state.tenantId,
      branchId: state.branchId,
      landing: state.landing,
      canManageUsers: state.canManageUsers,
    };
  }

  function accountResult(action, input) {
    state.calls.push({ action, input });
    switch (action) {
      case 'register': {
        if (state.accounts.some((a) => a.email === input.email)) fail('EMAIL_ALREADY_REGISTERED', 400);
        state.accounts.push({ email: input.email, password: input.password, language: 'ar' });
        return { success: true };
      }
      case 'forgot-password': return { success: true };
      case 'reset-password': {
        if (state.pendingLink !== 'reset') fail('RESET_LINK_INVALID', 400);
        // The native layer holds the link token; the bridge only sees the new
        // password. The pending link decides which stored account it resets.
        const account = state.accounts.find((a) => a.email === state.resetTarget) || state.accounts[0];
        if (!account) fail('RESET_LINK_INVALID', 400);
        account.password = input.newPassword;
        state.pendingLink = 'none';
        return { success: true };
      }
      case 'accept-invite': {
        if (state.pendingLink !== 'invite') fail('INVITE_INVALID', 400);
        state.pendingLink = 'none';
        return { success: true };
      }
      case 'eligibility': {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        if (state.eligibility) return state.eligibility;
        if (state.companies.length === 0) return { canCreateCompany: true, reason: 'none', nextCompanyFlow: 'trial' };
        return { canCreateCompany: false, reason: 'upgrade_required', nextCompanyFlow: null };
      }
      case 'create-company': {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        if (state.companies.length > 0) fail('COMPANY_CREATION_DENIED', 403);
        state.companies = [{
          id: '37000000-0000-4000-8000-0000000000aa',
          name: input.name,
          role: 'owner',
          branches: [{ id: '37000000-0000-4000-8000-0000000000bb', name: 'Main' }],
        }];
        state.tenantId = state.companies[0].id;
        state.branchId = state.companies[0].branches[0].id;
        state.landing = 'summary';
        state.canManageUsers = true;
        return { success: true, pending: false };
      }
      case 'preferences': {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        state.language = input.language;
        return { success: true };
      }
      case 'roles': {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        return { roles: [], staff: [] };
      }
      default: fail('INVALID_REQUEST', 400);
    }
  }

  function dispatch(plugin, method, options) {
    const v = options && options.version;
    if (v !== 1) fail('MOBILE_VERSION_UNSUPPORTED', 400);
    if (!state.configured) fail('VALIDATION_UNAVAILABLE', 0);
    if (plugin === 'PosPayApi') {
      if (method === 'configuration') return { configured: true };
      if (method === 'login') {
        const account = state.accounts.find((a) => a.email === options.email);
        if (!account || account.password !== options.password) fail('INVALID_CREDENTIALS', 401);
        state.authenticated = true;
        return { authenticated: true };
      }
      if (method === 'status') return { authenticated: state.authenticated };
      if (method === 'logout') { state.authenticated = false; state.tenantId = null; state.branchId = null; return { authenticated: false }; }
      if (method === 'readBranch') return { id: options.branchId, name: 'Alpha Main' };
    }
    if (plugin === 'PosPayAccount') {
      if (method === 'pendingLink') return { kind: state.pendingLink };
      if (method === 'context') {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        return context();
      }
      if (method === 'selectContext') {
        if (!state.authenticated) fail('UNAUTHENTICATED', 401);
        const company = state.companies.find((c) => c.id === options.tenantId);
        if (!company) fail('BRANCH_DENIED', 403);
        state.tenantId = company.id;
        state.branchId = options.branchId || company.branches[0]?.id || null;
        state.landing = company.role === 'owner' ? 'summary' : 'pos';
        state.canManageUsers = company.role === 'owner';
        return context();
      }
      if (method === 'account') return accountResult(options.action, options.input || {});
    }
    if (plugin === 'PosPayDevice') {
      if (method === 'cameraPermission') return { granted: false };
    }
    if (plugin === 'PosPaySale') {
      if (!state.authenticated) fail('UNAUTHENTICATED', 401);
      if (method === 'state') return { shift: null, items: [], customers: [] };
    }
    fail('INVALID_REQUEST', 400);
  }

  const pluginHeaders = ['PosPayApi', 'PosPayAccount', 'PosPayDevice', 'PosPaySale'].map((name) => ({
    name,
    methods: name === 'PosPayApi'
      ? ['configuration', 'login', 'status', 'readBranch', 'logout'].map((m) => ({ name: m, rtype: 'promise' }))
      : name === 'PosPayAccount'
        ? ['context', 'selectContext', 'account', 'pendingLink'].map((m) => ({ name: m, rtype: 'promise' }))
        : name === 'PosPayDevice'
          ? [{ name: 'cameraPermission', rtype: 'promise' }]
          : ['state', 'open', 'sale', 'close'].map((m) => ({ name: m, rtype: 'promise' })),
  }));

  window.androidBridge = window.androidBridge || {};
  window.Capacitor = Object.assign(window.Capacitor || {}, {
    getPlatform: () => 'android',
    isNativePlatform: () => true,
    isPluginAvailable: (name) => pluginHeaders.some((h) => h.name === name),
    PluginHeaders: pluginHeaders,
    nativePromise: (plugin, method, options) => new Promise((resolve) => resolve(dispatch(plugin, method, options))),
  });
})();
`
