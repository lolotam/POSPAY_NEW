/** @jest-environment node */
import 'fake-indexeddb/auto'
import '@/lib/db/test-support/offline-cash'
jest.mock('@/lib/websocket/broadcast', () => ({ broadcastChange: jest.fn(), logAndBroadcast: jest.fn() }))

// T071 / SC-005: parameterized matrix of 26 distinct valid eligible dine-in
// KWD offline cash bills (25 positive service + 1 half-up round-down to 0.000)
// across two isolated tenants (18 on kitchen-a, 8 on kitchen-b), executed
// through the real snapshot, challenge, sync and actions route handlers on
// one in-memory PGlite database with auto_post_sales enabled.
//
// Complements offline-service-charge.pglite.test.ts (which covers 6 positive
// charged cash bills on a single tenant without GL posting or second-tenant
// checks) by proving:
// - varied valid rates (0.01%, 2.75%, 5.5%, 7.25%, 10%, 12.5%, 15%, 100%)
// - half-up boundaries, bill-level rounding, modifiers, fixed and percentage
//   discounts, exclusive/inclusive/mixed tax, voluntary tips, offline line edits
//   (line.update and line.add), large bills, and mid-outage policy changes
//   (including rate change and disabling)
// - exact captured vs stored KWD service and total (0.000 minor-unit diff)
// - real 2x server replay of every captured sync payload (order.create, edits,
//   sale.create, order.complete) returning outcome='replayed' with identical
//   saleId and unchanged sales, sale_items, payments, gl_entries, receipts,
//   pos_offline_actions and service_policy_diff events
// - two-tenant isolation on every group and cross-tenant replay refusal.

import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { setup, login, pair } from '@/lib/db/test-support/offline-fixture'
import { localRegister } from '@/lib/db/test-support/offline-local'
import { ledger } from '@/lib/db/test-support/offline-ledger'
import { POST as challengeRoute } from '@/app/api/pos/offline/challenges/route'
import { POST as registerRoute } from '@/app/api/pos/offline/devices/route'
import { POST as snapshotRoute } from '@/app/api/pos/offline/snapshot/route'
import { POST as syncRoute } from '@/app/api/pos/offline/sync/route'
import { GET as actionsRoute } from '@/app/api/pos/offline/actions/route'
import { addMoney, fromMinor, mulMoney, percentOf, subMoney, sumMoney, toMinor } from '@/lib/money'
import { formatServicePercentage, serviceChargeMinor, servicePercentageLabel } from '@/lib/pos/restaurant-service-charge'
import { partitionKey } from '@/lib/pos/offline/crypto'
import { accept, confirmCash, prepareCash, receipts, restore, type LocalBill, type LocalLine, type QueueContext } from '@/lib/pos/offline/queue'
import { quoteCash, type CashRules } from '@/lib/pos/offline/cash'
import { receiptLines } from '@/lib/pos/offline/documents'
import { signed } from '@/lib/pos/offline/signing'
import { syncOnce } from '@/lib/pos/offline/sync'
import { parseOfflineServicePolicy } from '@/lib/pos/offline/service-evidence'

const CURRENCY = 'KWD'
const ZERO = BigInt(0)
const OFFLINE_ACTIONS = [
  'order.create', 'order.update', 'line.add', 'line.update', 'line.remove',
  'kitchen.send', 'kitchen.handoff', 'sale.create', 'order.complete',
  'payment.verify', 'service.remove',
] as const

type TenantKey = 'A' | 'B'
type ItemKey =
  | 'fils4' | 'fils5' | 'fils1' | 'fils10' | 'fils19'
  | 'p1000' | 'p1111' | 'p1333' | 'p2000' | 'p2345' | 'p2500' | 'p4000' | 'p5000' | 'p7500'
  | 'p10000' | 'p12000' | 'p25000' | 'p50000'
  | 'excl10000' | 'excl12000' | 'incl10500'
  | 'modPlain9000' | 'modExcl9000'

interface PolicyState {
  enabled: boolean
  rateBps: number | null
  revision: number
}

interface BillLineSpec {
  item: ItemKey
  quantity: number
  withModifier?: boolean
}

type OfflineEditSpec =
  | {
    kind: 'line.update'
    lineIndex: number
    quantity: number
  }
  | {
    kind: 'line.add'
    item: ItemKey
    quantity: number
  }

interface BillSpec {
  code: string
  groupId: string
  tenantKey: TenantKey
  source: 'local' | 'snapshot'
  summary: string
  capturedRateBps: number
  capturedRevision: number
  lines: readonly BillLineSpec[]
  edit?: OfflineEditSpec
  discount?: { type: 'fixed'; amount: string; reason: string } | { type: 'percentage'; value: string; reason: string }
  tipAmount?: string
  cashTendered: string
  expectedSubtotal: string
  expectedDiscount: string
  expectedTax: string
  expectedTip: string
  expectedBase: string
  expectedService: string
  expectedTotal: string
  expectedChange: string
  expectPolicyDiff: boolean
}

interface SnapshotGroupSpec {
  id: string
  label: string
  tenantKey: TenantKey
  policy: PolicyState
  afterCapture?: PolicyState
  bills: readonly BillSpec[]
}

interface TenantCounts {
  sales: number
  serviceSaleLines: number
  payments: number
  glEntries: number
  glServiceLines: number
  glDebit: string
  glCredit: string
  serviceSalesSum: string
  serviceSaleLinesSum: string
  serviceGlCreditSum: string
  orders: number
  actions: number
  policyDiffEvents: number
}

interface CapturedSyncPayload {
  formatVersion: number
  deviceId: string
  currentGrantId: string
  chains: Array<Record<string, unknown>>
  actions: Array<{
    actionId: string
    operation: string
    clientOrderId: string
  } & Record<string, unknown>>
}

interface SyncResultRow {
  actionId: string
  deviceSequence: string
  outcome: string
  restaurantOrderId: string | null
  saleId?: string
  updatedAt?: string
  reason: string | null
}

interface SnapshotContent {
  serviceEvidenceVersion: number
  servicePolicy: unknown
  menu: CashRules['menu']
  links: CashRules['links']
  taxes: CashRules['taxes']
  rules: { allowDiscountChange: boolean; maxDiscountPercent: string }
  prices: string
  bills: Array<{
    id: string
    updatedAt: string
    orderType: 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'
    items: LocalLine[]
    discountType?: 'fixed' | 'percentage' | null
    discountValue?: string | null
    discountAmount?: string
    tipAmount?: string
    servicePolicyRevision?: number | null
    serviceRateBps?: number | null
    serviceBase?: string | null
    serviceAmount?: string | null
    serviceCurrency?: string | null
  }>
}

interface SeededItem {
  id: string
  name: string
  price: string
  taxTemplateId: string | null
  modifierId: string | null
  modifierPrice: string
}

interface TenantContext {
  key: TenantKey
  slug: string
  origin: string
  clientIp: string
  tenantId: string
  branchId: string
  warehouseId: string
  openingId: string
  posProfileId: string
  activityId: string
  userId: string
  incomeAccountId: string
  taxAccountId: string
  rsaPublicJwk: JsonWebKey
  items: Record<ItemKey, SeededItem>
}

interface TenantRegister {
  key: TenantKey
  slug: string
  origin: string
  clientIp: string
  tenantId: string
  branchId: string
  warehouseId: string
  openingId: string
  posProfileId: string
  activityId: string
  userId: string
  incomeAccountId: string
  taxAccountId: string
  deviceId: string
  installationId: string
  grantId: string
  token: string
  receiptPrefix: string
  deviceKey: ReturnType<typeof pair>
  db: IDBDatabase
  q: QueueContext
  items: Record<ItemKey, SeededItem>
}

interface RecordedBill {
  code: string
  tenantKey: TenantKey
  clientOrderId: string
  tableId: string
  restaurantOrderId: string
  saleId: string
  offlineReceiptNo: string
  capturedService: string
  syncedService: string
  capturedTotal: string
  syncedTotal: string
  serviceSaleLineCountAfterReplay: number
  serviceGlLineCountAfterReplay: number
  paymentCountAfterReplay: number
  receiptCountAfterReplay: number
  replayedSaleIds: string[]
}

