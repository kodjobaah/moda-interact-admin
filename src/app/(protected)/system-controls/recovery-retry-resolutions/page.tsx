import Link from "next/link";
import { AdminShell } from "@/components/admin/admin-shell";
import { RecoveryRetryResolutionPanel } from "@/components/admin/recovery-retry-resolution-panel";
import { RecoveryDeliveryMonitorTable } from "@/components/admin/recovery-delivery-monitor-table";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";
import { readRecoveryRetryResolutions } from "@/lib/admin/recovery-retry-resolution-reader";
import { readRecoveryDeliveryMonitoring } from "@/lib/admin/recovery-delivery-monitor-reader";
import {
  MONITOR_VIEWS,
  normalizeRetryMonitorView,
} from "@/lib/admin/recovery-delivery/monitor-projection";
import { adminI18n } from "@/i18n";

export const dynamic = "force-dynamic";
const path = "/system-controls/recovery-retry-resolutions";

export default async function RecoveryRetryResolutionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePlatformAdminPage();
  const params = await searchParams;
  const string = (value: string | string[] | undefined) =>
    typeof value === "string" ? value : undefined;
  const view = normalizeRetryMonitorView(string(params.view));
  const input = {
    recoveryId: string(params.recoveryId),
    cursor: string(params.cursor),
  };
  const resolution =
    view === "held" || view === "all"
      ? await readRecoveryRetryResolutions({ ...input, view })
      : null;
  const monitor =
    view !== "held" && view !== "all"
      ? await readRecoveryDeliveryMonitoring({ ...input, view })
      : null;
  const data = (resolution ?? monitor)!;
  const href = (cursor?: string) =>
    `${path}?${new URLSearchParams({ view, ...(data.recoveryId ? { recoveryId: data.recoveryId } : {}), ...(cursor ? { cursor } : {}) })}`;
  const repairHref = `${path}?${new URLSearchParams({ view: "held", ...(data.recoveryId ? { recoveryId: data.recoveryId } : {}) })}`;
  return (
    <AdminShell active="recovery-retry-resolutions">
      <div className="flex-1 space-y-5 overflow-auto p-4 sm:p-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            {adminI18n.t("deliveryMonitor.title")}
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-gray-600">
            {adminI18n.t(
              monitor
                ? "deliveryMonitor.description"
                : "retryResolution.description",
            )}
          </p>
          {monitor ? (
            <Link
              href={repairHref}
              className="mt-2 inline-block text-sm font-medium text-[var(--brand-700)] underline"
            >
              {adminI18n.t("deliveryMonitor.openRepair")}
            </Link>
          ) : null}
        </div>
        <form
          method="get"
          action={path}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-4"
        >
          <label className="text-sm font-medium">
            {adminI18n.t("retryResolution.view")}
            <select
              name="view"
              defaultValue={view}
              className="mt-1 block rounded-md border border-gray-300 bg-white p-2"
            >
              <optgroup label={adminI18n.t("deliveryMonitor.monitorGroup")}>
                {MONITOR_VIEWS.map((key) => (
                  <option key={key} value={key}>
                    {adminI18n.t(`deliveryMonitor.filter.${key}`)}
                  </option>
                ))}
              </optgroup>
              <optgroup label={adminI18n.t("deliveryMonitor.resolutionGroup")}>
                <option value="held">
                  {adminI18n.t("retryResolution.held")}
                </option>
                <option value="all">
                  {adminI18n.t("retryResolution.all")}
                </option>
              </optgroup>
            </select>
          </label>
          <label className="text-sm font-medium">
            {adminI18n.t("retryResolution.recoveryId")}
            <input
              name="recoveryId"
              defaultValue={data.recoveryId}
              maxLength={monitor ? 191 : 100}
              className="mt-1 block w-72 max-w-full rounded-md border border-gray-300 p-2"
            />
          </label>
          <button
            type="submit"
            className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium"
          >
            {adminI18n.t("retryResolution.filter")}
          </button>
        </form>
        {data.invalidRecoveryId ? (
          <p role="alert" className="text-sm text-red-800">
            {adminI18n.t("retryResolution.invalid")}
          </p>
        ) : null}
        {monitor?.invalidCursor ? (
          <p role="alert" className="text-sm text-red-800">
            {adminI18n.t("deliveryMonitor.invalidCursor")}
          </p>
        ) : null}
        {monitor ? <RecoveryDeliveryMonitorTable page={monitor} /> : null}
        {resolution ? (
          <RecoveryRetryResolutionPanel
            key={href(input.cursor)}
            rows={resolution.rows}
            canMutate={resolution.canMutate}
          />
        ) : null}
        <nav
          className="flex justify-between text-sm font-medium text-[var(--brand-700)]"
          aria-label={adminI18n.t("retryResolution.pagination")}
        >
          <Link href={href()}>{adminI18n.t("retryResolution.firstPage")}</Link>
          {data.nextCursor ? (
            <Link href={href(data.nextCursor)}>
              {adminI18n.t(
                monitor ? "deliveryMonitor.next" : "pagination.next",
              )}
            </Link>
          ) : null}
        </nav>
      </div>
    </AdminShell>
  );
}
