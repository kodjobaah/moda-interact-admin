// Latest database models are queried using bound SQL, not Admin's older
// generated Prisma client. The table/column identifiers below are static.
const scopeSql = `
WITH recoveries AS (SELECT id FROM commerce."CheckoutRecovery" WHERE "shopId"=$1),
customers AS (SELECT id FROM commerce."Customer" WHERE "shopId"=$1),
phones AS (SELECT * FROM commerce."CustomerPhone" WHERE "customerId" IN (SELECT id FROM customers)),
conversations AS (
  SELECT * FROM whatsapp."Conversation" WHERE "shopId"=$1
    OR "checkoutRecoveryId" IN (SELECT id FROM recoveries)
    OR "customerId" IN (SELECT id FROM customers)
),
messages AS (SELECT * FROM whatsapp."ConversationMessage" WHERE "conversationId" IN (SELECT id FROM conversations)),
attempts AS (SELECT * FROM commerce."RecoveryOutreachAttempt" WHERE "checkoutRecoveryId" IN (SELECT id FROM recoveries)),
reservations AS (SELECT * FROM billing."UsageReservation" WHERE "shopId"=$1),
intents AS (
  SELECT * FROM commerce."RecoveryOutreachRetryIntent"
  WHERE "failedAttemptId" IN (SELECT id FROM attempts)
     OR "failedMessageId" IN (SELECT id FROM messages)
     OR "fundingReservationId" IN (SELECT id FROM reservations)
),
allowances AS (
  SELECT * FROM billing."ConversationAllowanceBlock" WHERE "shopId"=$1
     OR "conversationId" IN (SELECT id FROM conversations)
     OR "creditReservationId" IN (SELECT id FROM reservations)
),
parts AS (SELECT * FROM whatsapp."ConversationDeliveryPart" WHERE "messageId" IN (SELECT id FROM messages)),
clearances AS (SELECT * FROM whatsapp."RecoveryRecipientMarketingClearance" WHERE "failedMessageId" IN (SELECT id FROM messages)),
repair_evidence AS (SELECT * FROM commerce."RecoveryOutreachRetryAutomaticRepairEvidence" WHERE "intentId" IN (SELECT id FROM intents)),
-- Root receipts are not FK-linked. Match all three provider identity fields,
-- including any unlinked receipt for a known multipart physical message.
root_receipts AS (
  SELECT r.* FROM whatsapp."ConversationDeliveryStatusReceipt" r
  WHERE r."partId" IS NULL AND (
    EXISTS (SELECT 1 FROM messages m WHERE r."providerMessageId"=m."providerMessageId" AND r."providerAccountId"=m."dispatchProviderAccountId" AND r."providerPhoneNumberId"=m."dispatchProviderPhoneNumberId") OR
    EXISTS (SELECT 1 FROM parts p WHERE r."providerMessageId"=p."providerMessageId" AND r."providerAccountId"=p."providerAccountId" AND r."providerPhoneNumberId"=p."providerPhoneNumberId")
  )
)
SELECT jsonb_build_object(
  'customers', ARRAY(SELECT id FROM customers),
  'checkoutRecoveries', ARRAY(SELECT id FROM recoveries),
  'conversations', ARRAY(SELECT id FROM conversations),
  'usageReservations', ARRAY(SELECT id FROM reservations),
  'usageEvents', ARRAY(SELECT id FROM billing."UsageEvent" WHERE "shopId"=$1),
  'customerPhones', ARRAY(SELECT id FROM phones),
  'conversationMessages', ARRAY(SELECT id FROM messages),
  'recoveryOutreachAttempts', ARRAY(SELECT id FROM attempts),
  'recoveryOutreachRetryIntents', ARRAY(SELECT id FROM intents),
  'retryRepairResolutions', ARRAY(SELECT "intentId" FROM commerce."RecoveryOutreachRetryRepairResolution" WHERE "intentId" IN (SELECT id FROM intents)),
  'retryAutomaticRepairEvidence', ARRAY(SELECT id FROM repair_evidence),
  'conversationAllowanceBlocks', ARRAY(SELECT id FROM allowances),
  'deferredFundingReservations', ARRAY(SELECT id FROM reservations WHERE "marketingDeferredAt" IS NOT NULL),
  'deferredFundingReplacements', ARRAY(SELECT id FROM billing."DeferredRecoveryFundingReplacement" WHERE "reservationId" IN (SELECT id FROM reservations)),
  'recipientMarketingClearances', ARRAY(SELECT "failedMessageId" FROM clearances),
  'conversationDeliveryParts', ARRAY(SELECT id FROM parts),
  'linkedDeliveryReceipts', ARRAY(SELECT id FROM whatsapp."ConversationDeliveryStatusReceipt" WHERE "partId" IN (SELECT id FROM parts)),
  'rootDeliveryReceipts', ARRAY(SELECT id FROM root_receipts),
  'recipientReachability', ARRAY(SELECT id FROM whatsapp."WhatsAppRecipientReachability" WHERE "shopId"=$1),
  'recoverySenderRoutes', ARRAY(SELECT id FROM whatsapp."RecoverySenderRoute" WHERE "shopId"=$1),
  'recoverySenderAssignments', ARRAY(SELECT "conversationId" FROM whatsapp."RecoverySenderAssignment" WHERE "conversationId" IN (SELECT id FROM conversations))
) AS ids,
jsonb_build_object(
  'unresolvedMarketingFailures', (SELECT count(*) FROM messages m WHERE m."providerFailureCode"='131049' AND NOT EXISTS (SELECT 1 FROM clearances c WHERE c."failedMessageId"=m.id)),
  'providerOptOutFailures', (SELECT count(*) FROM messages WHERE "providerFailureCode"='131050'),
  'retainedNoContactPhones', (SELECT count(*) FROM phones WHERE "whatsappNoContact" OR "whatsappConsentDecision"='REVOKED'),
  'activeRecipientSuppressions', (SELECT count(*) FROM whatsapp."WhatsAppRecipientReachability" WHERE "shopId"=$1 AND ("suppressUntil">CURRENT_TIMESTAMP OR "lastProviderFailureCode"='131050')),
  'unresolvedProviderDispatches', (SELECT count(*) FROM messages WHERE direction='OUTBOUND' AND ("providerDispatchAdmittedAt" IS NOT NULL OR "providerDispatchKey" IS NOT NULL OR "providerMessageId" IS NOT NULL OR "sentAt" IS NOT NULL) AND NOT ("providerMessageId" IS NOT NULL AND ((status IN ('DELIVERED','READ') AND ("deliveredAt" IS NOT NULL OR "readAt" IS NOT NULL)) OR (status='FAILED' AND "failedAt" IS NOT NULL AND "deliveredAt" IS NULL AND "readAt" IS NULL)))),
  'unresolvedPartDispatches', (SELECT count(*) FROM parts WHERE ("providerDispatchAdmittedAt" IS NOT NULL OR "providerMessageId" IS NOT NULL OR "acknowledgedAt" IS NOT NULL OR "providerDispatchKey" IS NOT NULL) AND NOT ("providerMessageId" IS NOT NULL AND ((state IN ('DELIVERED','READ') AND ("deliveredAt" IS NOT NULL OR "readAt" IS NOT NULL)) OR (state='FAILED' AND "failedAt" IS NOT NULL AND "deliveredAt" IS NULL AND "readAt" IS NULL)))),
  'crossMerchantRepairEvidence', (SELECT count(*) FROM commerce."RecoveryOutreachRetryAutomaticRepairEvidence" e WHERE e."intentId" NOT IN (SELECT id FROM intents) AND (e."evidenceMessageId" IN (SELECT id FROM messages) OR e."evidenceReceiptId" IN (SELECT r.id FROM whatsapp."ConversationDeliveryStatusReceipt" r WHERE r."partId" IN (SELECT id FROM parts) UNION SELECT id FROM root_receipts))),
  'crossMerchantReferences', (
    (SELECT count(*) FROM conversations c WHERE (c."shopId" IS NOT NULL AND c."shopId"<>$1) OR (c."customerId" IS NOT NULL AND c."customerId" NOT IN (SELECT id FROM customers)) OR (c."checkoutRecoveryId" IS NOT NULL AND c."checkoutRecoveryId" NOT IN (SELECT id FROM recoveries))) +
    (SELECT count(*) FROM commerce."RecoveryOutreachAttempt" a WHERE (a.id IN (SELECT id FROM attempts) AND a."outboundMessageId" IS NOT NULL AND a."outboundMessageId" NOT IN (SELECT id FROM messages)) OR (a.id NOT IN (SELECT id FROM attempts) AND a."outboundMessageId" IN (SELECT id FROM messages))) +
    (SELECT count(*) FROM intents WHERE "failedAttemptId" NOT IN (SELECT id FROM attempts) OR "failedMessageId" NOT IN (SELECT id FROM messages) OR "fundingReservationId" NOT IN (SELECT id FROM reservations)) +
    (SELECT count(*) FROM allowances WHERE "shopId"<>$1 OR "conversationId" NOT IN (SELECT id FROM conversations) OR ("creditReservationId" IS NOT NULL AND "creditReservationId" NOT IN (SELECT id FROM reservations))) +
    (SELECT count(*) FROM whatsapp."RecoverySenderAssignment" a JOIN whatsapp."RecoverySenderRoute" r ON r.id=a."routeId" WHERE (r."shopId"=$1 AND a."conversationId" NOT IN (SELECT id FROM conversations)) OR (r."shopId"<>$1 AND a."conversationId" IN (SELECT id FROM conversations))) +
    (SELECT count(*) FROM root_receipts r WHERE EXISTS (SELECT 1 FROM whatsapp."ConversationMessage" m WHERE m.id NOT IN (SELECT id FROM messages) AND r."providerMessageId"=m."providerMessageId" AND r."providerAccountId"=m."dispatchProviderAccountId" AND r."providerPhoneNumberId"=m."dispatchProviderPhoneNumberId") OR EXISTS (SELECT 1 FROM whatsapp."ConversationDeliveryPart" p WHERE p.id NOT IN (SELECT id FROM parts) AND r."providerMessageId"=p."providerMessageId" AND r."providerAccountId"=p."providerAccountId" AND r."providerPhoneNumberId"=p."providerPhoneNumberId")) +
    (SELECT count(*) FROM whatsapp."RecoveryRecipientMarketingClearance" c WHERE c."failedMessageId" NOT IN (SELECT id FROM messages) AND (c."evidenceMessageId" IN (SELECT id FROM messages) OR c."evidenceUsageEventId" IN (SELECT id FROM billing."UsageEvent" WHERE "shopId"=$1)))
  )
) AS blockers;
`;

