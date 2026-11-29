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
const projection = loadPolicyModule(`${dir}monitor-projection.ts`, {});
const {
  normalizeRetryMonitorView,
  projectFailureMonitorRow,
  matchesMonitorView,
  parseMonitorCursor,
  recoveryDeliveryHref,
  MONITOR_SCAN_SIZE,
} = projection;
const at = new Date("2026-11-28T11:22:39.000Z");
const now = new Date("2026-11-29T09:00:00.000Z");
const due = "2026-11-29T11:22:39.000Z";
const candidate = (
  id = "attempt",
  recoveryId = "recovery",
  platform = "SHOPIFY",
  sequence = 1,
) => ({
  id,
  checkoutRecoveryId: recoveryId,
  sequence,
  trigger: "INITIAL",
  outboundMessageId: `message-${id}`,
  outboundMessage: { id: `message-${id}`, failedAt: at },
  checkoutRecovery: {
    id: recoveryId,
    shopId: `shop-${recoveryId}`,
    shop: { domain: `${recoveryId}.example.invalid`, platform },
  },
});
const emptySlot = () => ({
  state: "MISSING",
  history: [],
  currentSequence: null,
  retryStatus: "NONE",
  recordedNotBeforeAt: null,
  additionalAttemptsRecorded: 0,
  additionalAttemptsRemaining: null,
});
const failedHistory = (c, credit = "RESTORED_SPENDABLE") => ({
  sequence: c.sequence,
  retry: c.sequence >= 3,
  deliveryState: "FAILED",
  failedAt: at.toISOString(),
  credit: {
    state: credit,
    compensatedAt: credit === "RESTORED_SPENDABLE" ? at.toISOString() : null,
  },
});
const makeData = (
  c,
  {
    status = "COOLDOWN",
    intent = true,
    successor,
    credit,
    extraCandidates = [],
  } = {},
) => {
  const current = successor
    ? {
        sequence: 3,
        retry: true,
        deliveryState: successor,
        credit: { state: "DEBIT_RECORDED", compensatedAt: null },
      }
    : null;
  const candidates = [c, ...extraCandidates];
  return {
    observedAt: now.toISOString(),
    projection: {
      recoveryId: c.checkoutRecoveryId,
      initial: {
        state: "CURRENT",
        retryStatus: status,
        currentSequence: current?.sequence ?? c.sequence,
        recordedNotBeforeAt:
          status === "COOLDOWN" || status === "AWAITING_REVALIDATION"
            ? due
            : null,
        additionalAttemptsRecorded: current ? 1 : 0,
        additionalAttemptsRemaining: current ? 2 : 3,
        history: [
          ...candidates.map((item) => failedHistory(item, credit)),
          ...(current ? [current] : []),
        ],
      },
      followUp: emptySlot(),
    },
    attempts: candidates.map((item) => ({
      id: item.id,
      sequence: item.sequence,
      trigger: item.trigger,
      message: {
        id: item.outboundMessageId,
        status: "FAILED",
        providerFailureCode: "131049",
        raw: "private provider payload",
      },
      intent: intent
        ? { policy: "PROVIDER_POLICY_HOLD", private: "private audit" }
        : null,
      intentIntegrityConflict: false,
    })),
  };
};

test("monitoring defaults to all confirmed failures; old repair and history URLs retain their meaning", () => {
  assert.equal(normalizeRetryMonitorView(undefined), "failures");
  assert.equal(normalizeRetryMonitorView("unknown-filter"), "failures");
  for (const view of [...projection.MONITOR_VIEWS, "held", "all"])
    assert.equal(normalizeRetryMonitorView(view), view);
});

for (const platform of ["SHOPIFY", "WOOCOMMERCE"])
  test(`${platform}: historical failure without intent remains visible and attributable`, () => {
    const c = candidate("historical", "recovery", platform);
    const row = projectFailureMonitorRow(
      c,
      makeData(c, { status: "NOT_RECORDED", intent: false }),
    );
    assert.equal(row.assessment, "NOT_RECORDED");
    assert.equal(row.hasIntent, false);
    assert.equal(row.policy, null);
    assert.equal(row.credit.state, "RESTORED_SPENDABLE");
    assert.equal(row.failureCode, "131049");
    assert.equal(matchesMonitorView(row, "failures"), true);
    assert.equal(matchesMonitorView(row, "not-recorded"), true);
    assert.equal(matchesMonitorView(row, "repair"), false);
    assert.doesNotMatch(
      JSON.stringify(row),
      /private provider payload|private audit/,
    );
  });

