import assert from "node:assert/strict";
import test from "node:test";
import { readConfiguration } from "../../src/lib/admin/platform-configuration/repository.ts";
import {
  PLATFORM_POLICY_CONTRACTS,
  createConfigurationRegistry,
  isSafeHttpsUrl,
  publicContracts,
  validateConfiguration,
  type ConfigurationContract,
} from "../../src/lib/admin/platform-configuration/contracts.ts";

const registry = createConfigurationRegistry(PLATFORM_POLICY_CONTRACTS);
const fixture: ConfigurationContract = {
  key: "fixture.sample",
  kind: "policy",
  requiredRole: "SUPER_ADMIN",
  title: "Test fixture",
  description: "Unit test only",
  canReset: false,
  fields: [
    {
      name: "enabled",
      kind: "boolean",
      label: "Enabled",
      description: "Test switch",
    },
    {
      name: "retryLimit",
      kind: "integer",
      label: "Retry limit",
      description: "Bounded",
      min: 1,
      max: 5,
    },
  ],
};

test("production allowlist has canonical policy groups including preview storage", () => {
  assert.deepEqual(
    [...registry.keys()],
    [
      "recovery.whatsappDelivery",
      "commerce.recoveryReply",
      "commerce.recoveryReplyLayouts",
      "commerce.recoveryExecution",
      "woo.couponSync",
      "woocommerce.billingProvider",
      "woocommerce.recoveryUrlPolicy",
      "woocommerce.billingEnvironment",
      "speech.transcription",
      "commerce.previewStorage",
      "commerce.preview",
      "admin.grafana",
      "omini.moderation",
      "shopBrand.publicMedia",
      "recovery.routingAgent",
      "recovery.deliveryContinuity",
    ],
  );
  assert.equal(
    PLATFORM_POLICY_CONTRACTS.reduce(
      (sum, contract) => sum + contract.fields.length,
      0,
    ),
    86,
  );
  for (const contract of registry.values()) {
    assert.equal(contract.requiredRole, "SUPER_ADMIN");
    assert.equal(contract.kind, "policy");
    assert.equal(
      new Set(contract.fields.map((field) => field.name)).size,
      contract.fields.length,
    );
    if (contract.canReset) assert.ok(contract.defaults);
    if (contract.defaults)
      assert.deepEqual(validateConfiguration(contract, contract.defaults), {
        ok: true,
        values: contract.defaults,
      });
  }
  assert.equal(registry.has("fixture.sample"), false);
});

test("recovery reply layouts accept independent single and multi item styles", () => {
  const contract = registry.get("commerce.recoveryReplyLayouts")!;
  const values = { singleItemHeading: "PLAIN", multipleItemMarkers: "BULLETS" };
  assert.deepEqual(validateConfiguration(contract, values), { ok: true, values });
  assert.equal(validateConfiguration(contract, {
    ...values,
    multipleItemMarkers: "GRID",
  }).ok, false);
});

test("recovery reply part limits support existing rows and accept administrator-chosen counts", async () => {
  const key = "commerce.recoveryReply";
  const db = {
    platformConfiguration: {
      findUnique: async () => ({
        value: { modelSteps: 12, remoteCalls: 10 },
        version: 1,
        updatedAt: new Date(),
      }),
    },
  } as unknown as Parameters<typeof readConfiguration>[0];
  const snapshot = await readConfiguration(db, "test", key, registry);
  assert.deepEqual(snapshot.value, {
    modelSteps: 12,
    remoteCalls: 10,
    maxDeliveryParts: 3,
  });
  const contract = registry.get(key)!;
  const raisedBudget = { ...snapshot.value, remoteCalls: 105 };
  assert.deepEqual(validateConfiguration(contract, raisedBudget), {
    ok: true,
    values: raisedBudget,
  });
  assert.equal(
    validateConfiguration(contract, { ...snapshot.value, maxDeliveryParts: 1 })
      .ok,
    true,
  );
  assert.equal(
    validateConfiguration(contract, { ...snapshot.value, maxDeliveryParts: 4 })
      .ok,
    true,
  );
});

