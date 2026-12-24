import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { persistMerchantPricingUsageEvents } from "../../src/lib/admin/merchant/merchant-pricing-usage-event-persistence.ts";
import type { MerchantPricingBuilderEvent } from "../../src/lib/admin/merchant/pricing-builder-payload.ts";

const bronze = {
  id: "event-bronze",
  merchantPricingPlanId: "starter",
  eventHandle: "bronze-top-up-free",
  adminLabel: "Bronze",
  position: 0,
  pricingMode: "FIXED" as const,
  creditsGrantedPerUnit: 5,
  fixedUnitAmountMinor: 2400,
  currency: "USD",
  maximumUnitsPerBillingPeriod: null,
  tiers: [],
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const silver = {
  ...bronze,
  id: "event-silver",
  eventHandle: "silver-top-up",
  adminLabel: "Silver",
  position: 1,
  creditsGrantedPerUnit: 10,
  fixedUnitAmountMinor: 4300,
};
const plan = { id: "starter", usageEvents: [bronze, silver] };

function edit(row: typeof bronze): MerchantPricingBuilderEvent {
  return {
    existingEventId: row.id,
    eventHandle: row.eventHandle,
    adminLabel: row.adminLabel,
    pricingMode: row.pricingMode,
    creditsGrantedPerUnit: row.creditsGrantedPerUnit,
    fixedUnitAmountMinor: row.fixedUnitAmountMinor,
    maximumUnitsPerBillingPeriod: row.maximumUnitsPerBillingPeriod,
  };
}

test("corrects Bronze's handle without replacing the event or touching its quote", async () => {
  const updates: Prisma.MerchantPricingUsageEventUpdateArgs[] = [];
  const transaction = {
    merchantPricingUsageEvent: {
      update: async (args: Prisma.MerchantPricingUsageEventUpdateArgs) => {
        updates.push(args);
      },
    },
  } as unknown as Prisma.TransactionClient;

  await persistMerchantPricingUsageEvents(
    transaction,
    plan,
    [{ ...edit(bronze), eventHandle: "bronze-top-up" }, edit(silver)],
    "USD",
  );

  assert.deepEqual(updates, [
    {
      where: { id: bronze.id, merchantPricingPlanId: plan.id },
      data: { eventHandle: "bronze-top-up" },
    },
  ]);
});

test("keeps the deletion safeguard when a referenced purchase quote changes", async () => {
  const deletes: Prisma.MerchantPricingUsageEventDeleteManyArgs[] = [];
  const transaction = {
    merchantPricingUsageEvent: {
      deleteMany: async (
        args: Prisma.MerchantPricingUsageEventDeleteManyArgs,
      ) => {
        deletes.push(args);
        return { count: 0 };
      },
    },
  } as unknown as Prisma.TransactionClient;

  await assert.rejects(
    persistMerchantPricingUsageEvents(
      transaction,
      plan,
      [{ ...edit(bronze), fixedUnitAmountMinor: 2500 }, edit(silver)],
      "USD",
    ),
    /referenced by billing operations/,
  );
  assert.deepEqual(deletes, [
    {
      where: {
        merchantPricingPlanId: plan.id,
        id: { in: [bronze.id] },
        billingOperations: { none: {} },
      },
    },
  ]);
});
