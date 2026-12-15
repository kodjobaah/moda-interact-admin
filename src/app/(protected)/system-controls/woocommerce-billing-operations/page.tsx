import { releaseWooBillingOperation } from "@/app/actions/woocommerce-billing-operations";
import { AdminShell } from "@/components/admin/admin-shell";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import {
  canReleaseWooBillingOperation,
  unresolvedWooBillingStates,
  wooBillingOperationsPath,
} from "@/lib/admin/woocommerce-billing-operations";

export const dynamic = "force-dynamic";

const operationLabels = {
  ONE_TIME_CHARGE: "Credit top-up",
  SUBSCRIPTION_CREATE: "New subscription",
  PLAN_SWITCH: "Plan change",
  CANCEL: "Subscription cancellation",
};

const statusLabels = {
  INITIATING: "Starting",
  AWAITING_CONFIRMATION: "Awaiting WooCommerce confirmation",
  OUTCOME_UNKNOWN: "Outcome unknown",
  CONFIRMED: "Confirmed",
  FAILED: "Failed",
};

const feedback: Record<string, string> = {
  released:
    "Operation released. The merchant can submit a new request if the store is still eligible.",
  changed:
    "The operation changed or is still starting. Refresh the list and review its current state.",
  evidence:
    "A WooCommerce event or purchase record needs review before this operation can be released.",
  invalid:
    "Confirm the WooCommerce outcome and enter a verification note before releasing the operation.",
};

export default async function WooCommerceBillingOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string; result?: string }>;
}) {
  const admin = await requirePlatformAdminPage();
  const params = await searchParams;
  const store =
    typeof params.store === "string" ? params.store.trim().slice(0, 255) : "";
  const message =
    typeof params.result === "string" && Object.hasOwn(feedback, params.result)
      ? feedback[params.result]
      : undefined;
  const operations = await prisma.billingOperation.findMany({
    where: {
      state: { in: unresolvedWooBillingStates },
      shop: { platform: "WOOCOMMERCE" },
      ...(store
        ? {
            OR: [
              { id: store },
              { shopId: store },
              { shop: { domain: { equals: store, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 50,
    select: {
      id: true,
      kind: true,
      state: true,
      providerReference: true,
      lastErrorCode: true,
      createdAt: true,
      updatedAt: true,
      shop: { select: { domain: true } },
      merchantPricingPlan: { select: { displayName: true } },
      recoveryCreditPurchase: { select: { id: true, creditsGranted: true } },
    },
  });
  const now = new Date();
  const timestamp = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "UTC",
  });

  return (
    <AdminShell active="woocommerce-billing-operations">
      <div className="flex-1 space-y-5 overflow-auto p-4 sm:p-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            WooCommerce Billing Operations
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-gray-600">
            Review unresolved credit top-ups and subscription changes. Before
            releasing an operation, verify in WooCommerce that the original
            request cannot still complete and that no charge or subscription
            change took effect.
          </p>
        </div>
        <form
          method="get"
          action={wooBillingOperationsPath}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-4"
        >
          <label className="text-sm font-medium">
            Store domain, shop ID or operation ID
            <input
              name="store"
              defaultValue={store}
              maxLength={255}
              className="mt-1 block w-72 max-w-full rounded-md border border-gray-300 p-2"
            />
          </label>
          <button className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium">
            Find operations
          </button>
        </form>
        {message && (
          <p
            role="status"
            className="rounded-md border border-gray-200 bg-white p-4 text-sm"
          >
            {message}
          </p>
        )}
        <p className="text-sm text-gray-600">
          Showing up to 50 unresolved operations. Times are in UTC.
        </p>
        {operations.length === 0 && (
          <p className="rounded-md border border-gray-200 bg-white p-4 text-sm">
            No unresolved WooCommerce billing operations found.
          </p>
        )}
        {operations.map((operation) => (
          <article
            key={operation.id}
            className="space-y-3 rounded-lg border border-gray-200 bg-white p-4"
          >
            <h2 className="font-semibold">
              {operationLabels[operation.kind]} for {operation.shop.domain}
            </h2>
            <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
              <dt className="font-medium">Operation ID</dt>
              <dd className="break-all font-mono">{operation.id}</dd>
              <dt className="font-medium">Status</dt>
              <dd>{statusLabels[operation.state]}</dd>
              <dt className="font-medium">Started</dt>
              <dd>{timestamp.format(operation.createdAt)}</dd>
              <dt className="font-medium">Last updated</dt>
              <dd>{timestamp.format(operation.updatedAt)}</dd>
              {operation.providerReference && (
                <>
                  <dt className="font-medium">WooCommerce reference</dt>
                  <dd className="break-all font-mono">
                    {operation.providerReference}
                  </dd>
                </>
              )}
              {operation.merchantPricingPlan && (
                <>
                  <dt className="font-medium">Requested plan</dt>
                  <dd>{operation.merchantPricingPlan.displayName}</dd>
                </>
              )}
              {operation.recoveryCreditPurchase && (
                <>
                  <dt className="font-medium">Requested credits</dt>
                  <dd>{operation.recoveryCreditPurchase.creditsGranted}</dd>
                </>
              )}
              {operation.lastErrorCode && (
                <>
                  <dt className="font-medium">Last error</dt>
                  <dd>{operation.lastErrorCode}</dd>
                </>
              )}
            </dl>
            {admin.role === "SUPER_ADMIN" &&
              canReleaseWooBillingOperation(operation, now) && (
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-[var(--brand-700)]">
                    Review release
                  </summary>
                  <form
                    action={releaseWooBillingOperation}
                    className="mt-3 space-y-3 border-t border-gray-200 pt-3 text-sm"
                  >
                    <input
                      type="hidden"
                      name="operationId"
                      value={operation.id}
                    />
                    <input
                      type="hidden"
                      name="version"
                      value={operation.updatedAt.getTime()}
                    />
                    <input type="hidden" name="store" value={store} />
                    <label className="block font-medium">
                      Verification note
                      <textarea
                        name="evidence"
                        required
                        minLength={10}
                        maxLength={1000}
                        rows={3}
                        className="mt-1 block w-full rounded-md border border-gray-300 p-2"
                      />
                    </label>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        name="verified"
                        value="yes"
                        required
                        className="mt-1"
                      />
                      I verified that WooCommerce did not apply this request and
                      that it can no longer complete.
                    </label>
                    <button
                      type="submit"
                      className="rounded-md border border-gray-300 px-4 py-2 font-medium"
                    >
                      Release operation
                    </button>
                  </form>
                </details>
              )}
          </article>
        ))}
      </div>
    </AdminShell>
  );
}