test("WhatsApp recovery defaults off in Test and saves independent controls", async () => {
  const key = "recovery.whatsappDelivery";
  let row: {
    value: { enabled: boolean; manageTemplates?: boolean };
    version: number;
    updatedAt: Date;
    updatedBy: string;
  } | null = null;
  const db = {
    platformConfiguration: { findUnique: async () => row },
  } as never;
  assert.deepEqual((await readConfiguration(db, "test", key, registry)).value, {
    enabled: false,
    manageTemplates: false,
  });
  assert.deepEqual(
    (await readConfiguration(db, "production", key, registry)).value,
    {
      enabled: true,
      manageTemplates: true,
    },
  );

  row = {
    value: { enabled: true },
    version: 1,
    updatedAt: new Date(),
    updatedBy: "admin",
  };
  const saved = await readConfiguration(db, "test", key, registry);
  assert.deepEqual(saved.value, { enabled: true, manageTemplates: false });
  row = {
    ...row,
    value: { enabled: false, manageTemplates: true },
    version: 2,
  };
  assert.deepEqual((await readConfiguration(db, "test", key, registry)).value, {
    enabled: false,
    manageTemplates: true,
  });
  assert.equal(saved.version, 1);
});

test("WooCommerce billing accepts a WireMock endpoint for sandbox only", () => {
  const contract = registry.get("woocommerce.billingEnvironment")!;
  const sandboxBaseUrl =
    "https://wiremock.example.com/wp-json/wccom/billing/1.0/";
  assert.deepEqual(
    validateConfiguration(contract, { environment: "sandbox" }),
    {
      ok: true,
      values: { environment: "sandbox", sandboxBaseUrl: null },
    },
  );
  assert.equal(
    validateConfiguration(contract, { environment: "sandbox", sandboxBaseUrl })
      .ok,
    true,
  );
  assert.equal(
    validateConfiguration(contract, {
      environment: "production",
      sandboxBaseUrl,
    }).ok,
    false,
  );
  assert.equal(
    validateConfiguration(contract, {
      environment: "sandbox",
      sandboxBaseUrl: "https://wiremock.example.com/checkout",
    }).ok,
    false,
  );
});

test("single-source descriptor controls strict types, bounds and unknown fields", () => {
  for (const contract of registry.values()) {
    if (contract.validate) continue; // Structured routing policy has its dedicated complete-object suite.
    const input = Object.fromEntries(
      contract.fields.map((field) => [
        field.name,
        field.kind === "integer"
          ? (field.min ?? 0)
          : field.kind === "boolean"
            ? false
            : field.kind === "enum"
              ? field.options[0]
              : field.kind === "nullable-https-url"
                ? (contract.defaults?.[field.name] ??
                  (field.purpose === "r2"
                    ? "https://abc.r2.cloudflarestorage.com"
                    : null))
                : field.kind === "secret"
                  ? ""
                  : field.pattern === "bucket"
                    ? "approved-bucket"
                    : "approved-model",
      ]),
    );
    assert.equal(validateConfiguration(contract, input).ok, true, contract.key);
    for (const field of contract.fields) {
      const rejected = (value: unknown) => {
        const result = validateConfiguration(contract, {
          ...input,
          [field.name]: value,
        });
        assert.equal(result.ok, false, `${contract.key}.${field.name}`);
      };
      if (field.kind !== "nullable-https-url" || !field.optional)
        rejected(undefined);
      if (field.kind === "integer") {
        if (field.min !== undefined) rejected(field.min - 1);
        if (field.max !== undefined) rejected(field.max + 1);
        rejected("4");
        rejected(1.5);
      }
      if (field.kind === "boolean") rejected("true");
      if (field.kind === "enum") rejected("unauthorised");
      if (field.kind === "string") {
        rejected(5);
        rejected(" ");
        rejected("x".repeat(field.maxLength + 1));
      }
      if (field.kind === "nullable-https-url") {
        rejected("http://example.com");
        rejected("https://user:pass@example.com");
        rejected("https://example.com/?token=secret");
        rejected("https://example.com/#secret");
      }
    }
    assert.equal(
      validateConfiguration(contract, { ...input, injectedSecret: "sensitive" })
        .ok,
      false,
    );
    assert.equal(validateConfiguration(contract, null).ok, false);
  }
});

test("test-only new group and field need only registry extension", () => {
  const expanded = createConfigurationRegistry([
    ...PLATFORM_POLICY_CONTRACTS,
    fixture,
  ]);
  assert.equal(
    publicContracts(expanded).some((item) => item.key === "fixture.sample"),
    true,
  );
  assert.deepEqual(
    validateConfiguration(expanded.get("fixture.sample")!, {
      enabled: true,
      retryLimit: 3,
    }),
    { ok: true, values: { enabled: true, retryLimit: 3 } },
  );
  assert.equal(
    validateConfiguration(expanded.get("fixture.sample")!, {
      enabled: "true",
      retryLimit: 10,
    }).ok,
    false,
  );
  const changed: ConfigurationContract = {
    ...fixture,
    fields: [
      ...fixture.fields,
      {
        name: "label",
        kind: "string",
        label: "Label",
        description: "Test only",
        maxLength: 24,
      },
    ],
  };
  const modified = createConfigurationRegistry([
    ...PLATFORM_POLICY_CONTRACTS,
    changed,
  ]);
  assert.equal(
    publicContracts(modified).find((item) => item.key === "fixture.sample")
      ?.fields.length,
    3,
  );
  assert.equal(
    validateConfiguration(modified.get("fixture.sample")!, {
      enabled: true,
      retryLimit: 3,
    }).ok,
    false,
  );
  assert.equal(
    validateConfiguration(modified.get("fixture.sample")!, {
      enabled: true,
      retryLimit: 3,
      label: "value",
    }).ok,
    true,
  );
});

