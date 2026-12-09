import { deleteImmutableShopPrompts } from "./merchant-prompt-cleanup.mjs";
import { deleteImmutableShopAudits } from "./merchant-audit-cleanup.mjs";

// Keep the existing import surface for the CLI and local tests.
export {
  parseOptions,
  validateDeletion,
  validateDeletionInventory,
} from "./merchant-deletion-authorization.mjs";
export { merchantInventory } from "./merchant-data-inventory.mjs";

const byShop = (shopId) => ({ where: { shopId } });

const WOO_CONSENT_GUARD =
  'ALTER TABLE commerce."WhatsAppConsentEvidence" DISABLE TRIGGER arch045_woo_evidence_guard';
const RESTORE_WOO_CONSENT_GUARD =
  'ALTER TABLE commerce."WhatsAppConsentEvidence" ENABLE TRIGGER arch045_woo_evidence_guard';

export async function deleteImmutableWooConsentEvidence(
  tx,
  shopId,
  erase,
  confirmed,
  retainedCustomerIds = [],
) {
  const where = byShop(shopId);
  if (retainedCustomerIds.length)
    where.where.customerId = { notIn: retainedCustomerIds };
  const count = await tx.whatsAppConsentEvidence.count(where);
  if (count > 0 && !confirmed) {
    throw new Error(
      "Woo WhatsApp consent evidence purge not confirmed: pass --confirm-immutable-consent-purge.",
    );
  }

  if (count > 0) {
    const guards = await tx.$queryRaw`
      SELECT c.relname AS "tableName", t.tgname AS "triggerName",
             t.tgenabled AS "enabledState", t.tgisinternal AS "internal"
      FROM pg_catalog.pg_trigger AS t
      JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'commerce' AND c.relname = 'WhatsAppConsentEvidence'
        AND t.tgname = 'arch045_woo_evidence_guard'
    `;
    if (
      !Array.isArray(guards) ||
      guards.length !== 1 ||
      guards[0].enabledState !== "O" ||
      guards[0].internal !== false
    ) {
      throw new Error(
        "Woo consent evidence trigger differs from its expected enabled state; merchant deletion refused.",
      );
    }

    await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    await tx.$executeRawUnsafe(WOO_CONSENT_GUARD);
  }

  await erase("whatsAppConsentEvidence", where);

  if (count > 0) {
    await tx.$executeRawUnsafe(RESTORE_WOO_CONSENT_GUARD);
  }
}

/** Only shop-owned rows are explicitly removed. Global catalogue rows survive. */
export async function deleteMerchantDatabaseRows(
  tx,
  shop,
  {
    confirmImmutablePromptPurge = false,
    confirmImmutableAuditPurge = false,
    confirmImmutableConsentPurge = false,
  } = {},
) {
  const shopId = shop.id;
  const removed = {};
  const erase = async (name, args) => {
    const result = await tx[name].deleteMany(args);
    removed[name] = result.count;
  };

  // Unlinked receipts can retain provider payloads; linked receipts must be
  // deleted before the BillingOperation FK would be set null by a cascade.
  await erase("wooCommerceBillingWebhookReceipt", {
    where: { billingOperation: { is: { shopId } } },
  });
  await deleteImmutableWooConsentEvidence(
    tx,
    shopId,
    erase,
    confirmImmutableConsentPurge,
  );
  await erase("billingAuditEvent", byShop(shopId));

  await deleteImmutableShopAudits(
    tx,
    shopId,
    erase,
    confirmImmutableAuditPurge,
  );
  await erase("commerceExternalCredential", byShop(shopId));
  await erase("commerceStudioMerchantAccess", byShop(shopId));
  await erase("commerceShopProfile", byShop(shopId));
  await erase("commerceAgentConfiguration", byShop(shopId));
  await deleteImmutableShopPrompts(
    tx,
    shopId,
    erase,
    confirmImmutablePromptPurge,
  );
  await erase("commerceModelCatalogueEntry", {
    where: { availability: { is: { shopId } } },
  });
  await erase("commerceModelAvailability", byShop(shopId));
  await erase("commerceModelPolicy", byShop(shopId));

  // Source revisions reference uploaded assets with RESTRICT, so sources and
  // their cascading revisions/chunks must be removed before uploaded assets.
  await erase("merchantKnowledgeSource", byShop(shopId));
  await erase("merchantKnowledgeUploadedAsset", byShop(shopId));

  // These are not linked by an FK. Remove only requests for translations tied
  // to this merchant's support messages, before support messages cascade away.
  removed.merchantTranslationReconciliationRequest = await tx.$executeRaw`
    DELETE FROM support."MerchantTranslationReconciliationRequest" AS request
    USING support."MerchantMessageTranslation" AS translation,
          support."MerchantSupportMessage" AS message,
          support."MerchantSupportThread" AS thread
    WHERE request."translationId" = translation."id"
      AND translation."messageId" = message."id"
      AND message."threadId" = thread."id"
      AND thread."shopId" = ${shopId}
  `;

  // FK restrictions between grants/reservations, purchases/refunds, and
  // subscriptions/billing periods require explicit ordering.
  await erase("merchantPromotionSelection", byShop(shopId));
  await erase("usageReservation", byShop(shopId));
  await erase("promotionalCreditGrant", byShop(shopId));
  await erase("promotionCampaignEvent", {
    where: { campaign: { is: { targetShopId: shopId } } },
  });
  await erase("promotionCampaign", { where: { targetShopId: shopId } });
  await erase("recoveryCreditRefund", byShop(shopId));
  await erase("recoveryCreditPurchase", byShop(shopId));
  await erase("billingPeriod", byShop(shopId));
  await erase("whatsAppTemplatePublicationTarget", byShop(shopId));
  await erase("customer", byShop(shopId));

  // The database enforces remaining CASCADE / SET NULL / RESTRICT relations.
  // On any unhandled restriction, Prisma rolls the WHOLE transaction back.
  await tx.shop.delete({ where: { id: shopId } });
  removed.shop = 1;
  await erase("session", { where: { shop: shop.domain } });
  return removed;
}
