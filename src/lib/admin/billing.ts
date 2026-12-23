import {
  BillingPlanKind,
  EntitlementCounter,
  Prisma,
  RecoveryCreditPurchaseStatus,
  ShopifyReportState,
  UsageMetric,
} from "@prisma/client";
import { requirePlatformAdminRead } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import type {
  BillingLedgerItem,
  BillingOverview,
  PageResult,
  RecoveryCreditPurchaseItem,
  TenantBilling,
} from "./types";
import {
  billingDateBoundary,
  billingOverrideState,
  effectiveOutboundHardCap,
} from "./billing-presentation.mjs";
import { projectTenantCreditBalances } from "./credit-balances";
import { readCreditUsageTotals } from "./credit-usage";

const MAX_PAGE_SIZE = 50;

const REPORT_STATES: ShopifyReportState[] = [
  ShopifyReportState.PENDING,
  ShopifyReportState.IN_FLIGHT,
  ShopifyReportState.RETRYABLE,
  ShopifyReportState.REPORTED,
  ShopifyReportState.NEEDS_ATTENTION,
];

const RECOVERY_PACK_STATUSES = Object.values(RecoveryCreditPurchaseStatus);

const recoveryCreditPurchaseSelect = {
  id: true,
  shopId: true,
  shopifyPlanHandleSnapshot: true,
  shopifyEventHandleSnapshot: true,
  creditsGranted: true,
  status: true,
  activatedAt: true,
  createdAt: true,
  updatedAt: true,
  shop: { select: { domain: true, brand: { select: { brandName: true } } } },
  plan: { select: { name: true } },
  usageEvent: {
    select: {
      id: true,
      metric: true,
      quantity: true,
      occurredAt: true,
      shopifyReportState: true,
      reportAttemptCount: true,
      lastReportAttemptAt: true,
      reportedAt: true,
      providerErrorCode: true,
      providerResponseSummary: true,
      shopifyEventHandle: true,
    },
  },
} satisfies Prisma.RecoveryCreditPurchaseSelect;

function recoveryCreditPurchaseProjection(
  row: Prisma.RecoveryCreditPurchaseGetPayload<{
    select: typeof recoveryCreditPurchaseSelect;
  }>,
): RecoveryCreditPurchaseItem {
  return {
    ...row,
    shop: {
      domain: row.shop.domain,
      brandName: row.shop.brand?.brandName ?? null,
    },
    planName: row.plan?.name ?? null,
    usageEvent: row.usageEvent
      ? {
          ...row.usageEvent,
          quantity: decimalValue(row.usageEvent.quantity),
          providerResponseSummary:
            row.usageEvent.providerResponseSummary?.slice(0, 2000) ?? null,
        }
      : null,
  };
}

const billingLedgerSelect = {
  id: true,
  shopId: true,
  metric: true,
  quantity: true,
  occurredAt: true,
  shopifyReportState: true,
  reportAttemptCount: true,
  nextReportAt: true,
  lastReportAttemptAt: true,
  reportedAt: true,
  providerErrorCode: true,
  providerResponseSummary: true,
  shopifyEventHandle: true,
  shop: { select: { domain: true } },
} satisfies Prisma.UsageEventSelect;

type BillingLedgerRow = Prisma.UsageEventGetPayload<{
  select: typeof billingLedgerSelect;
}>;

function billingLedgerProjection(
  row: BillingLedgerRow,
  now: Date,
): BillingLedgerItem {
  return {
    ...row,
    quantity: decimalValue(row.quantity),
    retryAlreadyDue:
      row.shopifyReportState === ShopifyReportState.RETRYABLE &&
      (row.nextReportAt === null ||
        row.nextReportAt.getTime() <= now.getTime()),
  };
}

function boundedPage(
  value: number,
  pageSize: number,
): { page: number; pageSize: number } {
  const safePageSize = Math.min(
    Math.max(Math.trunc(pageSize) || 1, 1),
    MAX_PAGE_SIZE,
  );
  return { page: Math.max(Math.trunc(value) || 1, 1), pageSize: safePageSize };
}

