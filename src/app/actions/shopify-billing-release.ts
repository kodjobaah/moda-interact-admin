"use server";

import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requirePlatformAdminMutation } from "@/lib/auth/platform-admin";
import { ensureDevelopmentPlatformAdmin } from "@/lib/auth/development-platform-admin";
import {
  matchesShopifyBillingContext,
  readShopifyBillingSnapshot,
  shopifyBillingReleasePath,
  shopifyMeterIsUnchanged,
} from "@/lib/admin/shopify-billing-release";

class ReleaseConflict extends Error {}

const releaseState = {
  state: "FAILED",
  lastErrorCode: "ADMIN_RELEASED_AFTER_SHOPIFY_VERIFICATION",
} as const;
const openStates = [
  "INITIATING",
  "AWAITING_CONFIRMATION",
  "OUTCOME_UNKNOWN",
] as const;

export async function releaseShopifyBillingHold(form: FormData) {
  const admin = await requirePlatformAdminMutation();
  if (admin.role !== "SUPER_ADMIN")
    throw new Error("Super administrator access is required.");
  const id = form.get("id");
  const shopId = form.get("shopId");
  const version = form.get("version");
  const kind = form.get("kind");
  const note = form.get("note");
  const reason = typeof note === "string" ? note.trim() : "";
  const finish = (result: string): never =>
    redirect(
      `${shopifyBillingReleasePath}?${new URLSearchParams({ result, ...(typeof shopId === "string" && shopId.length <= 191 ? { shop: shopId } : {}) })}`,
    );
  if (
    typeof id !== "string" ||
    !id ||
    id.length > 191 ||
    typeof shopId !== "string" ||
    !shopId ||
    shopId.length > 191 ||
    typeof version !== "string" ||
    !/^\d{13}$/.test(version) ||
    (kind !== "credit" && kind !== "subscription") ||
    reason.length < 10 ||
    reason.length > 1000
  )
    return finish("invalid");

  const shop = await prisma.shop.findFirst({
    where: { id: shopId, platform: "SHOPIFY" },
    select: { shopifyShopId: true },
  });
  if (!shop?.shopifyShopId) return finish("unverified");
  const checkedShopGid = shop.shopifyShopId;
  const provider = await readShopifyBillingSnapshot(checkedShopGid).catch(
    () => null,
  );
  if (!provider || !Array.isArray(provider.items)) return finish("unverified");

  const result = await prisma
    .$transaction(
      async (tx) => {
        await ensureDevelopmentPlatformAdmin(tx, admin);
        const durable = await tx.platformAdmin.findUnique({
          where: { id: admin.id },
          select: { role: true, active: true },
        });
        if (!durable?.active || durable.role !== "SUPER_ADMIN")
          throw new Error("Super administrator access is required.");
        const scope = {
          id,
          shopId,
          updatedAt: new Date(Number(version)),
          shop: { platform: "SHOPIFY" as const, shopifyShopId: checkedShopGid },
        };
        let beforeValue: Prisma.InputJsonObject;
        let afterValue: Prisma.InputJsonObject;
        if (kind === "credit") {
          const purchase = await tx.recoveryCreditPurchase.findFirst({
            where: {
              ...scope,
              provider: "SHOPIFY",
              status: "REQUESTED",
              currentAmount: 0,
              reservedAmount: 0,
              activatedAt: null,
              providerReference: null,
              providerValuationConfirmedAt: null,
              providerPurchaseAmount: null,
              providerUsageQuantityAfterSnapshot: null,
            },
            include: { billingPeriod: true, usageEvent: true },
          });
          if (!purchase) return "changed";
          const event = purchase.usageEvent;
          if (
            !event ||
            event.shopId !== shopId ||
            event.billingPeriodId !== purchase.billingPeriodId ||
            event.sourceId !== id ||
            event.shopifyEventHandle !== purchase.shopifyEventHandleSnapshot ||
            !matchesShopifyBillingContext(provider, {
              contractId: purchase.providerSubscriptionIdSnapshot,
              plan: purchase.shopifyPlanHandleSnapshot,
              start: purchase.billingPeriod?.periodStart ?? null,
              end: purchase.billingPeriod?.periodEnd ?? null,
            }) ||
            !shopifyMeterIsUnchanged(provider, {
              handle: purchase.shopifyEventHandleSnapshot,
              units: purchase.providerUsageQuantityBeforeSnapshot,
              cost: purchase.providerUsageCostBeforeSnapshot,
              currency: purchase.providerUsageCostCurrencyBeforeSnapshot,
            })
          )
            return "unverified";

          // The reporting worker claims only reportable rows. Release and claim
          // compete on the same row so the original event cannot be sent afterward.
          const stopped = await tx.usageEvent.updateMany({
            where: {
              id: event.id,
              shopId,
              provider: "SHOPIFY",
              metric: "RECOVERY_CREDIT_PACK_PURCHASE",
              shopifyReportState: "PENDING",
              reportAttemptCount: 0,
              lastReportAttemptAt: null,
              reportedAt: null,
            },
            data: { shopifyReportState: "NOT_APPLICABLE", nextReportAt: null },
          });
          if (stopped.count !== 1) return "reported";
          const withdrawn = await tx.recoveryCreditPurchase.updateMany({
            where: { ...scope, version: purchase.version, status: "REQUESTED" },
            data: { status: "WITHDRAWN", version: { increment: 1 } },
          });
          if (withdrawn.count !== 1) throw new ReleaseConflict();
          const operation = await tx.billingOperation.findUnique({
            where: { recoveryCreditPurchaseId: id },
            select: {
              id: true,
              shopId: true,
              kind: true,
              state: true,
              providerReference: true,
            },
          });
          if (operation) {
            const closed = await tx.billingOperation.updateMany({
              where: {
                id: operation.id,
                shopId,
                kind: "ONE_TIME_CHARGE",
                requestKey: `shopify:one-time-charge:${id}`,
                state: "INITIATING",
                providerReference: null,
              },
              data: releaseState,
            });
            if (closed.count !== 1) throw new ReleaseConflict();
          }

          beforeValue = {
            status: purchase.status,
            usageEventId: event.id,
            reportState: event.shopifyReportState,
          };
          afterValue = {
            status: "WITHDRAWN",
            usageEventId: event.id,
            reportState: "NOT_APPLICABLE",
          };
        } else {
          const subscription = await tx.subscription.findFirst({
            where: {
              ...scope,
              status: "ACTIVE",
              pendingPlanId: { not: null },
              pendingShopifyPlanHandle: { not: null },
            },
            select: {
              providerSubscriptionId: true,
              observedShopifyPlanHandle: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              pendingPlanId: true,
              pendingShopifyPlanHandle: true,
              pendingEffectiveAt: true,
              cancelAtPeriodEnd: true,
            },
          });
          if (!subscription) return "changed";
          if (
            provider.pendingUpdate !== null ||
            provider.cancelAtEndOfCycle !== false ||
            subscription.cancelAtPeriodEnd ||
            !matchesShopifyBillingContext(provider, {
              contractId: subscription.providerSubscriptionId,
              plan: subscription.observedShopifyPlanHandle,
              start: subscription.currentPeriodStart,
              end: subscription.currentPeriodEnd,
            })
          )
            return "unverified";
          const cleared = await tx.subscription.updateMany({
            where: {
              ...scope,
              pendingPlanId: subscription.pendingPlanId,
              pendingShopifyPlanHandle: subscription.pendingShopifyPlanHandle,
            },
            data: {
              pendingPlanId: null,
              pendingShopifyPlanHandle: null,
              pendingEffectiveAt: null,
            },
          });
          if (cleared.count !== 1) throw new ReleaseConflict();
          const operations = await tx.billingOperation.findMany({
            where: {
              shopId,
              kind: "PLAN_SWITCH",
              requestKey: { startsWith: "shopify:" },
              state: { in: [...openStates] },
              merchantPricingPlan: {
                shopifyPlanHandle: subscription.pendingShopifyPlanHandle ?? "",
              },
            },
            select: { id: true, state: true },
            take: 2,
          });
          if (operations.length > 1) throw new ReleaseConflict();
          const operation = operations[0];
          if (operation) {
            const closed = await tx.billingOperation.updateMany({
              where: { id: operation.id, state: operation.state },
              data: releaseState,
            });
            if (closed.count !== 1) throw new ReleaseConflict();
          }

          beforeValue = {
            pendingPlanId: subscription.pendingPlanId,
            pendingShopifyPlanHandle: subscription.pendingShopifyPlanHandle,
            pendingEffectiveAt:
              subscription.pendingEffectiveAt?.toISOString() ?? null,
          };
          afterValue = {
            pendingPlanId: null,
            pendingShopifyPlanHandle: null,
            pendingEffectiveAt: null,
          };
        }
        await tx.billingAuditEvent.create({
          data: {
            action: "BILLING_CORRECTION_CREATED",
            shopId,
            platformAdminId: admin.id,
            reason,
            relatedEntityType:
              kind === "credit" ? "RecoveryCreditPurchase" : "Subscription",
            relatedEntityId: id,
            beforeValue,
            afterValue: {
              ...afterValue,
              shopifyContractId: provider.legacySubscriptionId,
            },
          },
        });
        return "released";
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
    .catch((error) => {
      if (
        error instanceof ReleaseConflict ||
        (error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2034")
      )
        return "changed";
      throw error;
    });
  return finish(result);
}
