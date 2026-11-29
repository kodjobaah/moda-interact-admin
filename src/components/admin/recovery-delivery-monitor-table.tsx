import Link from "next/link";
import { adminI18n } from "@/i18n";
import type { MonitorPage } from "@/lib/admin/recovery-delivery/monitor-read";
import { recoveryDeliveryHref } from "@/lib/admin/recovery-delivery/monitor-projection";

const t = (key: string) => adminI18n.t(`deliveryMonitor.${key}`);
const date = (value: string | null) =>
  value ? value.replace("T", " ").replace("Z", " UTC") : "—";

export function RecoveryDeliveryMonitorTable({ page }: { page: MonitorPage }) {
  if (page.unavailable)
    return (
      <p
        role="alert"
        className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-red-800"
      >
        {t("unavailable")}
      </p>
    );
  if (page.invalidRecoveryId || page.invalidCursor) return null;
  return (
    <section aria-label={t("title")} className="space-y-3">
      <p className="text-sm text-gray-600">{t("help")}</p>
      <p role="status" className="text-sm text-gray-600">
        {adminI18n.t("deliveryMonitor.pageSummary", {
          matched: page.rows.length,
          scanned: page.scanned,
        })}
      </p>
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="w-full min-w-[1050px] text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-700">
            <tr>
              {[
                "merchant",
                "failure",
                "assessment",
                "retryDate",
                "attempts",
                "remaining",
                "credit",
              ].map((key) => (
                <th key={key} scope="col" className="p-3">
                  {t(`column.${key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {page.rows.map((row) => (
              <tr key={row.attemptId} className="align-top">
                <td className="p-3">
                  <p className="break-all font-medium">{row.shopDomain}</p>
                  <p className="text-xs text-gray-600">{row.platform}</p>
                  <p className="mt-2 break-all font-mono text-xs">
                    {row.recoveryId}
                  </p>
                  <Link
                    href={recoveryDeliveryHref(row)}
                    className="mt-1 inline-block text-sm font-medium text-[var(--brand-700)] underline"
                  >
                    {t("openDelivery")}
                  </Link>
                </td>
                <td className="p-3">
                  <p className="font-medium">{row.failureCode ?? "—"}</p>
                  <p className="text-xs">{date(row.failedAt)}</p>
                  <p className="mt-2 text-xs text-gray-600">
                    {row.trigger} · #{row.sequence}
                  </p>
                  <p className="break-all font-mono text-xs">{row.attemptId}</p>
                </td>
                <td className="p-3">
                  <p className="font-medium">
                    {t(`assessment.${row.assessment}`)}
                  </p>
                  <p className="mt-1 text-xs text-gray-600">
                    {row.policy ??
                      (row.hasIntent === false ? t("noIntent") : "—")}
                  </p>
                  {row.assessment === "REPAIR_REQUIRED" ||
                  row.assessment === "REVIEW_REQUIRED" ? (
                    <Link
                      href={`/system-controls/recovery-retry-resolutions?${new URLSearchParams({ view: "held", recoveryId: row.recoveryId })}`}
                      className="mt-2 inline-block text-xs font-medium text-[var(--brand-700)] underline"
                    >
                      {t("openRepair")}
                    </Link>
                  ) : null}
                </td>
                <td className="p-3 whitespace-nowrap">
                  {date(row.recordedNotBeforeAt)}
                </td>
                <td className="p-3 tabular-nums">
                  {row.additionalAttemptsRecorded ?? "—"}
                </td>
                <td className="p-3 tabular-nums">
                  {row.additionalAttemptsRemaining ?? "—"}
                </td>
                <td className="p-3">
                  <p className="font-medium">
                    {t(`credit.${row.credit.state}`)}
                  </p>
                  {row.credit.compensatedAt ? (
                    <p className="mt-1 text-xs text-gray-600">
                      {date(row.credit.compensatedAt)}
                    </p>
                  ) : null}
                </td>
              </tr>
            ))}
            {!page.rows.length ? (
              <tr>
                <td colSpan={7} className="p-6 text-center text-gray-600">
                  {t(page.nextCursor ? "emptyMore" : "empty")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
