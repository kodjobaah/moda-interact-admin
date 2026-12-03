import {
  commerceAuditEventShopWhere,
  commerceExternalAuditShopWhere,
} from "./merchant-audit-cleanup.mjs";

// Counts are a preview of major direct-shop tables, not an exhaustive foreign-key
// audit. Cascade dependants (e.g. messages and chunks) are included on deletion.
export async function merchantInventory(db, shop) {
  const scoped = { shopId: shop.id };
  const counters = {
    sessions: ["session", { shop: shop.domain }],
    customers: ["customer", scoped],
    whatsAppConsentEvidence: ["whatsAppConsentEvidence", scoped],
    checkoutRecoveries: ["checkoutRecovery", scoped],
    conversations: [
      "conversation",
      { OR: [scoped, { checkoutRecovery: { is: scoped } }] },
    ],
    billingPeriods: ["billingPeriod", scoped],
    usageEvents: ["usageEvent", scoped],
    billingOperations: ["billingOperation", scoped],
    usageReservations: ["usageReservation", scoped],
    recoveryCreditPurchases: ["recoveryCreditPurchase", scoped],
    recoveryCreditRefunds: ["recoveryCreditRefund", scoped],
    promotionalCreditGrants: ["promotionalCreditGrant", scoped],
    merchantSupportThreads: ["merchantSupportThread", scoped],
    commerceAuditEvents: [
      "commerceAuditEvent",
      commerceAuditEventShopWhere(shop.id),
    ],
    commerceExternalConnectionAudits: [
      "commerceExternalConnectionAudit",
      commerceExternalAuditShopWhere(shop.id),
    ],
    billingAuditEvents: ["billingAuditEvent", scoped],
    commerceAgentConfigurations: ["commerceAgentConfiguration", scoped],
    commerceAgentPrompts: ["commerceAgentPrompt", scoped],
    commerceAgentPromptRevisions: [
      "commerceAgentPromptRevision",
      { prompt: { is: scoped } },
    ],
    commerceModelAvailability: ["commerceModelAvailability", scoped],
    commerceModelPolicies: ["commerceModelPolicy", scoped],
    commerceStudioMerchantAccess: ["commerceStudioMerchantAccess", scoped],
    merchantKnowledgeSources: ["merchantKnowledgeSource", scoped],
    merchantKnowledgeUploadedAssets: ["merchantKnowledgeUploadedAsset", scoped],
    whatsAppTemplatePublicationTargets: [
      "whatsAppTemplatePublicationTarget",
      scoped,
    ],
  };
  const entries = await Promise.all(
    Object.entries(counters).map(async ([key, [delegate, where]]) => [
      key,
      await db[delegate].count({ where }),
    ]),
  );
  return Object.fromEntries(entries);
}
