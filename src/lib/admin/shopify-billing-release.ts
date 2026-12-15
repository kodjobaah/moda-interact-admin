import { deriveShopifyProviderContextIdentity } from "@modainteract/moda-interact-shared/billing";
import { requireAdminShopifyPartnerCredentials } from "./shopify-partner-configuration";
import { Prisma } from "@prisma/client";

export const shopifyBillingReleasePath =
  "/system-controls/shopify-billing-operations";

type ShopifyBillingSnapshot = {
  legacySubscriptionId: string | null;
  cancelAtEndOfCycle: boolean;
  pendingUpdate: unknown;
  currentBillingCycle: { startTime: string; endTime: string } | null;
  items: Array<{
    handle: string;
    price: { __typename: string };
    usage: {
      quantity: string | number;
      cost: { amount: string | number; currencyCode: string };
    } | null;
  }>;
};

export async function readShopifyBillingSnapshot(
  shopId: string,
): Promise<ShopifyBillingSnapshot | null> {
  const config = await requireAdminShopifyPartnerCredentials();
  const response = await fetch(
    `https://partners.shopify.com/${encodeURIComponent(config.organizationId)}/api/${config.apiVersion}/graphql.json`,
    {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "content-type": "application/json",
        "x-shopify-access-token": config.accessToken,
      },
      body: JSON.stringify({
        query: `query AdminBillingRelease($appId: ID!, $shopId: ID!) {
          activeSubscription(appId: $appId, shopId: $shopId) {
            shop { id }
            legacySubscriptionId
            cancelAtEndOfCycle
            pendingUpdate { billingPeriod }
            currentBillingCycle { startTime endTime }
            items {
              handle
              price { __typename }
              usage { quantity cost { amount currencyCode } }
            }
          }
        }`,
        variables: { appId: config.appId, shopId },
      }),
    },
  );
  if (!response.ok) throw new Error("Shopify billing verification failed.");
  const payload = (await response.json()) as {
    data?: {
      activeSubscription?:
        (ShopifyBillingSnapshot & { shop: { id: string } }) | null;
    };
    errors?: unknown[];
  };
  const subscription = payload.data?.activeSubscription;
  if (
    payload.errors?.length ||
    subscription === undefined ||
    (subscription !== null && subscription.shop?.id !== shopId)
  ) {
    throw new Error("Shopify returned an unverified billing snapshot.");
  }
  return subscription;
}

export function matchesShopifyBillingContext(
  provider: ShopifyBillingSnapshot,
  local: {
    contractId: string | null;
    plan: string | null;
    start: Date | null;
    end: Date | null;
  },
): boolean {
  const plans = provider.items.filter(
    (item) => item.price?.__typename === "FlatRatePrice",
  );
  return Boolean(
    local.contractId &&
    local.plan &&
    local.start &&
    local.end &&
    deriveShopifyProviderContextIdentity({
      providerSubscriptionId: provider.legacySubscriptionId,
      planHandle: local.plan,
      currentPeriodStart: local.start,
      currentPeriodEnd: local.end,
    }) === local.contractId &&
    plans.length === 1 &&
    plans[0]?.handle === local.plan &&
    Date.parse(provider.currentBillingCycle?.startTime ?? "") ===
      local.start.getTime() &&
    Date.parse(provider.currentBillingCycle?.endTime ?? "") ===
      local.end.getTime(),
  );
}

export function shopifyMeterIsUnchanged(
  provider: ShopifyBillingSnapshot,
  local: {
    handle: string | null;
    units: Prisma.Decimal | null;
    cost: Prisma.Decimal | null;
    currency: string | null;
  },
): boolean {
  const matches = provider.items.filter(
    (item) =>
      item.handle === local.handle && item.price?.__typename === "TieredPrice",
  );
  const usage = matches[0]?.usage;
  if (
    matches.length !== 1 ||
    !usage?.cost ||
    !local.units ||
    !local.cost ||
    !local.currency ||
    usage.cost.currencyCode !== local.currency
  )
    return false;
  try {
    return (
      new Prisma.Decimal(usage.quantity).eq(local.units) &&
      new Prisma.Decimal(usage.cost.amount).eq(local.cost)
    );
  } catch {
    return false;
  }
}