// Exact historical IDs are captured before cascades sever their join paths.
const identityTables = Object.freeze({
  customers: ['commerce."Customer"', "id"],
  checkoutRecoveries: ['commerce."CheckoutRecovery"', "id"],
  conversations: ['whatsapp."Conversation"', "id"],
  usageReservations: ['billing."UsageReservation"', "id"],
  usageEvents: ['billing."UsageEvent"', "id"],
  customerPhones: ['commerce."CustomerPhone"', "id"],
  conversationMessages: ['whatsapp."ConversationMessage"', "id"],
  recoveryOutreachAttempts: ['commerce."RecoveryOutreachAttempt"', "id"],
  recoveryOutreachRetryIntents: [
    'commerce."RecoveryOutreachRetryIntent"',
    "id",
  ],
  retryRepairResolutions: [
    'commerce."RecoveryOutreachRetryRepairResolution"',
    '"intentId"',
  ],
  retryAutomaticRepairEvidence: [
    'commerce."RecoveryOutreachRetryAutomaticRepairEvidence"',
    "id",
  ],
  conversationAllowanceBlocks: ['billing."ConversationAllowanceBlock"', "id"],
  deferredFundingReservations: ['billing."UsageReservation"', "id"],
  deferredFundingReplacements: [
    'billing."DeferredRecoveryFundingReplacement"',
    "id",
  ],
  recipientMarketingClearances: [
    'whatsapp."RecoveryRecipientMarketingClearance"',
    '"failedMessageId"',
  ],
  conversationDeliveryParts: ['whatsapp."ConversationDeliveryPart"', "id"],
  linkedDeliveryReceipts: [
    'whatsapp."ConversationDeliveryStatusReceipt"',
    "id",
  ],
  rootDeliveryReceipts: ['whatsapp."ConversationDeliveryStatusReceipt"', "id"],
  recipientReachability: ['whatsapp."WhatsAppRecipientReachability"', "id"],
  recoverySenderRoutes: ['whatsapp."RecoverySenderRoute"', "id"],
  recoverySenderAssignments: [
    'whatsapp."RecoverySenderAssignment"',
    '"conversationId"',
  ],
});

