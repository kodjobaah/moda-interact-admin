import { adminI18n } from "@/i18n";
import type { RetryResolutionRow } from "@/lib/admin/recovery-retry-resolution-reader";

const t = (key: string) => adminI18n.t(`retryResolution.${key}`);
export function RetryResolutionAudit({ row }: { row: RetryResolutionRow }) {
  if (!row.manual && !row.automaticCount)
    return <span className="text-xs text-gray-500">{t("noAudit")}</span>;
  return (
    <details className="min-w-40 max-w-sm text-xs">
      <summary className="cursor-pointer font-medium">{t("viewAudit")}</summary>
      {row.manual ? (
        <dl className="mt-2 space-y-1 break-all">
          <dt className="font-semibold">{t("manualAudit")}</dt>
          <dd>{row.manual.disposition}</dd>
          <dt className="text-gray-500">{t("actor")}</dt>
          <dd>{row.manual.actorPlatformAdminId}</dd>
          <dt className="text-gray-500">{t("evidence")}</dt>
          <dd>{row.manual.evidenceReference}</dd>
          <dt className="text-gray-500">{t("reason")}</dt>
          <dd className="whitespace-pre-wrap">{row.manual.reason}</dd>
          <dt className="text-gray-500">{t("resolvedAt")}</dt>
          <dd>{row.manual.resolvedAt}</dd>
        </dl>
      ) : null}
      {row.automaticCount > 0 ? (
        <div className="mt-3 space-y-2">
          <p className="font-semibold">
            {t("automaticAudit")} ({row.automaticCount})
          </p>
          <p className="text-gray-500">{t("automaticHelp")}</p>
          {row.automatic.map((proof) => (
            <dl
              key={proof.id}
              className="space-y-1 border-t border-gray-200 pt-2 break-all"
            >
              <dt className="text-gray-500">{t("configuration")}</dt>
              <dd>
                {proof.configurationId} · {proof.configurationVersion}
              </dd>
              <dt className="text-gray-500">{t("configurationUpdatedAt")}</dt>
              <dd>{proof.configurationUpdatedAt}</dd>
              <dt className="text-gray-500">{t("evidenceMessage")}</dt>
              <dd>{proof.evidenceMessageId}</dd>
              <dt className="text-gray-500">{t("evidenceReceipt")}</dt>
              <dd>{proof.evidenceReceiptId}</dd>
              <dt className="text-gray-500">{t("resolvedAt")}</dt>
              <dd>{proof.resolvedAt}</dd>
            </dl>
          ))}
        </div>
      ) : null}
    </details>
  );
}
