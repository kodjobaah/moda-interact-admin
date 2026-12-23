/** Financial inventory, not a dispatch permit. Counters already reflect credit
 * settlement and compensation; never subtract ledger debits from them again. */
export type CreditBalance = {
  granted: number;
  committed: number;
  reserved: number;
  remaining: number;
  refunding: number;
  forfeited: number;
  currentAllowance: number;
  expiresAt: Date | null;
};

export type TenantCreditBalances = {
  free: CreditBalance | null;
  subscription: CreditBalance | null;
  purchased: CreditBalance | null;
  promotional: CreditBalance | null;
};

type Counter = {
  grantedQuantity: number;
  committedQuantity: number;
  reservedQuantity: number;
};
type ShopCounter = Counter & {
  shopId: string;
  counter: string;
  refundingQuantity: number;
};
type PeriodCounter = Counter & {
  shopId: string;
  billingPeriodId: string;
  counter: string;
  forfeitedQuantity: number;
  currentAllowanceQuantity: number | null;
};
type Period = {
  id: string;
  shopId: string;
  subscriptionId: string;
  planId: string | null;
  shopifyPlanHandleSnapshot: string | null;
  planKindSnapshot: string | null;
  includedRecoveryCreditsGranted: number | null;
  status: string;
  periodStart: Date;
  periodEnd: Date;
  entitlementCounters: PeriodCounter[];
};
type Promotion = {
  shopId: string;
  promotionalCreditGrant: {
    shopId: string;
    quantity: number;
    committedQuantity: number;
    reservedQuantity: number;
    billingPeriod?: { periodEnd: Date; status: string } | null;
    campaign: {
      scope: string;
      targetPlanId: string | null;
      targetShopId: string | null;
      status: string;
      startsAt: Date;
      expiresAt: Date;
    };
  };
};

export type CreditBalanceFacts = {
  id: string;
  shopId: string;
  planId: string | null;
  billingPeriodId: string | null;
  status: string;
  observedShopifyPlanHandle: string | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  providerCoverageEndAt: Date | null;
  plan: {
    id: string;
    kind: string;
    active: boolean;
    shopifyPlanHandle: string | null;
  } | null;
  billingPeriod: Period | null;
  shop: {
    id: string;
    platform: string;
    entitlementCounters: ShopCounter[];
    merchantPromotionSelection: Promotion | null;
  };
};

