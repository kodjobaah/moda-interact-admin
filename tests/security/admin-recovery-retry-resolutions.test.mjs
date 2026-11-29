import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  loadPolicyModule,
  createComponentHarness,
  findElement,
  elementText,
} from "../unit/helpers/commerce-model-policy-module-harness.mjs";
const repairModule = loadPolicyModule(
  "src/lib/admin/recovery-retry-repair-resolution.ts",
  {},
);
const formModule = loadPolicyModule(
  "src/lib/admin/recovery-retry-resolution-form.ts",
  {},
);
const reviewModule = loadPolicyModule(
  "src/lib/admin/recovery-retry-review-resolution.ts",
  {
    "./recovery-retry-repair-resolution.ts": repairModule,
  },
);
const batchModule = loadPolicyModule(
  "src/lib/admin/recovery-retry-resolution-batch.ts",
  {
    "./recovery-retry-repair-resolution.ts": repairModule,
    "./recovery-retry-resolution-form.ts": formModule,
  },
);
const { RetryRepairReleaseConflict } = repairModule;

const actionPath = "src/app/actions/recovery-retry-resolutions.ts";
const readerPath = "src/lib/admin/recovery-retry-resolution-reader.ts";
const panelPath = "src/components/admin/recovery-retry-resolution-panel.tsx";
const version = "2026-11-28T10:00:00.000Z";
const date = new Date(version);
const target = (id = "1") => ({
  intentId: `intent-${id}`,
  recoveryId: `recovery-${id}`,
  expectedProviderFailureCode: "190",
  expectedIntentUpdatedAt: version,
  providerAccountId: "101",
  providerPhoneNumberId: "202",
});
function makeForm(targets = [target()]) {
  const form = new FormData();
  form.set("operation", "REPAIR_VERIFIED");
  form.set("reason", "Verified repair");
  form.set("evidenceReference", "incident-1");
  form.set("verified", "yes");
  targets.forEach((value) => form.append("target", JSON.stringify(value)));
  return form;
}
function actionFixture({
  principal = { id: "admin-1", role: "ADMIN", developmentBypass: false },
  unauthorized = false,
} = {}) {
  const calls = [];
  const revalidated = [];
  const module = loadPolicyModule(actionPath, {
    "next/cache": { revalidatePath: (path) => revalidated.push(path) },
    "@/lib/auth/platform-admin": {
      requirePlatformAdminMutation: async () => {
        if (unauthorized) throw new Error("auth required");
        return principal;
      },
    },
    "@/lib/admin/recovery-retry-repair-release": {
      releaseVerifiedRecoveryRetryRepair: async (input) => {
        calls.push(input);
        if (input.intentId === "intent-2")
          throw new RetryRepairReleaseConflict();
        return { kind: "released" };
      },
      recordVerifiedRecoveryRetryReview: async (input) => {
        calls.push(input);
        return { kind: "recorded" };
      },
    },
    "@/lib/admin/recovery-retry-resolution-batch": batchModule,
    "@/lib/admin/recovery-retry-resolution-form": formModule,
  });
  return {
    action: module.recordRecoveryRetryResolutionAction,
    calls,
    revalidated,
  };
}

test("server action authenticates before parsing or performing mutations; development bypass cannot record evidence", async () => {
  const denied = actionFixture({ unauthorized: true });
  await assert.rejects(denied.action(null, makeForm()), /auth required/);
  assert.equal(denied.calls.length, 0);
  for (const principal of [
    { id: "dev", role: "SUPER_ADMIN", developmentBypass: true },
    { id: "other", role: "OTHER", developmentBypass: false },
  ]) {
    const fixture = actionFixture({ principal });
    assert.deepEqual(await fixture.action(null, makeForm()), {
      code: "FORBIDDEN",
      results: [],
    });
    assert.equal(fixture.calls.length, 0);
    assert.equal(fixture.revalidated.length, 0);
  }
});
test("invalid or forged operation does not reach a mutation adapter", async () => {
  const fixture = actionFixture();
  const form = makeForm();
  form.set("operation", "DO_NOT_RETRY_OVERRIDE");
  assert.deepEqual(await fixture.action(null, form), {
    code: "INVALID",
    results: [],
  });
  assert.equal(fixture.calls.length, 0);
  assert.equal(fixture.revalidated.length, 0);
});
test("authenticated bulk action returns per-intent outcomes and refreshes the resolution page", async () => {
  const fixture = actionFixture();
  const form = makeForm([target(), target("2")]);
  form.set("actorPlatformAdminId", "forged");
  form.set("notBeforeAt", "1970-01-01");
  assert.deepEqual(await fixture.action(null, form), {
    code: "RESULTS",
    results: [
      { intentId: "intent-1", code: "RECORDED" },
      { intentId: "intent-2", code: "STALE" },
    ],
  });
  assert.deepEqual(fixture.revalidated, [
    "/system-controls/recovery-retry-resolutions",
  ]);
  assert.equal(fixture.calls.length, 2);
  assert.deepEqual(fixture.calls[0].bulkScope, {
    providerAccountId: "101",
    providerPhoneNumberId: "202",
  });
  assert.equal("actorPlatformAdminId" in fixture.calls[0], false);
  assert.equal("notBeforeAt" in fixture.calls[0], false);
});

