import type { ConfigurationContract, FieldContract } from "./contracts";

const integer = (
  name: string,
  label: string,
  description: string,
  min: number,
  max: number,
  unit?: string,
): FieldContract => ({
  name,
  label,
  kind: "integer",
  description: `${description} Whole number from ${min} to ${max}${unit ? ` ${unit}` : ""}.`,
  min,
  max,
  ...(unit ? { unit } : {}),
});

/** Must match Background's validated delivery-continuity-policy contract. */
export const DELIVERY_CONTINUITY_CONTRACT: ConfigurationContract = {
  key: "recovery.deliveryContinuity",
  title: "Recovery delivery continuity",
  kind: "policy",
  requiredRole: "SUPER_ADMIN",
  description:
    "Operational retry and repair controls for eligible recovery outreach and AI responses. Does not override provider restrictions, consent, checkout expiry or the merchant's normal response delay. Changes apply to subsequent retry and repair decisions.",
  canReset: true,
  defaultsOnRead: true,
  defaults: {
    initialPreparationRetryDelayMs: 300_000,
    scheduledFollowUpRetryDelayMs: 300_000,
    aiResponseRetryDelayMs: 30_000,
    scheduledFollowUpRepairBatchSize: 100,
    scheduledFollowUpMinimumQueueDelayMs: 1_000,
  },
  fields: [
    integer(
      "initialPreparationRetryDelayMs",
      "Initial outreach preparation retry",
      "Time before reconsidering a recoverable preparation refusal.",
      1_000,
      86_400_000,
      "ms",
    ),
    integer(
      "scheduledFollowUpRetryDelayMs",
      "Automated follow-up retry",
      "Time before reconsidering a recoverable follow-up refusal. Must cover the existing funding work lease.",
      120_000,
      86_400_000,
      "ms",
    ),
    integer(
      "aiResponseRetryDelayMs",
      "AI response retry",
      "Time before reconsidering a recoverable AI response failure; normal response timing is unchanged.",
      1_000,
      86_400_000,
      "ms",
    ),
    integer(
      "scheduledFollowUpRepairBatchSize",
      "Follow-up repair batch size",
      "Maximum outstanding follow-ups examined per existing repair cycle, also bounded by the Background runtime repair batch size.",
      1,
      250,
    ),
    integer(
      "scheduledFollowUpMinimumQueueDelayMs",
      "Minimum follow-up requeue delay",
      "Minimum delay when a scheduled follow-up deferral is already due.",
      1,
      60_000,
      "ms",
    ),
  ],
};