const blockerKeys = Object.freeze([
  "unresolvedMarketingFailures",
  "providerOptOutFailures",
  "retainedNoContactPhones",
  "activeRecipientSuppressions",
  "unresolvedProviderDispatches",
  "unresolvedPartDispatches",
  "crossMerchantRepairEvidence",
  "crossMerchantReferences",
]);
const validCount = (n) => Number.isSafeInteger(n) && n >= 0;

export async function readResetDeliveryScope(db, shopId) {
  if (typeof shopId !== "string" || !shopId)
    throw new Error("Missing merchant identity");
  const rows = await db.$queryRawUnsafe(scopeSql, shopId);
  if (rows.length !== 1) throw new Error("Invalid delivery reset inventory");
  const { ids, blockers } = rows[0];
  for (const name of Object.keys(identityTables)) {
    if (
      !Array.isArray(ids?.[name]) ||
      ids[name].some((id) => typeof id !== "string" || !id)
    ) {
      throw new Error(`Invalid delivery reset identity inventory: ${name}`);
    }
  }
  if (!blockerKeys.every((name) => validCount(blockers?.[name]))) {
    throw new Error("Invalid recipient safety inventory");
  }
  return { ids, blockers };
}

export function publicResetInventory(scope) {
  return {
    ...Object.fromEntries(
      Object.keys(identityTables).map((name) => [name, scope.ids[name].length]),
    ),
    ...scope.blockers,
  };
}

