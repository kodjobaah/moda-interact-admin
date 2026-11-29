import "server-only";
import { createLogger } from "@modainteract/moda-interact-shared/logging";
import { resolveDeploymentEnvironmentName } from "../auth/environment";
import { requirePlatformAdminMutation } from "../auth/platform-admin";
import { prisma } from "../prisma";
import {
  executeRetryRepairRelease,
  type RepairReleaseInput,
} from "./recovery-retry-repair-resolution";
import {
  executeRetryReviewResolution,
  type RetryReviewInput,
} from "./recovery-retry-review-resolution";

const logger = createLogger({
  serviceName: "moda-interact-admin",
  environment: resolveDeploymentEnvironmentName(),
});

/** Internal authenticated adapter for Admin repair and review actions. This is not
 * a server action or public route. Evidence is an operator attestation of a
 * repair verified outside this action, not an automatic provider probe.
 */
export async function releaseVerifiedRecoveryRetryRepair(
  input: RepairReleaseInput,
) {
  return recordRetryResolution(input, "repair", (principal) =>
    executeRetryRepairRelease(prisma, principal, input),
  );
}
export async function recordVerifiedRecoveryRetryReview(
  input: RetryReviewInput,
) {
  return recordRetryResolution(input, "review", (principal) =>
    executeRetryReviewResolution(prisma, principal, input),
  );
}
async function recordRetryResolution<T extends { kind: string }>(
  input: RepairReleaseInput,
  operation: "repair" | "review",
  execute: (
    principal: Awaited<ReturnType<typeof requirePlatformAdminMutation>>,
  ) => Promise<T>,
) {
  const principal = await requirePlatformAdminMutation();
  const safeId = (value: string) =>
    /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : undefined;
  const fields = {
    actorPlatformAdminId: principal.id,
    retryIntentId: safeId(input.intentId),
    checkoutRecoveryId: safeId(input.recoveryId),
  };
  try {
    const result = await execute(principal);
    logger.info(
      operation === "repair"
        ? "admin.recovery_delivery_retry.repair_released"
        : "admin.recovery_delivery_retry.review_recorded",
      { ...fields, outcome: result.kind },
    );
    return result;
  } catch (error) {
    let message = error instanceof Error ? error.message : "Non-Error failure";
    for (const value of [input.reason, input.evidenceReference].filter(
      Boolean,
    )) {
      message = message
        .split(value)
        .join("[REDACTED]")
        .split(value.trim() || value)
        .join("[REDACTED]");
    }
    message = message
      .replace(
        /\b(?:https?|postgres(?:ql)?|redis):\/\/[^\s<>]+/gi,
        "[REDACTED_URL]",
      )
      .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
      .replace(
        /\b(?:[a-z_-]*token|[a-z_-]*secret|password|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
        "[REDACTED_CREDENTIAL]",
      )
      .replace(
        /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
        "[REDACTED_EMAIL]",
      )
      .replace(
        /(?<![A-Za-z0-9])\+?\d(?:[ ().-]*\d){6,14}(?![A-Za-z0-9])/g,
        "[REDACTED_PHONE]",
      );
    logger.error(
      operation === "repair"
        ? "admin.recovery_delivery_retry.repair_release_failed"
        : "admin.recovery_delivery_retry.review_failed",
      {
        ...fields,
        sourceError: {
          name: error instanceof Error ? error.name : "UnknownError",
          message: message.slice(0, 1000),
        },
      },
    );
    throw error;
  }
}
