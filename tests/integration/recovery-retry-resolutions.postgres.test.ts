import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { PrismaClient, type ShopPlatform } from '@prisma/client';
import { createRecoveryIdempotencyKey } from '@modainteract/moda-interact-shared/billing';
import { deliveryOwnerSelect, readOwnedRecoveryDelivery } from '../../src/lib/admin/recovery-delivery/read.ts';
import { executeRetryRepairRelease } from '../../src/lib/admin/recovery-retry-repair-resolution.ts';
import { executeRetryReviewResolution } from '../../src/lib/admin/recovery-retry-review-resolution.ts';
import { executeRetryResolutionBatch } from '../../src/lib/admin/recovery-retry-resolution-batch.ts';
import type { RetryResolutionTarget } from '../../src/lib/admin/recovery-retry-resolution-form.ts';

if (process.env.MODA_ADMIN_RETRY_RESOLUTIONS_DISPOSABLE !== '1') throw new Error('Disposable database required');
const db = new PrismaClient();
after(async () => { await db.$disconnect(); });
const failedAt = new Date('2026-11-28T10:00:00.000Z');
const activityAt = new Date('2026-11-28T09:45:00.000Z');
const resolvedAt = new Date('2026-11-28T11:00:00.000Z');

async function makeFixture(platform: ShopPlatform, code = '190', sender = '202', policy: 'REPAIR_REQUIRED' | 'REVIEW_REQUIRED' = 'REPAIR_REQUIRED') {
  const key = randomUUID();
  const shop = await db.shop.create({ data: { domain: `${key}.example.invalid`, platform } });
  const recovery = await db.checkoutRecovery.create({ data: { shopId: shop.id, checkoutToken: key,
    lastExternalActivityAt: activityAt, status: 'MESSAGE_SENT' } });
  const conversation = await db.conversation.create({ data: { type: 'RECOVERY', checkoutRecoveryId: recovery.id } });
  const message = await db.conversationMessage.create({ data: {
    conversationId: conversation.id, direction: 'OUTBOUND', senderType: 'AUTOMATION', status: 'FAILED',
    content: 'Disposable fixture', providerMessageId: `wamid-${key}`, providerFailureCode: code, failedAt,
    sentAt: new Date(failedAt.getTime() - 1000), dispatchProviderAccountId: '101', dispatchProviderPhoneNumberId: sender,
  } });
  const attempt = await db.recoveryOutreachAttempt.create({ data: { checkoutRecoveryId: recovery.id,
    recipient: '15551234567', sequence: 1, trigger: 'INITIAL', configuredOfferMode: 'NONE', status: 'FAILED',
    outboundMessageId: message.id, failureCode: `WHATSAPP_DELIVERY_FAILED:${code}`, sentAt: message.sentAt } });
  const counter = await db.shopEntitlementCounter.create({ data: { shopId: shop.id, counter: 'LIFETIME_FREE_RECOVERY_CREDITS', grantedQuantity: 1 } });
  const reservationId = randomUUID();
  const original = await db.usageEvent.create({ data: { shopId: shop.id, provider: platform, metric: 'RECOVERY_CONVERSATION',
    quantity: 1, idempotencyKey: `debit-${key}`, sourceType: 'FREE_RECOVERY_RESERVATION', sourceId: reservationId, occurredAt: message.sentAt! } });
  const correction = await db.usageEvent.create({ data: { shopId: shop.id, provider: platform, metric: 'RECOVERY_CONVERSATION',
    quantity: -1, idempotencyKey: `credit-${key}`, sourceType: 'RECOVERY_UNDELIVERABLE_COMPENSATION', sourceId: reservationId,
    correctionOfUsageEventId: original.id, occurredAt: failedAt } });
  const reservation = await db.usageReservation.create({ data: { id: reservationId, shopId: shop.id, counterId: counter.id,
    sourceKey: `reservation-${key}`, quantity: 1, status: 'COMMITTED', committedUsageEventId: original.id,
    compensationUsageEventId: correction.id, compensationReason: 'WHATSAPP_DELIVERY_FAILED', compensationDisposition: 'RESTORED_SPENDABLE', compensatedAt: failedAt } });
  const intent = await db.recoveryOutreachRetryIntent.create({ data: { failedAttemptId: attempt.id, failedMessageId: message.id,
    fundingReservationId: reservation.id, providerFailureCode: code, policy, expectedGeneration: recovery.generation,
    expectedLastExternalActivityAt: activityAt } });
  const target: RetryResolutionTarget = { intentId: intent.id, recoveryId: recovery.id, expectedProviderFailureCode: code,
    expectedIntentUpdatedAt: intent.updatedAt.toISOString(), providerAccountId: '101', providerPhoneNumberId: sender };
  return { shop, recovery, message, attempt, reservation, intent, target };
}
const auditFields = { evidenceReference: 'verified-provider-case', reason: 'Independently verified credential repair' };
async function makeAdmin() {
  const actor = await db.platformAdmin.create({ data: { email: `${randomUUID()}@example.invalid`, active: true, role: 'ADMIN' } });
  return { id: actor.id, developmentBypass: false };
}

