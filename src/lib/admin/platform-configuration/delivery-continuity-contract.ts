import type { ConfigurationContract, FieldContract } from "./contract-types";

const integer = (
  name: string,
  label: string,
  description: string,
  unit?: string,
): FieldContract => ({
  name,
  label,
  kind: "integer",
  description,
  ...(unit ? { unit } : {}),
});

export const DELIVERY_CONTINUITY_KEY = "recovery.deliveryContinuity";

export const DELIVERY_CONTINUITY_LEGACY_DEFAULTS = Object.freeze({
  inboundReplyMaxDelayedRetries: 2,
  inboundReplyRetryDelayMs: 30_000,
  outreachCompositeMediaTimeoutMs: 5_000,
  outreachCompositeMediaMaxBudgetMs: 30_000,
  commerceMcpRequestTimeoutMs: 10_000,
  checkoutPriceReadTimeoutMs: 20_000,
  metaSampleProvisionTimeoutMs: 60_000,
  metaSampleOperationTimeoutMs: 90_000,
  metaTemplateRequestTimeoutMs: 10_000,
  initialOfferSelectionTimeoutMs: 65_000,
  routingGuidanceSendTimeoutMs: 10_000,
  merchantFollowUpOfferTimeoutMs: 30_000,
  recoveryRetryVerificationTimeoutMs: 15_000,
  moderationRequestTimeoutMs: 8_000,
  whatsappSendTimeoutMs: 30_000,
  whatsappMediaFetchTimeoutMs: 30_000,
  speechTranscriptionTimeoutMs: 60_000,
  shopifyTokenRefreshTimeoutMs: 8_000,
  shopifyTokenOperationTimeoutMs: 15_000,
});

function grouped(section: string, fields: FieldContract[]): FieldContract[] {
  return fields.map((field) => ({ ...field, section }));
}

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
    ...grouped("Images and Meta templates", [
      integer(
        "outreachCompositeMediaTimeoutMs",
        "Recovery image preparation timeout",
        "Time allowed to prepare recovery and conversation images. Also bounds brand image downloads and individual template sample media transfers.",
        "ms",
      ),
      integer(
        "outreachCompositeMediaMaxBudgetMs",
        "Recovery image preparation timeout ceiling",
        "Maximum time allowed for recovery image preparation. The worker uses the lower of this ceiling and the image preparation timeout.",
        "ms",
      ),
      integer(
        "metaSampleProvisionTimeoutMs",
        "Meta image sample provisioning timeout",
        "Total time for provisioning the template sample in object storage.",
        "ms",
      ),
      integer(
        "metaSampleOperationTimeoutMs",
        "Meta image sample operation timeout",
        "Total time for fetching and uploading one template sample, within the Meta app operation lease.",
        "ms",
      ),
      integer(
        "metaTemplateRequestTimeoutMs",
        "Meta template request timeout",
        "Maximum time for a Meta template request or sample upload session handshake.",
        "ms",
      ),
    ]),
    ...grouped("Commerce and verification", [
      integer(
        "initialOfferSelectionTimeoutMs",
        "Initial offer selection timeout",
        "Fallback deadline for initial outreach offer selection when the caller supplies no deadline.",
        "ms",
      ),
      integer(
        "commerceMcpRequestTimeoutMs",
        "Commerce MCP request timeout",
        "Maximum time for a single MCP request. The total operation deadline can end it sooner.",
        "ms",
      ),
      integer(
        "checkoutPriceReadTimeoutMs",
        "Checkout price read timeout",
        "Total time for checkout price reconciliation.",
        "ms",
      ),
      integer(
        "merchantFollowUpOfferTimeoutMs",
        "Merchant follow-up offer timeout",
        "Total time to verify the previous offer for a merchant follow-up.",
        "ms",
      ),
      integer(
        "recoveryRetryVerificationTimeoutMs",
        "Recovery retry verification timeout",
        "Maximum time for an individual offer verification during a recovery retry.",
        "ms",
      ),
      integer(
        "shopifyTokenRefreshTimeoutMs",
        "Shopify token refresh timeout",
        "Maximum time for a Shopify token refresh request.",
        "ms",
      ),
      integer(
        "shopifyTokenOperationTimeoutMs",
        "Shopify token operation timeout",
        "Total time for a Shopify offline token operation.",
        "ms",
      ),
    ]),
    ...grouped("WhatsApp and moderation", [
      integer(
        "routingGuidanceSendTimeoutMs",
        "Routing guidance send timeout",
        "Maximum time for sending a WhatsApp routing guidance message.",
        "ms",
      ),
      integer(
        "moderationRequestTimeoutMs",
        "Moderation request timeout",
        "Maximum time for a moderation check.",
        "ms",
      ),
      integer(
        "whatsappSendTimeoutMs",
        "WhatsApp send timeout",
        "Maximum time for a WhatsApp provider send.",
        "ms",
      ),
      integer(
        "whatsappMediaFetchTimeoutMs",
        "WhatsApp audio fetch timeout",
        "Maximum time for each WhatsApp audio download request.",
        "ms",
      ),
      integer(
        "speechTranscriptionTimeoutMs",
        "Speech transcription timeout",
        "Maximum time for a speech transcription request.",
        "ms",
      ),
    ]),
    ...grouped("Retries and repair", [
      integer(
        "initialPreparationRetryDelayMs",
        "Initial outreach preparation retry",
        "Time before reconsidering a recoverable preparation refusal.",
        "ms",
      ),
      integer(
        "scheduledFollowUpRetryDelayMs",
        "Automated follow-up retry",
        "Time before reconsidering a recoverable follow-up refusal.",
        "ms",
      ),
      integer(
        "aiResponseRetryDelayMs",
        "AI response retry",
        "Time before reconsidering a recoverable AI response failure; normal response timing is unchanged.",
        "ms",
      ),
      integer(
        "inboundReplyMaxDelayedRetries",
        "Extra inbound reply retries",
        "Maximum delayed attempts for a recoverable routing guidance or voice fallback refusal after the normal inbound retry budget. Set to 0 to disable.",
      ),
      integer(
        "inboundReplyRetryDelayMs",
        "Inbound reply retry delay",
        "Time before a delayed routing guidance or voice fallback attempt.",
        "ms",
      ),
      integer(
        "scheduledFollowUpRepairBatchSize",
        "Follow-up repair batch size",
        "Maximum outstanding follow-ups examined per existing repair cycle, also bounded by the Background runtime repair batch size.",
      ),
      integer(
        "scheduledFollowUpMinimumQueueDelayMs",
        "Minimum follow-up requeue delay",
        "Minimum delay when a scheduled follow-up deferral is already due.",
        "ms",
      ),
    ]),
  ],
};
