import type { ReactNode } from "react";
import { ShopRemovalPolicyForm } from "@/components/admin/platform-configuration/shop-removal-policy-form";
import { ShopRemovalStatus } from "@/components/admin/platform-configuration/shop-removal-status";
import {
  SHOP_REMOVAL_FIELDS,
  SHOP_REMOVAL_KEY,
} from "@/lib/admin/platform-configuration/shop-removal";
import { WhatsAppSenderPool } from "@/components/admin/platform-configuration/whatsapp-sender-pool";
import { readWhatsAppSenderPool } from "@/lib/admin/platform-configuration/whatsapp-sender-pool";
import { mutateWhatsAppSenderPoolAction } from "@/app/actions/whatsapp-sender-pool";
import { tAdmin } from "@/i18n";
import { RoutingAgentEditor } from "@/components/admin/platform-configuration/routing-agent-editor";
import { PreviewStorageControls } from "@/components/admin/platform-configuration/preview-storage-controls";
import { notFound, redirect } from "next/navigation";
import { platformPolicyHref } from "@/lib/admin/platform-configuration/platform-policy-navigation";
import { AdminShell } from "@/components/admin/admin-shell";
import { ConfigurationEditor } from "@/components/admin/platform-configuration/configuration-editor";
import { ConfigurationNavigation } from "@/components/admin/platform-configuration/configuration-navigation";
import { ConfigurationHistoryPanel } from "@/components/admin/platform-configuration/configuration-history";
import {
  publicContracts,
  PLATFORM_CONFIGURATION_REGISTRY,
} from "@/lib/admin/platform-configuration/contracts";
import { secretConfigurationPageData } from "@/lib/admin/platform-configuration/secret-service";
import { SecretConfigurationEditor } from "@/components/admin/platform-configuration/secret-configuration-editor";
import {
  configurationPageData,
  shopRemovalConfigurationPageData,
} from "@/lib/admin/platform-configuration/service";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";

export const dynamic = "force-dynamic";

const WOO_BILLING_CREDENTIALS_KEY = "woocommerce.billing";
const WOO_BILLING_ENVIRONMENT_KEY = "woocommerce.billingEnvironment";