test('real PostgreSQL: same-sender bulk repair spans Shopify and Woo but rejects a forged sender scope and preserves funding', async () => {
  const actor = await makeAdmin();
  const shopify = await makeFixture('SHOPIFY');
  const woo = await makeFixture('WOOCOMMERCE');
  const differentSender = await makeFixture('WOOCOMMERCE', '190', '303');
  const targets = [shopify.target, woo.target, { ...differentSender.target, providerPhoneNumberId: '202' }];
  const request = { operation: 'REPAIR_VERIFIED' as const, ...auditFields, targets };
  const adapters = { repair: (input: Parameters<typeof executeRetryRepairRelease>[2]) => executeRetryRepairRelease(db, actor, input, () => resolvedAt),
    review: (input: Parameters<typeof executeRetryReviewResolution>[2]) => executeRetryReviewResolution(db, actor, input, () => resolvedAt) };
  assert.deepEqual((await executeRetryResolutionBatch(request, adapters)).map(result => result.code), ['RECORDED', 'RECORDED', 'STALE']);
  assert.deepEqual((await executeRetryResolutionBatch(request, adapters)).map(result => result.code), ['EXISTING', 'EXISTING', 'STALE']);
  for (const fixture of [shopify, woo, differentSender]) {
    const released = fixture !== differentSender;
    const current = await db.recoveryOutreachRetryIntent.findUniqueOrThrow({ where: { id: fixture.intent.id }, include: { repairResolution: true } });
    assert.equal(current.policy, 'REPAIR_REQUIRED');
    assert.equal(current.notBeforeAt?.toISOString() ?? null, released ? resolvedAt.toISOString() : null);
    assert.equal(current.repairResolution?.actorPlatformAdminId ?? null, released ? actor.id : null);
    assert.equal(current.repairResolution?.providerFailureCode ?? null, released ? '190' : null);
    assert.deepEqual(await db.usageReservation.findUniqueOrThrow({ where: { id: fixture.reservation.id } }), fixture.reservation);
    assert.deepEqual(await db.conversationMessage.findUniqueOrThrow({ where: { id: fixture.message.id } }), fixture.message);
    assert.equal(await db.usageEvent.count({ where: { shopId: fixture.shop.id } }), 2);
    assert.equal(await db.recoveryOutreachAttempt.count({ where: { checkoutRecoveryId: fixture.recovery.id } }), 1);
  }
});

