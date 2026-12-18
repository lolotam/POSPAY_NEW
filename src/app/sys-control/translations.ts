import type { useTranslations } from 'next-intl'

export type AdminTranslations = ReturnType<typeof useTranslations<'sysControl'>>

type MessageKey = Parameters<AdminTranslations>[0]

const legacyErrorCodes: Partial<Record<string, string>> = {
  'Too many requests. Please try again later.': 'RATE_LIMITED',
  'Validation failed': 'VALIDATION_FAILED',
  'Invalid JSON in request body': 'INVALID_JSON',
  'Content-Type must be application/json': 'UNSUPPORTED_MEDIA_TYPE',
  'Invalid parameters': 'INVALID_PARAMS',
  'Invalid path parameters': 'INVALID_PARAMS',
  'Invalid query parameters': 'INVALID_PARAMS',
}

const errorKeys: Readonly<Record<string, MessageKey>> = {
  UNAUTHORIZED: 'api_UNAUTHORIZED',
  INTERNAL_ERROR: 'api_INTERNAL_ERROR',
  INVALID_ADMIN_CREDENTIALS: 'api_INVALID_ADMIN_CREDENTIALS',
  LOGIN_FAILED: 'api_LOGIN_FAILED',
  RATE_LIMITED: 'api_RATE_LIMITED',
  VALIDATION_FAILED: 'api_VALIDATION_FAILED',
  INVALID_JSON: 'api_INVALID_JSON',
  UNSUPPORTED_MEDIA_TYPE: 'api_UNSUPPORTED_MEDIA_TYPE',
  INVALID_PARAMS: 'api_INVALID_PARAMS',
  NO_UPDATES: 'api_NO_UPDATES',
  ERROR_LOG_UPDATE_FAILED: 'api_ERROR_LOG_UPDATE_FAILED',
  PLAN_FETCH_FAILED: 'api_PLAN_FETCH_FAILED',
  PLAN_UPDATE_FAILED: 'api_PLAN_UPDATE_FAILED',
  USER_NOT_FOUND: 'api_USER_NOT_FOUND',
  USER_UPDATE_FAILED: 'api_USER_UPDATE_FAILED',
  EMAIL_SEND_FAILED: 'api_EMAIL_SEND_FAILED',
  COUPON_NOT_FOUND: 'api_COUPON_NOT_FOUND',
  COUPON_DUPLICATE: 'api_COUPON_DUPLICATE',
  COUPON_CREATE_FAILED: 'api_COUPON_CREATE_FAILED',
  COUPON_UPDATE_FAILED: 'api_COUPON_UPDATE_FAILED',
  COUPON_DELETE_FAILED: 'api_COUPON_DELETE_FAILED',
  SUBSCRIPTION_NOT_FOUND: 'api_SUBSCRIPTION_NOT_FOUND',
  END_DATE_IN_PAST: 'api_END_DATE_IN_PAST',
  RESULTING_END_DATE_IN_PAST: 'api_RESULTING_END_DATE_IN_PAST',
  SUBSCRIPTION_CHANGED: 'api_SUBSCRIPTION_CHANGED',
  SUBSCRIPTION_UPDATE_FAILED: 'api_SUBSCRIPTION_UPDATE_FAILED',
  PAYMENT_NOT_FOUND: 'api_PAYMENT_NOT_FOUND',
  PAYMENT_ALREADY_PROCESSED: 'api_PAYMENT_ALREADY_PROCESSED',
  PAYMENT_UPDATE_FAILED: 'api_PAYMENT_UPDATE_FAILED',
  PENDING_COMPANY_INVALID: 'api_PENDING_COMPANY_INVALID',
  INVALID_WALLET_AMOUNT: 'api_INVALID_WALLET_AMOUNT',
  WALLET_CURRENCY_MISMATCH: 'api_WALLET_CURRENCY_MISMATCH',
  ACCOUNT_NOT_FOUND: 'api_ACCOUNT_NOT_FOUND',
  CONVERSATION_NOT_FOUND: 'api_CONVERSATION_NOT_FOUND',
  NOTIFICATION_RECIPIENTS_REQUIRED: 'api_NOTIFICATION_RECIPIENTS_REQUIRED',
  NOTIFICATION_RECIPIENTS_NOT_FOUND: 'api_NOTIFICATION_RECIPIENTS_NOT_FOUND',
  NOTIFICATION_SEND_FAILED: 'api_NOTIFICATION_SEND_FAILED',
  NOTIFICATION_DELETE_FAILED: 'api_NOTIFICATION_DELETE_FAILED',
  COMPANY_NOT_FOUND: 'api_COMPANY_NOT_FOUND',
  STORAGE_CAP_UPDATE_FAILED: 'api_STORAGE_CAP_UPDATE_FAILED',
  CONNECTOR_VISIBILITY_FAILED: 'api_CONNECTOR_VISIBILITY_FAILED',
  CONNECTOR_MODE_FAILED: 'api_CONNECTOR_MODE_FAILED',
  CONNECTOR_PRIMARY_FAILED: 'api_CONNECTOR_PRIMARY_FAILED',
  SETTING_UPDATE_FAILED: 'api_SETTING_UPDATE_FAILED',
  RESERVED_SETTING: 'api_RESERVED_SETTING',
  USE_PAYMENT_CONNECTORS_ROUTE: 'api_USE_PAYMENT_CONNECTORS_ROUTE',
  LIVE_NOT_CONFIGURED: 'api_LIVE_NOT_CONFIGURED',
  CONNECTOR_NOT_AVAILABLE: 'api_CONNECTOR_NOT_AVAILABLE',
  GATEWAY_PAYMENT_EXISTS: 'api_GATEWAY_PAYMENT_EXISTS',
  LEGACY_DEPOSIT: 'api_LEGACY_DEPOSIT',
  DEPOSIT_DETACHED: 'api_DEPOSIT_DETACHED',
  SLUG_RESERVED: 'api_SLUG_RESERVED',
  SLUG_TAKEN: 'api_SLUG_TAKEN',
  NOT_FOUND: 'api_NOT_FOUND',
  ALREADY_PROCESSED: 'api_ALREADY_PROCESSED',
  EXPIRED: 'api_EXPIRED',
  PLAN_CHANGED: 'api_PLAN_CHANGED',
}

