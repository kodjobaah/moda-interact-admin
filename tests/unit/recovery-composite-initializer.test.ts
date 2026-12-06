import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { commonDefinition } from "../fixtures/arch075-common-layout";
import { initializeRecoveryComposites } from "../../src/lib/admin/whatsapp-templates/workflow/initialize-composites";

test("plans and creates all six composite drafts, then reuses the saved versions", async (t) => {
  const previous = process.env.DEPLOYMENT_ENVIRONMENT_NAME;
  process.env.DEPLOYMENT_ENVIRONMENT_NAME = "test";
  t.after(() => {
    if (previous === undefined) delete process.env.DEPLOYMENT_ENVIRONMENT_NAME;
    else process.env.DEPLOYMENT_ENVIRONMENT_NAME = previous;
  });
  const layout = commonDefinition();
  let active = false;
  const rows: Array<Record<string, unknown> & { locales: unknown[] }> = [];
  const tx = {
    $queryRaw: async () => [{ definitionId: layout.id }],
    platformAdmin: {
      findUnique: async () => ({
        id: "actor",
        role: "SUPER_ADMIN",
        active: true,
      }),
    },
    whatsAppConversationWrapperActiveSlot: {
      findUnique: async () => (active ? { definitionId: layout.id } : null),
    },
    whatsAppTemplateDefinition: {
      findUnique: async () => layout,
      findMany: async () => rows,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        rows.push({ ...data, locales: [] });
      },
    },
    whatsAppTemplateLocale: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        rows.find((row) => row.id === data.definitionId)!.locales.push(data);
      },
    },
    commerceAuditEvent: {
      create: async ({ data }: { data: { reason: string } }) => {
        assert.equal(data.reason, "Prepare recovery composites");
      },
    },
  };
  const db = {
    $transaction: async (callback: (client: typeof tx) => Promise<unknown>) =>
      callback(tx),
  } as unknown as Pick<PrismaClient, "$transaction">;
  const input = {
    environment: "test" as const,
    actorAdminEmail: "admin@example.com",
    reason: "Prepare recovery composites",
  };
  const blocked = await initializeRecoveryComposites(input, db);
  assert.match(blocked.blockedReason ?? "", /SHARED layout/);
  assert.ok(blocked.results.every(({ action }) => action === "BLOCKED"));

  active = true;
  const plan = await initializeRecoveryComposites(input, db);
  assert.equal(plan.results.length, 6);
  assert.ok(plan.results.every(({ action }) => action === "WOULD_CREATE"));
  assert.equal(rows.length, 0);

  const applied = await initializeRecoveryComposites(
    { ...input, mode: "APPLY" },
    db,
  );
  assert.deepEqual(
    applied.results.map(({ version }) => version?.definitionId),
    plan.results.map(({ version }) => version?.definitionId),
  );
  assert.ok(applied.results.every(({ action }) => action === "CREATED"));
  for (const row of rows) {
    const [locale] = row.locales as Array<{
      localeAst: {
        prepared: { parameterBindings: { headerMediaRole: string } };
      };
    }>;
    assert.equal(
      locale.localeAst.prepared.parameterBindings.headerMediaRole,
      "OUTREACH_COMPOSITE",
    );
  }
  const repeated = await initializeRecoveryComposites(
    { ...input, mode: "APPLY" },
    db,
  );
  assert.ok(repeated.results.every(({ action }) => action === "REUSE"));
  assert.equal(rows.length, 6);
});