test('real PostgreSQL: audit failure rolls back repair date; competing attestations create only one audit', async () => {
  const actor = await makeAdmin();
  const fixture = await makeFixture('SHOPIFY');
  const input = { ...fixture.target, ...auditFields };
  const failing = db.$extends({ query: { recoveryOutreachRetryRepairResolution: { async create() { throw new Error('fixture_audit_write_failed'); } } } }) as unknown as Parameters<typeof executeRetryRepairRelease>[0];
  await assert.rejects(executeRetryRepairRelease(failing, actor, input, () => resolvedAt), /fixture_audit_write_failed/);
  assert.equal((await db.recoveryOutreachRetryIntent.findUniqueOrThrow({ where: { id: fixture.intent.id } })).notBeforeAt, null);
  assert.equal(await db.recoveryOutreachRetryRepairResolution.count({ where: { intentId: fixture.intent.id } }), 0);
  const results = await Promise.allSettled([
    executeRetryRepairRelease(db, actor, input, () => resolvedAt),
    executeRetryRepairRelease(db, actor, { ...input, reason: 'Different independently verified repair' }, () => resolvedAt),
  ]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(await db.recoveryOutreachRetryRepairResolution.count({ where: { intentId: fixture.intent.id } }), 1);
});

test('real PostgreSQL: terminal unknown-code review remains terminal and cannot be changed to temporary', async () => {
  const actor = await makeAdmin();
  const fixture = await makeFixture('WOOCOMMERCE', '999999', '202', 'REVIEW_REQUIRED');
  const input = { ...fixture.target, ...auditFields, reason: 'Provider confirmed permanent failure', disposition: 'REVIEW_TERMINAL' as const };
  assert.equal((await executeRetryReviewResolution(db, actor, input, () => resolvedAt)).kind, 'recorded');
  assert.equal((await executeRetryReviewResolution(db, actor, input, () => resolvedAt)).kind, 'existing');
  await assert.rejects(executeRetryReviewResolution(db, actor, { ...input, disposition: 'REVIEW_TEMPORARY' }, () => resolvedAt));
  const current = await db.recoveryOutreachRetryIntent.findUniqueOrThrow({ where: { id: fixture.intent.id }, include: { repairResolution: true } });
  assert.equal(current.policy, 'DO_NOT_RETRY'); assert.equal(current.notBeforeAt, null);
  assert.equal(current.providerFailureCode, '999999'); assert.equal(current.repairResolution?.disposition, 'REVIEW_TERMINAL');
  assert.deepEqual(await db.usageReservation.findUniqueOrThrow({ where: { id: fixture.reservation.id } }), fixture.reservation);
});

for (const platform of ['SHOPIFY', 'WOOCOMMERCE'] as const) {
  test(`real PostgreSQL: ${platform} Admin diagnostics correlate receipts, repair and exact financial evidence without writes`, async () => {
    const fixture = await makeFixture(platform);
    const actor = await makeAdmin();
    const sourceKey = createRecoveryIdempotencyKey(fixture.shop.id, `recovery-outreach:${fixture.attempt.id}`);
    await db.usageReservation.update({ where: { id: fixture.reservation.id }, data: { sourceKey } });
    await db.usageEvent.update({ where: { id: fixture.reservation.committedUsageEventId! }, data: {
      idempotencyKey: createRecoveryIdempotencyKey(fixture.shop.id, sourceKey),
    } });
    await db.usageEvent.update({ where: { id: fixture.reservation.compensationUsageEventId! }, data: {
      idempotencyKey: `arch028-undelivered:${fixture.reservation.id}`,
    } });
    const receipt = await db.conversationDeliveryStatusReceipt.create({ data: {
      providerAccountId: '101', providerPhoneNumberId: '202', providerMessageId: fixture.message.providerMessageId!,
      status: 'FAILED', providerTimestamp: failedAt, receivedAt: failedAt, failureCode: '190',
    } });
    // Identical provider message ID on a different historical sender must not join.
    const foreign = await db.conversationDeliveryStatusReceipt.create({ data: {
      providerAccountId: '101', providerPhoneNumberId: '303', providerMessageId: fixture.message.providerMessageId!,
      status: 'FAILED', providerTimestamp: failedAt, receivedAt: failedAt, failureCode: '131049',
    } });
    await db.backgroundRuntimeConfig.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
    const read = () => db.$transaction(async tx => {
      const owner = await tx.checkoutRecovery.findFirstOrThrow({ where: { id: fixture.recovery.id, shopId: fixture.shop.id }, select: deliveryOwnerSelect });
      return readOwnedRecoveryDelivery(tx, { owner, shopId: fixture.shop.id, platform, now: resolvedAt });
    }, { isolationLevel: 'RepeatableRead' });
    const before = await read();
    assert.equal(before.projection.initial.retryStatus, 'REPAIR_REQUIRED');
    assert.equal(before.projection.initial.history[0]?.credit.state, 'RESTORED_SPENDABLE');
    assert.equal(before.attempts[0]?.funding?.compensationUsageEventId, fixture.reservation.compensationUsageEventId);
    assert.deepEqual(before.attempts[0]?.receipts.map(row => row.id), [receipt.id]);
    assert.ok(!JSON.stringify(before).includes(foreign.id));
    assert.doesNotMatch(JSON.stringify(before), /Disposable fixture|15551234567/);
    await executeRetryRepairRelease(db, actor, { ...fixture.target, ...auditFields }, () => resolvedAt);
    const reservationBeforeRead = await db.usageReservation.findUniqueOrThrow({ where: { id: fixture.reservation.id } });
    const after = await read();
    assert.equal(after.projection.initial.retryStatus, 'AWAITING_REVALIDATION');
    assert.equal(after.projection.initial.recordedNotBeforeAt, resolvedAt.toISOString());
    assert.equal(after.attempts[0]?.intent?.manual?.actorPlatformAdminId, actor.id);
    assert.equal(after.attempts[0]?.message?.providerFailureCode, '190');
    assert.deepEqual(await db.usageReservation.findUniqueOrThrow({ where: { id: fixture.reservation.id } }), reservationBeforeRead);
    assert.equal(await db.usageEvent.count({ where: { shopId: fixture.shop.id } }), 2);
    assert.equal(await db.recoveryOutreachAttempt.count({ where: { checkoutRecoveryId: fixture.recovery.id } }), 1);
  });
}
