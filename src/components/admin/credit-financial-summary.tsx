import { adminI18n } from "@/i18n";
import type { TenantCreditBalances } from "@/lib/admin/credit-balances";
import type { CreditUsageTotals } from "@/lib/admin/credit-usage";

const amount = (value: string | number) =>
  adminI18n.formatNumber(Number(value));

export function CreditBalanceSummary({
  balances,
}: {
  balances: TenantCreditBalances;
}) {
  const columns = [
    "billing.baseAllowance",
    "billing.currentAllowance",
    "billing.committed",
    "billing.reserved",
    "billing.refundingCredits",
    "billing.forfeitedCredits",
    "billing.remaining",
    "billing.expiresAt",
  ];
  const sources = [
    ["billing.subscriptionCredits", balances.subscription],
    ["billing.freeAllowance", balances.free],
    ["billing.purchasedCredits", balances.purchased],
    ["billing.selectedPromotionalCredits", balances.promotional],
  ] as const;
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-950">
        {adminI18n.t("billing.creditBalances")}
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        {adminI18n.t("billing.creditBalancesHelp")}
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
            <tr>
              <th scope="col" className="p-3">
                {adminI18n.t("billing.creditSource")}
              </th>
              {columns.map((key) => (
                <th scope="col" key={key} className="p-3 text-right">
                  {adminI18n.t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sources.map(([key, value]) => (
              <tr key={key} className="border-b border-gray-100">
                <th scope="row" className="p-3 text-left font-medium">
                  {adminI18n.t(key)}
                </th>
                {value ? (
                  <>
                    {[
                      value.granted,
                      value.currentAllowance,
                      value.committed,
                      value.reserved,
                      value.refunding,
                      value.forfeited,
                      value.remaining,
                    ].map((n, i) => (
                      <td
                        key={columns[i]}
                        className="p-3 text-right tabular-nums"
                      >
                        {amount(n)}
                      </td>
                    ))}
                    <td className="p-3 text-right whitespace-nowrap">
                      {value.expiresAt
                        ? adminI18n.formatDateTime(value.expiresAt)
                        : adminI18n.t("empty.notRecorded")}
                    </td>
                  </>
                ) : (
                  <td
                    colSpan={columns.length}
                    className="p-3 text-right text-gray-500"
                  >
                    {adminI18n.t("empty.unavailable")}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function CreditUsageSummary({ usage }: { usage: CreditUsageTotals[] }) {
  const columns = [
    "billing.creditDebits",
    "billing.creditCorrections",
    "billing.netCreditUsage",
    "billing.restoredSpendableCredits",
    "billing.heldForRefundCredits",
    "billing.historicalOnlyCredits",
  ];
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-950">
        {adminI18n.t("billing.lifetimeCreditUsage")}
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        {adminI18n.t("billing.lifetimeCreditUsageHelp")}
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-left text-gray-600">
            <tr>
              <th scope="col" className="p-3">
                {adminI18n.t("billing.commercePlatform")}
              </th>
              {columns.map((key) => (
                <th scope="col" key={key} className="p-3 text-right">
                  {adminI18n.t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {usage.map((row) => (
              <tr key={row.provider} className="border-b border-gray-100">
                <th scope="row" className="p-3 text-left font-medium">
                  {row.provider === "SHOPIFY" ? "Shopify" : "WooCommerce"}
                </th>
                {[
                  row.debited,
                  row.corrected,
                  row.net,
                  row.restoredSpendable,
                  row.heldForRefund,
                  row.historicalOnly,
                ].map((n, i) => (
                  <td key={columns[i]} className="p-3 text-right tabular-nums">
                    {amount(n)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
