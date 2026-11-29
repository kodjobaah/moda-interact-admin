import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  readResetDeliveryScope,
  publicResetInventory,
  assertResetSafety,
  assertResetDeliveryGone,
  deleteScopedRootDeliveryReceipts,
} from "../../scripts/prelaunch-reset-delivery-scope.mjs";
import {
  assertIsolatedRehearsal,
  verifyRehearsalManifest,
  writeRehearsalManifest,
  snapshotProtectedResetRows,
  assertProtectedResetRows,
  assertLegacyInventoryGone,
} from "../../scripts/prelaunch-reset-verification.mjs";

const identityKeys = [
  "customers",
  "checkoutRecoveries",
  "conversations",
  "usageReservations",
  "usageEvents",
  "customerPhones",
  "conversationMessages",
  "recoveryOutreachAttempts",
  "recoveryOutreachRetryIntents",
  "retryRepairResolutions",
  "retryAutomaticRepairEvidence",
  "conversationAllowanceBlocks",
  "deferredFundingReservations",
  "deferredFundingReplacements",
  "recipientMarketingClearances",
  "conversationDeliveryParts",
  "linkedDeliveryReceipts",
  "rootDeliveryReceipts",
  "recipientReachability",
  "recoverySenderRoutes",
  "recoverySenderAssignments",
];
const blockerKeys = [
  "unresolvedMarketingFailures",
  "providerOptOutFailures",
  "retainedNoContactPhones",
  "activeRecipientSuppressions",
  "unresolvedProviderDispatches",
  "unresolvedPartDispatches",
  "crossMerchantRepairEvidence",
  "crossMerchantReferences",
];
function scope(overrides = {}) {
  return {
    ids: Object.fromEntries(
      identityKeys.map((key) => [key, [`fixture-${key}`]]),
    ),
    blockers: {
      ...Object.fromEntries(blockerKeys.map((key) => [key, 0])),
      ...overrides,
    },
  };
}

