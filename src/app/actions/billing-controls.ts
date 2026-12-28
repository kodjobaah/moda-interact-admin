"use server";

import { BillingAuditAction, Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requirePlatformAdminMutation } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import {
  parsePlatformBillingPolicyForm,
  parseShopBillingOverrideForm,
  shopBillingOverrideRequiresSuperAdmin,
} from "@/lib/admin/billing-control-validation";

async function auditAdminId(
  principal: Awaited<ReturnType<typeof requirePlatformAdminMutation>>,
): Promise<string> {
  if (!principal.developmentBypass) return principal.id;
  const developmentAdmin = await prisma.platformAdmin.findFirst({
    where: { active: true, role: "SUPER_ADMIN" },
    select: { id: true },
  });
  if (!developmentAdmin) {
    throw new Error(
      "A provisioned SUPER_ADMIN is required for billing controls.",
    );
  }
  return developmentAdmin.id;
}

function requireSuperAdmin(
  principal: Awaited<ReturnType<typeof requirePlatformAdminMutation>>,
): void {
  if (principal.role !== "SUPER_ADMIN") {
    throw new Error("SUPER_ADMIN access is required for this control.");
  }
}

export type PlatformBillingPolicyActionResult =
  { ok: true } | { ok: false; message: string };

const platformBillingPolicyPublicErrors = new Set([
  "SUPER_ADMIN access is required for this control.",
  "A provisioned SUPER_ADMIN is required for billing controls.",
  "Default outbound hard limit must be at least 2.",
  "Default outbound soft limit must not exceed the hard limit.",
  "Default outbound hard limit must not exceed the absolute hard limit.",
  "Terminal message reserved slots must be lower than the default outbound hard limit.",
  "WhatsApp recipient suppression days must be positive.",
  "Warning threshold must be between 0 and 100 percent.",
  "Lifetime Free recovery grant must be non-negative.",
  "Daily lifetime credit limit must be between 0 and 2147483647.",
  "Daily lifetime credit limit must be a whole number.",
  "Daily lifetime credit limit is invalid.",
  "Minimum upgrade premium must be between 0 and 10000 bps.",
  "Reason must be 1000 characters or fewer.",
  "Invalid policy version. Reload the page.",
  "Platform policy changed. Reload the page before saving again.",
]);

function platformBillingPolicyClientMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "";
  if (platformBillingPolicyPublicErrors.has(message)) return message;
  if (
    /^(Absolute outbound hard limit|Default outbound soft limit|Default outbound hard limit|Terminal message reserved slots|WhatsApp recipient suppression days|Warning threshold|Lifetime Free recovery grant|Minimum upgrade premium|A reason) (is required|is invalid|must be)/.test(
      message,
    )
  ) {
    return message;
  }
  return "Platform billing policy could not be saved or refreshed. Refresh the page to verify the current policy before retrying.";
}

