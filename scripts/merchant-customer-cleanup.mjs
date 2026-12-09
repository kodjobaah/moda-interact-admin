import { deleteImmutableWooConsentEvidence } from "./merchant-data-deletion-core.mjs";
import {
  assertResetSafety,
  deleteScopedRootDeliveryReceipts,
  readResetDeliveryScope,
} from "./prelaunch-reset-delivery-scope.mjs";

export async function inspectCustomerData(db, shop, options = {}) {
  if (shop.platform !== "SHOPIFY")
    throw new Error("Customer reset requires one Shopify test shop.");

  const scope = await readResetDeliveryScope(db, shop.id);
  const [{ noContactCustomerIds, ...pending }] = await db.$queryRaw`
    WITH conversations AS (
      SELECT * FROM whatsapp."Conversation"
      WHERE id IN (SELECT jsonb_array_elements_text(${JSON.stringify(scope.ids.conversations)}::jsonb))
    ), messages AS (
      SELECT * FROM whatsapp."ConversationMessage"
      WHERE "conversationId" IN (SELECT id FROM conversations)
    )
    SELECT
      ARRAY(SELECT DISTINCT c.id FROM commerce."Customer" c
        JOIN commerce."CustomerPhone" p ON p."customerId" = c.id
        WHERE c."shopId" = ${shop.id}
          AND (p."whatsappNoContact" OR p."whatsappNoContactReason" IS NOT NULL
               OR p."whatsappConsentDecision" = 'REVOKED')) AS "noContactCustomerIds",
      (SELECT count(*)::int FROM conversations
       WHERE "inboundVersion" > "lastProcessedVersion"
          OR "processingInboundVersion" IS NOT NULL) AS "unfinishedTurns",
      (SELECT count(*)::int FROM messages
       WHERE direction='OUTBOUND' AND status='PENDING') AS "pendingOutboundMessages",
      (SELECT count(*)::int FROM whatsapp."MerchantConversationSendCommand" cmd
       WHERE cmd."conversationId" IN (SELECT id FROM conversations)
         AND cmd.state IN ('ACCEPTED','CLAIMED','DISPATCH_ADMITTED','UNKNOWN')) AS "unfinishedSendCommands",
      (SELECT count(*)::int FROM whatsapp."MerchantConversationSendCommand" cmd
       WHERE cmd."conversationId" IN (SELECT id FROM conversations)
         AND (cmd."shopId" <> ${shop.id}
              OR (cmd."outboundMessageId" IS NOT NULL
                  AND cmd."outboundMessageId" NOT IN (SELECT id FROM messages)))) AS "foreignSendCommands",
      (SELECT count(*)::int FROM billing."UsageReservation" reservation
       WHERE reservation."shopId" = ${shop.id}
         AND reservation.status='RESERVED') AS "reservedRecoveryFunding"
  `;
  if (
    !Array.isArray(noContactCustomerIds) ||
    noContactCustomerIds.some((id) => !scope.ids.customers.includes(id))
  ) {
    throw new Error("Customer reset could not verify the no-contact profiles.");
  }
  const retainedCustomerIds = options.keepNoContactCustomers
    ? noContactCustomerIds
    : [];
  const customerWhere = {
    shopId: shop.id,
    ...(retainedCustomerIds.length
      ? { id: { notIn: retainedCustomerIds } }
      : {}),
  };
  const whatsAppConsentEvidence = await db.whatsAppConsentEvidence.count({
    where: {
      shopId: shop.id,
      ...(retainedCustomerIds.length
        ? { customerId: { notIn: retainedCustomerIds } }
        : {}),
    },
  });
  return {
    scope,
    pending,
    noContactCustomerIds,
    retainedCustomerIds,
    customerWhere,
    inventory: {
      customers: scope.ids.customers.length,
      customersToDelete:
        scope.ids.customers.length - retainedCustomerIds.length,
      retainedNoContactCustomers: retainedCustomerIds.length,
      customerPhones: scope.ids.customerPhones.length,
      checkoutRecoveries: scope.ids.checkoutRecoveries.length,
      whatsAppConsentEvidence,
      conversations: scope.ids.conversations.length,
      conversationMessages: scope.ids.conversationMessages.length,
      conversationDeliveryParts: scope.ids.conversationDeliveryParts.length,
      ...scope.blockers,
      ...pending,
    },
  };
}

