import { httpsUrl, integer, withEnvironmentReference } from "./contract-fields";
import type { ConfigurationContract } from "./contract-types";

export const WOOCOMMERCE_POLICY_CONTRACTS: readonly ConfigurationContract[] = [
  {
    key: "woo.couponSync",
    title: "WooCommerce coupon sync",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Background coupon polling and dispatch policy. Worker concurrency changes require worker recreation/restart.",
    canReset: true,
    fields: [
      integer("dispatchBatchSize", "Dispatch batch size", 1, 500),
      integer("refreshIntervalMinutes", "Refresh interval", 1, 1440, "minutes"),
      integer(
        "dispatchCooldownMinutes",
        "Dispatch cooldown",
        1,
        120,
        "minutes",
      ),
      integer(
        "unavailableRecheckMinutes",
        "Unavailable recheck",
        1,
        1440,
        "minutes",
      ),
      integer("staleScanMinutes", "Stale scan", 1, 120, "minutes"),
      integer("maxPages", "Maximum pages", 1, 200),
      integer("requestTimeoutMs", "Request timeout", 1000, 30000, "ms"),
      integer(
        "maxResponseBytes",
        "Response size limit",
        16384,
        4194304,
        "bytes",
      ),
      integer(
        "maxScanDurationMs",
        "Maximum scan duration",
        30000,
        600000,
        "ms",
      ),
      withEnvironmentReference(
        integer("workerConcurrency", "Worker concurrency", 1, 32),
        "WOO_COUPON_SYNC_WORKER_CONCURRENCY",
      ),
    ],
    defaults: {
      dispatchBatchSize: 500,
      refreshIntervalMinutes: 30,
      dispatchCooldownMinutes: 5,
      unavailableRecheckMinutes: 30,
      staleScanMinutes: 15,
      maxPages: 50,
      requestTimeoutMs: 8000,
      maxResponseBytes: 1048576,
      maxScanDurationMs: 120000,
      workerConcurrency: 4,
    },
  },
  {
    key: "woocommerce.billingProvider",
    title: "WooCommerce billing provider",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Choose the provider for new WooCommerce billing. Save the Stripe billing credentials before selecting Stripe. Existing paid subscriptions keep using their own provider.",
    canReset: true,
    defaultsOnRead: true,
    fields: [
      {
        name: "provider",
        label: "Billing provider",
        description: "Choose WooCommerce Marketplace billing or Stripe.",
        kind: "enum",
        options: ["woocommerce", "stripe"],
      },
    ],
    defaults: { provider: "woocommerce" },
  },
  {
    key: "woocommerce.recoveryUrlPolicy",
    title: "WooCommerce recovery URL policy",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Control which WooCommerce storefront hostnames can start checkout recovery on this deployment.",
    canReset: true,
    defaultsOnRead: true,
    defaults: {
      enabled: false,
      blockedHostSuffixes: "trycloudflare.com, ngrok-free.app, ngrok-free.dev",
      allowedHosts: "",
    },
    fields: [
      {
        name: "enabled",
        kind: "boolean",
        label: "Enable the recovery URL policy",
        description:
          "Apply the hostname rules when the API admits a checkout for recovery.",
      },
      {
        name: "blockedHostSuffixes",
        kind: "string",
        label: "Blocked hostname suffixes",
        description:
          "Enter comma-separated DNS names, such as trycloudflare.com.",
        optional: true,
        maxLength: 4096,
      },
      {
        name: "allowedHosts",
        kind: "string",
        label: "Exact hostname exceptions",
        description:
          "Enter comma-separated storefront hostnames that may use recovery.",
        optional: true,
        maxLength: 4096,
      },
    ],
    validate(input) {
      const fields = ["enabled", "blockedHostSuffixes", "allowedHosts"];
      const values = input as Record<string, unknown>;
      const fieldErrors: Record<string, string> = {};
      for (const name of Object.keys(values)) {
        if (!fields.includes(name)) fieldErrors[name] = "Unrecognised field.";
      }
      if (typeof values.enabled !== "boolean")
        fieldErrors.enabled = "Choose true or false.";
      const lists: Record<string, string> = {};
      for (const name of ["blockedHostSuffixes", "allowedHosts"]) {
        const value = values[name] ?? "";
        if (typeof value !== "string" || value.length > 4096) {
          fieldErrors[name] = "Enter up to 4,096 characters.";
          continue;
        }
        const trimmed = value.trim();
        if (
          trimmed &&
          trimmed.split(",").some((entry) => {
            const host = entry.trim().toLowerCase();
            return (
              host.length > 253 ||
              !host.includes(".") ||
              !host
                .split(".")
                .every((label) =>
                  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label),
                )
            );
          })
        ) {
          fieldErrors[name] = "Enter comma-separated DNS hostnames.";
          continue;
        }
        lists[name] = trimmed;
      }
      return Object.keys(fieldErrors).length
        ? {
            ok: false,
            fieldErrors,
            message: "Correct the highlighted fields.",
          }
        : { ok: true, values: { enabled: values.enabled, ...lists } };
    },
  },
  {
    key: "woocommerce.billingEnvironment",
    title: "WooCommerce billing environment",
    kind: "policy",
    requiredRole: "SUPER_ADMIN",
    description:
      "Select the WooCommerce billing environment for all WooCommerce stores on this deployment. Until you save a selection, the API uses WOO_BILLING_ENVIRONMENT from Render.",
    canReset: false,
    refine: ({ environment, sandboxBaseUrl }) => {
      if (typeof sandboxBaseUrl !== "string") return null;
      if (environment !== "sandbox") {
        return "Clear the sandbox endpoint before selecting production.";
      }
      const { pathname } = new URL(sandboxBaseUrl);
      return /^\/wp-json\/wccom\/billing\/1\.0\/?$/.test(pathname)
        ? null
        : "The sandbox endpoint must use the /wp-json/wccom/billing/1.0/ path.";
    },
    fields: [
      {
        name: "environment",
        label: "Billing environment",
        description:
          "Choose sandbox for testing or production for live billing.",
        kind: "enum",
        options: ["sandbox", "production"],
      },
      {
        ...httpsUrl(
          "sandboxBaseUrl",
          "Sandbox billing API endpoint",
          "Optional HTTPS base URL for sandbox billing. Leave blank to use the WooCommerce sandbox. Billing requests and webhook verification use the credentials saved above.",
        ),
        optional: true,
      },
    ],
  },
];