export async function mutatePlatformBillingPolicyAction(
  formData: FormData,
): Promise<PlatformBillingPolicyActionResult> {
  try {
    const principal = await requirePlatformAdminMutation();
    requireSuperAdmin(principal);
    const values = parsePlatformBillingPolicyForm(formData);
    const adminId = await auditAdminId(principal);

    await prisma.$transaction(
      async (transaction) => {
        const before = await transaction.platformBillingPolicy.findUnique({
          where: { id: "default" },
        });
        if (before && before.version !== values.expectedVersion) {
          throw new Error(
            "Platform policy changed. Reload the page before saving again.",
          );
        }
        if (!before && values.expectedVersion !== -1) {
          throw new Error(
            "Platform policy changed. Reload the page before saving again.",
          );
        }
        const fields = {
          globalPauseNewRecoveries: values.globalPauseNewRecoveries,
          globalPauseAutomatedWhatsapp: values.globalPauseAutomatedWhatsapp,
          absoluteOutboundHardLimit: values.absoluteOutboundHardLimit,
          lifetimeFreeRecoveryAllowance: values.lifetimeFreeRecoveryAllowance,
          ...(values.dailyLifetimeFreeRecoveryLimit !== undefined && {
            dailyLifetimeFreeRecoveryLimit:
              values.dailyLifetimeFreeRecoveryLimit,
          }),
          defaultOutboundSoftLimit: values.defaultOutboundSoftLimit,
          defaultOutboundHardLimit: values.defaultOutboundHardLimit,
          terminalMessageReservedSlots: values.terminalMessageReservedSlots,
          whatsappRecipientSuppressionDays:
            values.whatsappRecipientSuppressionDays,
          minimumUpgradePremiumBps: values.minimumUpgradePremiumBps,
        };
        if (before) {
          const changed = await transaction.platformBillingPolicy.updateMany({
            where: { id: "default", version: values.expectedVersion },
            data: { ...fields, version: { increment: 1 } },
          });
          if (changed.count !== 1)
            throw new Error(
              "Platform policy changed. Reload the page before saving again.",
            );
        } else {
          // Preserve the historical create-on-missing path, but reject competing creators.
          await transaction.platformBillingPolicy.create({
            data: { id: "default", defaultWarningPercent: 80, ...fields },
          });
        }
        const after = await transaction.platformBillingPolicy.findUniqueOrThrow(
          { where: { id: "default" } },
        );
        await transaction.billingAuditEvent.create({
          data: {
            action: BillingAuditAction.PLATFORM_POLICY_CHANGED,
            platformAdminId: adminId,
            reason: values.reason,
            relatedEntityType: "PlatformBillingPolicy",
            relatedEntityId: after.id,
            beforeValue: before as unknown as Prisma.InputJsonValue,
            afterValue: after as unknown as Prisma.InputJsonValue,
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    revalidatePath("/billing");
    revalidatePath("/system-controls/platform-policy");
    return { ok: true };
  } catch (cause) {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      (cause.code === "P2034" || cause.code === "P2002")
    ) {
      return {
        ok: false,
        message:
          "Platform policy changed. Reload the page before saving again.",
      };
    }
    return { ok: false, message: platformBillingPolicyClientMessage(cause) };
  }
}

export async function mutateShopBillingOverrideAction(
  formData: FormData,
): Promise<void> {
  const principal = await requirePlatformAdminMutation();
  const values = parseShopBillingOverrideForm(formData);
  const adminId = await auditAdminId(principal);

  await prisma.$transaction(async (transaction) => {
    const [shop, platform, existing] = await Promise.all([
      transaction.shop.findUnique({
        where: { id: values.shopId },
        select: {
          subscription: {
            select: {
              plan: {
                select: {
                  id: true,
                },
              },
            },
          },
        },
      }),
      transaction.platformBillingPolicy.findUnique({
        where: { id: "default" },
      }),
      transaction.shopBillingPolicyOverride.findUnique({
        where: { shopId: values.shopId },
      }),
    ]);
    if (!shop) throw new Error("Shop not found.");
    if (!platform)
      throw new Error("Platform billing policy is not configured.");
    if (!shop.subscription?.plan) {
      throw new Error(
        "A mapped billing plan is required before setting overrides.",
      );
    }

    if (shopBillingOverrideRequiresSuperAdmin(values, existing)) {
      requireSuperAdmin(principal);
    }

    if (
      values.outboundHardLimit !== null &&
      values.outboundHardLimit > platform.absoluteOutboundHardLimit
    ) {
      throw new Error(
        "Shop hard limit cannot exceed the platform hard ceiling.",
      );
    }
    const effectiveHard =
      values.outboundHardLimit ?? platform.defaultOutboundHardLimit;
    const effectiveSoft =
      values.outboundSoftLimit ?? platform.defaultOutboundSoftLimit;
    if (effectiveSoft >= effectiveHard) {
      throw new Error(
        "The effective soft limit must be below the effective hard limit.",
      );
    }
    if (
      values.recoverySafetyCeiling !== null &&
      values.recoverySafetyCeiling > platform.absoluteOutboundHardLimit
    ) {
      throw new Error(
        "Recovery safety ceiling cannot exceed the platform hard ceiling.",
      );
    }
    const effectiveTerminalReserved =
      values.terminalMessageReservedSlots ??
      platform.terminalMessageReservedSlots;
    if (
      effectiveTerminalReserved < 1 ||
      effectiveTerminalReserved >= effectiveHard
    ) {
      throw new Error(
        "Terminal message reserved slots must be at least 1 and lower than the effective hard limit.",
      );
    }

    const after = await transaction.shopBillingPolicyOverride.upsert({
      where: { shopId: values.shopId },
      create: {
        shopId: values.shopId,
        outboundSoftLimit: values.outboundSoftLimit,
        outboundHardLimit: values.outboundHardLimit,
        pauseNewRecoveries: values.pauseNewRecoveries,
        pauseAutomatedWhatsapp: values.pauseAutomatedWhatsapp,
        recoverySafetyCeiling: values.recoverySafetyCeiling,
        terminalMessageReservedSlots: values.terminalMessageReservedSlots,
        expiresAt: values.expiresAt,
        reason: values.reason,
        updatedByPlatformAdminId: adminId,
      },
      update: {
        outboundSoftLimit: values.outboundSoftLimit,
        outboundHardLimit: values.outboundHardLimit,
        pauseNewRecoveries: values.pauseNewRecoveries,
        pauseAutomatedWhatsapp: values.pauseAutomatedWhatsapp,
        recoverySafetyCeiling: values.recoverySafetyCeiling,
        terminalMessageReservedSlots: values.terminalMessageReservedSlots,
        expiresAt: values.expiresAt,
        reason: values.reason,
        updatedByPlatformAdminId: adminId,
      },
    });
    await transaction.billingAuditEvent.create({
      data: {
        action: BillingAuditAction.SHOP_OVERRIDE_CHANGED,
        shopId: values.shopId,
        platformAdminId: adminId,
        reason: values.reason,
        relatedEntityType: "ShopBillingPolicyOverride",
        relatedEntityId: after.id,
        beforeValue: existing as unknown as Prisma.InputJsonValue,
        afterValue: after as unknown as Prisma.InputJsonValue,
      },
    });
  });
  revalidatePath("/");
}