function stored(id = "1") {
  return {
    id: `intent-${id}`,
    policy: "REPAIR_REQUIRED",
    providerFailureCode: "190",
    updatedAt: date,
    notBeforeAt: null,
    cancelledAt: null,
    expectedGeneration: 1,
    expectedLastExternalActivityAt: date,
    failedMessage: {
      id: `message-${id}`,
      status: "FAILED",
      direction: "OUTBOUND",
      senderType: "AUTOMATION",
      providerMessageId: "wamid-private",
      failedAt: date,
      deliveredAt: null,
      readAt: null,
      providerFailureCode: "190",
      dispatchProviderAccountId: "101",
      dispatchProviderPhoneNumberId: "202",
      conversationId: "conversation",
      text: "private message body",
    },
    failedAttempt: {
      id: `attempt-${id}`,
      outboundMessageId: `message-${id}`,
      sequence: 1,
      trigger: "INITIAL",
      status: "FAILED",
      initiatedBy: null,
      customerRespondedAt: null,
      recipient: "private recipient",
      checkoutRecovery: {
        id: `recovery-${id}`,
        generation: 1,
        status: "MESSAGE_SENT",
        lastExternalActivityAt: date,
        completedAt: null,
        expiredAt: null,
        admissionBlockReason: null,
        shop: { domain: "merchant.example", platform: "SHOPIFY" },
        conversation: {
          id: "conversation",
          controlMode: "AI",
          inboundVersion: 0,
          lastInboundAt: null,
        },
      },
    },
    repairResolution: null,
    automaticRepairEvidence: [],
    _count: { automaticRepairEvidence: 0 },
  };
}
function readerFixture(
  rows,
  { unauthorized = false, developmentBypass = false, failure = null } = {},
) {
  const calls = [];
  const logs = [];
  const module = loadPolicyModule(readerPath, {
    "server-only": {},
    "@modainteract/moda-interact-shared/logging": {
      createLogger: () => ({ error: (...args) => logs.push(args) }),
    },
    "../auth/environment": { resolveDeploymentEnvironmentName: () => "test" },
    "../auth/platform-admin": {
      requirePlatformAdminRead: async () => {
        if (unauthorized) throw new Error("auth required");
        return { role: "ADMIN", developmentBypass };
      },
    },
    "../prisma": {
      prisma: {
        recoveryOutreachRetryIntent: {
          findMany: async (args) => {
            calls.push(args);
            if (failure) throw failure;
            return rows;
          },
        },
      },
    },
    "./recovery-retry-review-resolution": reviewModule,
    "./recovery-retry-resolution-form": formModule,
  });
  return { read: module.readRecoveryRetryResolutions, calls, logs };
}
test("reader authenticates before lookup and refuses invalid recovery IDs instead of widening the query", async () => {
  const denied = readerFixture([], { unauthorized: true });
  await assert.rejects(denied.read({}), /auth required/);
  assert.equal(denied.calls.length, 0);
  const fixture = readerFixture([]);
  const result = await fixture.read({ recoveryId: "invalid recovery ID" });
  assert.equal(result.invalidRecoveryId, true);
  assert.equal(fixture.calls.length, 0);
});
test("reader is bounded, filters by exact recovery and cursor, projects no recipient or provider message body", async () => {
  const fixture = readerFixture(
    Array.from({ length: 26 }, (_, i) => stored(String(26 - i))),
  );
  const result = await fixture.read({
    recoveryId: "recovery-1",
    cursor: "intent-30",
  });
  assert.equal(result.rows.length, 25);
  assert.equal(result.nextCursor, "intent-2");
  assert.deepEqual(fixture.calls[0].where, {
    policy: { in: ["REPAIR_REQUIRED", "REVIEW_REQUIRED"] },
    cancelledAt: null,
    repairResolution: { is: null },
    failedAttempt: { checkoutRecoveryId: "recovery-1" },
    id: { lt: "intent-30" },
  });
  assert.equal(fixture.calls[0].take, 26);
  assert.equal(fixture.calls[0].select.automaticRepairEvidence.take, 3);
  assert.equal(
    "recipient" in fixture.calls[0].select.failedAttempt.select,
    false,
  );
  assert.doesNotMatch(JSON.stringify(result), /private|wamid/);
});
test("reader exposes only matching unresolved repair or unknown-code review actions", async () => {
  const repair = stored("1");
  const review = stored("2");
  review.policy = "REVIEW_REQUIRED";
  review.providerFailureCode = "999999";
  review.failedMessage.providerFailureCode = "999999";
  const permanent = stored("3");
  permanent.policy = "DO_NOT_RETRY";
  const marketing = stored("4");
  marketing.policy = "PROVIDER_POLICY_HOLD";
  const changed = stored("5");
  changed.failedAttempt.checkoutRecovery.generation = 2;
  const delivered = stored("6");
  delivered.failedMessage.deliveredAt = date;
  const knownReview = stored("7");
  knownReview.policy = "REVIEW_REQUIRED";
  const cancelled = stored("8");
  cancelled.cancelledAt = date;
  const fixture = readerFixture([
    repair,
    review,
    permanent,
    marketing,
    changed,
    delivered,
    knownReview,
    cancelled,
  ]);
  const result = await fixture.read({ view: "all" });
  assert.deepEqual(fixture.calls[0].where, {});
  assert.deepEqual(
    result.rows.map((row) => row.resolution?.action ?? null),
    ["repair", "review", null, null, null, null, null, null],
  );
});
test("audit projection retains manual and recent automatic evidence but disables a recorded manual action", async () => {
  const row = stored();
  row.notBeforeAt = date;
  row.repairResolution = {
    actorPlatformAdminId: "admin-1",
    disposition: "REPAIR_VERIFIED",
    providerFailureCode: "190",
    evidenceReference: "incident-1",
    reason: "Verified repair",
    resolvedAt: date,
  };
  row.automaticRepairEvidence = [
    {
      id: "auto-1",
      configurationId: "default",
      configurationVersion: 2,
      configurationUpdatedAt: date,
      evidenceMessageId: "message-evidence",
      evidenceReceiptId: "receipt-evidence",
      resolvedAt: date,
    },
  ];
  row._count.automaticRepairEvidence = 4;
  const fixture = readerFixture([row], { developmentBypass: true });
  const result = await fixture.read({ view: "all" });
  assert.equal(result.canMutate, false);
  assert.equal(result.rows[0].resolution, null);
  assert.equal(result.rows[0].manual.resolvedAt, version);
  assert.equal(result.rows[0].automatic[0].resolvedAt, version);
  assert.equal(result.rows[0].automaticCount, 4);
});
test("reader logs and propagates the original database error", async () => {
  const error = new Error("database disconnected");
  const fixture = readerFixture([], { failure: error });
  await assert.rejects(fixture.read({}), (actual) => actual === error);
  assert.deepEqual(fixture.logs, [
    ["admin.recovery_delivery_retry.resolution_read_failed", { error }],
  ]);
});

