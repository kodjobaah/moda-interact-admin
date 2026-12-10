import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { test, after } from "node:test";
import { PrismaClient } from "@prisma/client";
import {
  assertIsolatedRehearsal,
  snapshotProtectedResetRows,
} from "../../scripts/prelaunch-reset-verification.mjs";
import {
  readResetDeliveryScope,
  assertResetDeliveryGone,
  publicResetInventory,
} from "../../scripts/prelaunch-reset-delivery-scope.mjs";

if (process.env.MODA_RESET_DELIVERY_DISPOSABLE !== "1")
  throw new Error("Disposable runner required");
const db = new PrismaClient();
after(async () => db.$disconnect());
const failedAt = new Date("2026-11-28T10:00:00.000Z");
const activityAt = new Date("2026-11-28T09:45:00.000Z");

async function fixture(platform, code) {
  const key = randomUUID();
  const shop = await db.shop.create({
    data: { domain: `${key}.example.invalid`, platform },
  });
  const recovery = await db.checkoutRecovery.create({
    data: {
      shopId: shop.id,
      checkoutToken: key,
      lastExternalActivityAt: activityAt,
      status: "MESSAGE_SENT",
    },
  });
  const conversation = await db.conversation.create({
    data: { type: "RECOVERY", checkoutRecoveryId: recovery.id },
  });
  const message = await db.conversationMessage.create({
    data: {
      conversationId: conversation.id,
      direction: "OUTBOUND",
      senderType: "AUTOMATION",
      status: "FAILED",
      content: "Disposable test message",
      providerMessageId: `wamid-${key}`,
      providerFailureCode: code,
      failedAt,
      sentAt: new Date(failedAt.getTime() - 1000),
      dispatchProviderAccountId: "101",
      dispatchProviderPhoneNumberId: "202",
    },
  });
  const attempt = await db.recoveryOutreachAttempt.create({
    data: {
      checkoutRecoveryId: recovery.id,
      recipient: "15551234567",
      sequence: 1,
      trigger: "INITIAL",
      configuredOfferMode: "NONE",
      status: "FAILED",
      outboundMessageId: message.id,
      failureCode: `WHATSAPP_DELIVERY_FAILED:${code}`,
      sentAt: message.sentAt,
    },
  });
  const counter = await db.shopEntitlementCounter.create({
    data: {
      shopId: shop.id,
      counter: "LIFETIME_FREE_RECOVERY_CREDITS",
      grantedQuantity: 1,
    },
  });
  const reservationId = randomUUID();
  const debit = await db.usageEvent.create({
    data: {
      shopId: shop.id,
      provider: platform,
      metric: "RECOVERY_CONVERSATION",
      quantity: 1,
      idempotencyKey: `debit-${key}`,
      sourceType: "FREE_RECOVERY_RESERVATION",
      sourceId: reservationId,
      occurredAt: message.sentAt,
    },
  });
  const credit = await db.usageEvent.create({
    data: {
      shopId: shop.id,
      provider: platform,
      metric: "RECOVERY_CONVERSATION",
      quantity: -1,
      idempotencyKey: `credit-${key}`,
      sourceType: "RECOVERY_UNDELIVERABLE_COMPENSATION",
      sourceId: reservationId,
      correctionOfUsageEventId: debit.id,
      occurredAt: failedAt,
    },
  });
  const reservation = await db.usageReservation.create({
    data: {
      id: reservationId,
      shopId: shop.id,
      counterId: counter.id,
      sourceKey: `reservation-${key}`,
      quantity: 1,
      status: "COMMITTED",
      committedUsageEventId: debit.id,
      compensationUsageEventId: credit.id,
      compensationReason: "WHATSAPP_DELIVERY_FAILED",
      compensationDisposition: "RESTORED_SPENDABLE",
      compensatedAt: failedAt,
    },
  });
  await db.recoveryOutreachRetryIntent.create({
    data: {
      failedAttemptId: attempt.id,
      failedMessageId: message.id,
      fundingReservationId: reservation.id,
      providerFailureCode: code,
      policy: code === "131049" ? "PROVIDER_POLICY_HOLD" : "AFTER_COOLDOWN",
      notBeforeAt: new Date(failedAt.getTime() + 86400000),
      expectedGeneration: recovery.generation,
      expectedLastExternalActivityAt: activityAt,
    },
  });
  const receipt = await db.conversationDeliveryStatusReceipt.create({
    data: {
      providerAccountId: "101",
      providerPhoneNumberId: "202",
      providerMessageId: message.providerMessageId,
      status: "FAILED",
      providerTimestamp: failedAt,
      receivedAt: failedAt,
      failureCode: code,
    },
  });
  return { shop, recovery, conversation, reservation, receipt };
}