test("confirmed successor delivery is different from provider acceptance and from the other outreach slot", () => {
  const c = candidate();
  for (const state of ["DELIVERED", "READ"]) {
    const row = projectFailureMonitorRow(
      c,
      makeData(c, { successor: state, status: "NONE" }),
    );
    assert.equal(row.assessment, "SUCCESSFULLY_RETRIED");
    assert.equal(row.additionalAttemptsRecorded, 1);
    assert.equal(row.additionalAttemptsRemaining, 2);
    assert.equal(row.credit.state, "RESTORED_SPENDABLE"); // failed attempt, not successor's debit
    assert.equal(matchesMonitorView(row, "retried"), true);
  }
  const accepted = projectFailureMonitorRow(
    c,
    makeData(c, { successor: "PROVIDER_ACCEPTED", status: "NONE" }),
  );
  assert.equal(accepted.assessment, "RETRY_ACCEPTED");
  assert.equal(matchesMonitorView(accepted, "retried"), false);
  const data = makeData(c);
  data.projection.followUp = makeData(c, {
    successor: "DELIVERED",
  }).projection.initial;
  assert.equal(projectFailureMonitorRow(c, data).assessment, "COOLDOWN");
});

test("every derived filter matches recorded state, not the failed attempt's stored policy", () => {
  const c = candidate();
  const mappings = {
    COOLDOWN: "cooldown",
    AWAITING_REVALIDATION: "awaiting",
    RETRY_PREPARED: "awaiting",
    REPAIR_REQUIRED: "repair",
    REVIEW_REQUIRED: "review",
    EXHAUSTED: "exhausted",
    SUPERSEDED: "closed",
    CANCELLED: "closed",
    RECOVERY_CLOSED: "closed",
    CUSTOMER_RESPONDED: "closed",
    CONTACT_RESTRICTED: "closed",
    HUMAN_CONTROL: "closed",
    OUTCOME_UNKNOWN: "unknown",
    CONFIGURATION_UNAVAILABLE: "unknown",
  };
  for (const [status, view] of Object.entries(mappings)) {
    const row = projectFailureMonitorRow(c, makeData(c, { status }));
    assert.equal(row.policy, "PROVIDER_POLICY_HOLD");
    assert.equal(matchesMonitorView(row, view), true, status);
    assert.equal(matchesMonitorView(row, "failures"), true, status);
    assert.equal(matchesMonitorView(row, "retried"), false, status);
  }
  const permanent = projectFailureMonitorRow(
    c,
    makeData(c, { status: "DO_NOT_RETRY" }),
  );
  assert.equal(matchesMonitorView(permanent, "awaiting"), false);
  const historical = projectFailureMonitorRow(
    c,
    makeData(c, { status: "RECOVERY_CLOSED", intent: false }),
  );
  assert.equal(matchesMonitorView(historical, "not-recorded"), true);
});

test("contradictory owner, lineage, message and failure timestamp withhold credit and retry evidence", () => {
  const c = candidate();
  for (const change of [
    (data) => {
      data.projection.recoveryId = "wrong";
    },
    (data) => {
      data.projection.initial.state = "CONFLICT";
    },
    (data) => {
      data.projection.initial.history[0].failedAt = now.toISOString();
    },
    (data) => {
      data.attempts[0].message.id = "wrong";
    },
    (data) => {
      data.attempts[0].intentIntegrityConflict = true;
    },
    (data) => {
      data.attempts[0].message.status = "DELIVERED";
    },
  ]) {
    const data = makeData(c);
    change(data);
    const row = projectFailureMonitorRow(c, data);
    assert.equal(row.assessment, "EVIDENCE_UNAVAILABLE");
    assert.equal(row.credit.state, "UNKNOWN");
    assert.equal(row.failureCode, null);
    assert.equal(row.recordedNotBeforeAt, null);
    assert.equal(row.hasIntent, null);
    assert.equal(matchesMonitorView(row, "unknown"), true);
  }
});

