import type { PrismaClient } from "@prisma/client";

export type RepairReleaseInput = {
  intentId: string;
  recoveryId: string;
  expectedProviderFailureCode: string;
  evidenceReference: string;
  reason: string;
  expectedIntentUpdatedAt?: string;
  bulkScope?: { providerAccountId: string; providerPhoneNumberId: string };
};

export class RetryRepairReleaseConflict extends Error {
  constructor(
    message = "The retry intent has changed. Refresh before recording a repair.",
  ) {
    super(message);
    this.name = "RetryRepairReleaseConflict";
  }
}

/** Internal persistence boundary; only the authenticated server adapter may
 * supply a principal. The evidence reference identifies an independently
 * verified repair (incident, configuration validation or provider case).
 * Never store credentials or customer message content in evidence or notes.
 * No credit, send, consent or recovery-state mutation is performed here.
 */
export async function executeRetryRepairRelease(
  db: Pick<PrismaClient, "$transaction">,
  principal: { id: string; developmentBypass: boolean },
  input: RepairReleaseInput,
  clock = () => new Date(),
): Promise<{ kind: "released" | "existing"; notBeforeAt: Date }> {
  if (principal.developmentBypass || !principal.id)
    throw new Error("A provisioned platform administrator is required.");
  if (
    ![input.intentId, input.recoveryId].every((id) =>
      /^[A-Za-z0-9_-]{1,100}$/.test(id),
    ) ||
    !/^[0-9]{1,64}$/.test(input.expectedProviderFailureCode)
  )
    throw new Error("Invalid retry identity.");
  const evidenceReference = input.evidenceReference.trim();
  const reason = input.reason.trim();
  if (
    !evidenceReference ||
    evidenceReference.length > 256 ||
    !reason ||
    reason.length > 1000
  )
    throw new Error("A repair evidence reference and rationale are required.");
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
          automaticRepairEvidence: { select: { id: true }, take: 1 },
          failedMessage: true,
          failedAttempt: {
            include: { checkoutRecovery: { include: { conversation: true } } },
          },
        },
      });
      if (
        !intent ||
        intent.policy !== "REPAIR_REQUIRED" ||
        intent.cancelledAt ||
        intent.providerFailureCode !== input.expectedProviderFailureCode ||
        ["131021", "131026", "131050", "131049"].includes(
          input.expectedProviderFailureCode,
        )
      )
        throw new RetryRepairReleaseConflict();
      const attempt = intent.failedAttempt;
      const recovery = attempt.checkoutRecovery;
      const message = intent.failedMessage;
      // Check the actual persisted dispatch identity inside the same transaction,
      // not the browser's selection or current sender-pool membership.
      if (
        input.bulkScope &&
        (intent.providerFailureCode !== "190" ||
          !/^[0-9]{1,64}$/.test(input.bulkScope.providerAccountId) ||
          !/^[0-9]{1,64}$/.test(input.bulkScope.providerPhoneNumberId) ||
          message.dispatchProviderAccountId !==
            input.bulkScope.providerAccountId ||
          message.dispatchProviderPhoneNumberId !==
            input.bulkScope.providerPhoneNumberId)
      )
        throw new RetryRepairReleaseConflict(
          "The failed delivery does not match the verified shared credential scope.",
        );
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
        message.deliveredAt ||
        message.readAt ||
        !message.failedAt ||
        message.providerFailureCode !== intent.providerFailureCode ||
        !recovery.conversation ||
        recovery.conversation.id !== message.conversationId ||
        recovery.conversation.controlMode !== "AI" ||
        recovery.conversation.inboundVersion !== 0 ||
        recovery.conversation.lastInboundAt
      )
        throw new RetryRepairReleaseConflict(
          "The original failed outreach is no longer eligible for repair release.",
        );
      // Idempotent only for the exact same verified repair. Do not replace an
      // audit row or move the due time on retries/lost acknowledgements.
      if (intent.repairResolution) {
        const previous = intent.repairResolution;
        if (
          intent.notBeforeAt &&
          previous.actorPlatformAdminId === principal.id &&
          previous.disposition === "REPAIR_VERIFIED" &&
          previous.providerFailureCode === intent.providerFailureCode &&
          previous.evidenceReference === evidenceReference &&
          previous.reason === reason &&
          intent.notBeforeAt.getTime() >= previous.resolvedAt.getTime()
        )
          return { kind: "existing" as const, notBeforeAt: intent.notBeforeAt };
        throw new RetryRepairReleaseConflict(
          "A repair resolution is already recorded for this intent.",
        );
      }
      if (
        input.expectedIntentUpdatedAt !== undefined &&
        intent.updatedAt.toISOString() !== input.expectedIntentUpdatedAt
      )
        throw new RetryRepairReleaseConflict();
      if (intent.notBeforeAt && !intent.automaticRepairEvidence.length)
        throw new RetryRepairReleaseConflict(
          "A retry date exists without repair evidence.",
        );
      const now = clock();
      if (!Number.isFinite(now.getTime()) || now < message.failedAt)
        throw new Error("Invalid repair resolution time.");
      const notBeforeAt = new Date(
        Math.max(now.getTime(), intent.notBeforeAt?.getTime() ?? 0),
      );
      const changed = await tx.recoveryOutreachRetryIntent.updateMany({
        where: {
          id: intent.id,
          policy: "REPAIR_REQUIRED",
          providerFailureCode: intent.providerFailureCode,
          cancelledAt: null,
          notBeforeAt: intent.notBeforeAt,
          updatedAt: intent.updatedAt,
        },
        data: { notBeforeAt },
      });
      if (changed.count !== 1) throw new RetryRepairReleaseConflict();
      await tx.recoveryOutreachRetryRepairResolution.create({
        data: {
          intentId: intent.id,
          providerFailureCode: input.expectedProviderFailureCode,
          actorPlatformAdminId: principal.id,
          evidenceReference,
          reason,
          resolvedAt: now,
        },
      });
      return { kind: "released" as const, notBeforeAt };
    },
    { isolationLevel: "Serializable" },
  );
}
