// Latest database models are queried using bound SQL, not Admin's older
// generated Prisma client. The table/column identifiers below are static.
export const scopeSql = `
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
-- Background uses this exact failure marker only for a known rejection.
-- Transport uncertainty has a different state and never satisfies this proof.
confirmed_rejected_parts AS (
  SELECT p.id FROM parts p
  WHERE p.state='FAILED' AND p."failureCode"='multipart_provider_rejected'
    AND p."providerDispatchKey" IS NOT NULL
    AND p."providerDispatchAdmittedAt" IS NOT NULL
    AND p."failedAt" IS NOT NULL
    AND p."providerMessageId" IS NULL AND p."acknowledgedAt" IS NULL
    AND p."unknownAt" IS NULL AND p."cancelledAt" IS NULL
    AND p."deliveredAt" IS NULL AND p."readAt" IS NULL
),
-- A failed root has no Meta ID of its own. Each physical part must have a
-- terminal outcome or proof that it was cancelled before provider admission.
confirmed_failed_multipart_roots AS (
  SELECT m.id FROM messages m
  WHERE m.direction='OUTBOUND' AND m.status='FAILED'
    AND m."outboundPresentation"->>'kind'='RECOVERY_MULTIPART_PREPARATION'
    AND m."providerFailureCode"='multipart_partial_failure'
    AND m."providerDispatchKey" IS NOT NULL AND m."providerDispatchAdmittedAt" IS NOT NULL
    AND m."providerMessageId" IS NULL AND m."failedAt" IS NOT NULL
    AND m."deliveredAt" IS NULL AND m."readAt" IS NULL
    AND EXISTS (SELECT 1 FROM parts p WHERE p."messageId"=m.id AND p.state='FAILED')
    AND NOT EXISTS (
      SELECT 1 FROM parts p WHERE p."messageId"=m.id AND NOT (
        p.id IN (SELECT id FROM confirmed_rejected_parts)
        OR (p."providerMessageId" IS NOT NULL AND (
          (p.state IN ('DELIVERED','READ') AND (p."deliveredAt" IS NOT NULL OR p."readAt" IS NOT NULL))
          OR (p.state='FAILED' AND p."failedAt" IS NOT NULL AND p."deliveredAt" IS NULL AND p."readAt" IS NULL
            AND COALESCE(p."failureCode",'') NOT IN ('131049','131050'))
        ))
        OR (p.state='CANCELLED' AND p."cancelledAt" IS NOT NULL
          AND p."providerDispatchKey" IS NULL AND p."providerDispatchAdmittedAt" IS NULL
          AND p."providerMessageId" IS NULL AND p."acknowledgedAt" IS NULL
          AND p."unknownAt" IS NULL AND p."failedAt" IS NULL
          AND p."deliveredAt" IS NULL AND p."readAt" IS NULL)
      )
    )
),
-- Multipart admission records a root permit. Provider delivery belongs to the parts.
-- Require every physical part to carry its own confirmed positive outcome.
confirmed_multipart_roots AS (
  SELECT m.id FROM messages m
  WHERE m.direction='OUTBOUND'
    AND m."providerMessageId" IS NULL
    AND m."outboundPresentation"->>'kind' = 'RECOVERY_MULTIPART_PREPARATION'
    AND m."providerDispatchKey" IS NOT NULL
    AND m."providerDispatchAdmittedAt" IS NOT NULL
    AND m.status IN ('DELIVERED','READ')
    AND (m."deliveredAt" IS NOT NULL OR m."readAt" IS NOT NULL)
    AND EXISTS (SELECT 1 FROM parts p WHERE p."messageId"=m.id)
    AND NOT EXISTS (
      SELECT 1 FROM parts p WHERE p."messageId"=m.id AND (
        p."providerMessageId" IS NULL
        OR p.state NOT IN ('DELIVERED','READ')
        OR (p."deliveredAt" IS NULL AND p."readAt" IS NULL)
        OR (m.status='READ' AND (p.state<>'READ' OR p."readAt" IS NULL))
      )
    )
),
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
  'unresolvedProviderDispatches', (SELECT count(*) FROM messages WHERE direction='OUTBOUND' AND ("providerDispatchAdmittedAt" IS NOT NULL OR "providerDispatchKey" IS NOT NULL OR "providerMessageId" IS NOT NULL OR "sentAt" IS NOT NULL) AND NOT ("providerMessageId" IS NOT NULL AND ((status IN ('DELIVERED','READ') AND ("deliveredAt" IS NOT NULL OR "readAt" IS NOT NULL)) OR (status='FAILED' AND "failedAt" IS NOT NULL AND "deliveredAt" IS NULL AND "readAt" IS NULL))) AND id NOT IN (SELECT id FROM confirmed_multipart_roots UNION ALL SELECT id FROM confirmed_failed_multipart_roots)),
  'unresolvedPartDispatches', (SELECT count(*) FROM parts WHERE ("providerDispatchAdmittedAt" IS NOT NULL OR "providerMessageId" IS NOT NULL OR "acknowledgedAt" IS NOT NULL OR "providerDispatchKey" IS NOT NULL) AND NOT ("providerMessageId" IS NOT NULL AND ((state IN ('DELIVERED','READ') AND ("deliveredAt" IS NOT NULL OR "readAt" IS NOT NULL)) OR (state='FAILED' AND "failedAt" IS NOT NULL AND "deliveredAt" IS NULL AND "readAt" IS NULL))) AND id NOT IN (SELECT id FROM confirmed_rejected_parts)),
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
export const identityTables = Object.freeze({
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