function runRehearsal(shop, copyOnly, purge = false, customersOnly = false) {
  const result = spawnSync(
    process.execPath,
    [
      "scripts/delete-merchant-data.mjs",
      "delete",
      "--shop",
      shop.id,
      "--confirm-shop",
      shop.domain,
      "--confirm-test-data",
      "--confirm-workers-stopped",
      "--external-assets-handled",
      "--confirm-immutable-prompt-purge",
      "--confirm-immutable-audit-purge",
      "--confirm-immutable-consent-purge",
      ...(purge ? ["--purge-test-marketing-history"] : []),
      ...(customersOnly ? ["--customers-only"] : []),
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        MODA_PRELAUNCH_REHEARSAL: "1",
        MODA_PRELAUNCH_REHEARSAL_ONLY: copyOnly ? "1" : "0",
      },
    },
  );
  if (result.error) throw result.error;
  return result;
}

test("PostgreSQL: an admitted multipart root requires confirmed delivery of every part", async () => {
  const { shop, conversation } = await fixture("SHOPIFY", "131026");
  const root = await db.conversationMessage.create({
    data: {
      conversationId: conversation.id,
      direction: "OUTBOUND",
      senderType: "AGENT",
      status: "READ",
      content: "Disposable multipart response",
      outboundPresentation: { kind: "RECOVERY_MULTIPART_PREPARATION" },
      providerDispatchKey: `arch040-auto-${shop.id}`,
      providerDispatchAdmittedAt: activityAt,
      providerDispatchControlRevision: conversation.controlRevision,
      sentAt: activityAt,
      deliveredAt: failedAt,
      readAt: failedAt,
    },
  });
  const inventory = async () =>
    publicResetInventory(await readResetDeliveryScope(db, shop.id));
  assert.equal((await inventory()).unresolvedProviderDispatches, 1);

  const part = {
    messageId: root.id,
    payload: {},
    payloadDigest: "a".repeat(64),
    sourceIdentity: {},
    deadlineAt: failedAt,
    providerAccountId: "101",
    providerPhoneNumberId: "202",
  };
  await db.conversationDeliveryPart.create({
    data: {
      ...part,
      ordinal: 0,
      role: "HEADER",
      providerDispatchKey: `arch075-${root.id}`,
      providerDispatchAdmittedAt: activityAt,
      providerMessageId: `wamid-part-${root.id}`,
      acknowledgedAt: activityAt,
      state: "READ",
      deliveredAt: failedAt,
      readAt: failedAt,
    },
  });
  assert.equal((await inventory()).unresolvedProviderDispatches, 0);

  await db.conversationMessage.update({
    where: { id: root.id },
    data: { outboundPresentation: { kind: "OTHER" } },
  });
  assert.equal((await inventory()).unresolvedProviderDispatches, 1);

  await db.conversationMessage.update({
    where: { id: root.id },
    data: { outboundPresentation: { kind: "RECOVERY_MULTIPART_PREPARATION" } },
  });
  await db.conversationDeliveryPart.create({
    data: {
      ...part,
      ordinal: 1,
      role: "ANSWER",
      state: "UNKNOWN",
      providerDispatchKey: `arch075-answer-${root.id}`,
      providerDispatchAdmittedAt: activityAt,
      unknownAt: failedAt,
    },
  });
  const unresolved = await inventory();
  assert.equal(unresolved.unresolvedProviderDispatches, 1);
  assert.equal(unresolved.unresolvedPartDispatches, 1);
});

