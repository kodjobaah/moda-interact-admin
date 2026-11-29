import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { executeRetryRepairRelease } from "../../src/lib/admin/recovery-retry-repair-resolution.ts";
import { executeRetryReviewResolution } from "../../src/lib/admin/recovery-retry-review-resolution.ts";

const failedAt = new Date("2026-11-28T10:00:00Z");
const now = new Date("2026-11-28T11:00:00Z");
const principal = { id: "admin-1", developmentBypass: false };
const input = {
  intentId: "intent-1",
  recoveryId: "recovery-1",
  expectedProviderFailureCode: "190",
  evidenceReference: "incident-1",
  reason: "Replacement credentials verified",
};
function fixture() {
  const audit: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const actor = { active: true, role: "ADMIN" };
  const intent = {
    id: input.intentId,
    policy: "REPAIR_REQUIRED",
    providerFailureCode: "190",
    cancelledAt: null as Date | null,
    notBeforeAt: null as Date | null,
    expectedGeneration: 1,
    expectedLastExternalActivityAt: failedAt,
    updatedAt: failedAt,
    automaticRepairEvidence: [] as { id: string }[],
    repairResolution: null as null | {
      disposition: string;
      actorPlatformAdminId: string;
      providerFailureCode: string;
      evidenceReference: string;
      reason: string;
      resolvedAt: Date;
    },
    failedMessage: {
      id: "message-1",
      direction: "OUTBOUND",
      senderType: "AUTOMATION",
      status: "FAILED",
      providerMessageId: "wamid-test",
      providerFailureCode: "190",
      dispatchProviderAccountId: "101",
      dispatchProviderPhoneNumberId: "202",
      failedAt,
      deliveredAt: null as Date | null,
      readAt: null as Date | null,
      conversationId: "conversation-1",
    },
    failedAttempt: {
      status: "FAILED",
      initiatedBy: null,
      customerRespondedAt: null,
      outboundMessageId: "message-1",
      checkoutRecovery: {
        id: input.recoveryId,
        generation: 1,
        lastExternalActivityAt: failedAt,
        status: "MESSAGE_SENT",
        completedAt: null,
        expiredAt: null,
        admissionBlockReason: null,
        conversation: {
          id: "conversation-1",
          controlMode: "AI",
          inboundVersion: 0,
          lastInboundAt: null,
        },
      },
    },
  };
  let casCount = 1;
  let failInsert: Error | undefined;
  const tx = {
    platformAdmin: { findUnique: async () => actor },
    recoveryOutreachRetryIntent: {
      findUnique: async () => intent,
      updateMany: async (args: Record<string, unknown>) => {
        updates.push(args);
        return { count: casCount };
      },
    },
    recoveryOutreachRetryRepairResolution: {
      create: async (args: { data: Record<string, unknown> }) => {
        if (failInsert) throw failInsert;
        audit.push(args.data);
      },
    },
  };
  const db = {
    $transaction: async (
      fn: (client: typeof tx) => Promise<unknown>,
      options: unknown,
    ) => {
      assert.deepEqual(options, { isolationLevel: "Serializable" });
      return fn(tx);
    },
  } as unknown as Pick<PrismaClient, "$transaction">;
  return {
    db,
    intent,
    actor,
    audit,
    updates,
    conflict: () => {
      casCount = 0;
    },
    fail: (error: Error) => {
      failInsert = error;
    },
  };
}

