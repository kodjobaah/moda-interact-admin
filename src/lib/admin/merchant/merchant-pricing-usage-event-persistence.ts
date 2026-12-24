import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { MerchantPricingBuilderEvent } from "./pricing-builder-payload";
import type { MerchantPricingPlanWithChildren } from "./pricing-plan";

type StoredEvent = MerchantPricingPlanWithChildren["usageEvents"][number];

export function merchantPricingUsageEventData(
  event: MerchantPricingBuilderEvent,
  position: number,
  currency: string,
) {
  return {
    eventHandle: event.eventHandle,
    adminLabel: event.adminLabel,
    creditsGrantedPerUnit: event.creditsGrantedPerUnit,
    position,
    pricingMode: event.pricingMode,
    currency,
    fixedUnitAmountMinor:
      event.pricingMode === "FIXED"
        ? (event.fixedUnitAmountMinor ?? null)
        : null,
    maximumUnitsPerBillingPeriod: event.maximumUnitsPerBillingPeriod,
    tiers:
      event.pricingMode === "FIXED"
        ? undefined
        : {
            create: (event.tiers ?? []).map((tier, position) => ({
              upTo: tier.upTo,
              amountPerUnitMinor: tier.amountPerUnitMinor ?? 0,
              flatAmountMinor: tier.flatAmountMinor ?? 0,
              position,
            })),
          },
  };
}

function hasSamePurchaseTerms(
  existing: StoredEvent,
  data: ReturnType<typeof merchantPricingUsageEventData>,
): boolean {
  const desiredTiers = data.tiers?.create ?? [];
  return (
    existing.adminLabel === data.adminLabel &&
    existing.creditsGrantedPerUnit === data.creditsGrantedPerUnit &&
    existing.position === data.position &&
    existing.pricingMode === data.pricingMode &&
    existing.currency === data.currency &&
    existing.fixedUnitAmountMinor === data.fixedUnitAmountMinor &&
    existing.maximumUnitsPerBillingPeriod ===
      data.maximumUnitsPerBillingPeriod &&
    existing.tiers.length === desiredTiers.length &&
    desiredTiers.every((tier, index) => {
      const previous = existing.tiers[index];
      return (
        previous.position === tier.position &&
        previous.upTo === tier.upTo &&
        previous.amountPerUnitMinor === tier.amountPerUnitMinor &&
        previous.flatAmountMinor === tier.flatAmountMinor
      );
    })
  );
}

export async function persistMerchantPricingUsageEvents(
  transaction: Prisma.TransactionClient,
  plan: Pick<MerchantPricingPlanWithChildren, "id" | "usageEvents">,
  events: MerchantPricingBuilderEvent[],
  currency: string,
): Promise<void> {
  const merchantPricingPlanId = plan.id;
  const existingById = new Map(plan.usageEvents.map((row) => [row.id, row]));
  const existingByHandle = new Map(
    plan.usageEvents.map((row) => [row.eventHandle, row]),
  );
  const submittedIds = new Set(events.map((event) => event.existingEventId));
  const matchedIds = new Set<string>();
  const retainedIds = new Set<string>();
  const desired = events.map((event, position) => {
    const sameHandle = existingByHandle.get(event.eventHandle);
    const previous = event.existingEventId
      ? existingById.get(event.existingEventId)
      : sameHandle && !submittedIds.has(sameHandle.id)
        ? sameHandle
        : undefined;
    if (event.existingEventId && !previous) {
      throw new Error(
        "A usage event no longer belongs to this plan. Reload and try again.",
      );
    }
    if (previous) {
      if (matchedIds.has(previous.id)) {
        throw new Error("The same usage event cannot be saved twice.");
      }
      matchedIds.add(previous.id);
    }
    const data = merchantPricingUsageEventData(event, position, currency);
    // Receipts and retries still read the original catalogue terms. A provider
    // handle correction may keep the row, while other edits replace unused rows.
    const retained =
      previous && hasSamePurchaseTerms(previous, data) ? previous : undefined;
    if (retained) retainedIds.add(retained.id);
    return { retained, data };
  });

  const replacedIds = plan.usageEvents
    .filter((row) => !retainedIds.has(row.id))
    .map((row) => row.id);
  if (replacedIds.length > 0) {
    const deleted = await transaction.merchantPricingUsageEvent.deleteMany({
      where: {
        merchantPricingPlanId,
        id: { in: replacedIds },
        billingOperations: { none: {} },
      },
    });
    if (deleted.count !== replacedIds.length) {
      throw new Error(
        "Only the Shopify event handle can be changed on a usage event referenced by billing operations.",
      );
    }
  }

  const desiredHandles = new Set(events.map((event) => event.eventHandle));
  for (const { retained, data } of desired) {
    if (
      retained &&
      retained.eventHandle !== data.eventHandle &&
      desiredHandles.has(retained.eventHandle)
    ) {
      // Free handles needed by another row before applying swaps.
      await transaction.merchantPricingUsageEvent.update({
        where: { id: retained.id, merchantPricingPlanId },
        data: { eventHandle: `temporary-${randomUUID()}` },
      });
    }
  }

  for (const { retained, data } of desired) {
    if (!retained) {
      await transaction.merchantPricingUsageEvent.create({
        data: { ...data, merchantPricingPlanId },
      });
      continue;
    }

    if (retained.eventHandle !== data.eventHandle) {
      await transaction.merchantPricingUsageEvent.update({
        where: { id: retained.id, merchantPricingPlanId },
        data: { eventHandle: data.eventHandle },
      });
    }
  }
}
