import "server-only";
import { createLogger } from "@modainteract/moda-interact-shared/logging";
import { resolveDeploymentEnvironmentName } from "../auth/environment";
import type { Prisma } from "@prisma/client";
import { requirePlatformAdminRead } from "../auth/platform-admin";
import { prisma } from "../prisma";
import { isReviewableProviderCode } from "./recovery-retry-review-resolution";
import {
  isRetryResolutionId,
  RETRY_RESOLUTION_PAGE_SIZE,
  type RetryResolutionTarget,
} from "./recovery-retry-resolution-form";

const logger = createLogger({
  serviceName: "moda-interact-admin",
  environment: resolveDeploymentEnvironmentName(),
});

const select = {
  id: true,
  policy: true,
  providerFailureCode: true,
  updatedAt: true,
  notBeforeAt: true,
  cancelledAt: true,
  expectedGeneration: true,
  expectedLastExternalActivityAt: true,
  failedMessage: {
    select: {
      id: true,
      status: true,
      direction: true,
      senderType: true,
      providerMessageId: true,
      failedAt: true,
      deliveredAt: true,
      readAt: true,
      providerFailureCode: true,
      dispatchProviderAccountId: true,
      dispatchProviderPhoneNumberId: true,
      conversationId: true,
    },
  },
  failedAttempt: {
    select: {
      id: true,
      outboundMessageId: true,
      sequence: true,
      trigger: true,
      status: true,
      initiatedBy: true,
      customerRespondedAt: true,
      checkoutRecovery: {
        select: {
          id: true,
          generation: true,
          status: true,
          lastExternalActivityAt: true,
          completedAt: true,
          expiredAt: true,
          admissionBlockReason: true,
          shop: { select: { domain: true, platform: true } },
          conversation: {
            select: {
              id: true,
              controlMode: true,
              inboundVersion: true,
              lastInboundAt: true,
            },
          },
        },
      },
    },
  },
  repairResolution: {
    select: {
      actorPlatformAdminId: true,
      disposition: true,
      providerFailureCode: true,
      evidenceReference: true,
      reason: true,
      resolvedAt: true,
    },
  },
  automaticRepairEvidence: {
    orderBy: [{ resolvedAt: "desc" }, { id: "desc" }],
    take: 3,
    select: {
      id: true,
      configurationId: true,
      configurationVersion: true,
      configurationUpdatedAt: true,
      evidenceMessageId: true,
      evidenceReceiptId: true,
      resolvedAt: true,
    },
  },
  _count: { select: { automaticRepairEvidence: true } },
} satisfies Prisma.RecoveryOutreachRetryIntentSelect;

type StoredIntent = Prisma.RecoveryOutreachRetryIntentGetPayload<{
  select: typeof select;
}>;
const iso = (value: Date | null) => value?.toISOString() ?? null;

function targetFor(
  row: StoredIntent,
): { action: "repair" | "review"; target: RetryResolutionTarget } | null {
  const recovery = row.failedAttempt.checkoutRecovery;
  const attempt = row.failedAttempt;
  const message = row.failedMessage;
  // This is a presentation hint only; the mutation and Background worker
  // independently check the current lineage, funding, consent and eligibility.
  if (
    row.cancelledAt ||
    row.repairResolution ||
    !row.providerFailureCode ||
    attempt.status !== "FAILED" ||
    attempt.initiatedBy === "HUMAN" ||
    attempt.customerRespondedAt ||
    attempt.outboundMessageId !== message.id ||
    message.status !== "FAILED" ||
    message.direction !== "OUTBOUND" ||
    message.senderType !== "AUTOMATION" ||
    !message.providerMessageId ||
    !message.failedAt ||
    message.deliveredAt ||
    message.readAt ||
    message.providerFailureCode !== row.providerFailureCode ||
    recovery.generation !== row.expectedGeneration ||
    recovery.lastExternalActivityAt.getTime() !==
      row.expectedLastExternalActivityAt.getTime() ||
    !["DETECTED", "MESSAGE_SENT"].includes(recovery.status) ||
    recovery.completedAt ||
    recovery.expiredAt ||
    recovery.admissionBlockReason === "WHATSAPP_RECIPIENT_SUPPRESSED" ||
    !recovery.conversation ||
    recovery.conversation.id !== message.conversationId ||
    recovery.conversation.controlMode !== "AI" ||
    recovery.conversation.inboundVersion !== 0 ||
    recovery.conversation.lastInboundAt
  )
    return null;
  const repair =
    row.policy === "REPAIR_REQUIRED" &&
    /^[0-9]{1,64}$/.test(row.providerFailureCode) &&
    !["131021", "131026", "131050", "131049"].includes(
      row.providerFailureCode,
    ) &&
    (!row.notBeforeAt || row._count.automaticRepairEvidence > 0);
  const review =
    row.policy === "REVIEW_REQUIRED" &&
    !row.notBeforeAt &&
    isReviewableProviderCode(row.providerFailureCode);
  if (!repair && !review) return null;
  return {
    action: repair ? "repair" : "review",
    target: {
      intentId: row.id,
      recoveryId: recovery.id,
      expectedProviderFailureCode: row.providerFailureCode,
      expectedIntentUpdatedAt: row.updatedAt.toISOString(),
      providerAccountId: message.dispatchProviderAccountId,
      providerPhoneNumberId: message.dispatchProviderPhoneNumberId,
    },
  };
}

