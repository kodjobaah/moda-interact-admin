import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  loadPolicyModule,
  createComponentHarness,
  elementText,
  findElement,
} from "../unit/helpers/commerce-model-policy-module-harness.mjs";

const dir = "src/lib/admin/recovery-delivery/";
const lineage = loadPolicyModule(`${dir}outreach-lineage.ts`, {});
const outreach = loadPolicyModule(`${dir}outreach-projection.ts`, {
  "./outreach-lineage.ts": lineage,
});
const credit = loadPolicyModule(`${dir}delivery-credit.ts`, {});
const projection = loadPolicyModule(`${dir}delivery-projection.ts`, {
  "./outreach-projection.ts": outreach,
  "./delivery-credit.ts": credit,
});
// The real canonical key function is exercised by the disposable database suite.
// A deterministic adapter is sufficient to test the exact key joins in this harness.
const key = (shop, source) => `key:${shop}:${source}`;
const read = loadPolicyModule(`${dir}read.ts`, {
  "@modainteract/moda-interact-shared/billing": {
    createRecoveryIdempotencyKey: key,
  },
  "./outreach-projection.ts": outreach,
  "./delivery-credit.ts": credit,
  "./delivery-projection.ts": projection,
});
const at = new Date("2026-11-28T11:22:39.000Z");
const due = new Date("2026-11-29T11:22:39.000Z");
const config = {
  recoveryDeliveryMaxRetries: 3,
  recoveryDeliveryTemporaryRetryDelayMinutes: 5,
  recoveryDeliveryRateLimitRetryDelayMinutes: 15,
  recoveryDeliveryMarketingRetryDelayMinutes: 1440,
  checkoutRecoveryLifetimeDays: 21,
};

