import { Prisma, type PrismaClient } from "@prisma/client";

export type CreditUsageTotals = {
  provider: "SHOPIFY" | "WOOCOMMERCE";
  debited: string;
  corrected: string;
  net: string;
  restoredSpendable: string;
  heldForRefund: string;
  historicalOnly: string;
};

type Scope = { shopId: string; provider: CreditUsageTotals["provider"] };

/** Internal read used only by the authorized Admin billing readers. Match the
 * merchant ledger's original-debit ownership, without relying on provider
 * report state, or counting purchase, message or attempt rows as credits. */
export async function readCreditUsageTotals(
  db: Pick<PrismaClient, "$queryRaw">,
  scope?: Scope,
): Promise<CreditUsageTotals[]> {
  if (
    scope &&
    (!scope.shopId || !["SHOPIFY", "WOOCOMMERCE"].includes(scope.provider))
  )
    throw new Error("Invalid credit usage scope");
  const rows = await db.$queryRaw<CreditUsageTotals[]>(Prisma.sql`
    SELECT e."provider",
      trim_scale(COALESCE(SUM(e."quantity") FILTER (WHERE e."quantity" > 0), 0))::text AS "debited",
      trim_scale(COALESCE(SUM(-e."quantity") FILTER (WHERE e."quantity" < 0), 0))::text AS "corrected",
      trim_scale(COALESCE(SUM(e."quantity"), 0))::text AS "net",
      trim_scale(COALESCE(SUM(-e."quantity") FILTER (WHERE e."quantity" < 0 AND c."compensationDisposition" = 'RESTORED_SPENDABLE'), 0))::text AS "restoredSpendable",
      trim_scale(COALESCE(SUM(-e."quantity") FILTER (WHERE e."quantity" < 0 AND c."compensationDisposition" = 'HELD_FOR_REFUND'), 0))::text AS "heldForRefund",
      trim_scale(COALESCE(SUM(-e."quantity") FILTER (WHERE e."quantity" < 0 AND c."compensationDisposition" = 'HISTORICAL_ONLY'), 0))::text AS "historicalOnly"
    FROM billing."UsageEvent" e
    JOIN commerce."Shop" s ON s."id" = e."shopId" AND s."platform"::text = e."provider"
    JOIN billing."UsageEvent" original ON original."id" = COALESCE(e."correctionOfUsageEventId", e."id")
      AND original."shopId" = e."shopId" AND original."provider" = e."provider"
      AND original."metric" = e."metric" AND original."correctionOfUsageEventId" IS NULL
    LEFT JOIN billing."UsageReservation" c ON c."compensationUsageEventId" = e."id"
      AND c."committedUsageEventId" = original."id" AND c."shopId" = e."shopId"
      AND c."status" = 'COMMITTED' AND c."compensatedAt" IS NOT NULL
      AND c."compensationReason" IN ('WHATSAPP_RECIPIENT_UNDELIVERABLE', 'WHATSAPP_DELIVERY_FAILED')
      AND c."quantity" = -e."quantity" AND c."quantity" = original."quantity"
    WHERE e."metric" = 'RECOVERY_CONVERSATION' AND e."provider" IN ('SHOPIFY', 'WOOCOMMERCE')
      ${scope ? Prisma.sql`AND e."shopId" = ${scope.shopId} AND e."provider" = ${scope.provider}` : Prisma.empty}
    GROUP BY e."provider"
  `);
  const providers: CreditUsageTotals["provider"][] = scope
    ? [scope.provider]
    : ["SHOPIFY", "WOOCOMMERCE"];
  return providers.map(
    (provider) =>
      rows.find((row) => row.provider === provider) ?? {
        provider,
        debited: "0",
        corrected: "0",
        net: "0",
        restoredSpendable: "0",
        heldForRefund: "0",
        historicalOnly: "0",
      },
  );
}
