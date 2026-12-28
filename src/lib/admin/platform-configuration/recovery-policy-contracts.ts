import {
  DEFAULT_COMMERCE_RUNNER_LIMITS,
  DEFAULT_RECOVERY_REPLY_DELIVERY_PARTS,
  DEFAULT_RECOVERY_REPLY_LAYOUTS,
  RECOVERY_REPLY_EXECUTION_KEY,
  RECOVERY_REPLY_LAYOUTS_KEY,
  RecoveryReplyLayoutsSchema,
} from "@modainteract/moda-interact-shared/commerce";
import { wholeNumber } from "./contract-fields";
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
      wholeNumber("modelSteps", "Model steps"),
      {
        ...wholeNumber("remoteCalls", "Tool calls per reply"),
        description:
          "Total tool calls per reply, including calls reserved for verifying product facts and offers.",
      },
      {
        ...wholeNumber("maxDeliveryParts", "Maximum delivery parts per reply"),
        description:
          "For ordered recovery replies, use 1 for text only, 2 for a branding header and answer, or 3 to include the product photo row above the answer. Higher values allow every currently supported part.",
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
      "Background recovery limits and Studio initial reminder defaults. A Studio run can override the preview defaults.",
    canReset: true,
    defaultsOnRead: true,
    fields: [
      {
        ...wholeNumber(
          "initialOutreachModelSteps",
          "Initial outreach model steps",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachMaxToolCalls",
          "Maximum initial outreach tool calls",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachDeadlineMs",
          "Initial outreach deadline",
          "ms",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachOutputTokens",
          "Initial outreach output tokens",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachMaxProductDetailReads",
          "Maximum product detail reads",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachMaxToolResultBytes",
          "Maximum tool result size",
          "bytes",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber(
          "initialOutreachMaxModelRequestBytes",
          "Maximum model request size",
          "bytes",
        ),
        section: "Initial outreach",
      },
      {
        ...wholeNumber("offerMaxCandidates", "Recovery offer candidates"),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "offerVerificationTimeoutMs",
          "Offer verification timeout",
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "offerEvidenceMaxAgeMs",
          "Maximum offer evidence age",
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "offerEvidenceMaxLifetimeMs",
          "Maximum offer evidence lifetime",
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "outreachRevalidationTimeoutMs",
          "Outreach revalidation timeout",
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "discountSourceReadTimeoutMs",
          "Discount source read timeout",
          "ms",
        ),
        section: "Offer verification",
      },
      {
        ...wholeNumber(
          "recoveryDelayMinutes",
          "Default recovery delay",
          "minutes",
        ),
        section: "Recovery timing",
      },
      {
        ...wholeNumber(
          "recoveryCandidateTtlBufferMs",
          "Recovery candidate retention buffer",
          "ms",
        ),
        section: "Recovery timing",
      },
      {
        ...wholeNumber(
          "abandonedCheckoutMaxCandidates",
          "Abandoned checkout lookup limit",
        ),
        section: "Recovery timing",
      },
      {
        ...wholeNumber(
          "abandonedCheckoutLookupWindowMs",
          "Abandoned checkout lookup window",
          "ms",
        ),
        section: "Recovery timing",
      },
      {
        ...wholeNumber("studioPreviewModelSteps", "Studio preview model steps"),
        section: "Studio test defaults",
      },
      {
        ...wholeNumber(
          "studioPreviewRemoteCalls",
          "Studio preview remote calls",
        ),
        description:
          "Maximum tool calls for a Studio initial reminder preview.",
        section: "Studio test defaults",
      },
      {
        ...wholeNumber(
          "studioPreviewDeadlineMs",
          "Studio preview deadline",
          "ms",
        ),
        section: "Studio test defaults",
      },
      {
        ...wholeNumber(
          "studioPreviewOutputTokens",
          "Studio preview output tokens",
        ),
        section: "Studio test defaults",
      },
    ],
    defaults: {
      initialOutreachModelSteps: 8,
      initialOutreachMaxToolCalls: 64,
      initialOutreachDeadlineMs: 45000,
      initialOutreachOutputTokens: 512,
      initialOutreachMaxProductDetailReads: 5,
      initialOutreachMaxToolResultBytes: 32768,
      initialOutreachMaxModelRequestBytes: 131072,
      offerMaxCandidates: 8,
      offerVerificationTimeoutMs: 2000,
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