test("delivery inventory binds merchant ID, reports only counts, includes every new audit model", async () => {
  const fixture = scope({ unresolvedMarketingFailures: 1 });
  const result = await readResetDeliveryScope(
    {
      $queryRawUnsafe: async (sql, id) => {
        assert.equal(id, "shop-one");
        assert.ok(!sql.includes(id));
        assert.match(sql, /"RecoveryOutreachRetryIntent"/);
        assert.match(sql, /"DeferredRecoveryFundingReplacement"/);
        assert.match(sql, /"RecoveryRecipientMarketingClearance"/);
        assert.match(sql, /"marketingDeferredAt" IS NOT NULL/);
        assert.match(sql, /"providerFailureCode"='131049'/);
        assert.match(sql, /NOT EXISTS \(SELECT 1 FROM clearances/);
        return [fixture];
      },
    },
    "shop-one",
  );
  const inventory = publicResetInventory(result);
  for (const key of identityKeys) assert.equal(inventory[key], 1);
  assert.equal(inventory.rootDeliveryReceipts, 1);
  assert.equal(inventory.unresolvedMarketingFailures, 1);
  assert.doesNotMatch(JSON.stringify(inventory), /fixture-/);
});

test("missing or malformed scope evidence fails closed", async () => {
  for (const invalid of [
    [],
    [scope(), scope()],
    [{ ...scope(), ids: { ...scope().ids, rootDeliveryReceipts: -1 } }],
    [{ ...scope(), blockers: {} }],
    [{ ...scope(), ids: {} }],
  ]) {
    await assert.rejects(
      readResetDeliveryScope(
        { $queryRawUnsafe: async () => invalid },
        "shop-one",
      ),
      /Invalid/,
    );
  }
});

test("all recipient and unresolved delivery blockers prevent live deletion", () => {
  assert.doesNotThrow(() => assertResetSafety(scope()));
  for (const key of blockerKeys) {
    assert.throws(
      () => assertResetSafety(scope({ [key]: 1 })),
      new RegExp(key),
    );
  }
});

test("copy-only rehearsal can test cascades but never ignores cross-merchant ownership", () => {
  assert.doesNotThrow(() =>
    assertResetSafety(
      scope({ unresolvedMarketingFailures: 3, retainedNoContactPhones: 1 }),
      true,
    ),
  );
  assert.throws(
    () => assertResetSafety(scope({ crossMerchantReferences: 1 }), true),
    /crossMerchantReferences/,
  );
  assert.throws(
    () => assertResetSafety(scope({ crossMerchantRepairEvidence: 1 }), true),
    /crossMerchantRepairEvidence/,
  );
});

test("exact historical IDs are checked after cascade, not just joins through deleted parents", async () => {
  const fixture = scope();
  const clean = identityKeys.map((name) => ({ name, count: 0 }));
  const db = {
    $queryRawUnsafe: async (sql, ids) => {
      assert.deepEqual(JSON.parse(ids), fixture.ids);
      assert.ok(!sql.includes("fixture-"));
      assert.match(
        sql,
        /"failedMessageId" IN \(SELECT jsonb_array_elements_text/,
      );
      return clean;
    },
  };
  await assertResetDeliveryGone(db, fixture);
  clean.find((row) => row.name === "deferredFundingReplacements").count = 1;
  await assert.rejects(
    assertResetDeliveryGone(db, fixture),
    /deferredFundingReplacements/,
  );
  clean.pop();
  await assert.rejects(
    assertResetDeliveryGone(db, fixture),
    /verification failed/,
  );
});

test("protected-row comparison rolls back a change to Woo or shared platform state", async () => {
  const db = {
    $queryRawUnsafe: async (sql, shopId) => {
      assert.equal(shopId, "shop-one");
      assert.match(sql, /WHERE id<>\$1/);
      assert.match(sql, /"WhatsAppPoolSender"/);
      assert.match(sql, /"PlatformConfiguration"/);
      return [...sql.matchAll(/SELECT '([A-Za-z]+)' AS name/g)].map(
        (match) => ({ name: match[1], count: 1, digest: "a".repeat(32) }),
      );
    },
  };
  const before = await snapshotProtectedResetRows(db, "shop-one");
  assert.doesNotThrow(() => assertProtectedResetRows(before, { ...before }));
  assert.throws(
    () =>
      assertProtectedResetRows(before, {
        ...before,
        otherReservations: "0:" + "b".repeat(32),
      }),
    /otherReservations/,
  );
  assert.throws(
    () => assertProtectedResetRows(before, { ...before, runtime: undefined }),
    /runtime/,
  );
  assert.throws(
    () => assertLegacyInventoryGone({ sessions: 0, usageReservations: 1 }),
    /usageReservations/,
  );
});

test("copy-only CLI requires the dedicated actual loopback test database, not a production alias", async () => {
  const db = { $queryRaw: async () => [{ name: "moda_reset_rehearsal_test" }] };
  const good = {
    DATABASE_URL:
      "postgresql://postgres:fixture@127.0.0.1:32123/moda_reset_rehearsal_test",
  };
  await assertIsolatedRehearsal(db, {}, good);
  for (const url of [
    good.DATABASE_URL.replace("127.0.0.1", "production.example.invalid"),
    good.DATABASE_URL.replace(
      "moda_reset_rehearsal_test",
      "moda_interact_postgres_production",
    ),
    good.DATABASE_URL + "?host=another.example.invalid",
    good.DATABASE_URL.replace(":32123", ""),
  ]) {
    await assert.rejects(
      assertIsolatedRehearsal(db, {}, { DATABASE_URL: url }),
      /dedicated loopback/,
    );
  }
  await assert.rejects(
    assertIsolatedRehearsal(db, { prelaunchProductionReset: true }, good),
    /dedicated loopback/,
  );
  await assert.rejects(
    assertIsolatedRehearsal(
      { $queryRaw: async () => [{ name: "wrong" }] },
      {},
      good,
    ),
    /identity mismatch/,
  );
});

test("live CLI requires private rehearsal manifest matching the exact backup bytes and merchant", async () => {
  const dir = mkdtempSync(join(tmpdir(), "moda-reset-manifest-"));
  const backup = join(dir, "backup.dump");
  const shop = { id: "shop-one", domain: "one.myshopify.com" };
  try {
    writeFileSync(backup, "test backup");
    await assert.rejects(
      verifyRehearsalManifest(backup, shop),
      /successful deletion rehearsal/,
    );
    await writeRehearsalManifest(backup, [shop]);
    await verifyRehearsalManifest(backup, shop);
    await assert.rejects(
      verifyRehearsalManifest(backup, shop, true),
      /does not match/,
    );
    await assert.rejects(
      verifyRehearsalManifest(backup, { ...shop, id: "shop-two" }),
      /does not match/,
    );
    await assert.rejects(writeRehearsalManifest(backup, [shop]), /EEXIST/);
    chmodSync(`${backup}.rehearsal.json`, 0o644);
    await assert.rejects(
      verifyRehearsalManifest(backup, shop),
      /successful deletion rehearsal/,
    );
    chmodSync(`${backup}.rehearsal.json`, 0o600);
    writeFileSync(backup, "changed backup");
    await assert.rejects(
      verifyRehearsalManifest(backup, shop),
      /does not match/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wrapper uses loopback clone for actual rehearsal and returns before live authorization in copy-only mode", () => {
  const path = new URL("../../delete_shopify_merchants.sh", import.meta.url);
  const shell = readFileSync(path, "utf8");
  execFileSync("bash", ["-n", path.pathname]);
  assert.match(shell, /--publish 127\.0\.0\.1::5432/);
  assert.doesNotMatch(shell, /POSTGRES_HOST_AUTH_METHOD=trust/);
  assert.match(shell, /DATABASE_URL="\$restore_url" NODE_ENV=development/);
  assert.ok(
    shell.indexOf("Rehearsing exact merchant deletion") <
      shell.indexOf("await writeRehearsalManifest"),
  );
  assert.ok(
    shell.indexOf("Rehearsal only: production database unchanged") <
      shell.indexOf("await writeRehearsalManifest"),
  );
  assert.ok(
    shell.indexOf("await writeRehearsalManifest") <
      shell.indexOf("export MODA_PRELAUNCH_RESET_AUTHORIZATION="),
  );
  assert.doesNotMatch(shell, /FLUSHALL|FLUSHDB/i);
});

test("CLI rechecks safety inside the deletion transaction and verifies before returning", () => {
  const cli = readFileSync(
    new URL("../../scripts/delete-merchant-data.mjs", import.meta.url),
    "utf8",
  );
  assert.ok(
    cli.indexOf("await verifyRehearsalManifest") <
      cli.indexOf("prisma.$transaction"),
  );
  const check = cli.indexOf("assertResetSafety(currentScope, copyOnly, purge)");
  const receiptDelete = cli.indexOf(
    "await deleteScopedRootDeliveryReceipts(tx, currentScope)",
  );
  assert.ok(
    check >= 0 &&
      receiptDelete > check &&
      receiptDelete <
        cli.indexOf("const removed = await deleteMerchantDatabaseRows"),
  );
  assert.ok(
    cli.indexOf("await assertResetDeliveryGone(tx, currentScope)") <
      cli.indexOf("return removed;"),
  );
  assert.ok(
    cli.indexOf("assertProtectedResetRows(protectedBefore") <
      cli.indexOf("return removed;"),
  );
});

test("explicit test history purge waives only local marketing failures, including in copy-only mode", () => {
  assert.doesNotThrow(() =>
    assertResetSafety(scope({ unresolvedMarketingFailures: 5 }), false, true),
  );
  assert.doesNotThrow(() =>
    assertResetSafety(scope({ unresolvedMarketingFailures: 5 }), true, true),
  );
  for (const key of blockerKeys.filter(
    (k) => k !== "unresolvedMarketingFailures",
  )) {
    const blocked = scope({ unresolvedMarketingFailures: 5, [key]: 1 });
    for (const copyOnly of [false, true])
      assert.throws(
        () => assertResetSafety(blocked, copyOnly, true),
        new RegExp(key),
      );
  }
});

test("root receipt purge binds exact captured IDs, skips empty scope, and fails on count change", async () => {
  const fixture = scope();
  let calls = 0;
  const tx = {
    $executeRawUnsafe: async (sql, ids) => {
      calls++;
      assert.match(
        sql,
        /DELETE FROM whatsapp\."ConversationDeliveryStatusReceipt"/,
      );
      assert.match(sql, /"partId" IS NULL/);
      assert.deepEqual(JSON.parse(ids), fixture.ids.rootDeliveryReceipts);
      assert.doesNotMatch(sql, /fixture-/);
      return 1;
    },
  };
  assert.equal(await deleteScopedRootDeliveryReceipts(tx, fixture), 1);
  assert.equal(
    await deleteScopedRootDeliveryReceipts(tx, {
      ...fixture,
      ids: { ...fixture.ids, rootDeliveryReceipts: [] },
    }),
    0,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    deleteScopedRootDeliveryReceipts(
      { $executeRawUnsafe: async () => 0 },
      fixture,
    ),
    /count changed/,
  );
});

test("selected marketing purge manifest cannot authorise different mode or multiple merchants", async () => {
  const dir = mkdtempSync(join(tmpdir(), "moda-reset-selected-manifest-"));
  const backup = join(dir, "backup.dump");
  const shop = { id: "shop-one", domain: "one.myshopify.com" };
  try {
    writeFileSync(backup, "test backup");
    await assert.rejects(
      writeRehearsalManifest(
        backup,
        [shop, { id: "shop-two", domain: "two.myshopify.com" }],
        true,
      ),
      /Invalid/,
    );
    await writeRehearsalManifest(backup, [shop], true);
    await verifyRehearsalManifest(backup, shop, true);
    await assert.rejects(
      verifyRehearsalManifest(backup, shop, false),
      /does not match/,
    );
    await assert.rejects(
      verifyRehearsalManifest(backup, { ...shop, id: "shop-two" }, true),
      /does not match/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wrapper rejects unscoped or non-prelaunch purge before connecting to any database", () => {
  const shell = new URL("../../delete_shopify_merchants.sh", import.meta.url)
    .pathname;
  for (const args of [
    ["--prelaunch-execute", "--purge-test-marketing-history"],
    [
      "--execute",
      "--shop",
      "one.myshopify.com",
      "--purge-test-marketing-history",
    ],
    [
      "--prelaunch-preview",
      "--shop",
      "*.myshopify.com",
      "--purge-test-marketing-history",
    ],
    ["--prelaunch-preview", "--shop"],
  ]) {
    const result = spawnSync("bash", [shell, ...args], {
      encoding: "utf8",
      env: { ...process.env, DATABASE_URL: "" },
    });
    assert.equal(result.status, 2, result.stderr);
    assert.doesNotMatch(result.stderr, /DATABASE_URL must point/);
  }
});

test("selected preview invokes the merchant reader for one exact Shopify domain only", () => {
  const dir = mkdtempSync(join(tmpdir(), "moda-reset-selected-preview-"));
  const script = join(dir, "delete_shopify_merchants.sh");
  const bin = join(dir, "bin");
  const log = join(dir, "calls.log");
  try {
    execFileSync("mkdir", [bin]);
    writeFileSync(
      script,
      readFileSync(
        new URL("../../delete_shopify_merchants.sh", import.meta.url),
      ),
    );
    writeFileSync(
      join(dir, "package.json"),
      '{"scripts":{"admin:delete-merchant-data":"fixture"}}',
    );
    writeFileSync(
      join(bin, "psql"),
      `#!/bin/sh
case "$*" in
  *current_database*) printf 'moda_interact_postgres_production\\tlocal socket\\n' ;;
  *WOOCOMMERCE*) printf 'woo-id|woo.example.invalid\\n' ;;
  *SHOPIFY*) printf 'one.myshopify.com|shop-one\\ntwo.myshopify.com|shop-two\\n' ;;
  *) exit 42 ;;
esac
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "npm"),
      `#!/bin/sh
printf '%s\\n' "$*" >> "$TEST_RESET_LOG"
case "$*" in
  *--shop\\ one.myshopify.com*) printf '%s\\n' '{"action":"status","shop":{"id":"shop-one","domain":"one.myshopify.com","platform":"SHOPIFY"},"inventory":{"merchantKnowledgeUploadedAssets":0,"commerceAgentPrompts":0,"commerceAuditEvents":0,"commerceExternalConnectionAudits":0,"whatsAppConsentEvidence":0}}' ;;
  *) exit 43 ;;
esac
`,
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      DATABASE_URL:
        "postgresql://fixture.invalid/moda_interact_postgres_production",
      TEST_RESET_LOG: log,
    };
    const result = spawnSync(
      "bash",
      [
        script,
        "--prelaunch-preview",
        "--shop",
        "one.myshopify.com",
        "--purge-test-marketing-history",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Previewed: 1; deleted: 0/);
    assert.doesNotMatch(result.stdout, /two\.myshopify\.com/);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    assert.equal(calls.length, 1);
    assert.match(
      calls[0],
      /status --shop one\.myshopify\.com --purge-test-marketing-history/,
    );
    const absent = spawnSync(
      "bash",
      [
        script,
        "--prelaunch-preview",
        "--shop",
        "missing.myshopify.com",
        "--purge-test-marketing-history",
      ],
      { encoding: "utf8", env },
    );
    assert.equal(absent.status, 1);
    assert.equal(readFileSync(log, "utf8").trim().split("\n").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