function pageResult<T>(
  items: T[],
  page: number,
  pageSize: number,
  totalItems: number,
): PageResult<T> {
  return {
    items,
    page,
    pageSize,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / pageSize)),
  };
}

function decimalValue(value: Prisma.Decimal | null | undefined): string {
  return value?.toString() ?? "0";
}

export async function getBillingOverview(): Promise<BillingOverview> {
  await requirePlatformAdminRead();
  const [
    free,
    paid,
    unmapped,
    syncError,
    paidUsage,
    reportStateCounts,
    creditUsage,
  ] = await Promise.all([
    prisma.shop.count({
      where: {
        subscription: {
          is: { plan: { is: { kind: BillingPlanKind.FREE } } },
        },
      },
    }),
    prisma.shop.count({
      where: {
        subscription: {
          is: { plan: { is: { kind: BillingPlanKind.PAID_METERED } } },
        },
      },
    }),
    prisma.subscription.count({ where: { status: "UNMAPPED" } }),
    prisma.subscription.count({ where: { status: "SYNC_ERROR" } }),
    prisma.usageEvent.aggregate({
      where: {
        metric: UsageMetric.RECOVERY_CONVERSATION,
        provider: "SHOPIFY",
        shopifyReportState: ShopifyReportState.REPORTED,
      },
      _sum: { quantity: true },
    }),
    Promise.all(
      REPORT_STATES.map(
        async (state) =>
          [
            state,
            await prisma.usageEvent.count({
              where: { provider: "SHOPIFY", shopifyReportState: state },
            }),
          ] as const,
      ),
    ),
    readCreditUsageTotals(prisma),
  ]);

  return {
    creditUsage,
    planDistribution: { free, paid, unmapped, syncError },
    freeExhausted: null,
    paidRecoveryUsage: decimalValue(paidUsage._sum.quantity),
    reportStates: Object.fromEntries(reportStateCounts),
  };
}

export async function getBillingLedger(
  input: {
    page: number;
    pageSize: number;
    shopId?: string;
    state?: ShopifyReportState;
    from?: string;
    to?: string;
  },
  now = new Date(),
): Promise<PageResult<BillingLedgerItem>> {
  await requirePlatformAdminRead();
  const { page: requestedPage, pageSize } = boundedPage(
    input.page,
    input.pageSize,
  );
  const occurredAt: Prisma.DateTimeFilter = {};
  const from = billingDateBoundary(input.from);
  const to = billingDateBoundary(input.to, true);
  if (from) occurredAt.gte = from;
  if (to) occurredAt.lte = to;
  const where: Prisma.UsageEventWhereInput = {
    ...(input.shopId ? { shopId: input.shopId } : {}),
    ...(input.state ? { shopifyReportState: input.state } : {}),
    ...(from || to ? { occurredAt } : {}),
  };
  const totalItems = await prisma.usageEvent.count({ where });
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await prisma.usageEvent.findMany({
    where,
    orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: billingLedgerSelect,
  });
  return pageResult(
    rows.map((row) => billingLedgerProjection(row, now)),
    page,
    pageSize,
    totalItems,
  );
}

export async function getRecoveryCreditPurchases(input: {
  page: number;
  pageSize?: number;
  shopId?: string;
  status?: RecoveryCreditPurchaseStatus;
}): Promise<PageResult<RecoveryCreditPurchaseItem>> {
  await requirePlatformAdminRead();
  if (input.status && !RECOVERY_PACK_STATUSES.includes(input.status)) {
    throw new Error("Unsupported recovery-credit purchase status");
  }
  const { page: requestedPage, pageSize } = boundedPage(
    input.page,
    input.pageSize ?? 20,
  );
  const where: Prisma.RecoveryCreditPurchaseWhereInput = {
    ...(input.shopId ? { shopId: input.shopId } : {}),
    ...(input.status ? { status: input.status } : {}),
  };
  const totalItems = await prisma.recoveryCreditPurchase.count({ where });
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await prisma.recoveryCreditPurchase.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: recoveryCreditPurchaseSelect,
  });
  return pageResult(
    rows.map(recoveryCreditPurchaseProjection),
    page,
    pageSize,
    totalItems,
  );
}