test("cursor validates an exact UTC timestamp and bounded attempt identity", () => {
  const value = `${at.toISOString()}~retry_attempt`;
  assert.deepEqual(parseMonitorCursor(value), {
    failedAt: at,
    attemptId: "retry_attempt",
  });
  for (const invalid of [
    undefined,
    "invalid",
    `${at.toISOString()}~a/b`,
    `${at.toISOString()}~a~b`,
    "2026-02-31T00:00:00.000Z~attempt",
    `${at.toISOString()}~${"a".repeat(192)}`,
  ])
    assert.equal(parseMonitorCursor(invalid), null);
});

function harness({
  candidates = [candidate()],
  failOwner,
  failQuery = false,
  unauthorized = false,
  wrongOwner = false,
} = {}) {
  const calls = [];
  const logs = [];
  const selector = { id: true };
  let active = 0;
  let maximum = 0;
  const db = {
    recoveryOutreachAttempt: {
      findMany: async (args) => {
        calls.push(["candidates", args]);
        if (failQuery) throw Error("original query error");
        return candidates;
      },
    },
    $transaction: async (fn, options) => {
      calls.push(["transaction", options]);
      active++;
      maximum = Math.max(maximum, active);
      try {
        return await fn({
          checkoutRecovery: {
            findFirst: async (args) => {
              calls.push(["owner", args]);
              const c = candidates.find(
                (row) => row.checkoutRecoveryId === args.where.id,
              );
              if (c.checkoutRecoveryId === failOwner)
                throw Error("original row error");
              return {
                ...c.checkoutRecovery,
                ...(wrongOwner ? { shopId: "foreign" } : {}),
              };
            },
          },
        });
      } finally {
        active--;
      }
    },
  };
  const read = loadPolicyModule(`${dir}monitor-read.ts`, {
    "./read.ts": {
      deliveryOwnerSelect: selector,
      RecoveryDeliveryIntegrityError: class extends Error {},
      readOwnedRecoveryDelivery: async (_tx, input) => {
        calls.push(["delivery", input]);
        const group = candidates.filter(
          (c) => c.checkoutRecoveryId === input.owner.id,
        );
        return makeData(group[0], {
          extraCandidates: group.slice(1),
          intent: false,
          status: "NOT_RECORDED",
        });
      },
    },
    "./monitor-projection.ts": projection,
  });
  const wrapper = loadPolicyModule(
    "src/lib/admin/recovery-delivery-monitor-reader.ts",
    {
      "server-only": {},
      "@modainteract/moda-interact-shared/logging": {
        createLogger: () => ({ error: (...args) => logs.push(args) }),
      },
      "../auth/environment": { resolveDeploymentEnvironmentName: () => "test" },
      "../auth/platform-admin": {
        requirePlatformAdminRead: async () => {
          calls.push(["auth"]);
          if (unauthorized) throw Error("denied");
        },
      },
      "../prisma": { prisma: db },
      "./recovery-delivery/monitor-read": read,
      "./recovery-delivery/monitor-projection": projection,
    },
  );
  return { ...wrapper, calls, logs, maximum: () => maximum };
}

test("authentication and malformed filters fail closed before database access", async () => {
  const denied = harness({ unauthorized: true });
  await assert.rejects(
    denied.readRecoveryDeliveryMonitoring({ view: "failures" }),
    /denied/,
  );
  assert.deepEqual(denied.calls, [["auth"]]);
  for (const input of [{ recoveryId: "a/b" }, { cursor: "bad" }]) {
    const f = harness();
    const data = await f.readRecoveryDeliveryMonitoring({
      view: "failures",
      ...input,
    });
    assert.ok(data.invalidCursor || data.invalidRecoveryId);
    assert.deepEqual(f.calls, [["auth"]]);
  }
});

