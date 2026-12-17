import Link from "next/link";
import { formatDateTime, formatMoney } from "@/lib/admin/format";
import { withParamUpdates } from "@/lib/admin/query";
import type { RecoveryDetail } from "@/lib/admin/types";
import { Icon } from "./icons";
import { RecoveryCartTab } from "./recovery-cart-tab";
import { RecoveryConversationTab } from "./recovery-conversation-tab";
import { RecoveryDrawerTabLink } from "./recovery-drawer-tab-link";
import { RecoveryLifecycleTab } from "./recovery-lifecycle-tab";
import { RecoveryDeliveryTab } from "./recovery-delivery-tab";
import type { AdminRecoveryDeliveryResult } from "@/lib/admin/recovery-delivery-reader";
import { StatusBadge } from "./status-badge";
import { adminI18n } from "@/i18n";

export type DrawerTab = "conversation" | "cart" | "lifecycle" | "delivery";

export function RecoveryDrawer({
  recovery,
  tab,
  params,
  delivery = null,
  canRepair = false,
}: {
  recovery: RecoveryDetail;
  tab: DrawerTab;
  params: Record<string, string>;
  delivery?: AdminRecoveryDeliveryResult | null;
  canRepair?: boolean;
}) {
  const closeHref = withParamUpdates("/", params, {
    recoveryId: null,
    drawerTab: null,
    messagePage: null,
  });

  return (
    <>
      <Link
        href={closeHref}
        aria-label={adminI18n.t("recovery.closeDetails")}
        className="fixed inset-0 z-40 bg-gray-900/30"
      />
      <aside className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[470px] flex-col border-l border-gray-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-gray-200 bg-gray-50 px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-gray-900">
              {adminI18n.t("recovery.details")}
            </h2>
            <p className="mt-1 text-xs text-gray-500">
              {recovery.customer?.name ??
                adminI18n.t("recovery.unknownCustomer")}{" "}
              ·{" "}
              {recovery.customer?.phone ??
                recovery.customer?.email ??
                adminI18n.t("recovery.noContact")}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <span className="text-2xl font-bold text-gray-900">
                {formatMoney(recovery.totalPrice, recovery.currency)}
              </span>
              <StatusBadge value={recovery.outcome ?? recovery.status} />
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-gray-500">
              <div>
                <dt>Generation</dt>
                <dd className="font-semibold text-gray-800">
                  {recovery.generation}
                </dd>
              </div>
              <div>
                <dt>Last external activity</dt>
                <dd className="font-semibold text-gray-800">
                  {formatDateTime(recovery.lastExternalActivityAt)}
                </dd>
              </div>
            </dl>
            <Link
              href={`/system-controls/recovery-retry-resolutions?${new URLSearchParams({ view: "all", recoveryId: recovery.id })}`}
              className="mt-3 inline-block text-sm font-medium text-[var(--brand-700)] underline"
            >
              {adminI18n.t("retryResolution.open")}
            </Link>
            {canRepair && (
              <Link
                href={`/system-controls/recovery-repair?${new URLSearchParams({ recoveryId: recovery.id })}`}
                className="mt-2 block text-sm font-medium text-[var(--brand-700)] underline"
              >
                Reconcile and retry
              </Link>
            )}
          </div>
          <Link
            href={closeHref}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-200 text-gray-500 transition hover:bg-gray-300 hover:text-gray-700"
            aria-label={adminI18n.t("recovery.close")}
          >
            <Icon name="close" className="h-4 w-4" />
          </Link>
        </div>

        <nav
          className="flex flex-wrap gap-x-4 border-b border-gray-200 px-6"
          aria-label={adminI18n.t("recovery.tabs")}
        >
          <RecoveryDrawerTabLink
            label={adminI18n.t("recovery.conversation")}
            value="conversation"
            current={tab}
            params={params}
          />
          <RecoveryDrawerTabLink
            label={adminI18n.t("recovery.cartDetails", {
              count: recovery.lineItems.length,
            })}
            value="cart"
            current={tab}
            params={params}
          />
          <RecoveryDrawerTabLink
            label={adminI18n.t("recovery.lifecycle")}
            value="lifecycle"
            current={tab}
            params={params}
          />
          <RecoveryDrawerTabLink
            label={adminI18n.t("recoveryDelivery.tab")}
            value="delivery"
            current={tab}
            params={params}
          />
        </nav>

        <div className="min-h-0 flex-1 overflow-y-auto bg-white p-6">
          {tab === "conversation" ? (
            <RecoveryConversationTab recovery={recovery} params={params} />
          ) : null}
          {tab === "cart" ? <RecoveryCartTab recovery={recovery} /> : null}
          {tab === "delivery" ? (
            <RecoveryDeliveryTab result={delivery} recoveryId={recovery.id} />
          ) : null}
          {tab === "lifecycle" ? (
            <RecoveryLifecycleTab recovery={recovery} />
          ) : null}
        </div>
      </aside>
    </>
  );
}