export async function getRecoveryCreditPurchaseDetail(
  id: string,
  shopId?: string,
): Promise<RecoveryCreditPurchaseItem | null> {
  await requirePlatformAdminRead();
  const row = await prisma.recoveryCreditPurchase.findFirst({
    where: { id, ...(shopId ? { shopId } : {}) },
    select: recoveryCreditPurchaseSelect,
  });
  return row ? recoveryCreditPurchaseProjection(row) : null;
}

export async function getBillingLedgerItem(
  id: string,
  shopId?: string,
  now = new Date(),
): Promise<BillingLedgerItem | null> {
  await requirePlatformAdminRead();
  const row = await prisma.usageEvent.findFirst({
    where: { id, ...(shopId ? { shopId } : {}) },
    select: billingLedgerSelect,
  });
  return row ? billingLedgerProjection(row, now) : null;
}

export async function getTenantBilling(
  shopId: string,
  ledgerPage = 1,
  ledgerPageSize = 10,
  includeLedger = true,
): Promise<TenantBilling | null> {
  await requirePlatformAdminRead();
  const facts = await prisma.subscription.findUnique({
    where: { shopId },
    select: {
      id: true,
      shopId: true,
      planId: true,
      billingPeriodId: true,
      providerCoverageEndAt: true,
      shop: {
        select: {
          id: true,
          platform: true,
          entitlementCounters: {
            where: {
              counter: {
                in: [
                  EntitlementCounter.LIFETIME_FREE_RECOVERY_CREDITS,
                  EntitlementCounter.PURCHASED_RECOVERY_CREDITS,
                ],
              },
            },
            select: {
              shopId: true,
              counter: true,
              grantedQuantity: true,
              committedQuantity: true,
              reservedQuantity: true,
              refundingQuantity: true,
            },
          },
          merchantPromotionSelection: {
            select: {
              shopId: true,
              promotionalCreditGrant: {
                select: {
                  shopId: true,
                  quantity: true,
                  committedQuantity: true,
                  reservedQuantity: true,
                  billingPeriod: { select: { periodEnd: true, status: true } },
                  campaign: {
                    select: {
                      scope: true,
                      targetPlanId: true,
                      targetShopId: true,
                      status: true,
                      startsAt: true,
                      expiresAt: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      observedShopifyPlanHandle: true,
      status: true,
      currentPeriodStart: true,
      currentPeriodEnd: true,
      trialEndsAt: true,
      cancelAtPeriodEnd: true,
      pendingShopifyPlanHandle: true,
      pendingEffectiveAt: true,
      lastSyncedAt: true,
      lastSyncErrorCode: true,
      plan: {
        select: {
          id: true,
          active: true,
          name: true,
          kind: true,
          shopifyPlanHandle: true,
          shopifyUsageEventHandle: true,
        },
      },
      pendingPlan: { select: { name: true } },
      billingPeriod: {
        select: {
          id: true,
          periodStart: true,
          periodEnd: true,
          status: true,
          shopId: true,
          subscriptionId: true,
          planId: true,
          shopifyPlanHandleSnapshot: true,
          planKindSnapshot: true,
          includedRecoveryCreditsGranted: true,
          entitlementCounters: {
            where: { counter: "INCLUDED_RECOVERY_CREDITS" },
            select: {
              shopId: true,
              billingPeriodId: true,
              counter: true,
              grantedQuantity: true,
              committedQuantity: true,
              reservedQuantity: true,
              forfeitedQuantity: true,
              currentAllowanceQuantity: true,
            },
          },
        },
      },
    },
  });
  if (!facts) return null;

  const { shop, ...subscription } = facts;
  const now = new Date();
  const balances = projectTenantCreditBalances(facts, now);
  const [creditUsage, usage, automatedMessages, override, policy, ledger] =
    await Promise.all([
      readCreditUsageTotals(prisma, { shopId, provider: shop.platform }),
      prisma.usageEvent.aggregate({
        where: {
          shopId,
          billingPeriodId:
            subscription.billingPeriod?.id ?? "__no_billing_period__",
          metric: UsageMetric.RECOVERY_CONVERSATION,
          provider: "SHOPIFY",
          shopifyReportState: ShopifyReportState.REPORTED,
          ...(subscription.plan?.shopifyUsageEventHandle
            ? { shopifyEventHandle: subscription.plan.shopifyUsageEventHandle }
            : { shopifyEventHandle: "__no_usage_meter__" }),
        },
        _sum: { quantity: true },
      }),
      subscription.billingPeriod
        ? prisma.usageEvent.aggregate({
            where: {
              shopId,
              billingPeriodId: subscription.billingPeriod.id,
              metric: UsageMetric.OUTBOUND_AUTOMATED_MESSAGE,
              provider: shop.platform,
            },
            _sum: { quantity: true },
          })
        : Promise.resolve(null),
      prisma.shopBillingPolicyOverride.findUnique({
        where: { shopId },
        select: {
          outboundSoftLimit: true,
          outboundHardLimit: true,
          pauseNewRecoveries: true,
          pauseAutomatedWhatsapp: true,
          recoverySafetyCeiling: true,
          terminalMessageReservedSlots: true,
          reason: true,
          expiresAt: true,
        },
      }),
      prisma.platformBillingPolicy.findUnique({ where: { id: "default" } }),
      includeLedger
        ? getBillingLedger(
            {
              shopId,
              page: ledgerPage,
              pageSize: ledgerPageSize,
            },
            now,
          )
        : Promise.resolve(pageResult([], 1, ledgerPageSize, 0)),
    ]);

  const baseAllowance = balances.free?.granted ?? 0;
  const committed = balances.free?.committed ?? 0;
  const reserved = balances.free?.reserved ?? 0;
  const overrideState = billingOverrideState(override, now);
  const overrideActive = overrideState === "ACTIVE";
  const configuredHardLimit = overrideActive
    ? (override?.outboundHardLimit ?? policy?.defaultOutboundHardLimit ?? null)
    : (policy?.defaultOutboundHardLimit ?? null);
  const effectiveHardCap = effectiveOutboundHardCap(
    configuredHardLimit,
    policy?.absoluteOutboundHardLimit ?? null,
  );
  return {
    subscription,
    platform: shop.platform,
    balances,
    creditUsage,
    allowance: {
      base: baseAllowance,
      committed,
      reserved,
      remaining: Math.max(baseAllowance - committed - reserved, 0),
    },
    paidRecoveryUsage: decimalValue(usage._sum.quantity),
    currentPeriodAutomatedMessageQuantity:
      automatedMessages === null
        ? null
        : decimalValue(automatedMessages._sum.quantity),
    platformDefaultOutboundHardLimit: policy?.defaultOutboundHardLimit ?? null,
    platformAbsoluteOutboundHardLimit:
      policy?.absoluteOutboundHardLimit ?? null,
    effectiveOutboundHardCap: effectiveHardCap,
    overrideState,
    overrideReason: override?.reason ?? null,
    pauseNewRecoveries: overrideActive
      ? (override?.pauseNewRecoveries ?? null)
      : null,
    pauseAutomatedWhatsapp: overrideActive
      ? (override?.pauseAutomatedWhatsapp ?? null)
      : null,
    override,
    ledger,
    discrepancy: null,
  };
}