test("only canonical configuration keys are accepted as policies", () => {
  assert.equal(registry.has("merchantKnowledge.upload"), false);
  assert.equal(registry.has("support.translation"), false);
  assert.equal(isSafeHttpsUrl("https://grafana.example.com/dashboards"), true);

  const secret: ConfigurationContract = {
    key: "auth.test",
    title: "Secret test",
    description: "Test only",
    kind: "secret",
    requiredRole: "SUPER_ADMIN",
    canReset: false,
    fields: [
      {
        name: "value",
        kind: "secret",
        label: "Secret",
        description: "Revealable secret",
        revealable: true,
      },
    ],
  };
  const extended = createConfigurationRegistry([
    ...PLATFORM_POLICY_CONTRACTS,
    secret,
  ]);
  assert.equal(
    publicContracts(extended).some((item) => item.key === "auth.test"),
    false,
  );
  assert.equal(
    validateConfiguration(extended.get("auth.test")!, { value: "anything" }).ok,
    false,
  );
});

test("existing delivery continuity revisions inherit retry and media defaults", async () => {
  const { readConfiguration } =
    await import("../../src/lib/admin/platform-configuration/repository.ts");
  const key = "recovery.deliveryContinuity";
  const {
    inboundReplyMaxDelayedRetries,
    inboundReplyRetryDelayMs,
    outreachCompositeMediaTimeoutMs,
    outreachCompositeMediaMaxBudgetMs,
    commerceMcpRequestTimeoutMs,
    metaSampleOperationTimeoutMs,
    ...previousPolicy
  } = registry.get(key)!.defaults!;
  const stored = { ...previousPolicy, aiResponseRetryDelayMs: 45_000 };
  const db = {
    platformConfiguration: {
      findUnique: async () => ({
        value: stored,
        version: 5,
        updatedAt: new Date(),
        updatedBy: "admin",
      }),
    },
  };
  const snapshot = await readConfiguration(db as never, "test", key, registry);
  assert.equal(snapshot.invalidStoredValue, false);
  assert.equal(snapshot.version, 5);
  assert.deepEqual(snapshot.value, {
    ...stored,
    inboundReplyMaxDelayedRetries,
    inboundReplyRetryDelayMs,
    outreachCompositeMediaTimeoutMs,
    outreachCompositeMediaMaxBudgetMs,
    commerceMcpRequestTimeoutMs,
    metaSampleOperationTimeoutMs,
  });
  assert.equal(outreachCompositeMediaTimeoutMs, 5_000);
  assert.equal(outreachCompositeMediaMaxBudgetMs, 30_000);
  assert.equal(validateConfiguration(registry.get(key)!, stored).ok, false);
});

test("existing recovery execution revisions inherit the configurable outreach ceiling", async () => {
  const { readConfiguration } =
    await import("../../src/lib/admin/platform-configuration/repository.ts");
  const key = "commerce.recoveryExecution";
  const contract = registry.get(key)!;
  const { initialOutreachMaxToolCalls, ...legacy } = contract.defaults!;
  const db = {
    platformConfiguration: {
      findUnique: async () => ({
        value: { ...legacy, initialOutreachToolCalls: 80, offerAiTimeoutMs: 1_500 },
        version: 5,
        updatedAt: new Date(),
        updatedBy: "admin",
      }),
    },
  };
  const snapshot = await readConfiguration(db as never, "test", key, registry);
  assert.equal(snapshot.invalidStoredValue, false);
  assert.deepEqual(snapshot.value, { ...legacy, initialOutreachMaxToolCalls });

  const policy = {
    ...legacy,
    initialOutreachModelSteps: 120,
    studioPreviewDeadlineMs: 180_000,
    recoveryDelayMinutes: 0,
    initialOutreachMaxToolCalls: 96,
    initialOutreachMaxProductDetailReads: 72,
  };
  assert.deepEqual(validateConfiguration(contract, policy), {
    ok: true,
    values: policy,
  });
});
