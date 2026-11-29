import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { PrismaClient, type Prisma } from "@prisma/client";
import { readCreditUsageTotals } from "../../src/lib/admin/credit-usage.ts";

if (process.env.MODA_ADMIN_CREDIT_USAGE_DISPOSABLE !== "1")
  throw new Error("Disposable database required");
const db = new PrismaClient();
after(async () => {
  await db.$disconnect();
});

// All-time financial totals intentionally count signed credit events, not
// physical messages, historical attempt rows, credit purchases or holds.
test("both providers preserve the original debit, correction and successor without cross-owner leakage", async () => {
  const suffix = randomUUID();
  for (const provider of ["SHOPIFY", "WOOCOMMERCE"] as const) {
    const shop = await db.shop.create({
      data: {
        domain: `${provider.toLowerCase()}-${suffix}.example.invalid`,
        platform: provider,
      },
    });
    const foreign = await db.shop.create({
      data: {
        domain: `foreign-${provider.toLowerCase()}-${suffix}.example.invalid`,
        platform: provider,
      },
    });
    const counter = await db.shopEntitlementCounter.create({
      data: {
        shopId: shop.id,
        counter: "LIFETIME_FREE_RECOVERY_CREDITS",
        grantedQuantity: 10,
        committedQuantity: 1,
        reservedQuantity: 1,
      },
    });
    const add = (data: Partial<Prisma.UsageEventUncheckedCreateInput> = {}) =>
      db.usageEvent.create({
        data: {
          shopId: shop.id,
          provider,
          metric: "RECOVERY_CONVERSATION",
          quantity: 1,
          idempotencyKey: `credit-test-${randomUUID()}`,
          sourceType: "FREE_RECOVERY_RESERVATION",
          occurredAt: new Date("2026-10-31T23:59:59Z"),
          ...data,
        },
      });
    const handle = `credit-plan-${randomUUID()}`;
    const plan = await db.billingPlan.create({
      data: {
        shopifyPlanHandle: handle,
        name: "Historical paid plan",
        kind: "PAID_METERED",
        active: true,
      },
    });
    const subscription = await db.subscription.create({
      data: {
        shopId: shop.id,
        planId: plan.id,
        status: "ACTIVE",
        observedShopifyPlanHandle: handle,
      },
    });
    const periodEnd = new Date("2026-11-01T00:00:00Z");
    const period = await db.billingPeriod.create({
      data: {
        shopId: shop.id,
        subscriptionId: subscription.id,
        planId: plan.id,
        shopifyPlanHandleSnapshot: handle,
        planKindSnapshot: "PAID_METERED",
        includedRecoveryCreditsGranted: 4,
        periodStart: new Date("2026-10-01T00:00:00Z"),
        periodEnd,
        status: "CLOSED",
        closedAt: periodEnd,
        closeReason: "RENEWED_SAME_PLAN",
      },
    });
    const historical = await db.billingPeriodEntitlementCounter.create({
      data: {
        shopId: shop.id,
        billingPeriodId: period.id,
        counter: "INCLUDED_RECOVERY_CREDITS",
        grantedQuantity: 4,
        forfeitedQuantity: 4,
      },
    });
    const purchased = await db.shopEntitlementCounter.create({
      data: {
        shopId: shop.id,
        counter: "PURCHASED_RECOVERY_CREDITS",
        grantedQuantity: 2,
        refundingQuantity: 2,
      },
    });
    const lotId = randomUUID();
    const at = new Date("2026-10-30T00:00:00Z");
    const eventHandle = "credit-pack-fixture";
    const providerSubscriptionId = `fixture-${lotId}`;
    const purchaseEvent =
      provider === "SHOPIFY"
        ? await add({
            billingPeriodId: period.id,
            metric: "RECOVERY_CREDIT_PACK_PURCHASE",
            quantity: 2,
            sourceType: "RECOVERY_CREDIT_PACK_PURCHASE",
            sourceId: lotId,
            shopifyEventHandle: eventHandle,
            shopifyReportState: "REPORTED",
            occurredAt: at,
            reportedAt: at,
          })
        : null;
    await db.recoveryCreditPurchase.create({
      data: {
        id: lotId,
        shopId: shop.id,
        planId: plan.id,
        provider,
        creditsGranted: 2,
        currentAmount: 2,
        reservedAmount: 0,
        status: "WITHDRAWN",
        activatedAt: at,
        providerPurchaseAmount: "2.00",
        providerPurchaseCurrency: "USD",
        providerValuationConfirmedAt: at,
        providerPriceSnapshot: { amount: "2.00", currency: "USD" },
        ...(purchaseEvent
          ? {
              billingPeriodId: period.id,
              shopifyPlanHandleSnapshot: handle,
              shopifyEventHandleSnapshot: eventHandle,
              providerSubscriptionIdSnapshot: providerSubscriptionId,
              usageEventId: purchaseEvent.id,
              providerUsageQuantityBeforeSnapshot: 0,
              providerUsageCostBeforeSnapshot: "0.00",
              providerUsageCostCurrencyBeforeSnapshot: "USD",
              providerUsageQuantityAfterSnapshot: 2,
              providerUsageCostAfterSnapshot: "2.00",
              providerUsageCostCurrencyAfterSnapshot: "USD",
            }
          : { providerReference: `wc-${lotId}` }),
      },
    });
    await db.recoveryCreditRefund.create({
      data: {
        shopId: shop.id,
        purchaseId: lotId,
        provider,
        source: "ADMIN",
        purchaseCreditsGrantedSnapshot: 2,
        currentAmountAtRequestSnapshot: 1,
        reservedAmountAtRequestSnapshot: 0,
        availableAmountAtRequestSnapshot: 1,
        purchaseProviderAmountSnapshot: "2.00",
        purchaseProviderCurrencySnapshot: "USD",
        status: "REQUESTED",
        holdAppliedAt: new Date("2026-11-01T00:00:00Z"),
        requestKey: `refund-${lotId}`,
        ...(purchaseEvent
          ? {
              billingPeriodIdSnapshot: period.id,
              providerSubscriptionIdSnapshot: providerSubscriptionId,
              planHandleSnapshot: handle,
              eventHandleSnapshot: eventHandle,
            }
          : {}),
      },
    });
    const funding = [
      {
        disposition: "RESTORED_SPENDABLE",
        sourceType: "FREE_RECOVERY_RESERVATION",
        owner: { counterId: counter.id },
      },
      {
        disposition: "HELD_FOR_REFUND",
        sourceType: "PURCHASED_RECOVERY_CREDITS",
        owner: { counterId: purchased.id, purchasedCreditPurchaseId: lotId },
      },
      {
        disposition: "HISTORICAL_ONLY",
        sourceType: "PAID_RECOVERY_CONVERSATION",
        billingPeriodId: period.id,
        owner: { billingPeriodEntitlementCounterId: historical.id },
      },
    ] as const;
    for (const source of funding) {
      const id = randomUUID();
      const sourceKey = `credit-reservation-${id}`;
      const billingPeriodId =
        "billingPeriodId" in source ? source.billingPeriodId : null;
      const original = await add({
        billingPeriodId,
        sourceType: source.sourceType,
        sourceId: billingPeriodId ? sourceKey : id,
      });
      const correction = await add({
        billingPeriodId,
        quantity: -1,
        correctionOfUsageEventId: original.id,
        sourceType: "RECOVERY_UNDELIVERABLE_COMPENSATION",
        sourceId: id,
        occurredAt: new Date("2026-11-03T00:00:00Z"),
      });
      await db.usageReservation.create({
        data: {
          id,
          shopId: shop.id,
          ...source.owner,
          sourceKey,
          quantity: 1,
          status: "COMMITTED",
          committedUsageEventId: original.id,
          compensationUsageEventId: correction.id,
          compensationReason: "WHATSAPP_DELIVERY_FAILED",
          compensationDisposition: source.disposition,
          compensatedAt: correction.occurredAt,
        },
      });
    }
    const retry = await add({ occurredAt: new Date("2026-11-04T00:00:00Z") });
    await db.usageReservation.create({
      data: {
        shopId: shop.id,
        counterId: counter.id,
        sourceKey: `credit-reservation-${randomUUID()}`,
        quantity: 1,
        status: "COMMITTED",
        committedUsageEventId: retry.id,
      },
    });
    await db.usageReservation.create({
      data: {
        shopId: shop.id,
        counterId: counter.id,
        sourceKey: `credit-reservation-${randomUUID()}`,
        quantity: 1,
        status: "RESERVED",
      },
    });
    await add({ metric: "OUTBOUND_AUTOMATED_MESSAGE" });
    await add({ metric: "RECOVERY_CREDIT_PACK_PURCHASE", quantity: 20 });
    await add({ provider: provider === "SHOPIFY" ? "WOOCOMMERCE" : "SHOPIFY" });
    const other = await add({ shopId: foreign.id });
    await add({ quantity: -1, correctionOfUsageEventId: other.id });
    const rows = await readCreditUsageTotals(db, { shopId: shop.id, provider });
    assert.deepEqual(rows, [
      {
        provider,
        debited: "4",
        corrected: "3",
        net: "1",
        restoredSpendable: "1",
        heldForRefund: "1",
        historicalOnly: "1",
      },
    ]);
    const empty = await readCreditUsageTotals(db, {
      shopId: `missing-${suffix}`,
      provider,
    });
    assert.equal(empty[0]?.net, "0");
  }
  const platform = await readCreditUsageTotals(db);
  assert.equal(platform.length, 2);
  for (const row of platform) {
    assert.equal(row.debited, "5");
    assert.equal(row.corrected, "3");
    assert.equal(row.net, "2");
  }
});
