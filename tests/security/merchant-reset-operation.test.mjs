import assert from "node:assert/strict";
import { test } from "node:test";
import { deleteMerchantWithinTransaction } from "../../scripts/merchant-reset-operation.mjs";
import { runMerchantDeletionTransaction } from "../../scripts/merchant-deletion-transaction.mjs";
import { identityKeys, scope } from "./fixtures/prelaunch-reset-scope.mjs";

const shop = {
  id: "shop-one",
  domain: "one.myshopify.com",
  platform: "SHOPIFY",
};
const flags = { checkReset: true, copyOnly: false, purge: false };

// Exercise the actual DB-only operation and all its helpers through a simulated
// transaction. Unexpected queries fail rather than silently returning success.
function fixture({
  owner = shop,
  blockers = {},
  assets = 0,
  rootReceiptCount = 1,
  remainingIdentity,
  changedProtectedRow = false,
  deleteError,
} = {}) {
  const inventory = scope(blockers);
  const calls = [];
  let shopDeleted = false;
  let protectedReads = 0;
  const client = {
    shop: {
      async findUnique(args) {
        assert.deepEqual(args.where, { id: shop.id });
        calls.push(["identity", args]);
        return shopDeleted ? null : owner;
      },
      async delete(args) {
        assert.deepEqual(args.where, { id: shop.id });
        calls.push(["delete-shop", args]);
        shopDeleted = true;
        return shop;
      },
    },
    async $queryRawUnsafe(sql, parameter) {
      if (sql.includes("AS ids,") && sql.includes("AS blockers;")) {
        assert.equal(parameter, shop.id);
        calls.push(["delivery-scope", sql, parameter]);
        return [inventory];
      }
      if (sql.includes("protected_rows")) {
        assert.equal(parameter, shop.id);
        protectedReads += 1;
        calls.push(["protected", sql, parameter]);
        return [...sql.matchAll(/SELECT '([A-Za-z]+)' AS name/g)].map(
          ([, name]) => ({
            name,
            count: 1,
            digest: (changedProtectedRow &&
            protectedReads === 2 &&
            name === "otherUsage"
              ? "b"
              : "a"
            ).repeat(32),
          }),
        );
      }
      assert.match(sql, /jsonb_array_elements_text\(\$1::jsonb->/);
      assert.deepEqual(JSON.parse(parameter), inventory.ids);
      calls.push(["verify-delivery", sql, parameter]);
      return identityKeys.map((name) => ({
        name,
        count: name === remainingIdentity ? 1 : 0,
      }));
    },
    async $executeRawUnsafe(sql, parameter) {
      assert.match(
        sql,
        /DELETE FROM whatsapp\."ConversationDeliveryStatusReceipt"/,
      );
      assert.match(sql, /"partId" IS NULL/);
      assert.deepEqual(
        JSON.parse(parameter),
        inventory.ids.rootDeliveryReceipts,
      );
      calls.push(["delete-receipts", sql, parameter]);
      return rootReceiptCount;
    },
    async $executeRaw(parts, shopId) {
      assert.match(
        parts.join("?"),
        /DELETE FROM support\."MerchantTranslationReconciliationRequest"/,
      );
      assert.equal(shopId, shop.id);
      calls.push(["delete-translation", parts.join("?"), shopId]);
      return 0;
    },
  };
  const tx = new Proxy(client, {
    get(target, name) {
      if (Object.hasOwn(target, name)) return target[name];
      assert.equal(typeof name, "string");
      assert.ok(
        !name.startsWith("$"),
        `Unexpected transaction operation: ${name}`,
      );
      return {
        async count(args) {
          calls.push(["count", name, args]);
          return name === "merchantKnowledgeUploadedAsset" && !shopDeleted
            ? assets
            : 0;
        },
        async deleteMany(args) {
          calls.push(["delete", name, args]);
          if (name === "billingPeriod" && deleteError) throw deleteError;
          return { count: 1 };
        },
      };
    },
  });
  return { tx, calls };
}

function phaseTrace(calls) {
  return calls
    .filter(([kind]) => kind !== "count" && kind !== "delete")
    .map(([kind]) => kind);
}

function assertNoWrites(calls) {
  assert.ok(
    calls.every(([kind]) =>
      ["identity", "count", "delivery-scope", "protected"].includes(kind),
    ),
  );
}

test("reset checks scoped evidence, deletes receipts and merchant, then verifies postconditions", async () => {
  const { tx, calls } = fixture();
  const result = await deleteMerchantWithinTransaction(tx, shop, {}, flags);
  assert.equal(result.shop, 1);
  assert.equal(result.rootDeliveryReceipts, 1);
  assert.deepEqual(phaseTrace(calls), [
    "identity",
    "delivery-scope",
    "protected",
    "delete-receipts",
    "delete-translation",
    "delete-shop",
    "verify-delivery",
    "identity",
    "protected",
  ]);
  const firstWrite = calls.findIndex(([kind]) => kind === "delete-receipts");
  assert.ok(calls.slice(0, firstWrite).some(([kind]) => kind === "count"));
  assert.ok(
    calls
      .slice(firstWrite + 1)
      .some(([kind, model]) => kind === "delete" && model === "billingPeriod"),
  );
});

test("changed owner or fresh unacknowledged assets fail before writes", async () => {
  for (const [input, expected] of [
    [{ owner: null }, /Merchant identity changed/],
    [
      { owner: { ...shop, domain: "different.myshopify.com" } },
      /Merchant identity changed/,
    ],
    [{ assets: 1 }, /--external-assets-handled/],
  ]) {
    const { tx, calls } = fixture(input);
    await assert.rejects(
      deleteMerchantWithinTransaction(tx, shop, {}, flags),
      expected,
    );
    assertNoWrites(calls);
  }
});

test("active marketing blocker prevents deletion unless existing explicit test purge is enabled", async () => {
  const blocked = fixture({ blockers: { unresolvedMarketingFailures: 1 } });
  await assert.rejects(
    deleteMerchantWithinTransaction(blocked.tx, shop, {}, flags),
    /unresolvedMarketingFailures/,
  );
  assertNoWrites(blocked.calls);
  const allowed = fixture({ blockers: { unresolvedMarketingFailures: 1 } });
  const result = await deleteMerchantWithinTransaction(
    allowed.tx,
    shop,
    {},
    {
      ...flags,
      purge: true,
    },
  );
  assert.equal(result.shop, 1);
  const unsafe = fixture({
    blockers: { unresolvedMarketingFailures: 1, providerOptOutFailures: 1 },
  });
  await assert.rejects(
    deleteMerchantWithinTransaction(
      unsafe.tx,
      shop,
      {},
      {
        ...flags,
        purge: true,
      },
    ),
    /providerOptOutFailures/,
  );
  assertNoWrites(unsafe.calls);
});

test("root receipt count mismatch aborts before deleting merchant rows", async () => {
  const { tx, calls } = fixture({ rootReceiptCount: 0 });
  await assert.rejects(
    deleteMerchantWithinTransaction(tx, shop, {}, flags),
    /Scoped root receipt deletion count changed/,
  );
  assert.deepEqual(phaseTrace(calls), [
    "identity",
    "delivery-scope",
    "protected",
    "delete-receipts",
  ]);
  assert.ok(calls.every(([kind]) => kind !== "delete"));
});

test("remaining delivery identity or changed protected row rejects the transaction", async () => {
  for (const [input, expected] of [
    [
      { remainingIdentity: "recipientMarketingClearances" },
      /recipientMarketingClearances/,
    ],
    [{ changedProtectedRow: true }, /Protected rows changed.*otherUsage/],
  ]) {
    const { tx, calls } = fixture(input);
    await assert.rejects(
      deleteMerchantWithinTransaction(tx, shop, {}, flags),
      expected,
    );
    assert.ok(calls.some(([kind]) => kind === "verify-delivery"));
  }
});

test("ordinary development deletion retains legacy path without reset-specific SQL", async () => {
  const { tx, calls } = fixture();
  const result = await deleteMerchantWithinTransaction(
    tx,
    shop,
    {},
    {
      ...flags,
      checkReset: false,
    },
  );
  assert.equal(result.shop, 1);
  assert.equal(Object.hasOwn(result, "rootDeliveryReceipts"), false);
  assert.deepEqual(phaseTrace(calls), [
    "identity",
    "delete-translation",
    "delete-shop",
  ]);
});

test("P2034 retry re-evaluates actual reset guards on a fresh transaction", async () => {
  const error = Object.assign(new Error("write conflict"), { code: "P2034" });
  const first = fixture({ deleteError: error });
  const second = fixture({ blockers: { unresolvedMarketingFailures: 1 } });
  const attempts = [first, second];
  const warnings = [];
  let started = 0;
  const txOptions = {
    isolationLevel: "Serializable",
    timeout: 120_000,
    maxWait: 15_000,
  };
  await assert.rejects(
    runMerchantDeletionTransaction(
      {
        $transaction(operation, options) {
          assert.equal(options, txOptions);
          return operation(attempts[started++].tx);
        },
      },
      shop,
      (tx) => deleteMerchantWithinTransaction(tx, shop, {}, flags),
      txOptions,
      {
        wait: async () => {},
        random: () => 0,
        warn: (...args) => warnings.push(args),
      },
    ),
    /unresolvedMarketingFailures/,
  );
  assert.equal(started, 2);
  assert.equal(warnings[0][2], error);
  assertNoWrites(second.calls);
});
