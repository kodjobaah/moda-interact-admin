import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import test from "node:test";
import {
  loadPolicyModule,
  createComponentHarness,
  findElement,
} from "./helpers/commerce-model-policy-module-harness.mjs";

function setup(role) {
  const h = createComponentHarness();
  const calls = [];
  const scope = loadPolicyModule(
    "src/lib/admin/commerce-model-shop-policy-scope.ts",
    {
      "node:crypto": crypto,
      "@/lib/auth/environment": { isDevelopmentAuthBypass: () => false },
      "@/lib/auth/platform-auth-credentials": {
        resolveAdminAuthCredentials: async () => ({
          authSecret: "database-test-key",
        }),
      },
    },
  );
  const pageModule = loadPolicyModule("src/app/(protected)/page.tsx", {
    "react/jsx-runtime": h.jsxRuntime,
    "@/components/admin/admin-shell": {
      AdminShell: ({ children }) => h.jsxRuntime.jsx("main", { children }),
    },
    "@/components/admin/search-input": { SearchInput: () => null },
    "@/components/admin/kpi-card": { KpiCard: () => null },
    "@/components/admin/recovery-drawer": { RecoveryDrawer: () => null },
    "@/components/admin/tenant-table": {
      TenantTable: (p) =>
        h.jsxRuntime.jsx("section", { ...p, "data-testid": "table" }),
    },
    "@/lib/auth/platform-admin": {
      requirePlatformAdminPage: async () => ({ id: "admin", role }),
    },
    "@/lib/admin/data": {
      getTenantDirectory: async () => ({
        kpis: {
          activeTenants: 1,
          activeRecoveries: 0,
          pendingRecoveries: 0,
          recoveredCheckouts: 0,
          recoveryConversations: 0,
          recoveryMessages: 0,
        },
        tenants: { items: [] },
      }),
      getTenantDetail: async (id) => ({ id }),
    },
    "@/lib/admin/billing": {},
    "@/lib/admin/recovery-delivery-reader": {
      readAdminRecoveryDelivery: async () => {
        throw new Error("Unexpected recovery delivery read");
      },
    },
    "@/lib/admin/human-messaging": {
      getHumanMessagingDashboard: async () => {
        throw new Error("Unexpected human messaging read");
      },
    },
    "@/lib/admin/commerce-model-policy-fields": {
      canEditLiveCommerceBudget: (role) => role === "SUPER_ADMIN",
    },
    "@/lib/admin/commerce-model-shop-policy-scope": scope,
    "@/lib/admin/commerce-model-shop-policy": {
      getLiveShopPolicyDashboard: async (id, page) => {
        calls.push([id, page]);
        return { policy: { shopId: id }, history: [], hasMore: false };
      },
    },
    "@/i18n": { adminI18n: { t: (key) => key, formatNumber: String } },
    "@/lib/admin/query": {
      cleanSearch: (v) => v ?? "",
      firstParam: (v) => v,
      paramsToRecord: (v) => v,
      positiveInt: (v) => Math.max(1, Number(v) || 1),
      withParamUpdates: () => "/",
    },
  });
  return {
    calls,
    scope,
    async render() {
      const result = await pageModule.default({
        searchParams: Promise.resolve({
          tenant: "shop-1",
          tab: "commerce",
          commerceShopHistoryPage: "2",
        }),
      });
      return findElement(
        h.render(() => result, {}),
        (n) => n.props["data-testid"] === "table",
      );
    },
  };
}
for (const role of ["ADMIN", "SUPPORT"]) {
  test(`${role} can open Tenant Directory without a privileged LIVE policy read`, async () => {
    const f = setup(role),
      table = await f.render();
    assert.equal(table.props.tab, "admin");
    assert.deepEqual(f.calls, []);
  });
}
test("SUPER_ADMIN CommerceAgent tab requests selected Shop LIVE dashboard only", async () => {
  const f = setup("SUPER_ADMIN"),
    table = await f.render();
  assert.equal(table.props.tab, "commerce");
  assert.deepEqual(f.calls, [["shop-1", 1]]);
});

test("page signs the selected Tenant and current Admin with the resolved Admin credentials", async () => {
  const f = setup("SUPER_ADMIN"),
    table = await f.render();
  assert.equal(
    await f.scope.verifyLiveShopPolicyScope(
      table.props.shopPolicyScope,
      "admin",
    ),
    "shop-1",
  );
});
