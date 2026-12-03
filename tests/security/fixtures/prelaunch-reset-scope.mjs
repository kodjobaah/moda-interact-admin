export const identityKeys = [
  "customers",
  "checkoutRecoveries",
  "conversations",
  "usageReservations",
  "usageEvents",
  "customerPhones",
  "conversationMessages",
  "recoveryOutreachAttempts",
  "recoveryOutreachRetryIntents",
  "retryRepairResolutions",
  "retryAutomaticRepairEvidence",
  "conversationAllowanceBlocks",
  "deferredFundingReservations",
  "deferredFundingReplacements",
  "recipientMarketingClearances",
  "conversationDeliveryParts",
  "linkedDeliveryReceipts",
  "rootDeliveryReceipts",
  "recipientReachability",
  "recoverySenderRoutes",
  "recoverySenderAssignments",
];
export const blockerKeys = [
  "unresolvedMarketingFailures",
  "providerOptOutFailures",
  "retainedNoContactPhones",
  "activeRecipientSuppressions",
  "unresolvedProviderDispatches",
  "unresolvedPartDispatches",
  "crossMerchantRepairEvidence",
  "crossMerchantReferences",
];
export function scope(overrides = {}) {
  return {
    ids: Object.fromEntries(
      identityKeys.map((key) => [key, [`fixture-${key}`]]),
    ),
    blockers: {
      ...Object.fromEntries(blockerKeys.map((key) => [key, 0])),
      ...overrides,
    },
  };
}