function fixture({
  platform = "SHOPIFY",
  change,
  fail,
  unauthorized = false,
} = {}) {
  const calls = [];
  const logs = [];
  const owner = {
    id: "recovery",
    shopId: "shop",
    shop: { platform },
    customerId: "customer",
    checkoutToken: "checkout",
    generation: 1,
    lastExternalActivityAt: at,
    status: "MESSAGE_SENT",
    completedAt: null,
    expiredAt: null,
    admissionBlockReason: null,
    customer: { shopId: "shop" },
    conversation: {
      id: "conversation",
      shopId: "shop",
      customerId: "customer",
      checkoutRecoveryId: "recovery",
      type: "RECOVERY",
      controlMode: "AI",
      inboundVersion: 0,
      lastInboundAt: null,
    },
  };
  const message = {
    id: "message",
    conversationId: "conversation",
    direction: "OUTBOUND",
    senderType: "AUTOMATION",
    status: "FAILED",
    providerMessageId: "wamid.fixture",
    providerDispatchKey: "private-permit",
    providerDispatchAdmittedAt: at,
    dispatchProviderAccountId: "101",
    dispatchProviderPhoneNumberId: "202",
    providerFailureCode: "131049",
    sentAt: at,
    failedAt: at,
    deliveredAt: null,
    readAt: null,
    content: "private message body",
  };
  const intent = {
    id: "intent",
    failedAttemptId: "original",
    failedMessageId: "message",
    fundingReservationId: "reservation",
    providerFailureCode: "131049",
    policy: "PROVIDER_POLICY_HOLD",
    cancelledAt: null,
    notBeforeAt: due,
    expectedGeneration: 1,
    expectedLastExternalActivityAt: at,
    repairResolution: null,
    automaticRepairEvidence: [],
    _count: { automaticRepairEvidence: 0 },
  };
  const attempt = {
    id: "original",
    checkoutRecoveryId: "recovery",
    sequence: 1,
    trigger: "INITIAL",
    recipient: "private recipient",
    initiatedBy: null,
    status: "FAILED",
    sentAt: at,
    customerRespondedAt: null,
    outboundMessageId: message.id,
    failureCode: "WHATSAPP_DELIVERY_FAILED:131049",
    outboundMessage: message,
    deliveryRetryIntent: intent,
  };
  const sourceKey = key("shop", "recovery-outreach:original");
  const reservation = {
    id: "reservation",
    shopId: "shop",
    sourceKey,
    quantity: 1,
    status: "COMMITTED",
    expiresAt: due,
    releaseReason: null,
    billingPeriodEntitlementCounterId: null,
    billingPeriodEntitlementCounter: null,
    counter: { shopId: "shop", counter: "LIFETIME_FREE_RECOVERY_CREDITS" },
    purchasedCreditPurchaseId: null,
    purchasedCreditPurchase: null,
    promotionalCreditGrantId: null,
    promotionalCreditGrant: null,
    committedUsageEventId: "debit",
    compensationUsageEventId: "correction",
    compensationReason: "WHATSAPP_DELIVERY_FAILED",
    compensationDisposition: "RESTORED_SPENDABLE",
    compensatedAt: at,
    committedUsageEvent: {
      id: "debit",
      shopId: "shop",
      provider: platform,
      metric: "RECOVERY_CONVERSATION",
      quantity: 1,
      idempotencyKey: key("shop", sourceKey),
      sourceType: "FREE_RECOVERY_RESERVATION",
      sourceId: "reservation",
      correctionOfUsageEventId: null,
      billingPeriodId: null,
    },
    compensationUsageEvent: {
      id: "correction",
      shopId: "shop",
      provider: platform,
      metric: "RECOVERY_CONVERSATION",
      quantity: -1,
      idempotencyKey: "arch028-undelivered:reservation",
      sourceType: "RECOVERY_UNDELIVERABLE_COMPENSATION",
      sourceId: "reservation",
      correctionOfUsageEventId: "debit",
      billingPeriodId: null,
    },
  };
  const receipt = {
    id: "receipt",
    providerMessageId: "wamid.fixture",
    providerAccountId: "101",
    providerPhoneNumberId: "202",
    status: "FAILED",
    providerTimestamp: at,
    receivedAt: at,
    failureCode: "131049",
    partId: null,
    raw: "private webhook",
  };
  const state = {
    owner,
    attempts: [attempt],
    reservations: [reservation],
    receipts: [receipt],
    config,
    newer: null,
    inbound: null,
  };
  change?.(state);
  const query = (name, fn) => async (args) => {
    calls.push([name, args]);
    if (fail === name) throw new Error("private database error");
    return fn(args);
  };
  const tx = {
    checkoutRecovery: {
      findFirst: query("owner", (args) =>
        "generation" in args.where ? state.newer : state.owner,
      ),
    },
    recoveryOutreachAttempt: {
      findMany: query("attempts", () => state.attempts),
    },
    usageReservation: {
      findMany: query("reservations", () => state.reservations),
    },
    backgroundRuntimeConfig: {
      findUnique: query("config", () => state.config),
    },
    conversationMessage: { findFirst: query("inbound", () => state.inbound) },
    conversationDeliveryStatusReceipt: {
      findMany: query("receipts", () => state.receipts),
    },
  };
  const wrapper = loadPolicyModule(
    "src/lib/admin/recovery-delivery-reader.ts",
    {
      "server-only": {},
      "@modainteract/moda-interact-shared/logging": {
        createLogger: () => ({ error: (...args) => logs.push(args) }),
      },
      "../auth/environment": { resolveDeploymentEnvironmentName: () => "test" },
      "../auth/platform-admin": {
        requirePlatformAdminRead: async () => {
          calls.push(["auth"]);
          if (unauthorized) throw new Error("unauthorized");
        },
      },
      "../prisma": {
        prisma: {
          $transaction: async (fn, options) => {
            calls.push(["transaction", options]);
            return fn(tx);
          },
        },
      },
      "./recovery-delivery/read": read,
    },
  );
  const get = () =>
    read.readOwnedRecoveryDelivery(tx, {
      owner: state.owner,
      shopId: "shop",
      platform,
      now: at,
    });
  return { ...wrapper, get, calls, logs, state };
}
const ids = { shopId: "shop", recoveryId: "recovery" };