test("Admin panel exposes no mutation controls to a read-only administrator and restricts mixed selection", async () => {
  const first = stored("1");
  const second = stored("2");
  second.failedMessage.dispatchProviderPhoneNumberId = "303";
  const { rows } = await readerFixture([first, second]).read({});
  const h = createComponentHarness();
  const module = loadPolicyModule(panelPath, {
    react: { ...h.react, useActionState: () => [null, () => {}, false] },
    "react/jsx-runtime": h.jsxRuntime,
    "@/i18n": { adminI18n: { t: (key) => key } },
    "@/app/actions/recovery-retry-resolutions": {
      recordRecoveryRetryResolutionAction: () => {},
    },
    "@/lib/admin/recovery-retry-resolution-form": formModule,
    "./recovery-retry-resolution-audit": { RetryResolutionAudit: () => null },
  });
  const Panel = module.RecoveryRetryResolutionPanel;
  const readOnly = h.render(Panel, { rows, canMutate: false });
  assert.equal(
    findElement(readOnly, (el) => el.type === "fieldset"),
    undefined,
  );
  assert.ok(
    findElement(
      readOnly,
      (el) => el.type === "input" && el.props.type === "checkbox",
    ).props.disabled,
  );
  const render = () => h.render(Panel, { rows, canMutate: true });
  const select = (id) =>
    findElement(
      render(),
      (el) =>
        el.type === "input" &&
        el.props["aria-label"] === `retryResolution.select ${id}`,
    );
  select("intent-1").props.onChange({ target: { checked: true } });
  assert.equal(
    findElement(
      render(),
      (el) => el.type === "button" && el.props.type === "submit",
    ).props.disabled,
    false,
  );
  select("intent-2").props.onChange({ target: { checked: true } });
  assert.equal(
    findElement(
      render(),
      (el) => el.type === "button" && el.props.type === "submit",
    ).props.disabled,
    true,
  );
  assert.match(elementText(render()), /retryResolution.invalidSelection/);
});

test("all new UI catalogue keys are registered and navigation is reachable from recovery details", () => {
  const en = JSON.parse(readFileSync("src/i18n/locales/en.json", "utf8"));
  const required = readFileSync("src/i18n/required-keys.ts", "utf8");
  for (const key of Object.keys(en).filter(
    (key) =>
      key.startsWith("retryResolution.") ||
      key === "nav.recoveryRetryResolutions",
  ))
    assert.ok(required.includes(`"${key}"`), key);
  for (const path of [
    panelPath,
    "src/components/admin/recovery-retry-resolution-audit.tsx",
  ]) {
    const source = readFileSync(path, "utf8");
    for (const match of source.matchAll(/\bt\('([A-Za-z.]+)'\)/g))
      assert.ok(en[`retryResolution.${match[1]}`], match[1]);
  }
  for (const path of [
    "src/components/admin/sidebar.tsx",
    "src/components/admin/recovery-drawer.tsx",
  ])
    assert.match(
      readFileSync(path, "utf8"),
      /\/system-controls\/recovery-retry-resolutions/,
    );
});
