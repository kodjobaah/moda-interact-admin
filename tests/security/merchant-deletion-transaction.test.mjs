import assert from "node:assert/strict";
import { test } from "node:test";
import { runMerchantDeletionTransaction } from "../../scripts/merchant-deletion-transaction.mjs";
import { validateDeletionInventory } from "../../scripts/merchant-data-deletion-core.mjs";

const shop = { id: "shop-fixture", domain: "fixture.myshopify.com" };
const transactionOptions = {
  maxWait: 15_000,
  timeout: 120_000,
  isolationLevel: "Serializable",
};
const conflict = (message = "write conflict") =>
  Object.assign(new Error(message), {
    code: "P2034",
    meta: { modelName: "BillingPeriod" },
  });

function diagnostics(random = () => 0) {
  const waits = [];
  const warnings = [];
  return {
    waits,
    warnings,
    options: {
      wait: async (ms) => waits.push(ms),
      random,
      warn: (...args) => warnings.push(args),
    },
  };
}

test("statement and commit conflicts replay the entire callback in fresh transactions", async () => {
  const firstError = conflict("BillingPeriod statement conflict");
  const commitError = conflict("serialization failure at commit");
  const d = diagnostics();
  const original = ["usage", "billing", "shop"];
  let committed = [...original];
  const starts = [];
  const operations = [];
  let active = false;
  const prisma = {
    async $transaction(operation, options) {
      assert.equal(options, transactionOptions);
      assert.equal(active, false);
      active = true;
      const tx = { attempt: starts.length + 1, rows: [...committed] };
      starts.push(tx);
      try {
        const result = await operation(tx);
        if (tx.attempt === 2) throw commitError;
        committed = tx.rows;
        return result;
      } finally {
        active = false;
      }
    },
  };
  const result = await runMerchantDeletionTransaction(
    prisma,
    shop,
    async (tx) => {
      assert.deepEqual(tx.rows, original);
      operations.push([tx.attempt, "identity-and-safety"]);
      tx.rows.shift();
      operations.push([tx.attempt, "delete-usage"]);
      if (tx.attempt === 1) throw firstError;
      tx.rows.shift();
      tx.rows.shift();
      operations.push([tx.attempt, "delete-billing-and-shop"]);
      operations.push([tx.attempt, "verify-postconditions"]);
      return { attempt: tx.attempt, deleted: 3 };
    },
    transactionOptions,
    {
      ...d.options,
      wait: async (ms) => {
        assert.equal(active, false);
        assert.deepEqual(committed, original);
        d.waits.push(ms);
      },
    },
  );
  assert.deepEqual(result, { attempt: 3, deleted: 3 });
  assert.deepEqual(committed, []);
  assert.equal(new Set(starts).size, 3);
  assert.deepEqual(d.waits, [500, 1000]);
  assert.deepEqual(operations, [
    [1, "identity-and-safety"],
    [1, "delete-usage"],
    [2, "identity-and-safety"],
    [2, "delete-usage"],
    [2, "delete-billing-and-shop"],
    [2, "verify-postconditions"],
    [3, "identity-and-safety"],
    [3, "delete-usage"],
    [3, "delete-billing-and-shop"],
    [3, "verify-postconditions"],
  ]);
  assert.equal(d.warnings[0][2], firstError);
  assert.equal(d.warnings[1][2], commitError);
  assert.equal(d.warnings[0][1].modelName, "BillingPeriod");
  assert.equal(d.warnings[0][1].shopId, shop.id);
});

test("persistent P2034 stops after five attempts and preserves the last original error", async () => {
  const d = diagnostics(() => 0.5);
  const errors = Array.from({ length: 5 }, (_, i) => conflict(`conflict ${i}`));
  let attempts = 0;
  await assert.rejects(
    runMerchantDeletionTransaction(
      {
        async $transaction() {
          throw errors[attempts++];
        },
      },
      shop,
      () => assert.fail("transaction never started"),
      transactionOptions,
      d.options,
    ),
    (error) => error === errors[4],
  );
  assert.equal(attempts, 5);
  assert.deepEqual(d.waits, [625, 1250, 2500, 5000]);
  assert.equal(d.warnings.length, 5);
  assert.equal(d.warnings[4][2], errors[4]);
  assert.match(d.warnings[4][0], /exhausted/);
});

test("non-conflict errors fail immediately without retrying", async () => {
  for (const error of [
    new Error("Merchant identity changed"),
    new Error("Protected rows changed"),
    Object.assign(new Error("foreign key restriction"), { code: "P2003" }),
    Object.assign(new Error("transaction expired"), { code: "P2028" }),
    Object.assign(new Error("connection lost"), { code: "P1017" }),
  ]) {
    const d = diagnostics();
    let attempts = 0;
    await assert.rejects(
      runMerchantDeletionTransaction(
        {
          async $transaction(operation) {
            attempts += 1;
            return operation({});
          },
        },
        shop,
        () => {
          throw error;
        },
        transactionOptions,
        d.options,
      ),
      (actual) => actual === error,
    );
    assert.equal(attempts, 1);
    assert.deepEqual(d.waits, []);
    assert.deepEqual(d.warnings, []);
  }
});

test("fresh inventory must not bypass acknowledgements after a conflict", async () => {
  const d = diagnostics();
  let attempts = 0;
  const prisma = {
    async $transaction(operation) {
      attempts += 1;
      return operation({
        inventory: { merchantKnowledgeUploadedAssets: attempts - 1 },
      });
    },
  };
  await assert.rejects(
    runMerchantDeletionTransaction(
      prisma,
      shop,
      async (tx) => {
        validateDeletionInventory({}, tx.inventory);
        if (attempts === 1) throw conflict();
        assert.fail("new assets require acknowledgement");
      },
      transactionOptions,
      d.options,
    ),
    /--external-assets-handled/,
  );
  assert.equal(attempts, 2);
  assert.deepEqual(d.waits, [500]);
});

test("uncontended success uses one transaction and emits no retry diagnostics", async () => {
  const d = diagnostics();
  const result = { shop: 1 };
  let attempts = 0;
  assert.equal(
    await runMerchantDeletionTransaction(
      {
        async $transaction(operation) {
          attempts += 1;
          return operation({});
        },
      },
      shop,
      () => result,
      transactionOptions,
      d.options,
    ),
    result,
  );
  assert.equal(attempts, 1);
  assert.deepEqual(d.waits, []);
  assert.deepEqual(d.warnings, []);
});