function projectRow(row: StoredIntent) {
  const recovery = row.failedAttempt.checkoutRecovery;
  return {
    id: row.id,
    recoveryId: recovery.id,
    recoveryStatus: recovery.status,
    generation: recovery.generation,
    shopDomain: recovery.shop.domain,
    platform: recovery.shop.platform,
    attemptId: row.failedAttempt.id,
    sequence: row.failedAttempt.sequence,
    trigger: row.failedAttempt.trigger,
    policy: row.policy,
    providerFailureCode: row.providerFailureCode,
    providerAccountId: row.failedMessage.dispatchProviderAccountId,
    providerPhoneNumberId: row.failedMessage.dispatchProviderPhoneNumberId,
    failedAt: iso(row.failedMessage.failedAt),
    notBeforeAt: iso(row.notBeforeAt),
    cancelledAt: iso(row.cancelledAt),
    manual: row.repairResolution
      ? {
          ...row.repairResolution,
          resolvedAt: row.repairResolution.resolvedAt.toISOString(),
        }
      : null,
    automatic: row.automaticRepairEvidence.map((proof) => ({
      ...proof,
      configurationUpdatedAt: proof.configurationUpdatedAt.toISOString(),
      resolvedAt: proof.resolvedAt.toISOString(),
    })),
    automaticCount: row._count.automaticRepairEvidence,
    resolution: targetFor(row),
  };
}

export type RetryResolutionRow = ReturnType<typeof projectRow>;

export async function readRecoveryRetryResolutions(input: {
  view?: string;
  recoveryId?: string;
  cursor?: string;
}) {
  const principal = await requirePlatformAdminRead();
  const canMutate =
    !principal.developmentBypass &&
    ["ADMIN", "SUPER_ADMIN"].includes(principal.role);
  const view = input.view === "all" ? "all" : "held";
  const recoveryId = isRetryResolutionId(input.recoveryId)
    ? input.recoveryId
    : "";
  const cursor = isRetryResolutionId(input.cursor) ? input.cursor : "";
  const invalidRecoveryId = !!input.recoveryId && !recoveryId;
  if (invalidRecoveryId)
    return {
      view,
      recoveryId: "",
      invalidRecoveryId,
      canMutate,
      rows: [] as RetryResolutionRow[],
      nextCursor: null,
    };
  const where: Prisma.RecoveryOutreachRetryIntentWhereInput = {
    ...(view === "held"
      ? {
          policy: { in: ["REPAIR_REQUIRED", "REVIEW_REQUIRED"] },
          cancelledAt: null,
          repairResolution: { is: null },
        }
      : {}),
    ...(recoveryId
      ? { failedAttempt: { checkoutRecoveryId: recoveryId } }
      : {}),
    ...(cursor ? { id: { lt: cursor } } : {}),
  };
  const found = await prisma.recoveryOutreachRetryIntent
    .findMany({
      where,
      select,
      orderBy: { id: "desc" },
      take: RETRY_RESOLUTION_PAGE_SIZE + 1,
    })
    .catch((error) => {
      logger.error("admin.recovery_delivery_retry.resolution_read_failed", {
        error,
      });
      throw error;
    });
  const rows = found.slice(0, RETRY_RESOLUTION_PAGE_SIZE).map(projectRow);
  return {
    view,
    recoveryId,
    invalidRecoveryId,
    canMutate,
    rows,
    nextCursor:
      found.length > RETRY_RESOLUTION_PAGE_SIZE ? rows.at(-1)!.id : null,
  };
}
