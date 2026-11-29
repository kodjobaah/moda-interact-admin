import type { PrismaClient } from "@prisma/client";
import {
  RetryRepairReleaseConflict,
  type RepairReleaseInput,
} from "./recovery-retry-repair-resolution.ts";

export type RetryReviewInput = RepairReleaseInput & {
  disposition: "REVIEW_TEMPORARY" | "REVIEW_TERMINAL";
};
// Defensive Admin guard; Background remains the authoritative classifier and
// independently rejects any known code at claim, funding and final permit.
const knownCodes = new Set([
  "2",
  "131000",
  "131016",
  "131057",
  "133004",
  "4",
  "80007",
  "130429",
  "131056",
  "100",
  "190",
  "10",
  "200",
  "368",
  "131005",
  "131008",
  "131009",
  "131030",
  "131031",
  "131042",
  "131045",
  "131047",
  "131048",
  "131051",
  "131052",
  "131053",
  "132000",
  "132001",
  "132005",
  "132007",
  "132012",
  "132015",
  "132016",
  "133010",
  "131021",
  "131026",
  "131050",
  "131049",
]);

export function isReviewableProviderCode(code: string | null): code is string {
  return (
    !!code && /^[A-Za-z0-9_.:-]{1,64}$/.test(code) && !knownCodes.has(code)
  );
}

/** Only an authenticated operator who has independently verified the unknown
 * provider error may classify it. Preserve its original code and failure time.
 * An unknown outcome, missing code or known policy cannot be overridden.
 * This records an attestation, not a provider send or funding authorization.
 */
export async function executeRetryReviewResolution(
  db: Pick<PrismaClient, "$transaction">,
  principal: { id: string; developmentBypass: boolean },
  input: RetryReviewInput,
  clock = () => new Date(),
): Promise<{
  kind: "recorded" | "existing";
  policy: "REVIEW_REQUIRED" | "DO_NOT_RETRY";
  notBeforeAt: Date | null;
}> {
  if (principal.developmentBypass || !principal.id)
    throw new Error("A provisioned platform administrator is required.");
  if (
    ![input.intentId, input.recoveryId].every((id) =>
      /^[A-Za-z0-9_-]{1,100}$/.test(id),
    ) ||
    !isReviewableProviderCode(input.expectedProviderFailureCode) ||
    input.bulkScope ||
    !["REVIEW_TEMPORARY", "REVIEW_TERMINAL"].includes(input.disposition)
  )
    throw new Error(
      "An unknown provider code and explicit review disposition are required.",
    );
  const evidenceReference = input.evidenceReference.trim();
  const reason = input.reason.trim();
  if (
    !evidenceReference ||
    evidenceReference.length > 256 ||
    !reason ||
    reason.length > 1000
  )
    throw new Error(
      "A verified review evidence reference and rationale are required.",
    );
  const policy =
    input.disposition === "REVIEW_TERMINAL"
      ? ("DO_NOT_RETRY" as const)
      : ("REVIEW_REQUIRED" as const);
  return db.$transaction(
    async (tx) => {
      const actor = await tx.platformAdmin.findUnique({
        where: { id: principal.id },
        select: { active: true, role: true },
      });
      if (!actor?.active || !["ADMIN", "SUPER_ADMIN"].includes(actor.role))
        throw new Error("Platform administrator authorization is required.");
      const intent = await tx.recoveryOutreachRetryIntent.findUnique({
        where: { id: input.intentId },
        include: {
          repairResolution: true,
          failedMessage: true,
          failedAttempt: {
            include: { checkoutRecovery: { include: { conversation: true } } },
          },
        },
      });
      if (
        !intent ||
        intent.cancelledAt ||
        intent.providerFailureCode !== input.expectedProviderFailureCode ||
        (intent.policy !== "REVIEW_REQUIRED" &&
          !(
            intent.policy === "DO_NOT_RETRY" &&
            intent.repairResolution?.disposition === "REVIEW_TERMINAL"
          ))
      )
        throw new RetryRepairReleaseConflict();
      const attempt = intent.failedAttempt;
      const recovery = attempt.checkoutRecovery;
      const message = intent.failedMessage;
      if (
        recovery.id !== input.recoveryId ||
        recovery.generation !== intent.expectedGeneration ||
        recovery.lastExternalActivityAt.getTime() !==
          intent.expectedLastExternalActivityAt.getTime() ||
        !["DETECTED", "MESSAGE_SENT"].includes(recovery.status) ||
        recovery.completedAt ||
        recovery.expiredAt ||
        recovery.admissionBlockReason === "WHATSAPP_RECIPIENT_SUPPRESSED" ||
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
        message.providerFailureCode !== intent.providerFailureCode ||
        !recovery.conversation ||
        recovery.conversation.id !== message.conversationId ||
        recovery.conversation.controlMode !== "AI" ||
        recovery.conversation.inboundVersion !== 0 ||
        recovery.conversation.lastInboundAt
      )
        throw new RetryRepairReleaseConflict(
          "The original confirmed failure is no longer eligible for review release.",
        );
      if (intent.repairResolution) {
        const previous = intent.repairResolution;
        if (
          intent.policy === policy &&
          previous.disposition === input.disposition &&
          previous.actorPlatformAdminId === principal.id &&
          previous.providerFailureCode === input.expectedProviderFailureCode &&
          previous.evidenceReference === evidenceReference &&
          previous.reason === reason &&
          (policy === "DO_NOT_RETRY"
            ? !intent.notBeforeAt
            : !!intent.notBeforeAt && intent.notBeforeAt >= previous.resolvedAt)
        )
          return {
            kind: "existing" as const,
            policy,
            notBeforeAt: intent.notBeforeAt,
          };
        throw new RetryRepairReleaseConflict(
          "A review resolution is already recorded for this intent.",
        );
      }
      if (
        input.expectedIntentUpdatedAt !== undefined &&
        intent.updatedAt.toISOString() !== input.expectedIntentUpdatedAt
      )
        throw new RetryRepairReleaseConflict();
      if (intent.notBeforeAt || intent.policy !== "REVIEW_REQUIRED")
        throw new RetryRepairReleaseConflict();
      const now = clock();
      if (!Number.isFinite(now.getTime()) || now < message.failedAt)
        throw new Error("Invalid review resolution time.");
      const notBeforeAt = policy === "DO_NOT_RETRY" ? null : now;
      const changed = await tx.recoveryOutreachRetryIntent.updateMany({
        where: {
          id: intent.id,
          policy: "REVIEW_REQUIRED",
          providerFailureCode: input.expectedProviderFailureCode,
          cancelledAt: null,
          notBeforeAt: null,
          updatedAt: intent.updatedAt,
        },
        data: { policy, notBeforeAt },
      });
      if (changed.count !== 1) throw new RetryRepairReleaseConflict();
      await tx.recoveryOutreachRetryRepairResolution.create({
        data: {
          intentId: intent.id,
          providerFailureCode: input.expectedProviderFailureCode,
          actorPlatformAdminId: principal.id,
          evidenceReference,
          reason,
          disposition: input.disposition,
          resolvedAt: now,
        },
      });
      return { kind: "recorded" as const, policy, notBeforeAt };
    },
    { isolationLevel: "Serializable" },
  );
}
