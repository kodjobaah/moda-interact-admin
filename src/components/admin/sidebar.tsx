import Image from "next/image";
import Link from "next/link";
import { Icon } from "./icons";
import { LogoutForm } from "./logout-form";
import { adminI18n, adminRoleLabel } from "@/i18n";

export function Sidebar({
  active,
  administratorRole,
  grafanaHref,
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
  administratorRole: string;
  grafanaHref: string;
}) {
  const base =
    "flex items-center gap-3 rounded-lg px-3 py-2.5 font-medium transition-colors";
  const selected =
    "border border-[var(--brand-200)] bg-white text-[var(--brand-900)] shadow-sm";
  const idle = "text-[var(--brand-800)] hover:bg-white/60";
  const systemControlsActive =
    active === "platform-configuration" ||
    active === "platform-policy" ||
    active === "background-runtime" ||
    active === "recovery-retry-resolutions" ||
    active === "woocommerce-billing-operations" ||
    active === "shopify-billing-operations" ||
    active === "store-categories" ||
    active === "whatsapp-templates" ||
    active === "agent-instructions" ||
    active === "embeddings" ||
    active === "translations";
  const observabilityActive = active === "observability" || active === "queues";
  const commerceModelsActive =
    active === "model-availability" ||
    active === "model-catalogue" ||
    active === "openrouter-credentials";

  return (
    <aside className="hidden w-60 shrink-0 flex-col border-r border-[var(--brand-200)] bg-[var(--brand-100)] md:flex">
      <div className="flex h-20 items-center border-b border-[var(--brand-200)] px-6">
        <Image
          src="/moda-interact-logo.jpg"
          alt="Moda Interact"
          width={32}
          height={32}
          className="h-8 w-8 rounded-md object-cover shadow-sm"
          priority
        />
        <span className="ml-3 text-lg font-bold tracking-tight text-[var(--brand-900)]">
          Moda Interact
        </span>
      </div>
      <nav
        className="flex-1 space-y-2 px-3 py-6"
        aria-label={adminI18n.t("nav.administration")}
      >
        <Link
          href="/"
          className={`${base} ${active === "tenants" ? selected : idle}`}
        >
          <Icon name="users" className="h-5 w-5 text-[var(--brand-700)]" />
          {adminI18n.t("nav.tenantDirectory")}
        </Link>
        <Link
          href="/merchant-support"
          aria-current={active === "merchant-support" ? "page" : undefined}
          className={`${base} ${active === "merchant-support" ? selected : idle}`}
        >
          <Icon name="message" className="h-5 w-5 text-[var(--brand-700)]" />
          {adminI18n.t("nav.merchantMessages")}
        </Link>
        <Link
          href="/operational-incidents"
          aria-current={active === "operational-incidents" ? "page" : undefined}
          className={`${base} ${active === "operational-incidents" ? selected : idle}`}
        >
          <Icon name="box" className="h-5 w-5 text-[var(--brand-700)]" />
          Operational Incidents
        </Link>
        <Link
          href="/billing"
          aria-current={active === "billing" ? "page" : undefined}
          className={`${base} ${active === "billing" ? selected : idle}`}
        >
          <Icon name="box" className="h-5 w-5 text-[var(--brand-700)]" />
          {adminI18n.t("nav.billing")}
        </Link>
        {administratorRole === "SUPER_ADMIN" ? (
          <Link
            href="/promotions"
            aria-current={active === "promotions" ? "page" : undefined}
            className={`${base} ${active === "promotions" ? selected : idle}`}
          >
            <Icon name="box" className="h-5 w-5 text-[var(--brand-700)]" />
            Promotions
          </Link>
        ) : null}
        <div>
          <Link
            href="/commerce-models/availability"
            aria-current={commerceModelsActive ? "page" : undefined}
            className={`${base} ${commerceModelsActive ? selected : idle}`}
          >
            <Icon name="box" className="h-5 w-5 text-[var(--brand-700)]" />
            <span className="flex-1">Commerce models</span>
            <Icon name="chevron-down" className="h-4 w-4" />
          </Link>
          {commerceModelsActive ? (
            <div className="ml-8 mt-1 space-y-1 border-l border-[var(--brand-300)] pl-3">
              <Link
                href="/commerce-models/availability"
                aria-current={
                  active === "model-availability" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "model-availability" ? selected : idle}`}
              >
                Availability
              </Link>
              <Link
                href="/commerce-models/catalogue"
                aria-current={active === "model-catalogue" ? "page" : undefined}
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "model-catalogue" ? selected : idle}`}
              >
                Catalogue
              </Link>
              <Link
                href="/commerce-models/credentials"
                aria-current={
                  active === "openrouter-credentials" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "openrouter-credentials" ? selected : idle}`}
              >
                Credentials
              </Link>
            </div>
          ) : null}
        </div>
        <div>
          <Link
            href="/system-controls/platform-policy"
            aria-current={systemControlsActive ? "page" : undefined}
            className={`${base} ${systemControlsActive ? selected : idle}`}
          >
            <Icon name="shield" className="h-5 w-5 text-[var(--brand-600)]" />
            <span className="flex-1">{adminI18n.t("nav.systemControls")}</span>
            <Icon name="chevron-down" className="h-4 w-4" />
          </Link>
          {systemControlsActive ? (
            <div className="ml-8 mt-1 space-y-1 border-l border-[var(--brand-300)] pl-3">
              <Link
                href="/system-controls/platform-policy"
                aria-current={active === "platform-policy" ? "page" : undefined}
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "platform-policy" ? selected : idle}`}
              >
                {adminI18n.t("nav.platformPolicy")}
              </Link>
              <Link
                href="/system-controls/platform-configuration"
                aria-current={
                  active === "platform-configuration" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "platform-configuration" ? selected : idle}`}
              >
                Platform Configuration
              </Link>
              <Link
                href="/system-controls/background-runtime"
                aria-current={
                  active === "background-runtime" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "background-runtime" ? selected : idle}`}
              >
                {adminI18n.t("nav.backgroundRuntime")}
              </Link>
              <Link
                href="/system-controls/recovery-retry-resolutions"
                aria-current={
                  active === "recovery-retry-resolutions" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "recovery-retry-resolutions" ? selected : idle}`}
              >
                {adminI18n.t("nav.recoveryRetryResolutions")}
              </Link>
              <Link
                href="/system-controls/woocommerce-billing-operations"
                aria-current={
                  active === "woocommerce-billing-operations"
                    ? "page"
                    : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "woocommerce-billing-operations" ? selected : idle}`}
              >
                WooCommerce Billing Operations
              </Link>
              <Link
                href="/system-controls/shopify-billing-operations"
                aria-current={
                  active === "shopify-billing-operations" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "shopify-billing-operations" ? selected : idle}`}
              >
                Shopify Billing Operations
              </Link>
              <Link
                href="/system-controls/store-categories"
                aria-current={
                  active === "store-categories" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "store-categories" ? selected : idle}`}
              >
                Store Categories
              </Link>
              {administratorRole === "SUPER_ADMIN" && (
                <Link
                  href="/system-controls/whatsapp-templates"
                  aria-current={
                    active === "whatsapp-templates" ? "page" : undefined
                  }
                  className={`${base} !rounded-md px-3 py-2 text-sm ${active === "whatsapp-templates" ? selected : idle}`}
                >
                  WhatsApp Templates
                </Link>
              )}
              <Link
                href="/system-controls/agent-instructions"
                aria-current={
                  active === "agent-instructions" ? "page" : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "agent-instructions" ? selected : idle}`}
              >
                Agent Instructions
              </Link>
              <Link
                href="/system-controls/embeddings"
                aria-current={active === "embeddings" ? "page" : undefined}
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "embeddings" ? selected : idle}`}
              >
                Embeddings
              </Link>
              <Link
                href="/system-controls/translations"
                aria-current={active === "translations" ? "page" : undefined}
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "translations" ? selected : idle}`}
              >
                Translations
              </Link>
            </div>
          ) : null}
        </div>
        <div>
          <Link
            href="/observability/queues"
            aria-current={observabilityActive ? "page" : undefined}
            className={`${base} ${observabilityActive ? selected : idle}`}
          >
            <Icon name="chart" className="h-5 w-5 text-[var(--brand-600)]" />
            <span className="flex-1">{adminI18n.t("nav.observability")}</span>
            <Icon name="chevron-down" className="h-4 w-4" />
          </Link>
          {observabilityActive ? (
            <div className="ml-8 mt-1 space-y-1 border-l border-[var(--brand-300)] pl-3">
              <Link
                href="/observability/queues"
                aria-current={active === "queues" ? "page" : undefined}
                className={`${base} !rounded-md px-3 py-2 text-sm ${active === "queues" ? selected : idle}`}
              >
                {adminI18n.t("nav.platformQueues")}
              </Link>
              <a
                href={grafanaHref}
                target={grafanaHref.startsWith("http") ? "_blank" : undefined}
                rel={
                  grafanaHref.startsWith("http")
                    ? "noopener noreferrer"
                    : undefined
                }
                className={`${base} !rounded-md px-3 py-2 text-sm ${idle}`}
              >
                {adminI18n.t("nav.grafana")}
              </a>
            </div>
          ) : null}
        </div>
      </nav>
      <div className="border-t border-[var(--brand-200)] p-4">
        <div className="flex items-center gap-3 rounded-lg bg-white/60 p-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--brand-300)] text-sm font-bold text-[var(--brand-900)]">
            AD
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-[var(--brand-900)]">
              {adminI18n.t("nav.administrator")}
            </p>
            <p className="truncate text-xs text-[var(--brand-700)]">
              {adminRoleLabel(administratorRole)}
            </p>
          </div>
          <Icon
            name="shield"
            className="h-4 w-4 shrink-0 text-[var(--brand-700)]"
          />
        </div>
        <div className="mt-3">
          <LogoutForm />
        </div>
      </div>
    </aside>
  );
}