test("records one matching audit and CAS release without changing policy", async () => {
  const f = fixture();
  assert.deepEqual(
    await executeRetryRepairRelease(f.db, principal, input, () => now),
    { kind: "released", notBeforeAt: now },
  );
  assert.deepEqual(f.audit, [
    {
      intentId: input.intentId,
      actorPlatformAdminId: principal.id,
      providerFailureCode: "190",
      evidenceReference: input.evidenceReference,
      reason: input.reason,
      resolvedAt: now,
    },
  ]);
  assert.deepEqual(f.updates[0]?.data, { notBeforeAt: now });
  f.intent.notBeforeAt = now;
  f.intent.repairResolution = {
    disposition: "REPAIR_VERIFIED",
    actorPlatformAdminId: principal.id,
    providerFailureCode: "190",
    evidenceReference: input.evidenceReference,
    reason: input.reason,
    resolvedAt: now,
  };
  assert.deepEqual(
    await executeRetryRepairRelease(
      f.db,
      principal,
      input,
      () => new Date(now.getTime() + 1000),
    ),
    { kind: "existing", notBeforeAt: now },
  );
  assert.equal(f.audit.length, 1);
  assert.equal(f.updates.length, 1);
  await assert.rejects(
    executeRetryRepairRelease(f.db, principal, {
      ...input,
      reason: "different evidence",
    }),
    /already recorded/,
  );
});
test("fails closed for permanent, marketing, unresolved review or timed policies", async () => {
  for (const policy of [
    "DO_NOT_RETRY",
    "PROVIDER_POLICY_HOLD",
    "REVIEW_REQUIRED",
    "AFTER_COOLDOWN",
  ]) {
    const f = fixture();
    f.intent.policy = policy;
    await assert.rejects(
      executeRetryRepairRelease(f.db, principal, input),
      /changed/,
    );
    assert.equal(f.updates.length, 0);
  }
  for (const code of ["131021", "131026", "131050", "131049"]) {
    const f = fixture();
    f.intent.providerFailureCode = code;
    f.intent.failedMessage.providerFailureCode = code;
    await assert.rejects(
      executeRetryRepairRelease(f.db, principal, {
        ...input,
        expectedProviderFailureCode: code,
      }),
      /changed/,
    );
    assert.equal(f.audit.length, 0);
  }
});
test("requires an active real administrator and verified evidence reference", async () => {
  const f = fixture();
  await assert.rejects(
    executeRetryRepairRelease(
      f.db,
      { ...principal, developmentBypass: true },
      input,
    ),
    /provisioned/,
  );
  await assert.rejects(
    executeRetryRepairRelease(f.db, principal, {
      ...input,
      evidenceReference: " ",
    }),
    /evidence/,
  );
  f.actor.active = false;
  await assert.rejects(
    executeRetryRepairRelease(f.db, principal, input),
    /authorization/,
  );
  assert.equal(f.updates.length, 0);
});
test("does not release a changed checkout, positive receipt, cancellation or customer response", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => {
      f.intent.failedAttempt.checkoutRecovery.generation++;
    },
    (f: ReturnType<typeof fixture>) => {
      f.intent.failedMessage.deliveredAt = now;
    },
    (f: ReturnType<typeof fixture>) => {
      f.intent.cancelledAt = now;
    },
    (f: ReturnType<typeof fixture>) => {
      f.intent.failedAttempt.checkoutRecovery.conversation.inboundVersion++;
    },
  ]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(executeRetryRepairRelease(f.db, principal, input));
    assert.equal(f.updates.length, 0);
  }
});
test("compare-and-set conflict writes no audit; database insert failure propagates", async () => {
  const f = fixture();
  f.conflict();
  await assert.rejects(
    executeRetryRepairRelease(f.db, principal, input, () => now),
    /changed/,
  );
  assert.equal(f.audit.length, 0);
  const g = fixture();
  const error = new Error("database insert failed");
  g.fail(error);
  await assert.rejects(
    executeRetryRepairRelease(g.db, principal, input, () => now),
    (e) => e === error,
  );
});

test("manual repair remains available after automatic evidence was recorded", async () => {
  const f = fixture();
  f.intent.notBeforeAt = now;
  f.intent.automaticRepairEvidence.push({ id: "proof" });
  const later = new Date(now.getTime() + 1000);
  assert.deepEqual(
    await executeRetryRepairRelease(f.db, principal, input, () => later),
    { kind: "released", notBeforeAt: later },
  );
  assert.equal(f.audit.length, 1);
});
const reviewInput = {
  ...input,
  expectedProviderFailureCode: "999999",
  evidenceReference: "provider-case",
  reason: "Verified provider classification",
  disposition: "REVIEW_TEMPORARY" as const,
};
function reviewFixture() {
  const f = fixture();
  f.intent.policy = "REVIEW_REQUIRED";
  f.intent.providerFailureCode = "999999";
  f.intent.failedMessage.providerFailureCode = "999999";
  return f;
}
test("unknown code review records an audited temporary decision without rewriting the code", async () => {
  const f = reviewFixture();
  assert.deepEqual(
    await executeRetryReviewResolution(f.db, principal, reviewInput, () => now),
    { kind: "recorded", policy: "REVIEW_REQUIRED", notBeforeAt: now },
  );
  assert.deepEqual(f.audit[0], {
    intentId: input.intentId,
    actorPlatformAdminId: principal.id,
    providerFailureCode: "999999",
    evidenceReference: "provider-case",
    reason: "Verified provider classification",
    disposition: "REVIEW_TEMPORARY",
    resolvedAt: now,
  });
  assert.deepEqual(f.updates[0]?.data, {
    policy: "REVIEW_REQUIRED",
    notBeforeAt: now,
  });
  f.intent.notBeforeAt = now;
  f.intent.repairResolution = { ...f.audit[0] } as NonNullable<
    typeof f.intent.repairResolution
  >;
  assert.deepEqual(
    await executeRetryReviewResolution(f.db, principal, reviewInput, () => now),
    { kind: "existing", policy: "REVIEW_REQUIRED", notBeforeAt: now },
  );
  assert.equal(f.audit.length, 1);
});
test("explicit terminal review never produces a retry date or permits a later temporary review", async () => {
  const f = reviewFixture();
  const terminal = { ...reviewInput, disposition: "REVIEW_TERMINAL" as const };
  assert.deepEqual(
    await executeRetryReviewResolution(f.db, principal, terminal, () => now),
    { kind: "recorded", policy: "DO_NOT_RETRY", notBeforeAt: null },
  );
  assert.deepEqual(f.updates[0]?.data, {
    policy: "DO_NOT_RETRY",
    notBeforeAt: null,
  });
  f.intent.policy = "DO_NOT_RETRY";
  f.intent.repairResolution = { ...f.audit[0] } as NonNullable<
    typeof f.intent.repairResolution
  >;
  await assert.rejects(
    executeRetryReviewResolution(f.db, principal, reviewInput, () => now),
    /already recorded/,
  );
  assert.equal(f.audit.length, 1);
});
test("known codes, missing code, unverified actors and conflicting delivery evidence are not reviewed", async () => {
  for (const code of [
    "",
    "131050",
    "131026",
    "131021",
    "131049",
    "190",
    "131016",
    "132001",
  ]) {
    const f = reviewFixture();
    f.intent.providerFailureCode = code;
    f.intent.failedMessage.providerFailureCode = code;
    await assert.rejects(
      executeRetryReviewResolution(
        f.db,
        principal,
        { ...reviewInput, expectedProviderFailureCode: code },
        () => now,
      ),
      /unknown provider code/,
    );
    assert.equal(f.audit.length, 0);
  }
  const f = reviewFixture();
  f.intent.failedMessage.deliveredAt = now;
  await assert.rejects(
    executeRetryReviewResolution(f.db, principal, reviewInput, () => now),
    /no longer eligible/,
  );
  const g = reviewFixture();
  g.actor.active = false;
  await assert.rejects(
    executeRetryReviewResolution(g.db, principal, reviewInput, () => now),
    /authorization/,
  );
});

