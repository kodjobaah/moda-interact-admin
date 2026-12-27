import { integer } from "./contract-fields";
import type { ConfigurationContract } from "./contract-types";

/** The 120-second preview reservation is defined by Commerce src/commerce/preview/store.ts.
 * Commerce's run-budgets.ts preserves a 30-second terminal-commit margin. */
export const APPROVED_PREVIEW_SLOT_MS = 120_000;

export const COMMERCE_PREVIEW_CONTRACTS: readonly ConfigurationContract[] = [
  {
    key: "commerce.previewStorage",
    title: "Commerce Studio preview storage",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Storage and retention for Studio previews in this deployment. Each conversation and run has its own record. Changes apply on the next storage operation; expiry is measured from creation.",
    canReset: true,
    fields: [
      integer("retentionHours", "Preview retention", 1, 168, "hours"),
      integer(
        "maxRecordBytes",
        "Maximum bytes per preview record",
        262144,
        4194304,
        "bytes",
      ),
      integer("maxConversations", "Maximum retained conversations", 1, 512),
      integer("maxRuns", "Maximum retained runs and tool tests", 1, 4096),
    ],
    defaults: {
      retentionHours: 24,
      maxRecordBytes: 1048576,
      maxConversations: 128,
      maxRuns: 1024,
    },
  },
  {
    key: "commerce.preview",
    title: "Commerce Studio preview",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Studio-only execution budget; does not change production conversations.",
    canReset: true,
    fields: [
      integer(
        "deadlineMs",
        "Deadline",
        1,
        APPROVED_PREVIEW_SLOT_MS - 30_000,
        "ms",
      ),
      integer("outputTokens", "Output tokens", 1, 32768),
    ],
    defaults: { deadlineMs: 60_000, outputTokens: 1200 },
  },
];