test("PostgreSQL: distinguishes confirmed failures from unresolved multipart dispatches", async () => {
  for (const [scenario, head, tailAdmitted, expected] of [
    [
      "provider rejection",
      { failureCode: "multipart_provider_rejected" },
      false,
      [0, 0],
    ],
    [
      "admitted tail",
      { failureCode: "multipart_provider_rejected" },
      true,
      [1, 1],
    ],
    [
      "unknown outcome",
      {
        state: "UNKNOWN",
        unknownAt: failedAt,
        failureCode: "multipart_provider_unknown",
      },
      false,
      [1, 1],
    ],
    [
      "unclassified failure",
      { failureCode: "unclassified_failure" },
      false,
      [1, 1],
    ],
    ...["131026", "131049", "131050"].map((code) => [
      code,
      {
        providerMessageId: `wamid-part-${code}`,
        acknowledgedAt: activityAt,
        failureCode: code,
      },
      false,
      code === "131026" ? [0, 0] : [1, 0],
    ]),
  ]) {
    const { shop, conversation } = await fixture("SHOPIFY", "131026");
    const root = await db.conversationMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "OUTBOUND",
        senderType: "AGENT",
        status: "FAILED",
        content: "Disposable multipart response",
        outboundPresentation: { kind: "RECOVERY_MULTIPART_PREPARATION" },
        providerDispatchKey: `multipart-failed-${shop.id}`,
        providerDispatchAdmittedAt: activityAt,
        providerDispatchControlRevision: conversation.controlRevision,
        providerFailureCode: "multipart_partial_failure",
        failedAt,
      },
    });
    const common = {
      messageId: root.id,
      payload: {},
      payloadDigest: "a".repeat(64),
      sourceIdentity: {},
      deadlineAt: failedAt,
      providerAccountId: "101",
      providerPhoneNumberId: "202",
    };
    await db.conversationDeliveryPart.createMany({
      data: [
        {
          ...common,
          ordinal: 0,
          role: "HEADER",
          state: "FAILED",
          providerDispatchKey: `multipart-head-${shop.id}`,
          providerDispatchAdmittedAt: activityAt,
          failedAt,
          ...head,
        },
        {
          ...common,
          ordinal: 1,
          role: "ANSWER",
          ...(tailAdmitted
            ? {
                state: "ADMITTED",
                providerDispatchKey: `multipart-tail-${shop.id}`,
                providerDispatchAdmittedAt: activityAt,
              }
            : {
                state: "CANCELLED",
                cancelledAt: failedAt,
                failureCode: "multipart_partial_failure",
              }),
        },
      ],
    });
    const { unresolvedProviderDispatches, unresolvedPartDispatches } =
      await readResetDeliveryScope(db, shop.id).then(publicResetInventory);
    assert.deepEqual(
      [unresolvedProviderDispatches, unresolvedPartDispatches],
      expected,
      scenario,
    );
  }
});

test("PostgreSQL: strict rehearsal refuses unresolved 131049; copy-only rehearsal verifies deletion and retains Woo data", async () => {
  await assertIsolatedRehearsal(db, {}, process.env);
  const target = await fixture("SHOPIFY", "131049");
  const woo = await fixture("WOOCOMMERCE", "131049");
  const before = await readResetDeliveryScope(db, target.shop.id);
  const counts = publicResetInventory(before);
  assert.equal(counts.recoveryOutreachRetryIntents, 1);
  assert.equal(counts.usageReservations, 1);
  assert.equal(counts.unresolvedMarketingFailures, 1);
  assert.equal(counts.rootDeliveryReceipts, 1);
  const protectedRows = await snapshotProtectedResetRows(db, target.shop.id);
  const blocked = runRehearsal(target.shop, false);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /unresolvedMarketingFailures/);
  assert.ok(await db.shop.findUnique({ where: { id: target.shop.id } }));
  const copy = runRehearsal(target.shop, true);
  assert.equal(copy.status, 0, copy.stderr);
  await assertResetDeliveryGone(db, before);
  assert.deepEqual(
    await snapshotProtectedResetRows(db, target.shop.id),
    protectedRows,
  );
  assert.ok(
    await db.usageReservation.findUnique({ where: { id: woo.reservation.id } }),
  );
  assert.equal(
    await db.conversationDeliveryStatusReceipt.findUnique({
      where: { id: target.receipt.id },
    }),
    null,
  );
  assert.ok(
    await db.conversationDeliveryStatusReceipt.findUnique({
      where: { id: woo.receipt.id },
    }),
  );
});