test("candidate query is bounded and intent-independent, orders by failure time, and uses exact recovery scope", async () => {
  const f = harness();
  const data = await f.readRecoveryDeliveryMonitoring({
    view: "failures",
    recoveryId: "recovery",
    cursor: `${now.toISOString()}~last`,
  });
  assert.equal(data.rows.length, 1);
  const query = f.calls.find(([name]) => name === "candidates")[1];
  assert.equal(query.take, MONITOR_SCAN_SIZE + 1);
  assert.deepEqual(query.orderBy, [
    { outboundMessage: { failedAt: "desc" } },
    { id: "desc" },
  ]);
  assert.equal(query.where.checkoutRecoveryId, "recovery");
  assert.deepEqual(query.where.outboundMessage.is, {
    direction: "OUTBOUND",
    status: "FAILED",
    failedAt: { not: null },
    deliveredAt: null,
    readAt: null,
  });
  assert.equal(query.where.AND[0].OR.length, 3);
  assert.equal(query.where.AND[1].OR[1].id.lt, "last");
  assert.doesNotMatch(JSON.stringify(query.where), /deliveryRetryIntent/);
  assert.deepEqual(f.calls.find(([name]) => name === "transaction")[1], {
    isolationLevel: "RepeatableRead",
  });
  const request = f.calls.find(([name]) => name === "delivery")[1];
  assert.equal(request.includeReceipts, false);
  assert.equal(request.shopId, "shop-recovery");
});

test("empty filtered page advances over scanned candidates, not matched rows; grouping and concurrency are bounded", async () => {
  const candidates = Array.from({ length: MONITOR_SCAN_SIZE + 1 }, (_, index) =>
    candidate(
      `attempt-${index}`,
      `recovery-${Math.floor(index / 2)}`,
      "SHOPIFY",
      index % 2 === 0 ? 1 : 3,
    ),
  );
  const f = harness({ candidates });
  const page = await f.readRecoveryDeliveryMonitoring({ view: "repair" });
  assert.equal(page.rows.length, 0);
  assert.equal(page.scanned, MONITOR_SCAN_SIZE);
  assert.equal(
    page.nextCursor,
    `${at.toISOString()}~${candidates[MONITOR_SCAN_SIZE - 1].id}`,
  );
  assert.equal(
    f.calls.filter(([name]) => name === "transaction").length,
    Math.ceil(MONITOR_SCAN_SIZE / 2),
  );
  assert.ok(f.maximum() <= projection.MONITOR_READ_CONCURRENCY);
});

test("one row error does not conceal another recovery; original errors are logged and ownership is rechecked", async () => {
  const f = harness({
    candidates: [candidate("a", "first"), candidate("b", "second")],
    failOwner: "first",
  });
  const page = await f.readRecoveryDeliveryMonitoring({ view: "failures" });
  assert.equal(page.rows[0].assessment, "EVIDENCE_UNAVAILABLE");
  assert.equal(page.rows[1].assessment, "NOT_RECORDED");
  assert.equal(f.logs[0][0], "admin.recovery_delivery.monitor_row_failed");
  assert.equal(f.logs[0][1].error.message, "original row error");
  const foreign = harness({ wrongOwner: true });
  assert.equal(
    (await foreign.readRecoveryDeliveryMonitoring({ view: "failures" })).rows[0]
      .assessment,
    "EVIDENCE_UNAVAILABLE",
  );
  assert.equal(
    foreign.calls.some(([name]) => name === "delivery"),
    false,
  );
  const failed = harness({ failQuery: true });
  assert.equal(
    (await failed.readRecoveryDeliveryMonitoring({ view: "failures" }))
      .unavailable,
    true,
  );
  assert.equal(failed.logs[0][1].error.message, "original query error");
});

test("read-only monitor table renders credit, exact delivery link and sparse-page guidance", () => {
  const c = candidate();
  const row = projectFailureMonitorRow(c, makeData(c));
  const h = createComponentHarness();
  const mod = loadPolicyModule(
    "src/components/admin/recovery-delivery-monitor-table.tsx",
    {
      "react/jsx-runtime": h.jsxRuntime,
      "next/link": {
        __esModule: true,
        default: (props) => ({ type: "a", props }),
      },
      "@/i18n": { adminI18n: { t: (key) => key } },
      "@/lib/admin/recovery-delivery/monitor-projection": projection,
    },
  );
  const page = {
    rows: [row],
    scanned: 1,
    nextCursor: null,
    unavailable: false,
  };
  const output = h.render(mod.RecoveryDeliveryMonitorTable, { page });
  const value = elementText(output);
  for (const expected of [
    "131049",
    "PROVIDER_POLICY_HOLD",
    "deliveryMonitor.assessment.COOLDOWN",
    "deliveryMonitor.credit.RESTORED_SPENDABLE",
    "2026-11-29 11:22:39.000 UTC",
  ])
    assert.ok(value.includes(expected), expected);
  assert.equal(
    findElement(output, (element) =>
      ["form", "button", "input"].includes(element.type),
    ),
    undefined,
  );
  assert.equal(
    findElement(output, (element) => element.type === "a").props.href,
    recoveryDeliveryHref(row),
  );
  assert.equal(
    recoveryDeliveryHref(row),
    "/?tenant=shop-recovery&tab=logs&recoveryId=recovery&drawerTab=delivery",
  );
  assert.match(
    elementText(
      h.render(mod.RecoveryDeliveryMonitorTable, {
        page: { ...page, rows: [], nextCursor: "next" },
      }),
    ),
    /emptyMore/,
  );
  assert.match(
    elementText(
      h.render(mod.RecoveryDeliveryMonitorTable, {
        page: { ...page, unavailable: true },
      }),
    ),
    /unavailable/,
  );
});