export default async function PlatformConfigurationPage({
  searchParams,
}: {
  searchParams: Promise<{
    key?: string;
    cursor?: string;
    statusCursor?: string;
  }>;
}) {
  const principal = await requirePlatformAdminPage();
  const params = await searchParams;
  if (principal.role !== "SUPER_ADMIN") {
    return (
      <AdminShell active="platform-configuration">
        <div role="alert" className="p-8">
          SUPER_ADMIN access is required.
        </div>
      </AdminShell>
    );
  }
  const contracts = publicContracts(PLATFORM_CONFIGURATION_REGISTRY, true);
  const requestedKey = params.key ?? contracts[0]?.key;
  if (!requestedKey) notFound();
  const policyHref = platformPolicyHref(requestedKey);
  if (policyHref)
    redirect(
      params.cursor
        ? `${policyHref}&cursor=${encodeURIComponent(params.cursor)}`
        : policyHref,
    );
  const isBillingEnvironmentHistory =
    requestedKey === WOO_BILLING_ENVIRONMENT_KEY;
  const key = isBillingEnvironmentHistory
    ? WOO_BILLING_CREDENTIALS_KEY
    : requestedKey;
  const navigation = [
    ...contracts.filter(
      (contract) =>
        contract.key !== WOO_BILLING_ENVIRONMENT_KEY &&
        !platformPolicyHref(contract.key),
    ),
    { key: SHOP_REMOVAL_KEY, title: tAdmin("shopRemoval.title") },
  ];
  if (key === SHOP_REMOVAL_KEY) {
    const data = await shopRemovalConfigurationPageData(
      params.cursor,
      params.statusCursor,
    );
    return (
      <ConfigurationLayout environment={data.environment}>
        <ConfigurationNavigation contracts={navigation} selectedKey={key} />
        <ShopRemovalPolicyForm
          fields={SHOP_REMOVAL_FIELDS}
          {...data.snapshot}
        />
        <ShopRemovalStatus {...data.status} />
        <ConfigurationHistoryPanel history={data.history} keyName={key} />
      </ConfigurationLayout>
    );
  }
  const selected = contracts.find((contract) => contract.key === key);
  if (!selected) notFound();
  const isSecret = selected.kind === "secret";
  const billingEnvironmentContract =
    key === WOO_BILLING_CREDENTIALS_KEY
      ? contracts.find(
          (contract) => contract.key === WOO_BILLING_ENVIRONMENT_KEY,
        )
      : undefined;
  const [data, billingEnvironment] = await Promise.all([
    isSecret
      ? secretConfigurationPageData(
          key,
          isBillingEnvironmentHistory ? undefined : params.cursor,
        )
      : configurationPageData(key, params.cursor),
    billingEnvironmentContract
      ? configurationPageData(
          billingEnvironmentContract.key,
          isBillingEnvironmentHistory ? params.cursor : undefined,
        )
      : null,
  ]);
  let senderPool = null;
  let senderPoolUnavailable = false;
  if (key === "messaging.sender") {
    try {
      senderPool = await readWhatsAppSenderPool();
    } catch {
      senderPoolUnavailable = true;
    }
  }
  return (
    <ConfigurationLayout environment={data.environment}>
      <ConfigurationNavigation contracts={navigation} selectedKey={key} />
      {isSecret ? (
        <SecretConfigurationEditor
          key={`${key}:${"status" in data ? data.status.version : 0}`}
          contract={selected}
          status={
            "status" in data
              ? data.status
              : {
                  key,
                  version: 0,
                  configured: false,
                  updatedAt: null,
                  updatedBy: null,
                }
          }
        />
      ) : "snapshot" in data && key === "recovery.routingAgent" ? (
        <RoutingAgentEditor
          key={`${key}:${data.snapshot.version}`}
          snapshot={data.snapshot}
          routingPrompts={data.routingPrompts}
          routingModels={data.routingModels}
        />
      ) : "snapshot" in data ? (
        <ConfigurationEditor
          key={`${key}:${data.snapshot.version}`}
          contract={selected}
          snapshot={data.snapshot}
        />
      ) : null}
      {billingEnvironmentContract && billingEnvironment && (
        <ConfigurationEditor
          key={`${billingEnvironmentContract.key}:${billingEnvironment.snapshot.version}`}
          contract={billingEnvironmentContract}
          snapshot={billingEnvironment.snapshot}
        />
      )}
      {senderPool && (
        <WhatsAppSenderPool
          providerAccountId={senderPool.providerAccountId}
          rows={senderPool.rows}
          mutateAction={mutateWhatsAppSenderPoolAction}
        />
      )}
      {senderPoolUnavailable && (
        <p role="alert">{tAdmin("senderPool.error.DB_UNAVAILABLE")}</p>
      )}
      {key === "commerce.previewStorage" && (
        <PreviewStorageControls environment={data.environment} />
      )}
      <ConfigurationHistoryPanel
        history={data.history}
        keyName={key}
        secret={isSecret}
        title={billingEnvironment ? "Billing credentials history" : undefined}
      />
      {billingEnvironment && (
        <ConfigurationHistoryPanel
          history={billingEnvironment.history}
          keyName={WOO_BILLING_ENVIRONMENT_KEY}
          title="Billing environment history"
        />
      )}
    </ConfigurationLayout>
  );
}

function ConfigurationLayout({
  environment,
  children,
}: {
  environment: string;
  children: ReactNode;
}) {
  return (
    <AdminShell active="platform-configuration">
      <div className="flex-1 overflow-auto p-4 sm:p-8">
        <div className="mx-auto max-w-5xl space-y-6">
          <header>
            <h1 className="text-2xl font-bold text-[var(--brand-900)]">
              Platform Configuration
            </h1>
            <p className="mt-2 text-sm text-gray-600">
              Validated, revision-controlled platform policies. Deployment:{" "}
              <strong>{environment}</strong>. Only this deployment can be
              edited.
            </p>
          </header>
          {children}
        </div>
      </div>
    </AdminShell>
  );
}