const connectorReasonKeys: Readonly<Record<string, MessageKey>> = {
  hidden: 'api_connector_hidden',
  no_mode: 'api_connector_no_mode',
  no_key: 'api_connector_no_key',
  key_prefix: 'api_connector_key_prefix',
  currency: 'api_connector_currency',
  app_url: 'api_connector_app_url',
}

const labelKeys: Readonly<Record<string, MessageKey>> = {
  active: 'active',
  suspended: 'suspended',
  cancelled: 'cancelled',
  locked: 'locked',
  trial: 'trial',
  past_due: 'pastDue',
  pending: 'pending',
  pending_activation: 'pendingActivation',
  deleted: 'deleted',
  open: 'open',
  closed: 'closed',
  archived: 'archived',
  low: 'low',
  normal: 'normal',
  high: 'high',
  urgent: 'urgent',
  general: 'general',
  billing: 'billing',
  technical: 'technical',
  feature_request: 'featureRequest',
  bug_report: 'bugReport',
  error: 'error',
  warning: 'warning',
  warn: 'warn',
  info: 'info',
  critical: 'critical',
  investigating: 'investigating',
  resolved: 'resolved',
  wont_fix: 'wonTFix',
  login: 'login',
  logout: 'logout',
  view: 'view',
  create: 'create',
  update: 'update',
  delete: 'delete',
  approve: 'approve',
  reject: 'reject',
  extend: 'extend',
  expire: 'expire',
  session: 'session',
  user: 'user',
  payment: 'payment',
  subscription: 'subscription',
  coupon: 'coupon',
  subscription_plan: 'subscriptionPlan',
  payment_connector: 'paymentConnector',
  super_admin: 'superAdmin',
  setting: 'setting',
  notification: 'notification',
  system_email: 'systemEmail',
  tenant_storage_cap: 'tenantStorageCap',
  r2_storage: 'r2Storage',
  trial_expired: 'trialExpired',
  subscription_expired: 'subscriptionExpired',
  storage_full: 'storageFull',
  admin_action: 'adminAction',
  subscription_cancelled: 'subscriptionCancelled',
  refund: 'refund',
  dispute: 'dispute',
  yearly: 'yearly',
  monthly: 'monthly',
  quarterly: 'quarterly',
  half_yearly: 'halfYearly',
  semi_annual: 'semiAnnual',
  visa: 'visa',
  mastercard: 'mastercard',
  amex: 'amex',
  knet: 'knet',
  cash: 'cash',
  card: 'card',
  bank_transfer: 'bankTransfer',
  credit: 'credit',
  gift_card: 'giftCard',
  online: 'online',
  myfatoorah: 'myfatoorah',
  tap: 'tap',
  upayments: 'upayments',
  standard: 'standard',
  "wallet top-up": 'walletTopUp',
}

function ownKey(table: Readonly<Record<string, MessageKey>>, value: unknown): MessageKey | undefined {
  return typeof value === 'string' && Object.hasOwn(table, value) ? table[value] : undefined
}

export function adminError(t: AdminTranslations, body: { code?: unknown; error?: unknown; reason?: unknown } | null, fallback: MessageKey) {
  const error = body?.error
  const code = typeof body?.code === 'string'
    ? body.code
    : typeof error === 'string' && Object.hasOwn(legacyErrorCodes, error)
      ? legacyErrorCodes[error]
      : undefined
  const reasonKey = code === 'CONNECTOR_NOT_AVAILABLE' ? ownKey(connectorReasonKeys, body?.reason) : undefined
  return t(reasonKey ?? ownKey(errorKeys, code) ?? fallback)
}

export function adminLabel(t: AdminTranslations, value: string | null | undefined, fallback: MessageKey = 'unknown') {
  return t(ownKey(labelKeys, value?.toLowerCase()) ?? fallback)
}

export function adminLabelOrText(t: AdminTranslations, value: string | null | undefined, fallback: MessageKey = 'unknown') {
  const key = ownKey(labelKeys, value?.toLowerCase())
  return key ? t(key) : value || t(fallback)
}
