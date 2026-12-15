"use server";

import { BillingAuditAction, PlatformAdminRole, Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { ensureDevelopmentPlatformAdmin } from "@/lib/auth/development-platform-admin";
import { requirePlatformAdminMutation } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import {
  canReleaseWooBillingOperation,
  wooBillingOperationsPath,
} from "@/lib/admin/woocommerce-billing-operations";

export async function releaseWooBillingOperation(formData: FormData) {
  const admin = await requirePlatformAdminMutation();
  if (admin.role !== PlatformAdminRole.SUPER_ADMIN) {
    throw new Error(
      "A super administrator is required to release a billing operation.",
    );
  }

  const id = formData.get("operationId");
  const version = formData.get("version");
  const store = formData.get("store");
  const evidence = formData.get("evidence");
  const reason = typeof evidence === "string" ? evidence.trim() : "";
  const verified = formData.get("verified") === "yes";
  const finish = (result: string): never => {
    const query = new URLSearchParams({ result });
    if (typeof store === "string" && store.length <= 255 && store.trim()) {
      query.set("store", store.trim());
    }
    redirect(`${wooBillingOperationsPath}?${query}`);
  };

  if (
    typeof id !== "string" ||
    !/^[\w-]{1,191}$/.test(id) ||
    typeof version !== "string" ||
    !/^\d{13}$/.test(version) ||
    reason.length < 10 ||
    reason.length > 1000 ||
    !verified
  ) {
    return finish("invalid");
  }

  const result = await prisma.$transaction(async (transaction) => {
    await ensureDevelopmentPlatformAdmin(transaction, admin);
    const durableAdmin = await transaction.platformAdmin.findUnique({
      where: { id: admin.id },
      select: { active: true, role: true },
    });
    if (
      !durableAdmin?.active ||
      durableAdmin.role !== PlatformAdminRole.SUPER_ADMIN
    ) {
      throw new Error("A current super administrator is required.");
    }

    const target = await transaction.billingOperation.findFirst({
      where: { id, shop: { platform: "WOOCOMMERCE" } },
      select: { shopId: true },
    });
    if (!target) return "changed";

    // Match the billing command lock order before checking current provider evidence.
    await transaction.$queryRaw(Prisma.sql`
      SELECT "id" FROM "billing"."Subscription"
      WHERE "shopId" = ${target.shopId} FOR UPDATE
    `);
    await transaction.$queryRaw(Prisma.sql`
      SELECT "id" FROM "billing"."BillingOperation" WHERE "id" = ${id} FOR UPDATE
    `);
    const operation = await transaction.billingOperation.findFirst({
      where: { id, shopId: target.shopId, shop: { platform: "WOOCOMMERCE" } },
      select: {
        kind: true,
        state: true,
        updatedAt: true,
        createdAt: true,
        lastErrorCode: true,
        providerReference: true,
        recoveryCreditPurchase: {
          select: {
            shopId: true,
            status: true,
            provider: true,
            providerReference: true,
            activatedAt: true,
            currentAmount: true,
            reservedAmount: true,
            usageEventId: true,
            providerValuationConfirmedAt: true,
          },
        },
      },
    });
    if (
      !operation ||
      operation.updatedAt.getTime() !== Number(version) ||
      !canReleaseWooBillingOperation(operation, new Date())
    ) {
      return "changed";
    }

    const purchase = operation.recoveryCreditPurchase;
    if (
      operation.kind === "ONE_TIME_CHARGE" &&
      (!purchase ||
        purchase.shopId !== target.shopId ||
        purchase.provider !== "WOOCOMMERCE" ||
        purchase.status !== "REQUESTED" ||
        purchase.providerReference !== null ||
        purchase.activatedAt !== null ||
        purchase.currentAmount !== 0 ||
        purchase.reservedAmount !== 0 ||
        purchase.usageEventId !== null ||
        purchase.providerValuationConfirmedAt !== null)
    ) {
      return "evidence";
    }

    const receipt =
      await transaction.wooCommerceBillingWebhookReceipt.findFirst({
        where: {
          OR: [
            { billingOperationId: id },
            ...(operation.providerReference
              ? [
                  {
                    providerContractId: operation.providerReference,
                    receivedAt: { gte: operation.createdAt },
                  },
                ]
              : []),
          ],
        },
        select: { id: true },
      });
    if (receipt) return "evidence";

    await transaction.billingOperation.update({
      where: { id },
      data: {
        state: "FAILED",
        lastErrorCode: "ADMIN_RELEASED_AFTER_WOO_VERIFICATION",
      },
    });
    await transaction.billingAuditEvent.create({
      data: {
        action: BillingAuditAction.BILLING_CORRECTION_CREATED,
        shopId: target.shopId,
        platformAdminId: admin.id,
        relatedEntityType: "BillingOperation",
        relatedEntityId: id,
        reason,
        beforeValue: {
          kind: operation.kind,
          state: operation.state,
          lastErrorCode: operation.lastErrorCode,
        },
        afterValue: {
          kind: operation.kind,
          state: "FAILED",
          lastErrorCode: "ADMIN_RELEASED_AFTER_WOO_VERIFICATION",
        },
      },
    });
    return "released";
  });
  return finish(result);
}