export function assertResetSafety(
  scope,
  isolatedRehearsalOnly = false,
  purgeTestMarketingHistory = false,
) {
  const blocked = blockerKeys.filter(
    (name) =>
      scope.blockers[name] !== 0 &&
      !(purgeTestMarketingHistory && name === "unresolvedMarketingFailures"),
  );
  // Explicit prelaunch test purge removes ONLY this merchant's local 131049
  // history. It is not Meta clearance and cannot waive any other live blocker.
  // The selected test-purge rehearsal must use the same strict rules as live.
  if (
    blocked.includes("crossMerchantReferences") ||
    blocked.includes("crossMerchantRepairEvidence") ||
    ((!isolatedRehearsalOnly || purgeTestMarketingHistory) && blocked.length)
  ) {
    throw new Error(
      `Prelaunch reset refused: ${blocked.join(", ")}. Resolve recipient safety and unresolved provider evidence before deleting.`,
    );
  }
}

/** Delete only exact, previously matched unlinked receipt IDs. Caller owns
 * the serializable reset transaction and has verified cross-merchant scope. */
export async function deleteScopedRootDeliveryReceipts(tx, scope) {
  const ids = scope.ids.rootDeliveryReceipts;
  if (!ids.length) return 0;
  const removed = await tx.$executeRawUnsafe(
    `DELETE FROM whatsapp."ConversationDeliveryStatusReceipt"
    WHERE "partId" IS NULL AND id IN (SELECT jsonb_array_elements_text($1::jsonb))`,
    JSON.stringify(ids),
  );
  if (removed !== ids.length)
    throw new Error("Scoped root receipt deletion count changed");
  return removed;
}

export async function assertResetDeliveryGone(db, scope) {
  const terms = Object.entries(identityTables).map(
    ([name, [table, key]]) =>
      `SELECT '${name}' AS name, count(*)::int AS count FROM ${table} WHERE ${key} IN (SELECT jsonb_array_elements_text($1::jsonb->'${name}'))`,
  );
  const rows = await db.$queryRawUnsafe(
    terms.join(" UNION ALL "),
    JSON.stringify(scope.ids),
  );
  if (
    rows.length !== Object.keys(identityTables).length ||
    new Set(rows.map((row) => row.name)).size !== rows.length ||
    rows.some(
      (row) => !Object.hasOwn(identityTables, row.name) || row.count !== 0,
    )
  ) {
    throw new Error(
      `Merchant delivery cleanup verification failed: ${rows
        .filter((row) => row.count !== 0)
        .map((row) => row.name)
        .join(", ")}`,
    );
  }
}
