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

export const DELIVERY_CONTINUITY_KEY = "recovery.deliveryContinuity";

export const DELIVERY_CONTINUITY_LEGACY_DEFAULTS = Object.freeze({
  inboundReplyMaxDelayedRetries: 2,
  inboundReplyRetryDelayMs: 30_000,
  outreachCompositeMediaTimeoutMs: 5_000,
});

/** Must match Background's validated delivery-continuity-policy contract. */
export const DELIVERY_CONTINUITY_CONTRACT: ConfigurationContract = {
  key: DELIVERY_CONTINUITY_KEY,
  title: "Recovery delivery continuity",
  kind: "policy",
  requiredRole: "SUPER_ADMIN",
  description:
    "Media preparation, retry and repair controls for recovery outreach, AI responses, routing guidance and voice fallbacks.",
  canReset: true,
  defaultsOnRead: true,
  defaults: {
    ...DELIVERY_CONTINUITY_LEGACY_DEFAULTS,
    initialPreparationRetryDelayMs: 300_000,
    scheduledFollowUpRetryDelayMs: 300_000,
    aiResponseRetryDelayMs: 30_000,
    scheduledFollowUpRepairBatchSize: 100,
    scheduledFollowUpMinimumQueueDelayMs: 1_000,
  },
  fields: [
    integer(
      "outreachCompositeMediaTimeoutMs",
      "Recovery image header timeout",
      "Time allowed to prepare the combined logo and product image for initial outreach and follow-ups. If it expires, the worker can use the approved text template.",
      1_000,
      30_000,
      "ms",
    ),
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
      "inboundReplyMaxDelayedRetries",
      "Extra inbound reply retries",
      "Maximum delayed attempts for a recoverable routing guidance or voice fallback refusal after the normal inbound retry budget. Set to 0 to disable.",
      0,
      20,
    ),
    integer(
      "inboundReplyRetryDelayMs",
      "Inbound reply retry delay",
      "Time before a delayed routing guidance or voice fallback attempt.",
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
