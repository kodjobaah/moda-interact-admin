import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sourcePath = resolve(root, "src/lib/admin/merchant-support.ts");
const source = readFileSync(sourcePath, "utf8");
const developmentAdminSource = readFileSync(
  resolve(root, "src/lib/auth/development-platform-admin.ts"),
  "utf8",
);
const packageJson = JSON.parse(
  readFileSync(resolve(root, "package.json"), "utf8"),
);

function runBehaviorScript(script) {
  const output = execFileSync(
    process.execPath,
    ["--experimental-strip-types", "--input-type=module", "-e", script],
    {
      cwd: root,
      env: {
        ...process.env,
        NODE_ENV: "test",
        ADMIN_DEVELOPMENT_AUTH_BYPASS: "true",
        DEPLOYMENT_ENVIRONMENT_NAME: "development",
      },
      encoding: "utf8",
    },
  );
  return JSON.parse(output.trim().split("\n").at(-1));
}

const moduleUrl = pathToFileURL(sourcePath).href;

test("consumes the published shared release without a local declaration shim", () => {
  assert.match(
    packageJson.dependencies["@modainteract/moda-interact-shared"],
    /^\d+\.\d+\.\d+$/,
  );
  assert.equal(
    existsSync(resolve(root, "src/types/shared-merchant-communications.d.ts")),
    false,
  );
  assert.match(
    source,
    /from '@modainteract\/moda-interact-shared\/merchant-communications\/node'/,
  );
  assert.doesNotMatch(
    source,
    /await import\(\s*['"]@modainteract\/moda-interact-shared\/merchant-communications\/node/,
  );
});

test("bounds protected shop suggestions and aligns search with brand/domain matching", () => {
  const result = runBehaviorScript(`
    import { getMerchantSupportShopSuggestions } from ${JSON.stringify(moduleUrl)};
    let queryCalls = 0;
    let suggestionQuery;
    const database = {
      $queryRaw: async (query) => {
        queryCalls += 1;
        suggestionQuery = query;
        return [{
          threadId: 'thread-1',
          shopId: 'shop-1',
          domain: 'north.example.com',
          brandName: 'North',
          needsAdminResponse: true,
        }];
      },
    };
    const short = await getMerchantSupportShopSuggestions({ query: ' n ', database });
    const suggestions = await getMerchantSupportShopSuggestions({ query: 'North', limit: 99, database });
    console.log(JSON.stringify({
      short,
      suggestions,
      queryCalls,
      sql: suggestionQuery.sql,
      values: suggestionQuery.values,
    }));
  `);

  assert.deepEqual(result.short, []);
  assert.deepEqual(result.suggestions, [
    {
      threadId: "thread-1",
      shopId: "shop-1",
      domain: "north.example.com",
      brandName: "North",
      needsAdminResponse: true,
    },
  ]);
  assert.equal(result.queryCalls, 1);
  assert.match(result.sql, /FROM "support"\."MerchantSupportThread"/);
  assert.match(result.sql, /LEFT JOIN "commerce"\."ShopBrand"/);
  assert.match(result.sql, /s\."domain" ILIKE/);
  assert.match(result.sql, /sb\."brandName" ILIKE/);
  assert.ok(result.values.includes(8));
});

test("starts a support thread with its first message and never sends on a conflict", () => {
  const result = runBehaviorScript(`
    import { startAdministrativeConversation } from ${JSON.stringify(moduleUrl)};
    async function start({ language = 'en', active = true, conflict = false, body = 'Hello' } = {}) {
      const operations = [];
      let message;
      let conversation;
      let translation;
      const database = {
        $transaction: async (callback) => {
          operations.push('begin');
          const result = await callback({
            $queryRaw: async (query) => {
              if (query.sql.includes('"commerce"."Shop"')) {
                operations.push('active-shop');
                if (!query.sql.includes('"status" =') || !query.sql.includes("'ACTIVE'")) {
                  throw new Error('Active shop check is missing');
                }
                return active ? [{ defaultLanguageTag: language }] : [];
              }
              if (query.sql.includes('FROM "public"."PlatformAdmin"')) {
                return [{
                  id: 'development-platform-admin',
                  provider: 'development',
                  providerSubject: 'development-platform-admin',
                  email: 'development-platform-admin@local.invalid',
                  displayName: 'Development Platform Admin',
                  role: 'SUPER_ADMIN',
                  active: true,
                }];
              }
              operations.push('existing-thread');
              return [{ id: 'existing-thread' }];
            },
            $executeRaw: async (query) => {
              if (query.sql.includes('INSERT INTO "support"."MerchantSupportThread"')) {
                operations.push('create-thread');
                if (!query.sql.includes('ON CONFLICT ("shopId") DO NOTHING')) {
                  throw new Error('Shop conflict handling is missing');
                }
                conversation = query.values.slice(0, 3);
                return conflict ? 0 : 1;
              }
              if (query.sql.includes('INSERT INTO "support"."MerchantSupportMessage"')) {
                operations.push('publish-message');
                message = query.values.slice(0, 9);
              }
              if (query.sql.includes('INSERT INTO "support"."MerchantMessageTranslation"')) {
                operations.push('persist-translation');
                translation = query.values.slice(0, 4);
              }
              if (query.sql.includes('UPDATE "support"."MerchantSupportThread"')) {
                operations.push('update-thread');
              }
              return 1;
            },
          });
          operations.push('commit');
          return result;
        },
      };
      const queue = {
        add: async (_name, payload) => {
          if (payload.translationId !== translation?.[0]) {
            throw new Error('Translation dispatch must reference the persisted translation');
          }
          operations.push('queue-translation');
        },
      };
      try {
        const result = await startAdministrativeConversation({ shopId: 'shop-1', body, database, queue });
        return { result, operations, conversation, message, translation };
      } catch (error) {
        return { error: error.message, operations };
      }
    }
    console.log(JSON.stringify({
      available: await start(),
      translated: await start({ language: 'de' }),
      existing: await start({ conflict: true }),
      inactive: await start({ active: false }),
      invalid: await start({ body: '' }),
    }));
  `);

  assert.deepEqual(result.available.operations, [
    "begin",
    "active-shop",
    "create-thread",
    "publish-message",
    "update-thread",
    "commit",
  ]);
  const { threadId, messageId, started, translationId } =
    result.available.result;
  assert.equal(started, true);
  assert.equal(translationId, null);
  const [createdThreadId, shopId, adminId] = result.available.conversation;
  assert.equal(createdThreadId, threadId);
  assert.equal(shopId, "shop-1");
  assert.deepEqual(result.available.message.slice(0, 7), [
    messageId,
    threadId,
    "AVAILABLE",
    "Hello",
    "en-GB",
    "en",
    adminId,
  ]);
  assert.ok(result.available.message[7]);
  assert.equal(result.available.message[8], 0);
  assert.equal(result.translated.message[2], "PROCESSING");
  assert.equal(result.translated.message[7], null);
  assert.deepEqual(result.translated.translation, [
    result.translated.result.translationId,
    result.translated.result.messageId,
    "en-GB",
    "de",
  ]);
  assert.deepEqual(result.translated.operations.slice(-3), [
    "update-thread",
    "commit",
    "queue-translation",
  ]);
  assert.deepEqual(result.existing.result, {
    threadId: "existing-thread",
    started: false,
  });
  assert.deepEqual(result.existing.operations, [
    "begin",
    "active-shop",
    "create-thread",
    "existing-thread",
    "commit",
  ]);
  assert.equal(result.inactive.error, "Active shop not found.");
  assert.deepEqual(result.inactive.operations, ["begin", "active-shop"]);
  assert.ok(result.invalid.error);
  assert.deepEqual(result.invalid.operations, []);
});

test("enforces the Unicode body limit and owner recheck", () => {
  const result = runBehaviorScript(`
    import {
      adminCanSend,
      composeAdministrativeMessage,
    } from ${JSON.stringify(moduleUrl)};

    const database = {
      $transaction: async (callback) => callback({
          $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"') ? [{
            id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
            email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
            role: 'SUPER_ADMIN', active: true,
          }] : [{
          shopId: 'shop-1',
          assignedPlatformAdminId: 'development-platform-admin',
          merchantMessageVersion: 1,
          defaultLanguageTag: 'en-GB',
        }],
        $executeRaw: async () => 1,
      }),
    };
    const compose = (body, assignedPlatformAdminId = 'development-platform-admin') =>
      composeAdministrativeMessage({
        threadId: 'thread-1',
        body,
        database: {
          $transaction: async (callback) => callback({
            $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"') ? [{
              id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
              email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
              role: 'SUPER_ADMIN', active: true,
            }] : [{
              shopId: 'shop-1',
              assignedPlatformAdminId,
              merchantMessageVersion: 1,
              defaultLanguageTag: 'en-GB',
            }],
            $executeRaw: async () => 1,
          }),
        },
        queue: { add: async () => undefined },
      });
    const accepted = await compose('👩‍💻'.repeat(500));
    let tooLong = false;
    try { await compose('👩‍💻'.repeat(501)); } catch { tooLong = true; }
    let nonOwner = false;
    try { await compose('hello', 'another-admin'); } catch { nonOwner = true; }
    const superAdminNonOwner = adminCanSend(
      { id: 'super-admin', role: 'SUPER_ADMIN', developmentBypass: false },
      'another-owner',
    ) === false;
    console.log(JSON.stringify({ accepted: Boolean(accepted.messageId), tooLong, nonOwner, superAdminNonOwner }));
  `);

  assert.deepEqual(result, {
    accepted: true,
    tooLong: true,
    nonOwner: true,
    superAdminNonOwner: true,
  });
});

test("uses shared Shop language context for compose, including Shops without ShopSettings", () => {
  const result = runBehaviorScript(`
    import { composeAdministrativeMessage } from ${JSON.stringify(moduleUrl)};
    const run = async (defaultLanguageTag) => {
      let executions = 0;
      let queueCalls = 0;
      let responseBoundaryConditions = [];
      let threadReadQuery;
      let messageInsertQuery;
      const needsTranslation = defaultLanguageTag === 'fr-FR';
      const database = {
        $transaction: async (callback) => callback({
            $queryRaw: async (query) => {
              if (query.sql.includes('FROM "public"."PlatformAdmin"')) return [{
                id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
                email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
                role: 'SUPER_ADMIN', active: true,
              }];
              if (query.sql.includes('FROM "support"."MerchantSupportThread"')) {
                threadReadQuery = query;
              }
              return [{
                shopId: 'shop-1',
                assignedPlatformAdminId: 'development-platform-admin',
                merchantMessageVersion: 1,
                defaultLanguageTag,
              }];
            },
          $executeRaw: async (query) => {
            executions += 1;
            if (query.sql.includes('INSERT INTO "support"."MerchantSupportMessage"')) {
              messageInsertQuery = query;
            }
            if (executions === (needsTranslation ? 4 : 3)) {
              responseBoundaryConditions = query.values.filter(
                (value) => typeof value === 'boolean',
              );
            }
            return 1;
          },
        }),
      };
      const result = await composeAdministrativeMessage({
        threadId: 'thread-1',
        body: 'hello',
        database,
        queue: { add: async () => { queueCalls += 1; throw new Error('Redis down'); } },
      });
      return {
        hasTranslation: Boolean(result.translationId),
        executions,
        queueCalls,
        responseBoundaryConditions,
        threadReadSql: threadReadQuery.sql,
        messageInsertSql: messageInsertQuery.sql,
        messageInsertValues: messageInsertQuery.values,
      };
    };
    console.log(JSON.stringify({
      english: await run('en-GB'),
      french: await run('fr-FR'),
      fallback: await run(null),
    }));
  `);

  const {
    threadReadSql: englishThreadReadSql,
    messageInsertSql: englishMessageInsertSql,
    messageInsertValues: englishMessageInsertValues,
    ...englishResult
  } = result.english;
  const {
    threadReadSql: frenchThreadReadSql,
    messageInsertSql: frenchMessageInsertSql,
    messageInsertValues: frenchMessageInsertValues,
    ...frenchResult
  } = result.french;
  const {
    threadReadSql: fallbackThreadReadSql,
    messageInsertSql: fallbackMessageInsertSql,
    messageInsertValues: fallbackMessageInsertValues,
    ...fallbackResult
  } = result.fallback;
  assert.deepEqual(englishResult, {
    hasTranslation: false,
    executions: 3,
    queueCalls: 0,
    responseBoundaryConditions: [true, true],
  });
  assert.deepEqual(frenchResult, {
    hasTranslation: true,
    executions: 4,
    queueCalls: 1,
    responseBoundaryConditions: [false, false],
  });
  assert.deepEqual(fallbackResult, {
    hasTranslation: false,
    executions: 3,
    queueCalls: 0,
    responseBoundaryConditions: [true, true],
  });
  assert.ok(fallbackMessageInsertValues.includes("en-GB"));
  for (const threadReadSql of [
    englishThreadReadSql,
    frenchThreadReadSql,
    fallbackThreadReadSql,
  ]) {
    const normalizedSql = threadReadSql.replace(/\s+/g, " ").trim();
    assert.match(
      normalizedSql,
      /INNER JOIN "commerce"\."Shop" s ON s\."id" = t\."shopId"/,
    );
    assert.match(normalizedSql, /s\."defaultLanguageTag"/);
    assert.doesNotMatch(normalizedSql, /"shopify"\."ShopSettings"/);
    assert.match(normalizedSql, /FOR UPDATE OF t/);
    assert.doesNotMatch(normalizedSql, /FOR UPDATE(?!\s+OF\s+t)/);
  }
  for (const [messageInsertSql, messageInsertValues, state] of [
    [englishMessageInsertSql, englishMessageInsertValues, "AVAILABLE"],
    [frenchMessageInsertSql, frenchMessageInsertValues, "PROCESSING"],
    [fallbackMessageInsertSql, fallbackMessageInsertValues, "AVAILABLE"],
  ]) {
    const normalizedSql = messageInsertSql.replace(/\s+/g, " ").trim();
    assert.match(
      normalizedSql,
      /INSERT INTO "support"\."MerchantSupportMessage"/,
    );
    assert.match(
      normalizedSql,
      /CAST\((?:\?|\$\d+) AS "support"\."MerchantSupportMessageState"\)/,
    );
    assert.ok(messageInsertValues.includes(state));
  }
});

test("maps persisted message kinds and respects existing translation status", () => {
  const result = runBehaviorScript(`
    import { requestAdditionalTranslation } from ${JSON.stringify(moduleUrl)};
    const run = async (kind, status) => {
      const values = [];
      let directionInsertQuery;
      let queryCount = 0;
      let queueCalls = 0;
      const database = {
        $transaction: async (callback) => callback({
          $queryRaw: async () => queryCount++ === 0
            ? [{ kind, sourceLanguageTag: 'fr-FR' }]
            : [{ id: 'translation-1', status }],
          $executeRaw: async (query) => {
            values.push(query.values);
            if (query.sql.includes('INSERT INTO "support"."MerchantMessageTranslation"')) {
              directionInsertQuery = query;
            }
            return 1;
          },
        }),
      };
      const id = await requestAdditionalTranslation({
        messageId: 'message-1',
        targetLanguageTag: 'en-gb',
        database,
        queue: { add: async () => { queueCalls += 1; } },
      });
      return {
        id,
        values,
        queueCalls,
        directionInsertSql: directionInsertQuery.sql,
        directionInsertValues: directionInsertQuery.values,
      };
    };
    let invalid = false;
    try {
      await requestAdditionalTranslation({
        messageId: 'message-1',
        targetLanguageTag: 'not a language',
        database: { $transaction: async () => { throw new Error('write'); } },
        queue: { add: async () => undefined },
      });
    } catch { invalid = true; }
    console.log(JSON.stringify({
      merchant: await run('MERCHANT', 'PENDING'),
      administrative: await run('ADMINISTRATIVE', 'AVAILABLE'),
      system: await run('SYSTEM', 'FAILED'),
      invalid,
    }));
  `);

  assert.equal(result.invalid, true);
  assert.equal(result.merchant.queueCalls, 1);
  assert.ok(result.merchant.values.flat().includes("en-GB"));
  assert.equal(result.administrative.queueCalls, 0);
  assert.equal(result.system.queueCalls, 0);
  assert.ok(result.merchant.values.flat().includes("MERCHANT_TO_ADMIN"));
  assert.ok(result.administrative.values.flat().includes("ADMIN_TO_MERCHANT"));
  assert.ok(result.system.values.flat().includes("SYSTEM_TO_MERCHANT"));
  assert.equal(result.merchant.id, "translation-1");
  const normalizedDirectionSql = result.merchant.directionInsertSql
    .replace(/\s+/g, " ")
    .trim();
  assert.match(
    normalizedDirectionSql,
    /INSERT INTO "support"\."MerchantMessageTranslation"/,
  );
  assert.match(
    normalizedDirectionSql,
    /CAST\((?:\?|\$\d+) AS "support"\."MerchantTranslationDirection"\)/,
  );
  assert.ok(
    result.merchant.directionInsertValues.includes("MERCHANT_TO_ADMIN"),
  );
});

test("keeps reconciliation durable when queue enqueue fails and caches producers", () => {
  assert.match(source, /let redisQueue: Queue \| null = null/);
  assert.match(
    source,
    /if \(redisQueue && redisQueueUrl === redisUrl\) return redisQueue/,
  );
  assert.match(source, /await redisQueue\.close\(\)/);
  assert.match(source, /getMerchantCommunicationsQueue/);
  assert.match(source, /requestFailedTranslationReconciliation/);
  assert.match(source, /requestFailedTranslationsReconciliation/);
  assert.match(source, /adminCanRequestGlobalReconciliation/);
  assert.match(source, /status === 'PENDING'/);
  assert.doesNotMatch(source, /shared_job_id_runtime_unavailable/);
});

test("returns post-read state and bounded translation-safe arrays", () => {
  const readUpdate = source.indexOf('SET "readAt" = NOW()');
  const messageSelect = source.indexOf("WITH bounded_messages");
  assert.ok(readUpdate >= 0 && readUpdate < messageSelect);
  assert.match(source, /translations: TranslationView\[\]/);
  assert.match(source, /ROW_NUMBER\(\) OVER \(PARTITION BY "messageId"/);
  assert.match(source, /tr\.translation_rank <= 50/);
  assert.match(source, /targetLanguageTag: row\.translationTargetLanguageTag/);
  assert.match(source, /translatedBody: row\.translatedBody/);
  assert.match(source, /createdAt: row\.translationCreatedAt/);
  assert.match(source, /AND "kind" = 'MERCHANT'/);
  assert.match(source, /AND "readAt" IS NULL/);
  assert.doesNotMatch(source, /latestTranslation/);
});

test("materializes development attribution for every FK-backed support mutation", () => {
  assert.match(developmentAdminSource, /ON CONFLICT \("id"\) DO NOTHING/);
  assert.match(
    developmentAdminSource,
    /reserved development platform administrator identity conflicts/,
  );
  assert.equal(
    (
      source.match(
        /ensureDevelopmentPlatformAdmin\(transaction, principal\)/g,
      ) ?? []
    ).length,
    5,
  );
  assert.match(
    source,
    /requestFailedTranslationsReconciliation[\s\S]*?database\.\$transaction/,
  );
  assert.match(
    developmentAdminSource,
    /if \(!principal\.developmentBypass\) return;/,
  );
});

test("casts the development principal role as the PostgreSQL enum while binding its value", () => {
  const result = runBehaviorScript(`
    import { composeAdministrativeMessage } from ${JSON.stringify(moduleUrl)};
    let identityInsert;
    await composeAdministrativeMessage({
      threadId: 'thread-1',
      body: 'hello',
      database: {
        $transaction: async (callback) => callback({
          $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"')
            ? [{
                id: 'development-platform-admin', provider: 'development',
                providerSubject: 'development-platform-admin',
                email: 'development-platform-admin@local.invalid',
                displayName: 'Development Platform Admin', role: 'SUPER_ADMIN', active: true,
              }]
            : [{ shopId: 'shop-1', assignedPlatformAdminId: 'development-platform-admin',
                merchantMessageVersion: 1, defaultLanguageTag: 'en-GB' }],
          $executeRaw: async (query) => {
            if (query.sql.includes('INSERT INTO "public"."PlatformAdmin"')) identityInsert = query;
            return 1;
          },
        }),
      },
      queue: null,
    });
    console.log(JSON.stringify({ sql: identityInsert.sql, values: identityInsert.values }));
  `);

  assert.match(
    result.sql,
    /CAST\((?:\?|\$\d+) AS "public"\."PlatformAdminRole"\)/,
  );
  assert.match(result.sql, /"updatedAt"/);
  assert.match(result.sql, /CURRENT_TIMESTAMP/);
  assert.ok(result.values.includes("SUPER_ADMIN"));
});

test("reuses production queues, closes replaced queues, and leaves injected queues open", () => {
  const result = runBehaviorScript(`
    import {
      composeAdministrativeMessage,
      getMerchantCommunicationsQueue,
    } from ${JSON.stringify(moduleUrl)};

    process.env.REDIS_URL = 'redis://localhost:6379/one';
    const first = await getMerchantCommunicationsQueue();
    let closed = 0;
    const originalClose = first.close.bind(first);
    first.close = async () => { closed += 1; return originalClose(); };
    const reused = await getMerchantCommunicationsQueue();
    process.env.REDIS_URL = 'redis://localhost:6379/two';
    const replaced = await getMerchantCommunicationsQueue();

    let injectedClosed = 0;
    await composeAdministrativeMessage({
      threadId: 'thread-1',
      body: 'hello',
      database: {
        $transaction: async (callback) => callback({
          $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"') ? [{
            id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
            email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
            role: 'SUPER_ADMIN', active: true,
          }] : [{
            shopId: 'shop-1',
            assignedPlatformAdminId: 'development-platform-admin',
            merchantMessageVersion: 1,
            defaultLanguageTag: 'fr-FR',
          }],
          $executeRaw: async () => 1,
        }),
      },
      queue: {
        add: async () => undefined,
        close: async () => { injectedClosed += 1; },
      },
    });
    await replaced.close();
    console.log(JSON.stringify({
      reused: first === reused,
      replaced: first !== replaced,
      closed,
      injectedClosed,
    }));
  `);

  assert.deepEqual(result, {
    reused: true,
    replaced: true,
    closed: 1,
    injectedClosed: 0,
  });
});

test("persists targeted reconciliation before a failed queue hint", () => {
  const result = runBehaviorScript(`
    import {
      requestFailedTranslationReconciliation,
    } from ${JSON.stringify(moduleUrl)};

    let writes = 0;
    const requestId = await requestFailedTranslationReconciliation({
      translationId: 'translation-failed',
      database: {
        $transaction: async (callback) => callback({
            $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"') ? [{
              id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
              email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
              role: 'SUPER_ADMIN', active: true,
            }] : [{ status: 'FAILED', threadId: 'thread-1' }],
          $executeRaw: async () => { writes += 1; return 1; },
        }),
      },
      queue: { add: async () => { throw new Error('Redis down'); } },
    });
    console.log(JSON.stringify({ requestId, writes }));
  `);

  assert.match(result.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(result.writes, 2);
});

test("enforces global reconciliation authorization and durability", () => {
  const result = runBehaviorScript(`
    import {
      adminCanRequestGlobalReconciliation,
      requestFailedTranslationsReconciliation,
    } from ${JSON.stringify(moduleUrl)};

    let writes = 0;
    const requestId = await requestFailedTranslationsReconciliation({
      database: {
        $transaction: async (callback) => callback({
          $queryRaw: async () => [{
            id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
            email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
            role: 'SUPER_ADMIN', active: true,
          }],
          $executeRaw: async () => { writes += 1; return 1; },
        }),
      },
      queue: { add: async () => { throw new Error('Redis down'); } },
    });
    console.log(JSON.stringify({
      requestId,
      writes,
      superAdminAllowed: adminCanRequestGlobalReconciliation({
        id: 'super-admin', role: 'SUPER_ADMIN', developmentBypass: false,
      }),
      platformAdminAllowed: adminCanRequestGlobalReconciliation({
        id: 'platform-admin', role: 'PLATFORM_ADMIN', developmentBypass: false,
      }),
    }));
  `);

  assert.match(result.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(result.writes, 2);
  assert.equal(result.superAdminAllowed, true);
  assert.equal(result.platformAdminAllowed, false);
});

test("lists only pending threads with bounded filters and safe owner summaries", () => {
  const result = runBehaviorScript(`
    import { getPendingMerchantSupportThreads } from ${JSON.stringify(moduleUrl)};
    const queries = [];
    const database = {
      $queryRaw: async (query) => {
        queries.push(query);
        if (query.sql.includes('COUNT(*)')) return [{ count: 2n }];
        return [{
          id: 'thread-1',
          shopId: 'shop-1',
          domain: 'one.example',
          assignedPlatformAdminId: 'admin-2',
          lastMerchantMessageAt: null,
          ownerId: 'admin-2',
          ownerDisplayName: 'Other Admin',
          ownerEmail: 'other@example.com',
        }];
      },
    };
    const page = await getPendingMerchantSupportThreads({
      page: 1,
      pageSize: 999,
      filter: 'assigned-to-others',
      search: 'one.example',
      database,
    });
    console.log(JSON.stringify({
      pageSize: page.pageSize,
      totalItems: page.totalItems,
      item: page.items[0],
      queryValues: queries.flatMap((query) => query.values),
    }));
  `);

  assert.equal(result.pageSize, 50);
  assert.equal(result.totalItems, 2);
  assert.deepEqual(result.item.owner, {
    id: "admin-2",
    displayName: "Other Admin",
    email: "other@example.com",
  });
  assert.equal("originalBody" in result.item, false);
  assert.ok(result.queryValues.includes("development-platform-admin"));
});

test("compare-and-set ownership has one winner and reloads the losing owner", () => {
  const result = runBehaviorScript(`
    import {
      adminCanRelease,
      adminCanSend,
      releaseMerchantSupportThreadOwnership,
      reassignMerchantSupportThreadOwnership,
      takeMerchantSupportThreadOwnership,
    } from ${JSON.stringify(moduleUrl)};
    let available = true;
    const owner = {
      ownerId: 'development-platform-admin',
      ownerDisplayName: 'Current Admin',
      ownerEmail: 'current@example.com',
    };
    const database = {
      $transaction: async (callback) => callback({
        $executeRaw: async (query) => {
          if (query.sql.includes('INSERT INTO "public"."PlatformAdmin"')) return 1;
          if (!available) return 0;
          available = false;
          return 1;
        },
        $queryRaw: async (query) => query.sql.includes('FROM "public"."PlatformAdmin"') ? [{
          id: 'development-platform-admin', provider: 'development', providerSubject: 'development-platform-admin',
          email: 'development-platform-admin@local.invalid', displayName: 'Development Platform Admin',
          role: 'SUPER_ADMIN', active: true,
        }] : [owner],
      }),
      $executeRaw: async () => 1,
    };
    const winners = await Promise.all([
      takeMerchantSupportThreadOwnership('thread-1', database),
      takeMerchantSupportThreadOwnership('thread-1', database),
    ]);
    let reassigned = null;
    const reassignDatabase = {
      $transaction: async (callback) => callback({
        $queryRaw: async () => [{ id: 'admin-2', displayName: 'Admin Two', email: 'two@example.com' }],
        $executeRaw: async () => 1,
      }),
    };
    reassigned = await reassignMerchantSupportThreadOwnership({
      threadId: 'thread-1',
      targetPlatformAdminId: 'admin-2',
      database: reassignDatabase,
    });
    await releaseMerchantSupportThreadOwnership('thread-1', database);
    console.log(JSON.stringify({
      claims: winners.map((entry) => entry.claimed),
      loserOwner: winners.find((entry) => !entry.claimed).owner,
      reassigned,
      ordinaryReleaseOther: adminCanRelease(
        { id: 'admin-1', role: 'ADMIN', developmentBypass: false },
        'admin-2',
      ),
      superReleaseOther: adminCanRelease(
        { id: 'super', role: 'SUPER_ADMIN', developmentBypass: false },
        'admin-2',
      ),
      superSendOther: adminCanSend(
        { id: 'super', role: 'SUPER_ADMIN', developmentBypass: false },
        'admin-2',
      ),
    }));
  `);

  assert.deepEqual(result.claims.sort(), [false, true]);
  assert.deepEqual(result.loserOwner, {
    id: "development-platform-admin",
    displayName: "Current Admin",
    email: "current@example.com",
  });
  assert.deepEqual(result.reassigned, {
    id: "admin-2",
    displayName: "Admin Two",
    email: "two@example.com",
  });
  assert.equal(result.ordinaryReleaseOther, false);
  assert.equal(result.superReleaseOther, true);
  assert.equal(result.superSendOther, false);
});
