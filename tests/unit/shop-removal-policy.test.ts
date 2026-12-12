import assert from "node:assert/strict";
import test from "node:test";
import {
  SHOP_REMOVAL_KEY,
  parseShopRemovalPolicy,
  readShopRemovalPolicy,
  readShopRemovalStatus,
  writeShopRemovalPolicy,
} from "../../src/lib/admin/platform-configuration/shop-removal.ts";

const defaults = {
  removalDelaySeconds: 2_505_600,
  schedulerIntervalMinutes: 60,
};
const actor = {
  environment: "test",
  id: "admin-1",
  role: "SUPER_ADMIN" as const,
};
const minimum = {
  removalDelaySeconds: "0",
  schedulerIntervalMinutes: "1",
  expectedVersion: "0",
};
const maximum = {
  removalDelaySeconds: "2505600",
  schedulerIntervalMinutes: "1440",
  expectedVersion: "0",
};

test("accepts both inclusive boundaries and rejects blank, fractional and out-of-range input", () => {
  assert.deepEqual(parseShopRemovalPolicy(minimum).values, {
    removalDelaySeconds: 0,
    schedulerIntervalMinutes: 1,
  });
  assert.deepEqual(parseShopRemovalPolicy(maximum).values, {
    removalDelaySeconds: 2_505_600,
    schedulerIntervalMinutes: 1_440,
  });
  for (const value of ["", " ", "0.3", 0.3, -1, "2505601", "1e3", null]) {
    assert.throws(
      () => parseShopRemovalPolicy({ ...minimum, removalDelaySeconds: value }),
      { code: "INVALID_INPUT" },
    );
  }
  for (const value of ["0", "1441", "1.5", "", false]) {
    assert.throws(
      () =>
        parseShopRemovalPolicy({ ...minimum, schedulerIntervalMinutes: value }),
      { code: "INVALID_INPUT" },
    );
  }
});

test("rejects a non-super-admin before reading or mutating policy", async () => {
  const db = {
    $transaction: () =>
      assert.fail("An unauthorized user reached the database."),
  } as unknown as Parameters<typeof writeShopRemovalPolicy>[0];
  await assert.rejects(
    writeShopRemovalPolicy(db, minimum, { ...actor, role: "ADMIN" }),
    { code: "FORBIDDEN" },
  );
});

test("writes the policy Background reads and audits old and new values in the same transaction", async () => {
  let policy: typeof defaults | null = null;
  let latest: { resultingVersion: number } | null = null;
  const history: unknown[] = [];
  const steps: string[] = [];
  const tx = {
    $queryRaw: () => {
      steps.push("lock");
    },
    shopRemovalPolicy: {
      findUnique: () => policy,
      upsert: ({
        where,
        update,
      }: {
        where: { id: string };
        update: typeof defaults;
      }) => {
        assert.equal(where.id, "default");
        steps.push("write");
        policy = update;
      },
    },
    platformConfigurationAudit: {
      findFirst: () => latest,
      create: ({ data }: { data: { resultingVersion: number } }) => {
        steps.push("audit");
        history.push(data);
        latest = { resultingVersion: data.resultingVersion };
      },
    },
  };
  const db = {
    $transaction: (work: (arg: typeof tx) => unknown) => work(tx),
  } as unknown as Parameters<typeof writeShopRemovalPolicy>[0];
  const config = tx as unknown as Parameters<typeof readShopRemovalPolicy>[0];

  assert.deepEqual(await readShopRemovalPolicy(config), {
    values: defaults,
    version: 0,
  });
  assert.deepEqual(await writeShopRemovalPolicy(db, maximum, actor), {
    version: 1,
  });
  assert.deepEqual(steps, ["lock", "write", "audit"]);
  assert.deepEqual(await readShopRemovalPolicy(config), {
    values: { ...defaults, schedulerIntervalMinutes: 1_440 },
    version: 1,
  });
  assert.deepEqual(history, [
    {
      key: SHOP_REMOVAL_KEY,
      environment: "test",
      actorId: "admin-1",
      beforeValue: defaults,
      afterValue: { ...defaults, schedulerIntervalMinutes: 1_440 },
      expectedVersion: 0,
      resultingVersion: 1,
    },
  ]);
  await assert.rejects(writeShopRemovalPolicy(db, minimum, actor), {
    code: "CONFLICT",
  });
  assert.equal(history.length, 1);
});

test("paginates status and limits attempt information to the current generation", async () => {
  const db = {
    shopRemoval: {
      findUnique: () => ({ id: "row-21", createdAt: new Date() }),
    },
    $queryRaw: ({ sql, values }: { sql: string; values: unknown[] }) => {
      assert.match(
        sql,
        /e\."installationGeneration" = r\."installationGeneration"/,
      );
      assert.match(sql, /WHERE \(r\."createdAt", r\."id"\) < /);
      assert.match(sql, /e\."failureCode"/);
      assert.doesNotMatch(sql, /payload|customer|activeShopId/);
      assert.equal(values.at(-1), 21);
      return Array.from({ length: 21 }, (_, index) => ({
        id: `row-${20 - index}`,
      }));
    },
  } as unknown as Parameters<typeof readShopRemovalStatus>[0];
  const result = await readShopRemovalStatus(db, "row-21");
  assert.equal(result.entries.length, 20);
  assert.equal(result.nextCursor, "row-1");
  await assert.rejects(readShopRemovalStatus(db, "../invalid"), {
    code: "INVALID_INPUT",
  });
});