test("bulk release checks actual persisted sender scope and original code inside the transaction", async () => {
  const scoped = {
    ...input,
    bulkScope: { providerAccountId: "101", providerPhoneNumberId: "202" },
    expectedIntentUpdatedAt: failedAt.toISOString(),
  };
  const f = fixture();
  assert.deepEqual(
    await executeRetryRepairRelease(f.db, principal, scoped, () => now),
    { kind: "released", notBeforeAt: now },
  );
  assert.equal(f.audit.length, 1);
  for (const change of [
    (g: ReturnType<typeof fixture>) => {
      g.intent.failedMessage.dispatchProviderAccountId = "999";
    },
    (g: ReturnType<typeof fixture>) => {
      g.intent.failedMessage.dispatchProviderPhoneNumberId = "999";
    },
    (g: ReturnType<typeof fixture>) => {
      g.intent.updatedAt = now;
    },
  ]) {
    const g = fixture();
    change(g);
    await assert.rejects(
      executeRetryRepairRelease(g.db, principal, scoped, () => now),
      /scope|changed/,
    );
    assert.equal(g.audit.length, 0);
    assert.equal(g.updates.length, 0);
  }
  const h = fixture();
  h.intent.providerFailureCode = "132001";
  h.intent.failedMessage.providerFailureCode = "132001";
  await assert.rejects(
    executeRetryRepairRelease(
      h.db,
      principal,
      { ...scoped, expectedProviderFailureCode: "132001" },
      () => now,
    ),
    /scope/,
  );
  assert.equal(h.audit.length, 0);
});
test("stale review version and bulk review are rejected before mutation", async () => {
  const f = reviewFixture();
  f.intent.updatedAt = now;
  await assert.rejects(
    executeRetryReviewResolution(
      f.db,
      principal,
      { ...reviewInput, expectedIntentUpdatedAt: failedAt.toISOString() },
      () => now,
    ),
    /changed/,
  );
  await assert.rejects(
    executeRetryReviewResolution(
      f.db,
      principal,
      {
        ...reviewInput,
        bulkScope: { providerAccountId: "101", providerPhoneNumberId: "202" },
      },
      () => now,
    ),
    /unknown provider code/,
  );
  assert.equal(f.audit.length, 0);
  assert.equal(f.updates.length, 0);
});
test("identical replay remains idempotent even when the original form version is stale", async () => {
  const f = fixture();
  const submitted = {
    ...input,
    expectedIntentUpdatedAt: failedAt.toISOString(),
  };
  await executeRetryRepairRelease(f.db, principal, submitted, () => now);
  f.intent.updatedAt = now;
  f.intent.notBeforeAt = now;
  f.intent.repairResolution = {
    disposition: "REPAIR_VERIFIED",
    ...f.audit[0],
  } as NonNullable<typeof f.intent.repairResolution>;
  assert.deepEqual(
    await executeRetryRepairRelease(f.db, principal, submitted, () => now),
    { kind: "existing", notBeforeAt: now },
  );
  assert.equal(f.audit.length, 1);
  assert.equal(f.updates.length, 1);
});