test("PostgreSQL: ordinary confirmed temporary failure passes strict clone rehearsal", async () => {
  await assertIsolatedRehearsal(db, {}, process.env);
  const target = await fixture("SHOPIFY", "131016");
  const before = await readResetDeliveryScope(db, target.shop.id);
  assert.equal(publicResetInventory(before).unresolvedMarketingFailures, 0);
  const result = runRehearsal(target.shop, false);
  assert.equal(result.status, 0, result.stderr);
  await assertResetDeliveryGone(db, before);
});

test("PostgreSQL: selected strict test purge removes marketing history and matched root receipts only", async () => {
  await assertIsolatedRehearsal(db, {}, process.env);
  const target = await fixture("SHOPIFY", "131049");
  const otherShopify = await fixture("SHOPIFY", "131049");
  const woo = await fixture("WOOCOMMERCE", "131049");
  const unmatched = await db.conversationDeliveryStatusReceipt.create({
    data: {
      providerAccountId: target.receipt.providerAccountId,
      providerPhoneNumberId: "different-sender",
      providerMessageId: target.receipt.providerMessageId,
      status: "FAILED",
      providerTimestamp: failedAt,
      receivedAt: failedAt,
      failureCode: "131049",
    },
  });
  const before = await readResetDeliveryScope(db, target.shop.id);
  assert.deepEqual(before.ids.rootDeliveryReceipts, [target.receipt.id]);
  assert.equal(publicResetInventory(before).unresolvedMarketingFailures, 1);
  const protectedRows = await snapshotProtectedResetRows(db, target.shop.id);
  const result = runRehearsal(target.shop, false, true);
  assert.equal(result.status, 0, result.stderr);
  await assertResetDeliveryGone(db, before);
  assert.equal(
    await db.shop.findUnique({ where: { id: target.shop.id } }),
    null,
  );
  assert.equal(
    await db.conversationDeliveryStatusReceipt.findUnique({
      where: { id: target.receipt.id },
    }),
    null,
  );
  for (const id of [unmatched.id, otherShopify.receipt.id, woo.receipt.id]) {
    assert.ok(
      await db.conversationDeliveryStatusReceipt.findUnique({ where: { id } }),
    );
  }
  assert.deepEqual(
    await snapshotProtectedResetRows(db, target.shop.id),
    protectedRows,
  );
});

test("PostgreSQL: customer reset clears one Shopify shop while preserving its shop and ledger", async () => {
  const target = await fixture("SHOPIFY", "131026");
  const other = await fixture("WOOCOMMERCE", "131026");
  const customer = await db.customer.create({
    data: { shopId: target.shop.id },
  });
  const phone = await db.customerPhone.create({
    data: { customerId: customer.id, phone: "15551234567" },
  });
  await db.checkoutRecovery.update({
    where: { id: target.recovery.id },
    data: { customerId: customer.id },
  });
  await db.conversation.update({
    where: { id: target.conversation.id },
    data: { inboundVersion: 1 },
  });
  const blocked = runRehearsal(target.shop, false, false, true);
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /unfinishedTurns/);
  assert.ok(await db.customer.findUnique({ where: { id: customer.id } }));

  await db.conversation.update({
    where: { id: target.conversation.id },
    data: { lastProcessedVersion: 1 },
  });
  const reset = runRehearsal(target.shop, false, false, true);
  assert.equal(reset.status, 0, reset.stderr);
  assert.ok(await db.shop.findUnique({ where: { id: target.shop.id } }));
  assert.equal(
    await db.customer.findUnique({ where: { id: customer.id } }),
    null,
  );
  assert.equal(
    await db.customerPhone.findUnique({ where: { id: phone.id } }),
    null,
  );
  assert.equal(
    await db.checkoutRecovery.findUnique({ where: { id: target.recovery.id } }),
    null,
  );
  assert.equal(
    await db.conversation.findUnique({ where: { id: target.conversation.id } }),
    null,
  );
  assert.equal(
    await db.conversationDeliveryStatusReceipt.findUnique({
      where: { id: target.receipt.id },
    }),
    null,
  );
  assert.ok(
    await db.usageReservation.findUnique({
      where: { id: target.reservation.id },
    }),
  );
  assert.equal(
    await db.usageEvent.count({ where: { shopId: target.shop.id } }),
    2,
  );
  assert.ok(
    await db.checkoutRecovery.findUnique({ where: { id: other.recovery.id } }),
  );
  assert.ok(
    await db.conversation.findUnique({ where: { id: other.conversation.id } }),
  );
});
