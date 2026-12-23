import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { MODA_SUPPORTED_LANGUAGE_TAGS } from "@modainteract/moda-interact-shared/internationalization";
import { resolveAutomaticTranslationModel } from "../merchant/merchant-pricing-translation-runs.ts";
import { resolveCommerceEnvironment } from "../openrouter-credential-environment.ts";

type PromotionSource = {
  merchantTitle: string;
  merchantDescription: string;
};

export function hasCompletePromotionTranslations(
  rows: Array<PromotionSource & { locale: string }>,
): boolean {
  return (
    rows.length === MODA_SUPPORTED_LANGUAGE_TAGS.length &&
    MODA_SUPPORTED_LANGUAGE_TAGS.every((locale) =>
      rows.some(
        (row) =>
          row.locale === locale &&
          row.merchantTitle.trim() &&
          row.merchantDescription.trim(),
      ),
    )
  );
}

const unfinishedStatuses = ["PENDING", "PROCESSING", "READY_TO_APPLY"] as const;

/** Save canonical English and submit work to the existing catalogue translation queue. */
export async function savePromotionTranslationSource(
  transaction: Prisma.TransactionClient,
  promotionCampaignId: string,
  adminId: string,
  source: PromotionSource,
): Promise<void> {
  const rows = await transaction.promotionCampaignTranslation.findMany({
    where: { promotionCampaignId },
    select: { locale: true, merchantTitle: true, merchantDescription: true },
  });
  const english = rows.find((row) => row.locale === "en");
  const unchanged =
    english?.merchantTitle === source.merchantTitle &&
    english.merchantDescription === source.merchantDescription;
  if (unchanged && hasCompletePromotionTranslations(rows)) return;

  const snapshot = {
    merchantTitle: source.merchantTitle,
    merchantDescription: source.merchantDescription,
  };
  const sourceHash = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  const unfinished = await transaction.merchantPricingTranslationRun.findFirst({
    where: { promotionCampaignId, status: { in: [...unfinishedStatuses] } },
    select: { sourceHash: true },
  });
  if (unchanged && unfinished?.sourceHash === sourceHash) return;

  const environment = resolveCommerceEnvironment();
  const model = await resolveAutomaticTranslationModel(
    transaction,
    environment,
  );
  const now = new Date();
  if (unfinished) {
    await transaction.merchantPricingTranslationRun.updateMany({
      where: { promotionCampaignId, status: { in: [...unfinishedStatuses] } },
      data: {
        status: "STALE",
        failureCode: "SOURCE_CHANGED",
        completedAt: now,
      },
    });
  }
  await transaction.promotionCampaignTranslation.deleteMany({
    where: { promotionCampaignId, locale: { not: "en" } },
  });
  await transaction.promotionCampaignTranslation.upsert({
    where: {
      promotionCampaignId_locale: { promotionCampaignId, locale: "en" },
    },
    create: { promotionCampaignId, locale: "en", ...snapshot },
    update: snapshot,
  });

  const run = await transaction.merchantPricingTranslationRun.create({
    data: {
      promotionCampaignId,
      environment,
      translationModelConfigurationId: model.id,
      provider: model.provider,
      providerModelId: model.providerModelId,
      modelConfigurationVersion: model.editVersion,
      sourceHash,
      sourceSnapshot: snapshot,
      requestedByAdminId: adminId,
    },
    select: { id: true },
  });
  const fields = [
    { sourceField: "TITLE", sourceText: source.merchantTitle },
    { sourceField: "DESCRIPTION", sourceText: source.merchantDescription },
  ] as const;
  await transaction.merchantPricingTranslationItem.createMany({
    data: MODA_SUPPORTED_LANGUAGE_TAGS.flatMap((targetLanguageTag) =>
      fields.map(({ sourceField, sourceText }) => ({
        runId: run.id,
        sourceEntityKind: "PROMOTION",
        sourceLanguageTag: "en",
        targetLanguageTag,
        sourceField,
        sourceText,
        ...(targetLanguageTag === "en"
          ? {
              translatedText: sourceText,
              status: "AVAILABLE" as const,
              completedAt: now,
            }
          : {}),
      })),
    ),
  });
}
