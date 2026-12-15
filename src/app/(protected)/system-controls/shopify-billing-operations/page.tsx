import { releaseShopifyBillingHold } from "@/app/actions/shopify-billing-release";
import { AdminShell } from "@/components/admin/admin-shell";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import { shopifyBillingReleasePath } from "@/lib/admin/shopify-billing-release";

export const dynamic = "force-dynamic";

const feedback: Record<string, string> = {
  released: "The Shopify billing hold was released.",
  invalid: "Enter a verification note and submit the operation again.",
  changed:
    "The operation changed. Review the current record before submitting it again.",
  unverified:
    "Shopify’s current billing details did not establish that this hold can be released.",
  reported:
    "The usage event was already attempted or reported. Reconcile the existing event before starting a new purchase.",
};

function ReleaseForm({
  id,
  shopId,
  updatedAt,
  kind,
}: {
  id: string;
  shopId: string;
  updatedAt: Date;
  kind: "credit" | "subscription";
}) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-sm font-medium text-[var(--brand-700)]">
        Review release
      </summary>
      <form
        action={releaseShopifyBillingHold}
        className="mt-3 space-y-3 border-t border-gray-200 pt-3 text-sm"
      >
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="shopId" value={shopId} />
        <input type="hidden" name="version" value={updatedAt.getTime()} />
        <input type="hidden" name="kind" value={kind} />
        <label className="block font-medium">
          Release reason
          <textarea
            name="note"
            required
            minLength={10}
            maxLength={1000}
            rows={3}
            className="mt-1 block w-full rounded-md border border-gray-300 p-2"
          />
        </label>
        <button
          type="submit"
          className="rounded-md border border-gray-300 px-4 py-2 font-medium"
        >
          Verify with Shopify and release
        </button>
      </form>
    </details>
  );
}

export default async function ShopifyBillingOperationsPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; result?: string }>;
}) {
  const admin = await requirePlatformAdminPage();
  const params = await searchParams;
  const query =
    typeof params.shop === "string" ? params.shop.trim().slice(0, 255) : "";
  const message =
    typeof params.result === "string" && Object.hasOwn(feedback, params.result)
      ? feedback[params.result]
      : undefined;
  const shop = query
    ? await prisma.shop.findFirst({
        where: {
          platform: "SHOPIFY",
          OR: [
            { id: query },
            { domain: { equals: query, mode: "insensitive" } },
          ],
        },
        select: { id: true, domain: true },
      })
    : null;
  const [subscription, purchases] = shop
    ? await Promise.all([
        prisma.subscription.findFirst({
          where: { shopId: shop.id, pendingShopifyPlanHandle: { not: null } },
          select: {
            id: true,
            updatedAt: true,
            status: true,
            pendingShopifyPlanHandle: true,
            pendingPlanId: true,
          },
        }),
        prisma.recoveryCreditPurchase.findMany({
          where: { shopId: shop.id, provider: "SHOPIFY", status: "REQUESTED" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 50,
          select: {
            id: true,
            updatedAt: true,
            creditsGranted: true,
            usageEvent: {
              select: {
                shopifyReportState: true,
                reportAttemptCount: true,
                lastReportAttemptAt: true,
                reportedAt: true,
              },
            },
          },
        }),
      ])
    : ([null, []] as const);
  const canRelease = admin.role === "SUPER_ADMIN";

  return (
    <AdminShell active="shopify-billing-operations">
      <div className="flex-1 space-y-5 overflow-auto p-4 sm:p-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">
            Shopify Billing Operations
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-gray-600">
            Review pending plan changes and requested credit purchases. Releases
            require a fresh check of the shop’s billing records in Shopify.
          </p>
        </div>
        <form
          method="get"
          action={shopifyBillingReleasePath}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-4"
        >
          <label className="text-sm font-medium">
            Store domain or shop ID
            <input
              name="shop"
              defaultValue={query}
              required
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
        {query && !shop && (
          <p className="text-sm">No matching Shopify store found.</p>
        )}
        {shop && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold">{shop.domain}</h2>
            {subscription && (
              <article className="rounded-lg border border-gray-200 bg-white p-4">
                <h3 className="font-semibold">
                  Plan change to {subscription.pendingShopifyPlanHandle}
                </h3>
                <p className="text-sm">
                  Subscription status {subscription.status}
                </p>
                {canRelease &&
                  subscription.status === "ACTIVE" &&
                  subscription.pendingPlanId && (
                    <ReleaseForm
                      {...subscription}
                      shopId={shop.id}
                      kind="subscription"
                    />
                  )}
              </article>
            )}
            {purchases.map((purchase) => {
              const event = purchase.usageEvent;
              const unsent =
                event?.shopifyReportState === "PENDING" &&
                event.reportAttemptCount === 0 &&
                event.lastReportAttemptAt === null &&
                event.reportedAt === null;
              return (
                <article
                  key={purchase.id}
                  className="rounded-lg border border-gray-200 bg-white p-4"
                >
                  <h3 className="font-semibold">
                    Top-up of {purchase.creditsGranted} recovery credits
                  </h3>
                  <p className="break-all font-mono text-sm">{purchase.id}</p>
                  <p className="text-sm">
                    {unsent
                      ? "Waiting to send the billing event to Shopify."
                      : "The billing event needs reconciliation before the purchase can be released."}
                  </p>
                  {canRelease && unsent && (
                    <ReleaseForm {...purchase} shopId={shop.id} kind="credit" />
                  )}
                </article>
              );
            })}
            {!subscription && purchases.length === 0 && (
              <p className="text-sm">
                No pending Shopify billing operations found.
              </p>
            )}
          </section>
        )}
      </div>
    </AdminShell>
  );
}
