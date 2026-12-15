import type { ReactNode } from "react";
import { getPlatformAdminPrincipal } from "@/lib/auth/platform-admin";
import { getGrafanaNavigation } from "@/lib/observability/grafana";
import { getPlatformGrafanaNavigation } from "@/lib/observability/platform-grafana-navigation";
import { Sidebar } from "./sidebar";

export async function AdminShell({
  active,
  header,
  children,
}: {
  active:
    | "tenants"
    | "observability"
    | "queues"
    | "operational-incidents"
    | "merchant-support"
    | "billing"
    | "promotions"
    | "platform-configuration"
    | "platform-policy"
    | "background-runtime"
    | "recovery-retry-resolutions"
    | "woocommerce-billing-operations"
    | "shopify-billing-operations"
    | "store-categories"
    | "whatsapp-templates"
    | "agent-instructions"
    | "embeddings"
    | "translations"
    | "model-availability"
    | "model-catalogue"
    | "openrouter-credentials";
  header?: ReactNode;
  children: ReactNode;
}) {
  const principal = await getPlatformAdminPrincipal();
  const grafanaNavigation =
    principal?.role === "SUPER_ADMIN"
      ? await getPlatformGrafanaNavigation()
      : getGrafanaNavigation();
  const grafanaHref = grafanaNavigation.links[0]?.href ?? "/observability";

  return (
    <div className="flex h-screen overflow-hidden bg-gray-50 text-gray-800">
      <Sidebar
        active={active}
        administratorRole={principal?.role ?? "PLATFORM_ADMIN"}
        grafanaHref={grafanaHref}
      />
      <main className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden">
        {header ? (
          <header className="z-10 flex h-16 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 sm:px-8">
            {header}
          </header>
        ) : null}
        {children}
      </main>
    </div>
  );
}