test("all new localization keys, including every status and financial disposition, are registered", () => {
  const en = JSON.parse(readFileSync("src/i18n/locales/en.json", "utf8"));
  const required = readFileSync("src/i18n/required-keys.ts", "utf8");
  for (const key of Object.keys(en).filter((key) =>
    key.startsWith("deliveryMonitor."),
  ))
    assert.ok(required.includes(`"${key}"`), key);
  for (const view of projection.MONITOR_VIEWS)
    assert.ok(en[`deliveryMonitor.filter.${view}`]);
  const delivery = loadPolicyModule(`${dir}delivery-projection.ts`, {
    "./outreach-projection.ts": {},
    "./delivery-credit.ts": {},
  });
  const credit = loadPolicyModule(`${dir}delivery-credit.ts`, {});
  for (const status of [
    ...delivery.RETRY_STATUSES,
    "SUCCESSFULLY_RETRIED",
    "RETRY_ACCEPTED",
    "EVIDENCE_UNAVAILABLE",
  ])
    assert.ok(en[`deliveryMonitor.assessment.${status}`], status);
  for (const state of credit.CREDIT_STATES)
    assert.ok(en[`deliveryMonitor.credit.${state}`], state);
});

test("page defaults to monitoring after auth and retains explicit repair/history views", async () => {
  const calls = [];
  const h = createComponentHarness();
  const monitor = () => null;
  const resolution = () => null;
  const mod = loadPolicyModule(
    "src/app/(protected)/system-controls/recovery-retry-resolutions/page.tsx",
    {
      "react/jsx-runtime": h.jsxRuntime,
      "next/link": {
        __esModule: true,
        default: (props) => ({ type: "a", props }),
      },
      "@/components/admin/admin-shell": {
        AdminShell: (props) => props.children,
      },
      "@/components/admin/recovery-retry-resolution-panel": {
        RecoveryRetryResolutionPanel: resolution,
      },
      "@/components/admin/recovery-delivery-monitor-table": {
        RecoveryDeliveryMonitorTable: monitor,
      },
      "@/lib/auth/platform-admin": {
        requirePlatformAdminPage: async () => calls.push("auth"),
      },
      "@/lib/admin/recovery-retry-resolution-reader": {
        readRecoveryRetryResolutions: async (input) => {
          calls.push(input.view);
          return {
            ...input,
            recoveryId: input.recoveryId ?? "",
            rows: [],
            canMutate: true,
            nextCursor: null,
          };
        },
      },
      "@/lib/admin/recovery-delivery-monitor-reader": {
        readRecoveryDeliveryMonitoring: async (input) => {
          calls.push(input.view);
          return {
            ...input,
            recoveryId: input.recoveryId ?? "",
            rows: [],
            nextCursor: null,
          };
        },
      },
      "@/lib/admin/recovery-delivery/monitor-projection": projection,
      "@/i18n": { adminI18n: { t: (key) => key } },
    },
  );
  for (const view of [undefined, "cooldown", "held", "all"]) {
    calls.length = 0;
    const node = await mod.default({ searchParams: Promise.resolve({ view }) });
    assert.deepEqual(calls, ["auth", view ?? "failures"]);
    const select = findElement(node, (el) => el.type === "select");
    assert.equal(select.props.defaultValue, view ?? "failures");
    const oldView = view === "held" || view === "all";
    assert.ok(
      findElement(node, (el) => el.type === (oldView ? resolution : monitor)),
    );
    assert.equal(
      findElement(node, (el) => el.type === (oldView ? monitor : resolution)),
      undefined,
    );
  }
});
