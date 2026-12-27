import {
  DEFAULT_COMMERCE_RUNNER_LIMITS,
  DEFAULT_RECOVERY_REPLY_DELIVERY_PARTS,
  DEFAULT_RECOVERY_REPLY_LAYOUTS,
  MAX_RECOVERY_REPLY_DELIVERY_PARTS,
  MIN_RECOVERY_REPLY_DELIVERY_PARTS,
  RECOVERY_REPLY_EXECUTION_KEY,
  RECOVERY_REPLY_LAYOUTS_KEY,
  RecoveryReplyLayoutsSchema,
} from "@modainteract/moda-interact-shared/commerce";
import { APPROVED_PREVIEW_SLOT_MS } from "./commerce-preview-contracts";
import { integer } from "./contract-fields";
import type { ConfigurationContract } from "./contract-types";

export const RECOVERY_WHATSAPP_DELIVERY_KEY = "recovery.whatsappDelivery";

export const RECOVERY_POLICY_CONTRACTS: readonly ConfigurationContract[] = [
  {
    key: RECOVERY_WHATSAPP_DELIVERY_KEY,
    title: "WhatsApp recovery",
    description:
      "Control real delivery and Meta template management for this environment. Commerce Studio previews use the fake WhatsApp transport.",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    canReset: false,
    fields: [
      {
        name: "enabled",
        kind: "boolean",
        label: "Enable real delivery",
        control: "switch",
        description:
          "Allow recovery workers to send real WhatsApp reminders and replies.",
      },
      {
        name: "manageTemplates",
        kind: "boolean",
        label: "Enable Meta template management",
        control: "switch",
        description:
          "Allow workers to submit templates and refresh approval statuses through Meta.",
      },
    ],
  },
  {
    key: RECOVERY_REPLY_EXECUTION_KEY,
    title: "Recovery reply execution",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Background uses these limits for shopper replies. Commerce Studio uses the same delivery limit for checkout recovery previews.",
    canReset: true,
    defaultsOnRead: true,
    fields: [
      integer("modelSteps", "Model steps", 1, 64),
      {
        ...integer(
          "remoteCalls",
          "Tool calls per reply",
          1,
          Number.MAX_SAFE_INTEGER,
        ),
        description:
          "Total tool calls per reply, including calls reserved for verifying product facts and offers.",
      },
      {
        ...integer(
          "maxDeliveryParts",
          "Maximum delivery parts per reply",
          MIN_RECOVERY_REPLY_DELIVERY_PARTS,
          MAX_RECOVERY_REPLY_DELIVERY_PARTS,
        ),
        description:
          "For ordered recovery replies, use 1 for text only, 2 for a branding header and answer, or 3 to include the product photo row above the answer.",
      },
    ],
    defaults: {
      ...DEFAULT_COMMERCE_RUNNER_LIMITS,
      maxDeliveryParts: DEFAULT_RECOVERY_REPLY_DELIVERY_PARTS,
    },
  },
  {
    key: RECOVERY_REPLY_LAYOUTS_KEY,
    title: "Recovery reply product layouts",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Studio and Background choose a layout by the number of distinct verified products and variants in the reply.",
    canReset: true,
    defaultsOnRead: true,
    defaults: DEFAULT_RECOVERY_REPLY_LAYOUTS,
    fields: [
      {
        name: "singleItemHeading",
        kind: "enum",
        label: "Single item heading",
        description:
          "Format the product name when the reply includes one verified item.",
        options: RecoveryReplyLayoutsSchema.shape.singleItemHeading.options,
      },
      {
        name: "multipleItemMarkers",
        kind: "enum",
        label: "Multiple item list",
        description:
          "Choose numbering or bullets for replies with two or more verified items. Each product and variant appears once.",
        options: RecoveryReplyLayoutsSchema.shape.multipleItemMarkers.options,
      },
    ],
  },
  {
    key: "commerce.recoveryExecution",
    title: "Recovery execution",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Shared production recovery limits and Studio test defaults. Studio can override the preview defaults for isolated tests; hard safety ceilings remain enforced.",
    canReset: true,
    defaultsOnRead: true,
    fields: [
      {
        ...integer(
          "initialOutreachModelSteps",
          "Initial outreach model steps",
          1,
          64,
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachToolCalls",
          "Initial outreach tool calls",
          1,
          Number.MAX_SAFE_INTEGER,
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachMaxToolCalls",
          "Maximum initial outreach tool calls",
          1,
          Number.MAX_SAFE_INTEGER,
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachDeadlineMs",
          "Initial outreach deadline",
          1000,
          90000,
          "ms",
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachOutputTokens",
          "Initial outreach output tokens",
          1,
          32768,
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachMaxProductDetailReads",
          "Maximum product detail reads",
          1,
          Number.MAX_SAFE_INTEGER,
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachMaxToolResultBytes",
          "Maximum tool result size",
          1024,
          1048576,
          "bytes",
        ),
        section: "Initial outreach",
      },
      {
        ...integer(
          "initialOutreachMaxModelRequestBytes",
          "Maximum model request size",
          1024,
          4194304,
          "bytes",
        ),
        section: "Initial outreach",
      },
      {
        ...integer("offerMaxCandidates", "Recovery offer candidates", 1, 100),
        section: "Offer verification",
      },
      {
        ...integer(
          "offerVerificationTimeoutMs",
          "Offer verification timeout",
          100,
          30000,
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...integer("offerAiTimeoutMs", "Offer AI timeout", 100, 30000, "ms"),
        section: "Offer verification",
      },
      {
        ...integer(
          "offerEvidenceMaxAgeMs",
          "Maximum offer evidence age",
          1000,
          600000,
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...integer(
          "offerEvidenceMaxLifetimeMs",
          "Maximum offer evidence lifetime",
          1000,
          600000,
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...integer(
          "outreachRevalidationTimeoutMs",
          "Outreach revalidation timeout",
          100,
          60000,
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...integer(
          "discountSourceReadTimeoutMs",
          "Discount source read timeout",
          100,
          60000,
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...integer(
          "recoveryDelayMinutes",
          "Default recovery delay",
          1,
          1440,
          "minutes",
        ),
        section: "Recovery timing",
      },
      {
        ...integer(
          "recoveryCandidateTtlBufferMs",
          "Recovery candidate retention buffer",
          60000,
          86400000,
          "ms",
        ),
        section: "Recovery timing",
      },
      {
        ...integer(
          "abandonedCheckoutMaxCandidates",
          "Abandoned checkout lookup limit",
          1,
          100,
        ),
        section: "Recovery timing",
      },
      {
        ...integer(
          "abandonedCheckoutLookupWindowMs",
          "Abandoned checkout lookup window",
          60000,
          3600000,
          "ms",
        ),
        section: "Recovery timing",
      },
      {
        ...integer(
          "studioPreviewModelSteps",
          "Studio preview model steps",
          1,
          64,
        ),
        section: "Studio test defaults",
      },
      {
        ...integer(
          "studioPreviewRemoteCalls",
          "Studio preview remote calls",
          1,
          Number.MAX_SAFE_INTEGER,
        ),
        description:
          "Maximum tool calls for a Studio initial reminder preview.",
        section: "Studio test defaults",
      },
      {
        ...integer(
          "studioPreviewDeadlineMs",
          "Studio preview deadline",
          1000,
          APPROVED_PREVIEW_SLOT_MS - 30000,
          "ms",
        ),
        section: "Studio test defaults",
      },
      {
        ...integer(
          "studioPreviewOutputTokens",
          "Studio preview output tokens",
          1,
          32768,
        ),
        section: "Studio test defaults",
      },
    ],
    defaults: {
      initialOutreachModelSteps: 8,
      initialOutreachToolCalls: 16,
      initialOutreachMaxToolCalls: 64,
      initialOutreachDeadlineMs: 45000,
      initialOutreachOutputTokens: 512,
      initialOutreachMaxProductDetailReads: 5,
      initialOutreachMaxToolResultBytes: 32768,
      initialOutreachMaxModelRequestBytes: 131072,
      offerMaxCandidates: 8,
      offerVerificationTimeoutMs: 2000,
      offerAiTimeoutMs: 1500,
      offerEvidenceMaxAgeMs: 60000,
      offerEvidenceMaxLifetimeMs: 60000,
      outreachRevalidationTimeoutMs: 15000,
      discountSourceReadTimeoutMs: 10000,
      recoveryDelayMinutes: 30,
      recoveryCandidateTtlBufferMs: 3600000,
      abandonedCheckoutMaxCandidates: 20,
      abandonedCheckoutLookupWindowMs: 600000,
      studioPreviewModelSteps: 4,
      studioPreviewRemoteCalls: 4,
      studioPreviewDeadlineMs: 60000,
      studioPreviewOutputTokens: 1200,
    },
  },
];