export function assertCustomerDataReady(
  { scope, pending, noContactCustomerIds },
  options = {},
) {
  // Reachability belongs to the shop and is preserved by this reset.
  // Phone-level STOP and revocation instead require preserving their profiles.
  assertResetSafety(
    {
      blockers: {
        ...scope.blockers,
        activeRecipientSuppressions: 0,
        retainedNoContactPhones: options.keepNoContactCustomers
          ? 0
          : Math.max(
              scope.blockers.retainedNoContactPhones,
              noContactCustomerIds.length,
            ),
      },
    },
    false,
    options.purgeTestMarketingHistory,
  );
  const blocked = Object.entries(pending).filter(([, count]) => count !== 0);
  if (blocked.length)
    throw new Error(
      `Customer reset refused: ${blocked.map(([name]) => name).join(", ")}.`,
    );
}

export async function clearCustomerData(tx, shop, options) {
  const history = await inspectCustomerData(tx, shop, options);
  assertCustomerDataReady(history, options);
  const { ids } = history.scope;
  const removed = {};
  const erase = async (name, args) => {
    const result = await tx[name].deleteMany(args);
    removed[name] = result.count;
  };
  const byShop = { shopId: shop.id };

  await deleteImmutableWooConsentEvidence(
    tx,
    shop.id,
    erase,
    options.confirmImmutableConsentPurge,
    history.retainedCustomerIds,
  );
  removed.rootDeliveryReceipts = await deleteScopedRootDeliveryReceipts(
    tx,
    history.scope,
  );
  // Commands can hold restrictive FKs to both messages and outreach attempts.
  await erase("merchantConversationSendCommand", {
    where: { ...byShop, conversationId: { in: ids.conversations } },
  });
  // Deleting a message first would SET NULL on its outreach attempt, which
  // the set-once outreach identity trigger correctly rejects.
  await erase("recoveryOutreachAttempt", {
    where: {
      id: { in: ids.recoveryOutreachAttempts },
      checkoutRecoveryId: { in: ids.checkoutRecoveries },
    },
  });
  if (removed.recoveryOutreachAttempt !== ids.recoveryOutreachAttempts.length)
    throw new Error(
      "Outreach attempt inventory changed during customer reset.",
    );

  await erase("conversation", { where: { id: { in: ids.conversations } } });
  await erase("checkoutRecovery", { where: byShop });
  await erase("customer", { where: history.customerWhere });

  const remaining = await readResetDeliveryScope(tx, shop.id);
  const preserved = [
    "usageReservations",
    "usageEvents",
    "recipientReachability",
  ];
  const changedProtectedRows = preserved.some((key) => {
    const original = [...ids[key]].sort();
    const result = [...remaining.ids[key]].sort();
    return (
      original.length !== result.length ||
      original.some((id, index) => id !== result[index])
    );
  });
  if (
    changedProtectedRows ||
    removed.conversation !== ids.conversations.length ||
    removed.checkoutRecovery !== ids.checkoutRecoveries.length ||
    removed.customer !== history.inventory.customersToDelete ||
    remaining.ids.recoveryOutreachAttempts.length ||
    remaining.ids.conversations.length ||
    remaining.ids.checkoutRecoveries.length ||
    remaining.ids.customers.length !== history.retainedCustomerIds.length ||
    history.retainedCustomerIds.some(
      (id) => !remaining.ids.customers.includes(id),
    )
  ) {
    throw new Error("Customer reset inventory changed during cleanup.");
  }
  return {
    ...removed,
    retainedNoContactCustomers: history.retainedCustomerIds.length,
  };
}
