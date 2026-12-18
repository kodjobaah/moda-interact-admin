import assert from "node:assert/strict";
import test from "node:test";
import { loadPolicyModule } from "./helpers/commerce-model-policy-module-harness.mjs";
let authSecret = "database-test-key";
const signer = loadPolicyModule(
  "src/lib/admin/commerce-model-shop-policy-scope.ts",
  {
    "node:crypto": await import("node:crypto"),
    "@/lib/auth/environment": { isDevelopmentAuthBypass: () => false },
    "@/lib/auth/platform-auth-credentials": {
      resolveAdminAuthCredentials: async () => ({ authSecret }),
    },
  },
);
test("signed selected-tenant scope roundtrip is admin-bound and tamper resistant", async () => {
  const now = Date.now();
  const issued = await signer.issueLiveShopPolicyScope(
    "shop-1",
    "admin-1",
    now,
  );
  assert.equal(
    await signer.verifyLiveShopPolicyScope(issued, "admin-1", now),
    "shop-1",
  );
  await assert.rejects(
    () => signer.verifyLiveShopPolicyScope(issued, "admin-2", now),
    /invalid or expired/,
  );
  await assert.rejects(
    () =>
      signer.verifyLiveShopPolicyScope(
        issued,
        "admin-1",
        now + 8 * 60 * 60 * 1000,
      ),
    /invalid or expired/,
  );
  const [payload, signature] = issued.split(".");
  const forged = Buffer.from(
    JSON.stringify({
      shopId: "shop-2",
      adminId: "admin-1",
      expiresAt: now + 1000,
    }),
  ).toString("base64url");
  await assert.rejects(
    () =>
      signer.verifyLiveShopPolicyScope(
        `${forged}.${signature}`,
        "admin-1",
        now,
      ),
    /scope is invalid/,
  );
  await assert.rejects(
    () => signer.verifyLiveShopPolicyScope(`${payload}.AA`, "admin-1", now),
    /scope is invalid/,
  );
});

test("a rotation of the resolved Admin auth secret invalidates existing scopes", async (t) => {
  const issued = await signer.issueLiveShopPolicyScope("shop-1", "admin-1");
  const originalSecret = authSecret;
  t.after(() => {
    authSecret = originalSecret;
  });
  authSecret = "rotated-database-test-key";
  await assert.rejects(
    signer.verifyLiveShopPolicyScope(issued, "admin-1"),
    /scope is invalid/,
  );
  const fresh = await signer.issueLiveShopPolicyScope("shop-1", "admin-1");
  assert.equal(
    await signer.verifyLiveShopPolicyScope(fresh, "admin-1"),
    "shop-1",
  );
});