test("auth precedes every lookup; malformed IDs never start a transaction", async () => {
  const denied = fixture({ unauthorized: true });
  await assert.rejects(denied.readAdminRecoveryDelivery(ids), /unauthorized/);
  assert.deepEqual(denied.calls, [["auth"]]);
  for (const input of [
    { ...ids, recoveryId: "a/b" },
    { ...ids, shopId: "a%2Fb" },
  ]) {
    const f = fixture();
    assert.deepEqual(await f.readAdminRecoveryDelivery(input), {
      kind: "missing",
    });
    assert.deepEqual(f.calls, [["auth"]]);
  }
});
test("wrong returned owner and foreign conversation do not expose evidence", async () => {
  for (const field of ["id", "shopId"]) {
    const f = fixture({
      change: (state) => {
        state.owner[field] = "foreign";
      },
    });
    assert.deepEqual(await f.readAdminRecoveryDelivery(ids), {
      kind: "missing",
    });
    assert.equal(
      f.calls.some(([name]) => name === "attempts"),
      false,
    );
  }
  const f = fixture({
    change: (state) => {
      state.owner.conversation.shopId = "foreign";
    },
  });
  assert.deepEqual(await f.readAdminRecoveryDelivery(ids), {
    kind: "unavailable",
  });
  assert.equal(
    f.calls.some(([name]) => name === "attempts"),
    false,
  );
  assert.equal(f.logs.length, 1);
});
for (const platform of ["SHOPIFY", "WOOCOMMERCE"])
  test(`${platform}: exact credit attribution and sender-correlated receipts`, async () => {
    const f = fixture({ platform });
    const data = await f.get();
    assert.equal(data.projection.initial.retryStatus, "COOLDOWN");
    assert.equal(
      data.projection.initial.recordedNotBeforeAt,
      due.toISOString(),
    );
    assert.equal(
      data.projection.initial.history[0].credit.state,
      "RESTORED_SPENDABLE",
    );
    assert.equal(data.attempts[0].funding.committedUsageEventId, "debit");
    assert.equal(
      data.attempts[0].funding.compensationUsageEventId,
      "correction",
    );
    assert.equal(data.attempts[0].message.providerFailureCode, "131049");
    assert.equal(data.attempts[0].message.providerMessageId, "wamid.fixture");
    assert.equal(data.attempts[0].intent.expectedGeneration, 1);
    assert.equal(data.attempts[0].receipts[0].failureCode, "131049");
    assert.doesNotMatch(
      JSON.stringify(data),
      /private recipient|private message body|private webhook|private-permit/,
    );
    assert.deepEqual(f.calls.find(([name]) => name === "receipts")[1].where, {
      OR: [
        {
          providerMessageId: "wamid.fixture",
          providerAccountId: "101",
          providerPhoneNumberId: "202",
        },
      ],
    });
    assert.equal(f.calls.find(([name]) => name === "receipts")[1].take, 301);
    assert.equal(f.calls.find(([name]) => name === "attempts")[1].take, 101);
    const result = await f.readAdminRecoveryDelivery(ids);
    assert.equal(result.kind, "ready");
    assert.deepEqual(f.calls.find(([name]) => name === "transaction")[1], {
      isolationLevel: "RepeatableRead",
    });
  });