function nonNegative(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function balance(
  counter: Counter,
  options: {
    refunding?: number;
    forfeited?: number;
    allowance?: number;
    inactive?: boolean;
    expiresAt?: Date;
  } = {},
): CreditBalance | null {
  const {
    grantedQuantity: granted,
    committedQuantity: committed,
    reservedQuantity: reserved,
  } = counter;
  const refunding = options.refunding ?? 0;
  const forfeited = options.forfeited ?? 0;
  const currentAllowance = options.allowance ?? granted;
  if (
    ![
      granted,
      committed,
      reserved,
      refunding,
      forfeited,
      currentAllowance,
    ].every(nonNegative)
  )
    return null;
  return {
    granted,
    committed,
    reserved,
    refunding,
    forfeited,
    currentAllowance,
    remaining: options.inactive
      ? 0
      : Math.max(
          currentAllowance - committed - reserved - refunding - forfeited,
          0,
        ),
    expiresAt: options.expiresAt ?? null,
  };
}

export function projectTenantCreditBalances(
  facts: CreditBalanceFacts,
  now: Date,
): TenantCreditBalances {
  const { shop, plan, billingPeriod: period } = facts;
  const result: TenantCreditBalances = {
    free: null,
    subscription: null,
    purchased: null,
    promotional: null,
  };
  if (
    shop.id !== facts.shopId ||
    !Number.isFinite(now.getTime()) ||
    !["SHOPIFY", "WOOCOMMERCE"].includes(shop.platform)
  )
    return result;
  const findCounter = (kind: string) =>
    shop.entitlementCounters.find(
      (c) => c.shopId === shop.id && c.counter === kind,
    );
  const free = findCounter("LIFETIME_FREE_RECOVERY_CREDITS");
  const purchased = findCounter("PURCHASED_RECOVERY_CREDITS");
  if (free) result.free = balance(free);
  if (purchased)
    result.purchased = balance(purchased, {
      refunding: purchased.refundingQuantity,
    });
  // Only the current, owned paid period is a subscription allowance. Woo can
  // have an explicit currentAllowanceQuantity after a plan transition.
  const counter = period?.entitlementCounters.find(
    (c) => c.counter === "INCLUDED_RECOVERY_CREDITS",
  );
  if (
    plan?.kind === "PAID_METERED" &&
    plan.id === facts.planId &&
    period &&
    counter &&
    period.id === facts.billingPeriodId &&
    period.shopId === shop.id &&
    period.subscriptionId === facts.id &&
    period.planId === plan.id &&
    period.planKindSnapshot === "PAID_METERED" &&
    period.status === "OPEN" &&
    period.shopifyPlanHandleSnapshot === plan.shopifyPlanHandle &&
    (shop.platform !== "SHOPIFY" ||
      (facts.observedShopifyPlanHandle === plan.shopifyPlanHandle &&
        counter.currentAllowanceQuantity === null)) &&
    facts.currentPeriodStart?.getTime() === period.periodStart.getTime() &&
    facts.currentPeriodEnd?.getTime() === period.periodEnd.getTime() &&
    period.periodStart < period.periodEnd &&
    counter.shopId === shop.id &&
    counter.billingPeriodId === period.id &&
    period.includedRecoveryCreditsGranted ===
      (counter.currentAllowanceQuantity ?? counter.grantedQuantity) &&
    counter.committedQuantity +
      counter.reservedQuantity +
      counter.forfeitedQuantity <=
      counter.grantedQuantity &&
    (counter.currentAllowanceQuantity === null ||
      counter.currentAllowanceQuantity <= counter.grantedQuantity)
  ) {
    const inactive =
      !plan.active ||
      !["ACTIVE", "TRIALING"].includes(facts.status) ||
      period.periodStart > now ||
      period.periodEnd <= now ||
      (shop.platform === "WOOCOMMERCE" &&
        facts.providerCoverageEndAt !== null &&
        facts.providerCoverageEndAt <= now);
    result.subscription = balance(counter, {
      allowance: counter.currentAllowanceQuantity ?? counter.grantedQuantity,
      forfeited: counter.forfeitedQuantity,
      inactive,
      expiresAt: period.periodEnd,
    });
  }
  // Only the selected grant is available for new recovery funding. An expired
  // grant retains its recorded quantities, but its remainder is not spendable.
  const selection = shop.merchantPromotionSelection;
  const grant = selection?.promotionalCreditGrant;
  const campaign = grant?.campaign;
  if (selection?.shopId === shop.id && grant?.shopId === shop.id && campaign) {
    const matches =
      (campaign.scope === "GLOBAL" &&
        campaign.targetPlanId === null &&
        campaign.targetShopId === null) ||
      (campaign.scope === "PLAN" &&
        facts.planId !== null &&
        campaign.targetPlanId === facts.planId &&
        campaign.targetShopId === null) ||
      (campaign.scope === "SHOP" &&
        campaign.targetShopId === shop.id &&
        campaign.targetPlanId === null);
    const expiresAt = grant.billingPeriod?.periodEnd ?? campaign.expiresAt;
    const inactive =
      !matches ||
      campaign.status !== "ACTIVE" ||
      campaign.startsAt > now ||
      expiresAt <= now ||
      (grant.billingPeriod && grant.billingPeriod.status !== "OPEN") ||
      !["ACTIVE", "TRIALING"].includes(facts.status);
    result.promotional = balance(
      {
        grantedQuantity: grant.quantity,
        committedQuantity: grant.committedQuantity,
        reservedQuantity: grant.reservedQuantity,
      },
      { inactive, expiresAt },
    );
  }
  return result;
}
