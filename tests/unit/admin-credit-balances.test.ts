import assert from "node:assert/strict";
import test from "node:test";
import {
  projectTenantCreditBalances,
  type CreditBalanceFacts,
} from "../../src/lib/admin/credit-balances.ts";

const now = new Date("2026-11-15T12:00:00Z");
const start = new Date("2026-11-01T00:00:00Z");
const end = new Date("2026-12-01T00:00:00Z");
function facts(platform: "SHOPIFY" | "WOOCOMMERCE"): CreditBalanceFacts {
  return {
    id: "subscription",
    shopId: "shop",
    planId: "plan",
    billingPeriodId: "period",
    status: "ACTIVE",
    observedShopifyPlanHandle: "plan-handle",
    currentPeriodStart: start,
    currentPeriodEnd: end,
    providerCoverageEndAt: end,
    plan: {
      id: "plan",
      kind: "PAID_METERED",
      active: true,
      shopifyPlanHandle: "plan-handle",
    },
    billingPeriod: {
      id: "period",
      shopId: "shop",
      subscriptionId: "subscription",
      planId: "plan",
      status: "OPEN",
      shopifyPlanHandleSnapshot: "plan-handle",
      planKindSnapshot: "PAID_METERED",
      includedRecoveryCreditsGranted: platform === "WOOCOMMERCE" ? 80 : 100,
      periodStart: start,
      periodEnd: end,
      entitlementCounters: [
        {
          shopId: "shop",
          billingPeriodId: "period",
          counter: "INCLUDED_RECOVERY_CREDITS",
          grantedQuantity: 100,
          committedQuantity: 20,
          reservedQuantity: 3,
          forfeitedQuantity: 4,
          currentAllowanceQuantity: platform === "WOOCOMMERCE" ? 80 : null,
        },
      ],
    },
    shop: {
      id: "shop",
      platform,
      entitlementCounters: [
        {
          shopId: "shop",
          counter: "LIFETIME_FREE_RECOVERY_CREDITS",
          grantedQuantity: 2,
          committedQuantity: 1,
          reservedQuantity: 1,
          refundingQuantity: 0,
        },
        {
          shopId: "shop",
          counter: "PURCHASED_RECOVERY_CREDITS",
          grantedQuantity: 50,
          committedQuantity: 10,
          reservedQuantity: 5,
          refundingQuantity: 8,
        },
      ],
      merchantPromotionSelection: {
        shopId: "shop",
        promotionalCreditGrant: {
          shopId: "shop",
          quantity: 25,
          committedQuantity: 4,
          reservedQuantity: 3,
          campaign: {
            scope: "GLOBAL",
            targetPlanId: null,
            targetShopId: null,
            status: "ACTIVE",
            startsAt: start,
            expiresAt: end,
          },
        },
      },
    },
  };
}
for (const platform of ["SHOPIFY", "WOOCOMMERCE"] as const) {
  test(`${platform}: balances deduct reservations, refunds and forfeiture once`, () => {
    const f = facts(platform);
    const b = projectTenantCreditBalances(f, now);
    assert.equal(b.free?.remaining, 0);
    assert.equal(b.purchased?.remaining, 27);
    assert.equal(b.purchased?.refunding, 8);
    assert.equal(b.subscription?.remaining, platform === "SHOPIFY" ? 73 : 53);
    assert.equal(b.promotional?.remaining, 18);
    assert.equal(b.subscription?.committed, 20);
    // A durable restored-credit correction is already reflected in the counter.
    f.shop.entitlementCounters[1]!.committedQuantity -= 1;
    assert.equal(projectTenantCreditBalances(f, now).purchased?.remaining, 28);
  });
  test(`${platform}: expiry and frozen subscriptions do not expose stale allowance`, () => {
    const f = facts(platform);
    f.status = "FROZEN";
    assert.equal(
      projectTenantCreditBalances(f, now).subscription?.remaining,
      0,
    );
    assert.equal(
      projectTenantCreditBalances(f, now).subscription?.committed,
      20,
    );
    f.status = "ACTIVE";
    assert.equal(
      projectTenantCreditBalances(f, end).subscription?.remaining,
      0,
    );
    assert.equal(projectTenantCreditBalances(f, end).promotional?.remaining, 0);
    assert.equal(projectTenantCreditBalances(f, end).promotional?.committed, 4);
  });
  test(`${platform}: foreign or contradictory records do not become available credits`, () => {
    const f = facts(platform);
    f.billingPeriod!.entitlementCounters[0]!.shopId = "foreign";
    f.shop.entitlementCounters[0]!.shopId = "foreign";
    f.shop.merchantPromotionSelection!.promotionalCreditGrant.shopId =
      "foreign";
    const b = projectTenantCreditBalances(f, now);
    assert.equal(b.subscription, null);
    assert.equal(b.free, null);
    assert.equal(b.promotional, null);
    assert.equal(b.purchased?.remaining, 27);
    f.shop.entitlementCounters[1]!.reservedQuantity = -1;
    assert.equal(projectTenantCreditBalances(f, now).purchased, null);
    f.shop.id = "foreign";
    assert.deepEqual(projectTenantCreditBalances(f, now), {
      free: null,
      subscription: null,
      purchased: null,
      promotional: null,
    });
  });
}
test("missing records remain unavailable and target mismatches do not contribute promotional capacity", () => {
  const f = facts("SHOPIFY");
  f.billingPeriod = null;
  f.shop.entitlementCounters = [];
  f.shop.merchantPromotionSelection!.promotionalCreditGrant.campaign = {
    scope: "PLAN",
    targetPlanId: "different",
    targetShopId: null,
    status: "ACTIVE",
    startsAt: start,
    expiresAt: end,
  };
  const b = projectTenantCreditBalances(f, now);
  assert.equal(b.free, null);
  assert.equal(b.purchased, null);
  assert.equal(b.subscription, null);
  assert.equal(b.promotional?.remaining, 0);
});