test("foreign messages and unexpected receipt sender fail closed; original error is logged", async () => {
  for (const change of [
    (s) => {
      s.attempts[0].outboundMessage.conversationId = "foreign";
    },
    (s) => {
      s.receipts[0].providerPhoneNumberId = "foreign";
    },
  ]) {
    const f = fixture({ change });
    assert.deepEqual(await f.readAdminRecoveryDelivery(ids), {
      kind: "unavailable",
    });
    assert.equal(f.logs[0][0], "admin.recovery_delivery.read_failed");
    assert.equal(f.logs[0][1].error.name, "RecoveryDeliveryIntegrityError");
  }
  const f = fixture({ fail: "attempts" });
  assert.deepEqual(await f.readAdminRecoveryDelivery(ids), {
    kind: "unavailable",
  });
  assert.equal(f.logs[0][1].error.message, "private database error");
});
test("missing historical sender identity cannot be replaced by a guessed sender", async () => {
  const f = fixture({
    change: (s) => {
      s.attempts[0].outboundMessage.dispatchProviderPhoneNumberId = null;
    },
  });
  const data = await f.get();
  assert.equal(
    f.calls.some(([name]) => name === "receipts"),
    false,
  );
  assert.deepEqual(data.attempts[0].receipts, []);
});
test("receipt cap is explicit and preserves bounded results", async () => {
  const f = fixture({
    change: (s) => {
      s.receipts = Array.from({ length: 301 }, (_, n) => ({
        ...s.receipts[0],
        id: `receipt-${n}`,
      }));
    },
  });
  const data = await f.get();
  assert.equal(data.receiptHistoryTruncated, true);
  assert.equal(data.attempts[0].receipts.length, 300);
});
test("contradictory financial evidence and stale checkout are not eligible funding", async () => {
  const f = fixture({
    change: (s) => {
      s.reservations[0].compensationUsageEvent.shopId = "foreign";
      s.newer = { id: "new" };
    },
  });
  const data = await f.get();
  assert.equal(data.projection.initial.retryStatus, "SUPERSEDED");
  assert.equal(data.projection.initial.recordedNotBeforeAt, null);
  assert.equal(data.projection.initial.history[0].credit.state, "UNKNOWN");
  assert.equal(data.attempts[0].funding, null);
  assert.equal(data.attempts[0].intent.fundingReservationId, null);
});
test("conflicting retry lineage withholds attributable evidence and makes no receipt lookup", async () => {
  const f = fixture({
    change: (s) => {
      s.attempts[0].deliveryRetryIntent.failedMessageId = "foreign";
    },
  });
  const data = await f.get();
  assert.equal(data.projection.initial.state, "CONFLICT");
  assert.equal(data.projection.initial.history[0].credit.state, "UNKNOWN");
  assert.deepEqual(data.attempts, []);
  assert.equal(
    f.calls.some(([name]) => name === "receipts"),
    false,
  );
});
test("recorded repair audit is historical; arbitrary fields are not projected", async () => {
  const f = fixture({
    change: (s) => {
      const intent = s.attempts[0].deliveryRetryIntent;
      intent.providerFailureCode = "190";
      intent.policy = "REPAIR_REQUIRED";
      s.attempts[0].outboundMessage.providerFailureCode = "190";
      intent.repairResolution = {
        actorPlatformAdminId: "admin",
        providerFailureCode: "190",
        disposition: "REPAIR_VERIFIED",
        evidenceReference: "case",
        reason: "Verified",
        resolvedAt: at,
        secret: "private value",
      };
      intent.automaticRepairEvidence = [
        {
          id: "proof",
          configurationId: "default",
          configurationVersion: 2,
          providerFailureCode: "190",
          configurationUpdatedAt: at,
          evidenceMessageId: "later-message",
          evidenceReceiptId: "later-receipt",
          resolvedAt: at,
          secret: "private value",
        },
      ];
      intent._count.automaticRepairEvidence = 1;
    },
  });
  const data = await f.get();
  assert.equal(data.attempts[0].intent.manual.evidenceReference, "case");
  assert.equal(data.attempts[0].intent.automatic[0].configurationVersion, 2);
  assert.doesNotMatch(JSON.stringify(data), /private value/);
  assert.equal(data.projection.initial.retryStatus, "COOLDOWN");
});
test("UI renders delivery diagnostics and no retry mutation control", async () => {
  const f = fixture();
  const data = await f.get();
  const h = createComponentHarness();
  const mod = loadPolicyModule(
    "src/components/admin/recovery-delivery-tab.tsx",
    {
      "react/jsx-runtime": h.jsxRuntime,
      "next/link": {
        __esModule: true,
        default: (props) => ({ type: "a", props }),
      },
      "@/i18n": { adminI18n: { t: (k) => k } },
    },
  );
  const node = h.render(mod.RecoveryDeliveryTab, {
    result: { kind: "ready", data },
    recoveryId: "recovery",
  });
  const text = elementText(node);
  for (const value of [
    "131049",
    "RESTORED_SPENDABLE",
    "COOLDOWN",
    "wamid.fixture",
    "recoveryDelivery.providerHelp",
    due.toISOString(),
    "correction",
  ])
    assert.ok(text.includes(value), value);
  assert.equal(
    findElement(node, (el) => ["form", "button", "input"].includes(el.type)),
    undefined,
  );
  const link = findElement(node, (el) => el.type === "a");
  assert.match(
    link.props.href,
    /\/system-controls\/recovery-retry-resolutions\?view=all&recoveryId=recovery/,
  );
  const unavailable = h.render(mod.RecoveryDeliveryTab, {
    result: { kind: "unavailable" },
    recoveryId: "recovery",
  });
  assert.match(elementText(unavailable), /recoveryDelivery.unavailable/);
  assert.doesNotMatch(elementText(unavailable), /wamid/);
});
test("all UI copy is registered and recovery drawer fetch is opt-in", () => {
  const en = JSON.parse(readFileSync("src/i18n/locales/en.json", "utf8"));
  const required = readFileSync("src/i18n/required-keys.ts", "utf8");
  const src = readFileSync(
    "src/components/admin/recovery-delivery-tab.tsx",
    "utf8",
  );
  for (const key of Object.keys(en).filter((k) =>
    k.startsWith("recoveryDelivery."),
  ))
    assert.ok(required.includes(`"${key}"`), key);
  for (const m of src.matchAll(/(?:\bt\('|label=")([A-Za-z]+)(?:'|\")/g))
    assert.ok(en[`recoveryDelivery.${m[1]}`], m[1]);
  assert.match(
    readFileSync("src/app/(protected)/page.tsx", "utf8"),
    /recovery && drawerTab === "delivery"\s*\? await readAdminRecoveryDelivery/,
  );
  assert.match(
    readFileSync("src/components/admin/recovery-drawer.tsx", "utf8"),
    /value="delivery"/,
  );
});

test("summary monitoring can omit receipt lookups without changing the verified projection", async () => {
  const f = fixture();
  const full = await f.get();
  f.calls.length = 0;
  // The actual reader uses the same domain projection in either mode.
  const summary = await read.readOwnedRecoveryDelivery(
    {
      checkoutRecovery: { findFirst: async () => f.state.newer },
      recoveryOutreachAttempt: { findMany: async () => f.state.attempts },
      usageReservation: { findMany: async () => f.state.reservations },
      backgroundRuntimeConfig: { findUnique: async () => f.state.config },
      conversationMessage: { findFirst: async () => f.state.inbound },
      conversationDeliveryStatusReceipt: {
        findMany: async () => {
          throw new Error("receipt query must not execute");
        },
      },
    },
    {
      owner: f.state.owner,
      shopId: "shop",
      platform: "SHOPIFY",
      now: at,
      includeReceipts: false,
    },
  );
  assert.deepEqual(summary.projection, full.projection);
  assert.deepEqual(summary.attempts[0].receipts, []);
  assert.equal(summary.receiptHistoryTruncated, false);
});
