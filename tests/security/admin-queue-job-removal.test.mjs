import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const { removeQueueJob, QueueJobRemovalError } =
  await import("../../src/lib/admin/queue-job-removal.ts");
const input = {
  queueName: "pending-recovery-candidates",
  jobName: "evaluate-pending-recovery",
  jobId: "old-failed-shopify-job",
};

function fixture(state = "failed", override = {}) {
  const calls = [];
  const job = {
    id: input.jobId,
    name: input.jobName,
    getState: async () => {
      calls.push("state");
      return state;
    },
    ...override,
  };
  const queueFactory = () => ({
    waitUntilReady: async () => {
      calls.push("ready");
    },
    getJob: async () => {
      calls.push("getJob");
      return job;
    },
    remove: async (id, options) => {
      assert.equal(id, input.jobId);
      assert.deepEqual(options, { removeChildren: false });
      calls.push("remove");
      return 1;
    },
    close: async () => {
      calls.push("close");
    },
  });
  return { calls, queueFactory };
}

function options(f) {
  return { redisUrl: "redis://unused.invalid", queueFactory: f.queueFactory };
}

function rejected(code) {
  return (error) =>
    error instanceof QueueJobRemovalError && error.code === code;
}

test("only the exact verified job is removed and reader is closed", async () => {
  const f = fixture();
  await removeQueueJob(input, options(f));
  assert.deepEqual(f.calls, ["ready", "getJob", "state", "remove", "close"]);
});

test("waiting, delayed, completed and prioritized jobs can be removed", async () => {
  for (const state of ["waiting", "delayed", "completed", "prioritized"]) {
    const f = fixture(state);
    await removeQueueJob(input, options(f));
    assert.deepEqual(f.calls, ["ready", "getJob", "state", "remove", "close"]);
  }
});

test("active, unknown and dependency-waiting jobs are not removed", async () => {
  for (const state of ["active", "unknown", "waiting-children"]) {
    const f = fixture(state);
    await assert.rejects(
      removeQueueJob(input, options(f)),
      rejected("conflict"),
    );
    assert.equal(f.calls.includes("remove"), false);
    assert.equal(f.calls.at(-1), "close");
  }
});

test("unknown queue and names are rejected before opening Redis", async () => {
  const f = fixture();
  await assert.rejects(
    removeQueueJob({ ...input, queueName: "not-a-queue" }, options(f)),
    rejected("invalid"),
  );
  await assert.rejects(
    removeQueueJob({ ...input, jobName: "unregistered-job" }, options(f)),
    rejected("invalid"),
  );
  await assert.rejects(
    removeQueueJob({ ...input, jobId: "" }, options(f)),
    rejected("invalid"),
  );
  assert.deepEqual(f.calls, []);
});

test("identity mismatch, repeat and parent-linked jobs are not removed", async () => {
  for (const job of [
    { id: "other-job" },
    { name: "not-this-job" },
    { opts: { repeat: { every: 1000 } } },
    { repeatJobKey: "repeat:some-job" },
    { parentKey: "parent:some-job" },
  ]) {
    const f = fixture("failed", job);
    await assert.rejects(
      removeQueueJob(input, options(f)),
      rejected("conflict"),
    );
    assert.equal(f.calls.includes("remove"), false);
  }
});

test("removal races or missing jobs fail closed", async () => {
  const f = fixture("delayed");
  const factory = f.queueFactory;
  f.queueFactory = () => ({ ...factory(), remove: async () => 0 });
  await assert.rejects(removeQueueJob(input, options(f)), rejected("conflict"));
  const missing = fixture();
  missing.queueFactory = () => ({
    waitUntilReady: async () => {},
    getJob: async () => undefined,
    close: async () => {},
  });
  await assert.rejects(
    removeQueueJob(input, options(missing)),
    rejected("not_found"),
  );
});

test("the removal endpoint authorizes mutation, denies development bypass and checks the origin before the Redis action", () => {
  const route = readFileSync(
    new URL(
      "../../src/app/api/admin/queues/jobs/remove/route.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(route, /await requirePlatformAdminMutation\(\)/);
  assert.match(
    route,
    /principal\.role !== "SUPER_ADMIN" \|\| principal\.developmentBypass/,
  );
  assert.match(route, /!sameOrigin\(request\)/);
  assert.ok(
    route.indexOf("await requirePlatformAdminMutation()") <
      route.indexOf("await removeQueueJob(input)"),
  );
  assert.match(route, /confirmJobId/);
  assert.match(route, /logAdminSecurityEvent\("admin\.queue_job\.removed"/);
});

test("WooCommerce queues attribute their documented shopId rather than showing an orphan", async () => {
  const { extractQueueJobShopId } =
    await import("../../src/lib/admin/queue-monitor.ts");
  for (const [queueName, name] of [
    ["woo-checkout-capture-v1", "checkout-updated"],
    ["woo-order-capture-v1", "order-lifecycle"],
    ["woo-coupon-sync", "sync-woo-coupons"],
  ]) {
    assert.equal(
      extractQueueJobShopId(queueName, name, { shopId: "shop-1" }),
      "shop-1",
    );
  }
});