const SNAPSHOT_GROUPS: readonly SnapshotGroupSpec[] = [
  {
    id: 'A1',
    label: 'Tenant A 10% unchanged',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 1000, revision: 1 },
    bills: [
      {
        code: 'A-01', groupId: 'A1', tenantKey: 'A', source: 'local',
        summary: 'half-up boundary 0.005 @ 10% rounds up to 0.001',
        capturedRateBps: 1000, capturedRevision: 1,
        lines: [{ item: 'fils5', quantity: 1 }],
        cashTendered: '0.006',
        expectedSubtotal: '0.005', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.005', expectedService: '0.001', expectedTotal: '0.006', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
      {
        code: 'A-02', groupId: 'A1', tenantKey: 'A', source: 'local',
        summary: 'half-up boundary 0.004 @ 10% rounds down to 0.000',
        capturedRateBps: 1000, capturedRevision: 1,
        lines: [{ item: 'fils4', quantity: 1 }],
        cashTendered: '0.004',
        expectedSubtotal: '0.004', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.004', expectedService: '0.000', expectedTotal: '0.004', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
      {
        code: 'A-03', groupId: 'A1', tenantKey: 'A', source: 'local',
        summary: 'two 0.005 lines round once at bill level to 0.001',
        capturedRateBps: 1000, capturedRevision: 1,
        lines: [{ item: 'fils5', quantity: 1 }, { item: 'fils5', quantity: 1 }],
        cashTendered: '0.020',
        expectedSubtotal: '0.010', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.010', expectedService: '0.001', expectedTotal: '0.011', expectedChange: '0.009',
        expectPolicyDiff: false,
      },
      {
        code: 'A-04', groupId: 'A1', tenantKey: 'A', source: 'local',
        summary: '9.000 item plus 1.000 modifier with cash change',
        capturedRateBps: 1000, capturedRevision: 1,
        lines: [{ item: 'modPlain9000', quantity: 1, withModifier: true }],
        cashTendered: '20.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.000', expectedTotal: '11.000', expectedChange: '9.000',
        expectPolicyDiff: false,
      },
      {
        code: 'A-05', groupId: 'A1', tenantKey: 'A', source: 'snapshot',
        summary: 'snapshot 10.000 food plus 0.500 voluntary tip excluded from service base',
        capturedRateBps: 1000, capturedRevision: 1,
        lines: [{ item: 'p10000', quantity: 1 }],
        tipAmount: '0.500',
        cashTendered: '12.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.500',
        expectedBase: '10.000', expectedService: '1.000', expectedTotal: '11.500', expectedChange: '0.500',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'A2',
    label: 'Tenant A 10% changed to 15% before sync',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 1000, revision: 2 },
    afterCapture: { enabled: true, rateBps: 1500, revision: 3 },
    bills: [
      {
        code: 'A-06', groupId: 'A2', tenantKey: 'A', source: 'local',
        summary: '2 x 5.000 preserves 10% rev 2 after policy moves to 15% rev 3',
        capturedRateBps: 1000, capturedRevision: 2,
        lines: [{ item: 'p5000', quantity: 2 }],
        cashTendered: '11.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.000', expectedTotal: '11.000', expectedChange: '0.000',
        expectPolicyDiff: true,
      },
      {
        code: 'A-07', groupId: 'A2', tenantKey: 'A', source: 'local',
        summary: '3 x 1.333 fractional subtotal preserves 10% half-up 0.400',
        capturedRateBps: 1000, capturedRevision: 2,
        lines: [{ item: 'p1333', quantity: 3 }],
        cashTendered: '5.000',
        expectedSubtotal: '3.999', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '3.999', expectedService: '0.400', expectedTotal: '4.399', expectedChange: '0.601',
        expectPolicyDiff: true,
      },
      {
        code: 'A-08', groupId: 'A2', tenantKey: 'A', source: 'local',
        summary: 'offline line.update qty 1->3 preserves 10% rev 2 after policy change',
        capturedRateBps: 1000, capturedRevision: 2,
        lines: [{ item: 'p2500', quantity: 1 }],
        edit: { kind: 'line.update', lineIndex: 0, quantity: 3 },
        cashTendered: '10.000',
        expectedSubtotal: '7.500', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '7.500', expectedService: '0.750', expectedTotal: '8.250', expectedChange: '1.750',
        expectPolicyDiff: true,
      },
      {
        code: 'A-09', groupId: 'A2', tenantKey: 'A', source: 'snapshot',
        summary: 'snapshot modifier + fixed 2.000 discount + 5% exclusive tax + 0.500 tip',
        capturedRateBps: 1000, capturedRevision: 2,
        lines: [{ item: 'modExcl9000', quantity: 1, withModifier: true }],
        discount: { type: 'fixed', amount: '2.000', reason: 'Matrix fixed discount' },
        tipAmount: '0.500',
        cashTendered: '10.000',
        expectedSubtotal: '10.000', expectedDiscount: '2.000', expectedTax: '0.400', expectedTip: '0.500',
        expectedBase: '8.000', expectedService: '0.800', expectedTotal: '9.700', expectedChange: '0.300',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'A3',
    label: 'Tenant A 12.50% taxes and percentage discount',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 1250, revision: 4 },
    bills: [
      {
        code: 'A-10', groupId: 'A3', tenantKey: 'A', source: 'local',
        summary: '10.000 untaxed @ 12.50%',
        capturedRateBps: 1250, capturedRevision: 4,
        lines: [{ item: 'p10000', quantity: 1 }],
        cashTendered: '11.250',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.250', expectedTotal: '11.250', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
      {
        code: 'A-11', groupId: 'A3', tenantKey: 'A', source: 'local',
        summary: '10.000 with 5% exclusive tax @ 12.50%',
        capturedRateBps: 1250, capturedRevision: 4,
        lines: [{ item: 'excl10000', quantity: 1 }],
        cashTendered: '12.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.500', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.250', expectedTotal: '11.750', expectedChange: '0.250',
        expectPolicyDiff: false,
      },
      {
        code: 'A-12', groupId: 'A3', tenantKey: 'A', source: 'local',
        summary: '10.500 with 5% inclusive tax excluded from service base @ 12.50%',
        capturedRateBps: 1250, capturedRevision: 4,
        lines: [{ item: 'incl10500', quantity: 1 }],
        cashTendered: '15.000',
        expectedSubtotal: '10.500', expectedDiscount: '0.000', expectedTax: '0.500', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.250', expectedTotal: '11.750', expectedChange: '3.250',
        expectPolicyDiff: false,
      },
      {
        code: 'A-13', groupId: 'A3', tenantKey: 'A', source: 'snapshot',
        summary: 'snapshot 10.000 with 20% discount @ 12.50%',
        capturedRateBps: 1250, capturedRevision: 4,
        lines: [{ item: 'p10000', quantity: 1 }],
        discount: { type: 'percentage', value: '20', reason: 'Matrix percent discount' },
        cashTendered: '10.000',
        expectedSubtotal: '10.000', expectedDiscount: '2.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '8.000', expectedService: '1.000', expectedTotal: '9.000', expectedChange: '1.000',
        expectPolicyDiff: false,
      },
      {
        code: 'A-14', groupId: 'A3', tenantKey: 'A', source: 'snapshot',
        summary: 'snapshot mixed 5% inclusive and 5% exclusive lines @ 12.50%',
        capturedRateBps: 1250, capturedRevision: 4,
        lines: [{ item: 'incl10500', quantity: 1 }, { item: 'excl10000', quantity: 1 }],
        cashTendered: '25.000',
        expectedSubtotal: '20.500', expectedDiscount: '0.000', expectedTax: '1.000', expectedTip: '0.000',
        expectedBase: '20.000', expectedService: '2.500', expectedTotal: '23.500', expectedChange: '1.500',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'A4',
    label: 'Tenant A 7.25% fractional and large bill',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 725, revision: 5 },
    bills: [
      {
        code: 'A-15', groupId: 'A4', tenantKey: 'A', source: 'local',
        summary: 'mixed lines 1.000 + 2.345 @ 7.25% rounds half-up to 0.243',
        capturedRateBps: 725, capturedRevision: 5,
        lines: [{ item: 'p1000', quantity: 1 }, { item: 'p2345', quantity: 1 }],
        cashTendered: '5.000',
        expectedSubtotal: '3.345', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '3.345', expectedService: '0.243', expectedTotal: '3.588', expectedChange: '1.412',
        expectPolicyDiff: false,
      },
      {
        code: 'A-16', groupId: 'A4', tenantKey: 'A', source: 'local',
        summary: 'large bill 50 x 25.000 = 1250.000 @ 7.25%',
        capturedRateBps: 725, capturedRevision: 5,
        lines: [{ item: 'p25000', quantity: 50 }],
        cashTendered: '1400.000',
        expectedSubtotal: '1250.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '1250.000', expectedService: '90.625', expectedTotal: '1340.625', expectedChange: '59.375',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'A5',
    label: 'Tenant A 0.01% minimum valid rate',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 1, revision: 6 },
    bills: [
      {
        code: 'A-17', groupId: 'A5', tenantKey: 'A', source: 'local',
        summary: '50.000 @ minimum 0.01% rounds half-up to 0.005',
        capturedRateBps: 1, capturedRevision: 6,
        lines: [{ item: 'p50000', quantity: 1 }],
        cashTendered: '50.005',
        expectedSubtotal: '50.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '50.000', expectedService: '0.005', expectedTotal: '50.005', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'A6',
    label: 'Tenant A 100% maximum valid rate',
    tenantKey: 'A',
    policy: { enabled: true, rateBps: 10000, revision: 7 },
    bills: [
      {
        code: 'A-18', groupId: 'A6', tenantKey: 'A', source: 'local',
        summary: '0.001 @ maximum 100% yields 0.001 service and 0.002 total',
        capturedRateBps: 10000, capturedRevision: 7,
        lines: [{ item: 'fils1', quantity: 1 }],
        cashTendered: '0.005',
        expectedSubtotal: '0.001', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.001', expectedService: '0.001', expectedTotal: '0.002', expectedChange: '0.003',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'B1',
    label: 'Tenant B 15% unchanged',
    tenantKey: 'B',
    policy: { enabled: true, rateBps: 1500, revision: 1 },
    bills: [
      {
        code: 'B-01', groupId: 'B1', tenantKey: 'B', source: 'local',
        summary: 'isolated tenant B 10.000 @ 15%',
        capturedRateBps: 1500, capturedRevision: 1,
        lines: [{ item: 'p10000', quantity: 1 }],
        cashTendered: '11.500',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.500', expectedTotal: '11.500', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
      {
        code: 'B-02', groupId: 'B1', tenantKey: 'B', source: 'local',
        summary: '3 x 1.111 @ 15% rounds half-up to 0.500',
        capturedRateBps: 1500, capturedRevision: 1,
        lines: [{ item: 'p1111', quantity: 3 }],
        cashTendered: '5.000',
        expectedSubtotal: '3.333', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '3.333', expectedService: '0.500', expectedTotal: '3.833', expectedChange: '1.167',
        expectPolicyDiff: false,
      },
      {
        code: 'B-03', groupId: 'B1', tenantKey: 'B', source: 'local',
        summary: 'offline line.add brings base from 8.000 to 10.000 @ 15%',
        capturedRateBps: 1500, capturedRevision: 1,
        lines: [{ item: 'p4000', quantity: 2 }],
        edit: { kind: 'line.add', item: 'p2000', quantity: 1 },
        cashTendered: '20.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '1.500', expectedTotal: '11.500', expectedChange: '8.500',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'B2',
    label: 'Tenant B 5.50% disabled before sync',
    tenantKey: 'B',
    policy: { enabled: true, rateBps: 550, revision: 2 },
    afterCapture: { enabled: false, rateBps: null, revision: 3 },
    bills: [
      {
        code: 'B-04', groupId: 'B2', tenantKey: 'B', source: 'local',
        summary: '10.000 preserves 5.50% rev 2 after policy disabled at rev 3',
        capturedRateBps: 550, capturedRevision: 2,
        lines: [{ item: 'p10000', quantity: 1 }],
        cashTendered: '11.000',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '0.550', expectedTotal: '10.550', expectedChange: '0.450',
        expectPolicyDiff: true,
      },
      {
        code: 'B-05', groupId: 'B2', tenantKey: 'B', source: 'local',
        summary: '0.010 @ 5.50% rounds half-up to 0.001 after policy disabled',
        capturedRateBps: 550, capturedRevision: 2,
        lines: [{ item: 'fils10', quantity: 1 }],
        cashTendered: '0.020',
        expectedSubtotal: '0.010', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.010', expectedService: '0.001', expectedTotal: '0.011', expectedChange: '0.009',
        expectPolicyDiff: true,
      },
      {
        code: 'B-06', groupId: 'B2', tenantKey: 'B', source: 'snapshot',
        summary: 'snapshot 12.000 with fixed 2.000 discount and 5% exclusive tax @ 5.50%',
        capturedRateBps: 550, capturedRevision: 2,
        lines: [{ item: 'excl12000', quantity: 1 }],
        discount: { type: 'fixed', amount: '2.000', reason: 'Matrix B fixed discount' },
        cashTendered: '15.000',
        expectedSubtotal: '12.000', expectedDiscount: '2.000', expectedTax: '0.500', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '0.550', expectedTotal: '11.050', expectedChange: '3.950',
        expectPolicyDiff: false,
      },
    ],
  },
  {
    id: 'B3',
    label: 'Tenant B 2.75% unchanged',
    tenantKey: 'B',
    policy: { enabled: true, rateBps: 275, revision: 4 },
    bills: [
      {
        code: 'B-07', groupId: 'B3', tenantKey: 'B', source: 'local',
        summary: '7.500 + 2.500 = 10.000 @ 2.75%',
        capturedRateBps: 275, capturedRevision: 4,
        lines: [{ item: 'p7500', quantity: 1 }, { item: 'p2500', quantity: 1 }],
        cashTendered: '10.275',
        expectedSubtotal: '10.000', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '10.000', expectedService: '0.275', expectedTotal: '10.275', expectedChange: '0.000',
        expectPolicyDiff: false,
      },
      {
        code: 'B-08', groupId: 'B3', tenantKey: 'B', source: 'local',
        summary: '0.019 @ 2.75% rounds half-up to 0.001',
        capturedRateBps: 275, capturedRevision: 4,
        lines: [{ item: 'fils19', quantity: 1 }],
        cashTendered: '0.050',
        expectedSubtotal: '0.019', expectedDiscount: '0.000', expectedTax: '0.000', expectedTip: '0.000',
        expectedBase: '0.019', expectedService: '0.001', expectedTotal: '0.020', expectedChange: '0.030',
        expectPolicyDiff: false,
      },
    ],
  },
]

const MATRIX: readonly BillSpec[] = SNAPSHOT_GROUPS.flatMap((group) => group.bills)

const ENV_KEYS = [
  'DATABASE_APP_ROLE',
  'NEXT_PUBLIC_BASE_DOMAIN',
  'POS_OFFLINE_SIGNING_ID',
  'POS_OFFLINE_SIGNING_KEY',
  'POS_OFFLINE_PUBLIC_KEYS',
  'POS_OFFLINE_RECOVERY_ID',
  'POS_OFFLINE_RECOVERY_PUBLIC',
  'POS_OFFLINE_RECOVERY_KEY',
] as const

const originalFetch = global.fetch
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalEnv = new Map<string, string | undefined>()

let pg: PGlite
let tenantContexts: Record<TenantKey, TenantContext>
const openDbs: IDBDatabase[] = []
const recorded = new Map<string, RecordedBill>()
let sampleTenantACapturedBatch: CapturedSyncPayload | null = null
let sampleTenantADeviceId: string | null = null
let sampleTenantBRegister: TenantRegister | null = null

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function loginTenant(t: Pick<TenantContext, 'userId' | 'tenantId' | 'slug'>) {
  login(t.userId, t.tenantId, 'owner', { tenantSlug: t.slug })
}

function callTenant<T extends Record<string, string>>(
  t: Pick<TenantContext, 'origin' | 'clientIp'>,
  fn: (request: Request, ctx: { params: Promise<T> }) => Promise<Response>,
  body: unknown,
  params = {} as T,
  key = crypto.randomUUID(),
) {
  return fn(
    new Request(t.origin + '/api/pos/offline', {
      method: 'POST',
      headers: {
        host: new URL(t.origin).host,
        origin: t.origin,
        'x-forwarded-for': t.clientIp,
        'Idempotency-Key': key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  )
}

async function proveTenant(t: TenantRegister, body: Record<string, string>) {
  const response = await callTenant(t, challengeRoute, body)
  const data = await response.json() as { challenge?: string; challengeId?: string }
  if (!response.ok || !data.challenge || !data.challengeId) {
    throw new Error('Challenge failed: ' + JSON.stringify(data))
  }
  const deviceProof = sign('sha256', Buffer.from(data.challenge), {
    key: t.deviceKey.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url')
  return { challenge: data.challenge, challengeId: data.challengeId, deviceProof }
}

function connectTenant(t: TenantRegister, capturedPayloads: CapturedSyncPayload[]) {
  loginTenant(t)
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: () => JSON.stringify(partitionKey(t.q.scope)) },
    configurable: true,
  })
  global.fetch = async (path, init) => {
    loginTenant(t)
    const url = String(path)
    if (url === '/api/auth/session') {
      return Response.json({ user: { id: t.q.scope.userId, tenantId: t.q.scope.tenantId } })
    }
    if (url.includes('/actions?')) {
      return actionsRoute(new Request(t.origin + url, {
        headers: {
          host: new URL(t.origin).host,
          origin: t.origin,
          'x-forwarded-for': t.clientIp,
        },
      }))
    }
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>
    if (url.endsWith('/challenges')) {
      return callTenant(t, challengeRoute, body)
    }
    if (url.endsWith('/sync')) {
      capturedPayloads.push(structuredClone({
        formatVersion: body.formatVersion as number,
        deviceId: body.deviceId as string,
        currentGrantId: body.currentGrantId as string,
        chains: body.chains as Array<Record<string, unknown>>,
        actions: body.actions as CapturedSyncPayload['actions'],
      }))
      const res = await callTenant(t, syncRoute, body)
      if (!res.ok) {
        const errPayload = await res.clone().json().catch(() => ({})) as { error?: unknown; code?: unknown }
        throw new Error(`Sync failed: status=${res.status} code=${String(errPayload.code ?? errPayload.error ?? 'UNKNOWN')}`)
      }
      return res
    }
    throw new Error('Unexpected fetch path: ' + url)
  }
}

async function setTenantPolicy(t: Pick<TenantContext, 'tenantId'>, policy: PolicyState) {
  await pg.query(
    `update tenants
     set service_charge_enabled=$1, service_charge_rate_bps=$2,
         service_charge_revision=$3, service_charge_updated_at=now()
     where id=$4`,
    [policy.enabled, policy.enabled ? policy.rateBps : null, policy.revision, t.tenantId],
  )
}

async function refreshTenantSnapshot(t: TenantRegister): Promise<{ snapshotId: string; content: SnapshotContent; manifest: string }> {
  loginTenant(t)
  const response = await callTenant(t, snapshotRoute, {
    deviceId: t.deviceId,
    grantId: t.grantId,
    grant: t.token,
    openingId: t.openingId,
    ...await proveTenant(t, { deviceId: t.deviceId, purpose: 'prepare' }),
  })
  if (!response.ok) throw new Error('Snapshot failed: ' + await response.text())
  const data = await response.json() as { snapshotId: string; content: SnapshotContent; manifest: string }
  t.q.snapshotId = data.snapshotId
  t.q.evidence = { manifest: data.manifest, prices: data.content.prices }
  t.q.service = parseOfflineServicePolicy(data.content.servicePolicy)
  const tx = t.db.transaction(['authority'], 'readwrite')
  tx.objectStore('authority').put({ snapshotId: data.snapshotId }, partitionKey(t.q.scope))
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('authority write aborted'))
  })
  return data
}

async function seedLedgerWithTax(tenantRef: { tenantId: string }): Promise<{ incomeAccountId: string; taxAccountId: string }> {
  const created = await ledger({ pg, a: tenantRef }, true, CURRENCY)
  const taxAccountId = crypto.randomUUID()
  await pg.query(
    `insert into chart_of_accounts
       (id, tenant_id, name, account_number, root_type, account_type, is_active, currency)
     values ($1,$2,'VAT Payable','2200','liability','tax',true,$3)`,
    [taxAccountId, tenantRef.tenantId, CURRENCY],
  )
  await pg.query(
    'update accounting_settings set default_tax_account_id=$1 where tenant_id=$2',
    [taxAccountId, tenantRef.tenantId],
  )
  return { incomeAccountId: created.accounts.income, taxAccountId }
}

async function seedTaxTemplate(tenantId: string, name: string, rate: string, includedInPrice: boolean) {
  const templateId = crypto.randomUUID()
  await pg.query(
    'insert into tax_templates (id, tenant_id, name, is_active) values ($1,$2,$3,true)',
    [templateId, tenantId, name],
  )
  await pg.query(
    `insert into tax_template_items (tenant_id, tax_template_id, tax_name, rate, included_in_price)
     values ($1,$2,$3,$4,$5)`,
    [tenantId, templateId, name, rate, includedInPrice],
  )
  return templateId
}

async function seedTenantItems(tenantId: string, exclTaxId: string, inclTaxId: string | null): Promise<Record<ItemKey, SeededItem>> {
  const modGroupId = crypto.randomUUID()
  const modId = crypto.randomUUID()
  const modPrice = '1.000'
  await pg.query(
    'insert into modifier_groups (id, tenant_id, name, is_active) values ($1,$2,$3,true)',
    [modGroupId, tenantId, 'Extras'],
  )
  await pg.query(
    'insert into modifiers (id, tenant_id, group_id, name, price, is_active) values ($1,$2,$3,$4,$5,true)',
    [modId, tenantId, modGroupId, 'Extra Cheese', modPrice],
  )

  const defs: Array<{ key: ItemKey; price: string; taxTemplateId: string | null; attachMod: boolean }> = [
    { key: 'fils1', price: '0.001', taxTemplateId: null, attachMod: false },
    { key: 'fils4', price: '0.004', taxTemplateId: null, attachMod: false },
    { key: 'fils5', price: '0.005', taxTemplateId: null, attachMod: false },
    { key: 'fils10', price: '0.010', taxTemplateId: null, attachMod: false },
    { key: 'fils19', price: '0.019', taxTemplateId: null, attachMod: false },
    { key: 'p1000', price: '1.000', taxTemplateId: null, attachMod: false },
    { key: 'p1111', price: '1.111', taxTemplateId: null, attachMod: false },
    { key: 'p1333', price: '1.333', taxTemplateId: null, attachMod: false },
    { key: 'p2000', price: '2.000', taxTemplateId: null, attachMod: false },
    { key: 'p2345', price: '2.345', taxTemplateId: null, attachMod: false },
    { key: 'p2500', price: '2.500', taxTemplateId: null, attachMod: false },
    { key: 'p4000', price: '4.000', taxTemplateId: null, attachMod: false },
    { key: 'p5000', price: '5.000', taxTemplateId: null, attachMod: false },
    { key: 'p7500', price: '7.500', taxTemplateId: null, attachMod: false },
    { key: 'p10000', price: '10.000', taxTemplateId: null, attachMod: false },
    { key: 'p12000', price: '12.000', taxTemplateId: null, attachMod: false },
    { key: 'p25000', price: '25.000', taxTemplateId: null, attachMod: false },
    { key: 'p50000', price: '50.000', taxTemplateId: null, attachMod: false },
    { key: 'excl10000', price: '10.000', taxTemplateId: exclTaxId, attachMod: false },
    { key: 'excl12000', price: '12.000', taxTemplateId: exclTaxId, attachMod: false },
    { key: 'incl10500', price: '10.500', taxTemplateId: inclTaxId, attachMod: false },
    { key: 'modPlain9000', price: '9.000', taxTemplateId: null, attachMod: true },
    { key: 'modExcl9000', price: '9.000', taxTemplateId: exclTaxId, attachMod: true },
  ]

  const result = {} as Record<ItemKey, SeededItem>
  for (const def of defs) {
    const id = crypto.randomUUID()
    const name = 'Matrix-' + def.key
    await pg.query(
      `insert into items (id, tenant_id, name, sku, selling_price, cost_price, tax_template_id, track_stock, is_active, is_gift_card)
       values ($1,$2,$3,$4,$5,'0.000',$6,false,true,false)`,
      [id, tenantId, name, 'SC005-' + tenantId.slice(0, 4) + '-' + def.key, def.price, def.taxTemplateId],
    )
    if (def.attachMod) {
      await pg.query(
        'insert into modifier_group_items (tenant_id, modifier_group_id, item_id) values ($1,$2,$3)',
        [tenantId, modGroupId, id],
      )
    }
    result[def.key] = {
      id,
      name,
      price: def.price,
      taxTemplateId: def.taxTemplateId,
      modifierId: def.attachMod ? modId : null,
      modifierPrice: def.attachMod ? modPrice : '0.000',
    }
  }
  return result
}

async function seedTenantContext(params: {
  key: TenantKey
  slug: string
  clientIp: string
  tenantId: string
  branchId: string
  warehouseId: string
  openingId: string
  posProfileId: string
  userId: string
  rsaPublicJwk: JsonWebKey
}): Promise<TenantContext> {
  const origin = 'https://' + params.slug + '.test'
  const [{ id: activityId }] = (await pg.query<{ id: string }>(
    'select activity_id as id from branches where tenant_id=$1 and id=$2',
    [params.tenantId, params.branchId],
  )).rows
  const { incomeAccountId, taxAccountId } = await seedLedgerWithTax({ tenantId: params.tenantId })
  const exclTaxId = await seedTaxTemplate(params.tenantId, 'VAT 5% Excl', '5.00', false)
  const inclTaxId = params.key === 'A'
    ? await seedTaxTemplate(params.tenantId, 'VAT 5% Incl', '5.00', true)
    : null
  const items = await seedTenantItems(params.tenantId, exclTaxId, inclTaxId)
  return { ...params, origin, activityId, incomeAccountId, taxAccountId, items }
}

async function enrollGroupRegister(ctx: TenantContext, label: string): Promise<TenantRegister> {
  const deviceKey = pair()
  const partial: TenantRegister = {
    key: ctx.key,
    slug: ctx.slug,
    origin: ctx.origin,
    clientIp: ctx.clientIp,
    tenantId: ctx.tenantId,
    branchId: ctx.branchId,
    warehouseId: ctx.warehouseId,
    openingId: ctx.openingId,
    posProfileId: ctx.posProfileId,
    activityId: ctx.activityId,
    userId: ctx.userId,
    incomeAccountId: ctx.incomeAccountId,
    taxAccountId: ctx.taxAccountId,
    deviceId: '',
    installationId: '',
    grantId: '',
    token: '',
    receiptPrefix: '',
    deviceKey,
    db: null as unknown as IDBDatabase,
    q: null as unknown as QueueContext,
    items: ctx.items,
  }
  loginTenant(partial)
  const target = { branchId: ctx.branchId, posProfileId: ctx.posProfileId }
  const enrollProof = await proveTenant(partial, {
    purpose: 'enroll',
    ...target,
    keyThumbprint: deviceKey.keyThumbprint,
  })
  const enrollRes = await callTenant(partial, registerRoute, {
    ...target,
    label: 'Counter-' + label,
    publicKey: deviceKey.jwk,
    ...enrollProof,
  })
  if (enrollRes.status !== 201) {
    const errPayload = await enrollRes.clone().json().catch(() => ({})) as { error?: unknown; code?: unknown }
    throw new Error(`Enroll failed for ${label}: status=${enrollRes.status} code=${String(errPayload.code ?? errPayload.error ?? 'UNKNOWN')}`)
  }
  const enrolled = await enrollRes.json() as {
    deviceId: string
    installationId: string
    receiptPrefix: string
  }
  const grantId = crypto.randomUUID()
  const scope = {
    tenantId: ctx.tenantId,
    branchId: ctx.branchId,
    deviceId: enrolled.deviceId,
    posProfileId: ctx.posProfileId,
    openingId: ctx.openingId,
    userId: ctx.userId,
    membershipId: null,
    warehouseId: ctx.warehouseId,
    activityId: ctx.activityId,
  }
  const now = Math.floor(Date.now() / 1000)
  const token = signed(ctx.origin, 'offline-pos', {
    ...scope,
    jti: grantId,
    deviceId: enrolled.deviceId,
    installationId: enrolled.installationId,
    grantVersion: 1,
    deviceKeyThumbprint: deviceKey.keyThumbprint,
    iat: now,
    exp: now + 86400,
    allowedActions: [...OFFLINE_ACTIONS],
  }).token
  await pg.query(
    `with c as (
       insert into pos_offline_credentials
         (tenant_id,branch_id,device_id,user_id,credential_id,public_key,algorithm,user_handle,rp_id,origin)
       select tenant_id,branch_id,id,enrolled_by,id::text,'x',-7,'h',$7,$1
       from pos_offline_devices where tenant_id=$2 and id=$3 returning *
     )
     insert into pos_offline_grants
       (id,tenant_id,branch_id,device_id,user_id,credential_id,credential_version,grant_version,signing_key_id,grant_digest,permissions,idle_minutes,expires_at)
     select $4,tenant_id,branch_id,device_id,user_id,id,1,1,'current',$5,$6,5,now()+interval '24 hours' from c`,
    [ctx.origin, ctx.tenantId, enrolled.deviceId, grantId, sha256(token), JSON.stringify(OFFLINE_ACTIONS), new URL(ctx.origin).hostname],
  )

  const { db, q: local } = await localRegister()
  openDbs.push(db)
  const signingKey = await crypto.subtle.importKey(
    'jwk',
    deviceKey.privateKey.export({ format: 'jwk' }),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  )
  const partitionScope = {
    tenantId: ctx.tenantId,
    userId: ctx.userId,
    branchId: ctx.branchId,
    activityId: ctx.activityId,
    posProfileId: ctx.posProfileId,
    deviceId: enrolled.deviceId,
  }
  const q: QueueContext = {
    ...local,
    allowedActions: [...OFFLINE_ACTIONS],
    scope: partitionScope,
    installationId: enrolled.installationId,
    grantId,
    openingId: ctx.openingId,
    warehouseId: ctx.warehouseId,
    membershipId: null,
    grant: token,
    signingKey,
    cashEnabled: true,
    receiptPrefix: enrolled.receiptPrefix,
    recovery: ctx.rsaPublicJwk,
    recoveryId: 'archive',
    snapshotId: crypto.randomUUID(),
    evidence: {},
  }
  const tx = db.transaction(['installation', 'authority'], 'readwrite')
  tx.objectStore('installation').put(
    { deviceId: enrolled.deviceId, counters: { device: 0, receipt: 0 }, revision: 0 },
    [ctx.tenantId, enrolled.installationId],
  )
  tx.objectStore('authority').put({ snapshotId: q.snapshotId }, partitionKey(partitionScope))
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('installation init aborted'))
  })

  return {
    ...partial,
    deviceId: enrolled.deviceId,
    installationId: enrolled.installationId,
    grantId,
    token,
    receiptPrefix: enrolled.receiptPrefix,
    db,
    q,
  }
}

async function createTable(t: TenantRegister, label: string): Promise<string> {
  const id = crypto.randomUUID()
  await pg.query(
    'insert into restaurant_tables (id, tenant_id, name) values ($1,$2,$3)',
    [id, t.tenantId, label + '-' + id.slice(0, 6)],
  )
  return id
}

async function seedSnapshotOrder(t: TenantRegister, spec: BillSpec): Promise<{ orderId: string; tableId: string }> {
  const orderId = crypto.randomUUID()
  const tableId = await createTable(t, spec.code)
  const discountType = spec.discount?.type ?? null
  const discountValue = spec.discount?.type === 'fixed'
    ? spec.discount.amount
    : spec.discount?.type === 'percentage'
      ? spec.discount.value
      : null
  const discountReason = spec.discount?.reason ?? null
  await pg.query(
    `insert into restaurant_orders (
       id, tenant_id, branch_id, table_id, order_no, status, order_type,
       subtotal, discount_type, discount_value, discount_amount, discount_reason,
       tax_amount, tip_amount, total,
       service_policy_revision, service_rate_bps, service_base, service_amount, service_currency
     ) values ($1,$2,$3,$4,$5,'open','dine_in',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
    [
      orderId, t.tenantId, t.branchId, tableId, 'SC005-' + spec.code,
      spec.expectedSubtotal, discountType, discountValue, spec.expectedDiscount, discountReason,
      spec.expectedTax, spec.expectedTip, spec.expectedTotal,
      spec.capturedRevision, spec.capturedRateBps, spec.expectedBase, spec.expectedService, CURRENCY,
    ],
  )
  await pg.query(
    "update restaurant_tables set status='occupied', current_order_id=$1 where tenant_id=$2 and id=$3",
    [orderId, t.tenantId, tableId],
  )
  for (const line of spec.lines) {
    const item = t.items[line.item]
    const useMod = line.withModifier === true && item.modifierId !== null
    const unitPrice = useMod ? addMoney(item.price, item.modifierPrice, CURRENCY) : item.price
    const modifiers = useMod
      ? JSON.stringify([{ id: item.modifierId, name: 'Extra Cheese', price: item.modifierPrice }])
      : '[]'
    await pg.query(
      `insert into restaurant_order_items (id, tenant_id, order_id, item_id, item_name, quantity, unit_price, modifiers)
       values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)`,
      [crypto.randomUUID(), t.tenantId, orderId, item.id, item.name, line.quantity, unitPrice, modifiers],
    )
  }
  return { orderId, tableId }
}

function rulesFromSnapshot(content: SnapshotContent, t: TenantRegister, spec: BillSpec): CashRules {
  return {
    currency: CURRENCY,
    menu: content.menu,
    links: content.links,
    taxes: content.taxes,
    allowDiscountChange: content.rules.allowDiscountChange,
    maxDiscountPercent: content.rules.maxDiscountPercent,
    cashTendered: spec.cashTendered,
    ...(spec.tipAmount ? { tipAmount: spec.tipAmount } : {}),
    service: t.q.service,
  }
}

async function tenantCounts(t: Pick<TenantContext, 'tenantId'>): Promise<TenantCounts> {
  const [row] = (await pg.query<TenantCounts>(
    `select
       (select count(*)::int from sales where tenant_id=$1) as sales,
       (select count(*)::int from sale_items where tenant_id=$1 and line_kind='service_charge') as "serviceSaleLines",
       (select count(*)::int from payments where tenant_id=$1) as payments,
       (select count(*)::int from gl_entries where tenant_id=$1) as "glEntries",
       (select count(*)::int from gl_entries where tenant_id=$1 and line_kind='service_charge') as "glServiceLines",
       (select coalesce(sum(debit), 0::numeric)::numeric(16,3)::text from gl_entries where tenant_id=$1) as "glDebit",
       (select coalesce(sum(credit), 0::numeric)::numeric(16,3)::text from gl_entries where tenant_id=$1) as "glCredit",
       (select coalesce(sum(service_amount), 0::numeric)::numeric(16,3)::text from sales where tenant_id=$1) as "serviceSalesSum",
       (select coalesce(sum(total), 0::numeric)::numeric(16,3)::text from sale_items where tenant_id=$1 and line_kind='service_charge') as "serviceSaleLinesSum",
       (select coalesce(sum(credit), 0::numeric)::numeric(16,3)::text from gl_entries where tenant_id=$1 and line_kind='service_charge') as "serviceGlCreditSum",
       (select count(*)::int from restaurant_orders where tenant_id=$1 and order_type='dine_in') as orders,
       (select count(*)::int from pos_offline_actions where tenant_id=$1) as actions,
       (select count(*)::int from pos_offline_action_events where tenant_id=$1 and event_type='service_policy_diff') as "policyDiffEvents"`,
    [t.tenantId],
  )).rows
  return row
}

beforeAll(async () => {
  for (const key of ENV_KEYS) originalEnv.set(key, process.env[key])
  process.env.DATABASE_APP_ROLE = 'app_user'
  process.env.NEXT_PUBLIC_BASE_DOMAIN = 'test'

  const base = await setup()
  pg = base.pg

  const serverSigner = pair()
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.POS_OFFLINE_SIGNING_ID = 'current'
  process.env.POS_OFFLINE_SIGNING_KEY = serverSigner.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  process.env.POS_OFFLINE_PUBLIC_KEYS = JSON.stringify({ current: serverSigner.jwk })
  process.env.POS_OFFLINE_RECOVERY_ID = 'archive'
  process.env.POS_OFFLINE_RECOVERY_PUBLIC = rsa.publicKey.export({ format: 'pem', type: 'spki' }).toString()
  process.env.POS_OFFLINE_RECOVERY_KEY = rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
  const rsaPublicJwk = rsa.publicKey.export({ format: 'jwk' })

  const tenantA = await seedTenantContext({
    key: 'A',
    slug: 'kitchen-a',
    clientIp: '198.51.100.10',
    tenantId: base.a.tenantId,
    branchId: base.openings[0].branchId,
    warehouseId: base.openings[0].warehouseId,
    openingId: base.openings[0].id,
    posProfileId: base.openings[0].posProfileId,
    userId: base.cashier,
    rsaPublicJwk,
  })
  const tenantB = await seedTenantContext({
    key: 'B',
    slug: 'kitchen-b',
    clientIp: '198.51.100.20',
    tenantId: base.b.tenantId,
    branchId: base.openings[3].branchId,
    warehouseId: base.openings[3].warehouseId,
    openingId: base.openings[3].id,
    posProfileId: base.openings[3].posProfileId,
    userId: base.foreign,
    rsaPublicJwk,
  })
  tenantContexts = { A: tenantA, B: tenantB }
}, 180000)

afterAll(async () => {
  global.fetch = originalFetch
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
  for (const key of ENV_KEYS) {
    const previous = originalEnv.get(key)
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
  for (const db of openDbs) db.close()
  await pg?.close()
})

describe('SC-005 offline KWD cash service-charge matrix', () => {
  it.each(SNAPSHOT_GROUPS)('syncs and replays $label', async (group) => {
    const ctx = tenantContexts[group.tenantKey]
    const other = tenantContexts[group.tenantKey === 'A' ? 'B' : 'A']
    const otherBefore = await tenantCounts(other)

    await setTenantPolicy(ctx, group.policy)

    // Isolate every group on its own enrolled register and IndexedDB partition
    // so an action conflict in one group never contaminates later groups.
    const t = await enrollGroupRegister(ctx, group.id)
    if (group.id === 'B1' && !sampleTenantBRegister) {
      sampleTenantBRegister = t
    }

    const seededSnapshots = new Map<string, { orderId: string; tableId: string }>()
    for (const spec of group.bills) {
      if (spec.source === 'snapshot') {
        seededSnapshots.set(spec.code, await seedSnapshotOrder(t, spec))
      }
    }

    const snapshot = await refreshTenantSnapshot(t)
    const expectedRate = group.policy.enabled ? (group.policy.rateBps ?? 0) : 0
    expect(snapshot.content.serviceEvidenceVersion).toBe(1)
    expect(parseOfflineServicePolicy(snapshot.content.servicePolicy)).toEqual({
      version: 1,
      enabled: expectedRate > 0,
      percentage: formatServicePercentage(expectedRate),
      rateBps: expectedRate,
      revision: group.policy.revision,
      currency: CURRENCY,
      eligible: true,
    })

    const prepared = new Map<string, {
      spec: BillSpec
      clientOrderId: string
      tableId: string
      orderActionId: string | null
      saleActionId: string
      capturedService: string
      capturedTotal: string
    }>()

    for (const spec of group.bills) {
      // Cross-check the hardcoded oracle against the shared exact minor-unit formula.
      expect(fromMinor(serviceChargeMinor(toMinor(spec.expectedBase, CURRENCY), spec.capturedRateBps), CURRENCY))
        .toBe(spec.expectedService)
      const expectedLineSubtotal = spec.lines.reduce((acc, line) => {
        const item = t.items[line.item]
        const unit = line.withModifier && item.modifierId
          ? addMoney(item.price, item.modifierPrice, CURRENCY)
          : item.price
        return addMoney(acc, mulMoney(unit, String(line.quantity), CURRENCY), CURRENCY)
      }, '0.000')
      const expectedFinalSubtotal = spec.edit?.kind === 'line.update'
        ? mulMoney(t.items[spec.lines[spec.edit.lineIndex].item].price, String(spec.edit.quantity), CURRENCY)
        : spec.edit?.kind === 'line.add'
          ? addMoney(expectedLineSubtotal, mulMoney(t.items[spec.edit.item].price, String(spec.edit.quantity), CURRENCY), CURRENCY)
          : expectedLineSubtotal
      expect(expectedFinalSubtotal).toBe(spec.expectedSubtotal)
      if (spec.discount?.type === 'percentage') {
        expect(percentOf(spec.expectedSubtotal, spec.discount.value, CURRENCY)).toBe(spec.expectedDiscount)
      }
      expect(subMoney(spec.cashTendered, spec.expectedTotal, CURRENCY)).toBe(spec.expectedChange)

      let bill: LocalBill
      let tableId: string
      let orderActionId: string | null = null

      if (spec.source === 'local') {
        tableId = await createTable(t, spec.code)
        const localLines: LocalLine[] = spec.lines.map((line) => {
          const item = t.items[line.item]
          const useMod = line.withModifier === true && item.modifierId !== null
          return {
            id: crypto.randomUUID(),
            itemId: item.id,
            itemName: item.name,
            quantity: line.quantity,
            unitPrice: useMod ? addMoney(item.price, item.modifierPrice, CURRENCY) : item.price,
            ...(useMod ? { modifiers: [{ id: item.modifierId! }] } : {}),
          }
        })
        const createItems = localLines.map((line) => ({
          id: line.id,
          itemId: line.itemId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          ...(line.modifiers ? { modifiers: line.modifiers.map(({ id }) => ({ id })) } : {}),
        }))
        const draft: LocalBill = {
          clientOrderId: crypto.randomUUID(),
          localRevision: 0,
          orderType: 'dine_in',
          tableId,
          items: localLines,
        }
        bill = await accept(t.db, t.q, draft, 'order.create', {
          orderType: 'dine_in',
          tableId,
          items: createItems,
        })
        orderActionId = bill.tail ?? null
        expect(orderActionId).toEqual(expect.any(String))

        if (spec.edit?.kind === 'line.update') {
          const { lineIndex, quantity } = spec.edit
          const target = bill.items[lineIndex]
          bill = await accept(
            t.db,
            t.q,
            {
              ...bill,
              items: bill.items.map((item, idx) => (
                idx === lineIndex ? { ...item, quantity } : item
              )),
            },
            'line.update',
            { id: target.id, quantity },
          )
        } else if (spec.edit?.kind === 'line.add') {
          const extra = t.items[spec.edit.item]
          const newLine: LocalLine = {
            id: crypto.randomUUID(),
            itemId: extra.id,
            itemName: extra.name,
            quantity: spec.edit.quantity,
            unitPrice: extra.price,
          }
          bill = await accept(
            t.db,
            t.q,
            { ...bill, items: [...bill.items, newLine] },
            'line.add',
            { id: newLine.id, itemId: newLine.itemId, quantity: newLine.quantity, unitPrice: newLine.unitPrice },
          )
        }
      } else {
        const seeded = seededSnapshots.get(spec.code)!
        tableId = seeded.tableId
        const row = snapshot.content.bills.find((entry) => entry.id === seeded.orderId)
        if (!row) throw new Error('Snapshot missing order for ' + spec.code)
        // Mirror src/lib/pos/offline/local.ts: require all five snapshot service
        // fields, keep all runtime fields from row (including tableId), and
        // explicitly override the narrowed service fields.
        if (
          row.servicePolicyRevision === null || row.servicePolicyRevision === undefined ||
          row.serviceRateBps === null || row.serviceRateBps === undefined ||
          row.serviceBase === null || row.serviceBase === undefined ||
          row.serviceAmount === null || row.serviceAmount === undefined ||
          row.serviceCurrency === null || row.serviceCurrency === undefined
        ) {
          throw new Error('Snapshot order missing service snapshot for ' + spec.code)
        }
        bill = {
          ...row,
          clientOrderId: row.id,
          restaurantOrderId: row.id,
          localRevision: 0,
          confirmedVersion: row.updatedAt,
          serviceState: 'applied',
          serviceRateBps: row.serviceRateBps,
          servicePolicyRevision: String(row.servicePolicyRevision),
          serviceCurrency: row.serviceCurrency,
          serviceBase: row.serviceBase,
          serviceAmount: row.serviceAmount,
        }
      }

      const quote = quoteCash(bill, rulesFromSnapshot(snapshot.content, t, spec))
      expect(quote.currency).toBe(CURRENCY)
      expect(quote.amount).toBe(spec.expectedTotal)
      expect(quote.cashRetained).toBe(spec.expectedTotal)
      expect(quote.change).toBe(spec.expectedChange)
      expect(quote.service).toMatchObject({
        base: spec.expectedBase,
        amount: spec.expectedService,
        rateBps: spec.capturedRateBps,
        policyRevision: String(spec.capturedRevision),
        currency: CURRENCY,
        removed: false,
      })
      expect(quote.request).toMatchObject({
        subtotal: spec.expectedSubtotal,
        discount: spec.expectedDiscount,
        tax: spec.expectedTax,
        tipAmount: spec.expectedTip,
        serviceBase: spec.expectedBase,
        serviceAmount: spec.expectedService,
        serviceRateBps: spec.capturedRateBps,
        servicePolicyRevision: String(spec.capturedRevision),
        total: spec.expectedTotal,
      })

      const savedPrepared = await prepareCash(t.db, t.q, bill, quote)
      const saleActionId = savedPrepared.tail!
      await confirmCash(t.db, t.q, saleActionId)

      prepared.set(spec.code, {
        spec,
        clientOrderId: bill.clientOrderId,
        tableId,
        orderActionId,
        saleActionId,
        capturedService: quote.service!.amount,
        capturedTotal: quote.amount,
      })
    }

    if (group.afterCapture) {
      await setTenantPolicy(t, group.afterCapture)
    }

    const capturedPayloads: CapturedSyncPayload[] = []
    connectTenant(t, capturedPayloads)
    await syncOnce(t.db, t.q, new AbortController().signal)
    await syncOnce(t.db, t.q, new AbortController().signal)
    expect(capturedPayloads).toHaveLength(2)
    if (group.id === 'A1' && !sampleTenantACapturedBatch) {
      sampleTenantACapturedBatch = capturedPayloads[0]
      sampleTenantADeviceId = t.deviceId
    }

    const beforeReplayCounts = await tenantCounts(t)
    const allLocalReceiptsBefore = await receipts(t.db, t.q)
    const localStateBefore = await restore(t.db, t.q)
    const codeByClientOrderId = new Map(
      [...prepared.values()].map((entry) => [entry.clientOrderId, entry.spec.code]),
    )
    const unconfirmed = localStateBefore.actions
      .filter((action) => action.state !== 'confirmed')
      .map((action) => ({
        code: codeByClientOrderId.get(action.clientOrderId) ?? 'unknown',
        operation: action.operation,
        state: action.state,
        reason: action.reason ?? null,
      }))
    expect(unconfirmed).toEqual([])

    const replaySaleIds = new Map<string, string[]>()
    for (const p of prepared.values()) replaySaleIds.set(p.spec.code, [])

    const expectedSaleIdByOrder = new Map<string, string>()
    const expectedOrderIdByClient = new Map<string, string>()
    for (const p of prepared.values()) {
      const sales = (await pg.query<{ id: string }>(
        `select s.id from sales s
         join restaurant_orders o on o.tenant_id=s.tenant_id and o.id=s.restaurant_order_id
         where s.tenant_id=$1 and (o.client_order_id=$2 or o.id=$2)`,
        [t.tenantId, p.clientOrderId],
      )).rows
      expect(sales).toHaveLength(1)
      expectedSaleIdByOrder.set(p.clientOrderId, sales[0].id)
      const [order] = (await pg.query<{ id: string }>(
        'select id from restaurant_orders where tenant_id=$1 and (client_order_id=$2 or id=$2)',
        [t.tenantId, p.clientOrderId],
      )).rows
      expectedOrderIdByClient.set(p.clientOrderId, order.id)
    }

    // Real 2x server replay of every captured sync batch (create/edit/sale and order.complete).
    loginTenant(t)
    for (let round = 0; round < 2; round += 1) {
      for (const payload of capturedPayloads) {
        const res = await callTenant(t, syncRoute, {
          ...payload,
          ...await proveTenant(t, { deviceId: t.deviceId, purpose: 'sync' }),
        })
        expect(res.status).toBe(200)
        const json = await res.json() as { results: SyncResultRow[] }
        expect(json.results).toHaveLength(payload.actions.length)
        for (const action of payload.actions) {
          const row = json.results.find((entry) => entry.actionId === action.actionId)
          expect(row).toMatchObject({
            actionId: action.actionId,
            outcome: 'replayed',
            reason: null,
            restaurantOrderId: expectedOrderIdByClient.get(action.clientOrderId),
          })
          if (action.operation === 'sale.create' || action.operation === 'order.complete') {
            const expectedSaleId = expectedSaleIdByOrder.get(action.clientOrderId)!
            expect(row!.saleId).toBe(expectedSaleId)
            const matched = [...prepared.values()].find((entry) => entry.clientOrderId === action.clientOrderId)!
            replaySaleIds.get(matched.spec.code)!.push(row!.saleId!)
          }
        }
      }
    }

    const afterReplayCounts = await tenantCounts(t)
    expect(afterReplayCounts).toEqual(beforeReplayCounts)
    const allLocalReceiptsAfter = await receipts(t.db, t.q)
    expect(allLocalReceiptsAfter).toHaveLength(allLocalReceiptsBefore.length)

    for (const p of prepared.values()) {
      const { spec } = p
      const saleId = expectedSaleIdByOrder.get(p.clientOrderId)!
      const orderId = expectedOrderIdByClient.get(p.clientOrderId)!
      const positiveService = toMinor(spec.expectedService, CURRENCY) > ZERO
      const positiveTax = toMinor(spec.expectedTax, CURRENCY) > ZERO

      const salesRows = (await pg.query<{
        id: string
        subtotal: string
        discount_amount: string
        tax_amount: string
        tip_amount: string | null
        total: string
        paid_amount: string
        offline_receipt_no: string
        service_policy_revision: number | null
        service_rate_bps: number | null
        service_base: string | null
        service_amount: string | null
        service_removal_id: string | null
      }>(
        `select id, subtotal, discount_amount, tax_amount, tip_amount, total, paid_amount,
           offline_receipt_no, service_policy_revision, service_rate_bps,
           service_base, service_amount, service_removal_id
         from sales where tenant_id=$1 and restaurant_order_id=$2`,
        [t.tenantId, orderId],
      )).rows
      expect(salesRows).toHaveLength(1)
      const sale = salesRows[0]
      expect(sale).toMatchObject({
        id: saleId,
        subtotal: spec.expectedSubtotal,
        discount_amount: spec.expectedDiscount,
        tax_amount: spec.expectedTax,
        tip_amount: spec.expectedTip,
        total: spec.expectedTotal,
        paid_amount: spec.expectedTotal,
        service_policy_revision: spec.capturedRevision,
        service_rate_bps: spec.capturedRateBps,
        service_base: spec.expectedBase,
        service_amount: spec.expectedService,
        service_removal_id: null,
      })
      expect(toMinor(sale.service_amount!, CURRENCY) - toMinor(p.capturedService, CURRENCY)).toBe(ZERO)

      const [orderRow] = (await pg.query<{
        status: string
        sale_id: string
        total: string
        service_policy_revision: number | null
        service_rate_bps: number | null
        service_base: string | null
        service_amount: string | null
      }>(
        `select status, sale_id, total, service_policy_revision, service_rate_bps, service_base, service_amount
         from restaurant_orders where tenant_id=$1 and id=$2`,
        [t.tenantId, orderId],
      )).rows
      expect(orderRow).toEqual({
        status: 'completed',
        sale_id: saleId,
        total: spec.expectedTotal,
        service_policy_revision: spec.capturedRevision,
        service_rate_bps: spec.capturedRateBps,
        service_base: spec.expectedBase,
        service_amount: spec.expectedService,
      })

      const serviceSaleLines = (await pg.query<{ item_id: string | null; total: string; line_kind: string }>(
        `select item_id, total, line_kind from sale_items
         where tenant_id=$1 and sale_id=$2 and line_kind='service_charge'`,
        [t.tenantId, saleId],
      )).rows
      expect(serviceSaleLines).toEqual(
        positiveService ? [{ item_id: null, total: spec.expectedService, line_kind: 'service_charge' }] : [],
      )

      const paymentRows = (await pg.query<{
        method: string
        amount: string
        applied_amount: string | null
        pos_opening_entry_id: string | null
      }>(
        'select method, amount, applied_amount, pos_opening_entry_id from payments where tenant_id=$1 and sale_id=$2',
        [t.tenantId, saleId],
      )).rows
      expect(paymentRows).toEqual([{
        method: 'cash',
        amount: spec.cashTendered,
        applied_amount: spec.expectedTotal,
        pos_opening_entry_id: t.openingId,
      }])

      const glRows = (await pg.query<{
        account_id: string
        debit: string
        credit: string
        line_kind: string | null
      }>(
        `select account_id, debit, credit, line_kind from gl_entries
         where tenant_id=$1 and voucher_type='sale' and voucher_id=$2`,
        [t.tenantId, saleId],
      )).rows
      const debitSum = sumMoney(glRows.map((r) => r.debit), CURRENCY)
      const creditSum = sumMoney(glRows.map((r) => r.credit), CURRENCY)
      expect(debitSum).toBe(creditSum)
      const glService = glRows.filter((r) => r.line_kind === 'service_charge')
      expect(glService).toEqual(
        positiveService
          ? [{ account_id: t.incomeAccountId, debit: '0.000', credit: spec.expectedService, line_kind: 'service_charge' }]
          : [],
      )
      const expectedGoodsCredit = subMoney(subMoney(spec.expectedTotal, spec.expectedTax, CURRENCY), spec.expectedService, CURRENCY)
      const glGoods = glRows.filter((r) => r.line_kind === 'goods')
      expect(glGoods).toEqual([{
        account_id: t.incomeAccountId,
        debit: '0.000',
        credit: expectedGoodsCredit,
        line_kind: 'goods',
      }])
      const taxCredit = sumMoney(glRows.filter((r) => r.account_id === t.taxAccountId).map((r) => r.credit), CURRENCY)
      expect(taxCredit).toBe(positiveTax ? spec.expectedTax : '0.000')

      const billActions = (await pg.query<{ operation: string; state: string }>(
        'select operation, state from pos_offline_actions where tenant_id=$1 and client_order_id=$2',
        [t.tenantId, p.clientOrderId],
      )).rows
      const expectedOps = [
        ...(spec.source === 'local' ? ['order.create'] : []),
        ...(spec.edit ? [spec.edit.kind] : []),
        'sale.create',
        'order.complete',
      ].sort()
      expect(billActions.map((a) => a.operation).sort()).toEqual(expectedOps)
      expect(billActions.every((a) => a.state === 'confirmed')).toBe(true)

      if (p.orderActionId) {
        const diffEvents = (await pg.query<{ details: Record<string, unknown> }>(
          `select details from pos_offline_action_events
           where tenant_id=$1 and action_id=$2 and event_type='service_policy_diff'`,
          [t.tenantId, p.orderActionId],
        )).rows
        if (spec.expectPolicyDiff && group.afterCapture) {
          const afterRate = group.afterCapture.enabled ? (group.afterCapture.rateBps ?? 0) : 0
          expect(diffEvents).toMatchObject([{
            details: {
              captured: { enabled: true, rateBps: spec.capturedRateBps, revision: spec.capturedRevision },
              current: { enabled: afterRate > 0, rateBps: afterRate, revision: group.afterCapture.revision },
            },
          }])
        } else {
          expect(diffEvents).toEqual([])
        }
      }

      const billReceipts = allLocalReceiptsAfter.filter((r) => r.clientOrderId === p.clientOrderId)
      expect(billReceipts).toHaveLength(1)
      expect(billReceipts[0]).toMatchObject({
        amount: spec.expectedTotal,
        request: {
          serviceAmount: spec.expectedService,
          serviceBase: spec.expectedBase,
          serviceRateBps: spec.capturedRateBps,
          servicePolicyRevision: String(spec.capturedRevision),
        },
      })
      const rendered = receiptLines(billReceipts[0], 'en').map((row) => row.text)
      if (positiveService) {
        expect(rendered).toContain(
          `Service charge (${servicePercentageLabel(spec.capturedRateBps)}%) ${spec.expectedService} ${CURRENCY}`,
        )
      } else {
        expect(rendered.some((text) => text.startsWith('Service charge'))).toBe(false)
      }

      recorded.set(spec.code, {
        code: spec.code,
        tenantKey: spec.tenantKey,
        clientOrderId: p.clientOrderId,
        tableId: p.tableId,
        restaurantOrderId: orderId,
        saleId,
        offlineReceiptNo: sale.offline_receipt_no,
        capturedService: p.capturedService,
        syncedService: sale.service_amount!,
        capturedTotal: p.capturedTotal,
        syncedTotal: sale.total,
        serviceSaleLineCountAfterReplay: serviceSaleLines.length,
        serviceGlLineCountAfterReplay: glService.length,
        paymentCountAfterReplay: paymentRows.length,
        receiptCountAfterReplay: billReceipts.length,
        replayedSaleIds: replaySaleIds.get(spec.code)!,
      })
    }

    const otherAfter = await tenantCounts(other)
    expect(otherAfter).toEqual(otherBefore)
  }, 180000)

  it.each(MATRIX)('matches exact KWD service and idempotent replay for $code ($tenantKey, $capturedRateBps bps, $summary)', (spec) => {
    const rec = recorded.get(spec.code)
    expect(rec).toBeDefined()
    const positive = toMinor(spec.expectedService, CURRENCY) > ZERO
    expect(toMinor(rec!.syncedService, CURRENCY) - toMinor(rec!.capturedService, CURRENCY)).toBe(ZERO)
    expect(rec!.syncedService).toBe(spec.expectedService)
    expect(rec!.syncedTotal).toBe(spec.expectedTotal)
    expect(rec!.paymentCountAfterReplay).toBe(1)
    expect(rec!.receiptCountAfterReplay).toBe(1)
    expect(rec!.serviceSaleLineCountAfterReplay).toBe(positive ? 1 : 0)
    expect(rec!.serviceGlLineCountAfterReplay).toBe(positive ? 1 : 0)
    expect(rec!.replayedSaleIds).toHaveLength(4)
    expect(rec!.replayedSaleIds.every((id) => id === rec!.saleId)).toBe(true)
  })

  it('refuses cross-tenant replay of a captured sync payload without mutating either tenant', async () => {
    expect(sampleTenantACapturedBatch).not.toBeNull()
    expect(sampleTenantADeviceId).not.toBeNull()
    expect(sampleTenantBRegister).not.toBeNull()
    const regB = sampleTenantBRegister!
    const aBefore = await tenantCounts(tenantContexts.A)
    const bBefore = await tenantCounts(tenantContexts.B)

    loginTenant(regB)
    const foreignChallenge = await callTenant(regB, challengeRoute, {
      deviceId: sampleTenantADeviceId!,
      purpose: 'sync',
    })
    expect(foreignChallenge.status).toBe(404)

    const crossReplay = await callTenant(regB, syncRoute, {
      ...sampleTenantACapturedBatch!,
      deviceId: regB.deviceId,
      currentGrantId: regB.grantId,
      ...await proveTenant(regB, { deviceId: regB.deviceId, purpose: 'sync' }),
    })
    expect(crossReplay.status).toBe(409)

    expect(await tenantCounts(tenantContexts.A)).toEqual(aBefore)
    expect(await tenantCounts(tenantContexts.B)).toEqual(bBefore)
  }, 60000)

  it('reconciles distinct bill counts, uniqueness and exact ledger totals across both tenants', async () => {
    const entries = [...recorded.values()]
    expect(entries).toHaveLength(26)
    expect(new Set(entries.map((e) => e.clientOrderId)).size).toBe(26)
    expect(new Set(entries.map((e) => e.tableId)).size).toBe(26)
    expect(new Set(entries.map((e) => e.restaurantOrderId)).size).toBe(26)
    expect(new Set(entries.map((e) => e.saleId)).size).toBe(26)
    expect(new Set(entries.map((e) => e.offlineReceiptNo)).size).toBe(26)

    const positiveBills = entries.filter((e) => toMinor(e.syncedService, CURRENCY) > ZERO)
    expect(positiveBills).toHaveLength(25)
    expect(positiveBills.length).toBeGreaterThanOrEqual(20)

    const expectedAService = sumMoney(MATRIX.filter((m) => m.tenantKey === 'A').map((m) => m.expectedService), CURRENCY)
    const expectedBService = sumMoney(MATRIX.filter((m) => m.tenantKey === 'B').map((m) => m.expectedService), CURRENCY)
    expect(expectedAService).toBe('103.076')
    expect(expectedBService).toBe('4.877')

    const countsA = await tenantCounts(tenantContexts.A)
    expect(countsA.sales).toBe(18)
    expect(countsA.serviceSaleLines).toBe(17)
    expect(countsA.payments).toBe(18)
    expect(countsA.glServiceLines).toBe(17)
    expect(countsA.glDebit).toBe(countsA.glCredit)
    expect(countsA.serviceSalesSum).toBe('103.076')
    expect(countsA.serviceSaleLinesSum).toBe('103.076')
    expect(countsA.serviceGlCreditSum).toBe('103.076')
    expect(countsA.policyDiffEvents).toBe(3)

    const countsB = await tenantCounts(tenantContexts.B)
    expect(countsB.sales).toBe(8)
    expect(countsB.serviceSaleLines).toBe(8)
    expect(countsB.payments).toBe(8)
    expect(countsB.glServiceLines).toBe(8)
    expect(countsB.glDebit).toBe(countsB.glCredit)
    expect(countsB.serviceSalesSum).toBe('4.877')
    expect(countsB.serviceSaleLinesSum).toBe('4.877')
    expect(countsB.serviceGlCreditSum).toBe('4.877')
    expect(countsB.policyDiffEvents).toBe(2)

    const foreignOrdersInA = (await pg.query<{ n: number }>(
      `select count(*)::int as n from sales where tenant_id=$1 and id=any($2::uuid[])`,
      [tenantContexts.A.tenantId, entries.filter((e) => e.tenantKey === 'B').map((e) => e.saleId)],
    )).rows
    const foreignOrdersInB = (await pg.query<{ n: number }>(
      `select count(*)::int as n from sales where tenant_id=$1 and id=any($2::uuid[])`,
      [tenantContexts.B.tenantId, entries.filter((e) => e.tenantKey === 'A').map((e) => e.saleId)],
    )).rows
    expect(foreignOrdersInA).toEqual([{ n: 0 }])
    expect(foreignOrdersInB).toEqual([{ n: 0 }])
  }, 60000)
})
