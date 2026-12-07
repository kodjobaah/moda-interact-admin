import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { commonDefinition } from "../fixtures/arch075-common-layout";
import { makeImmutableAuthoringRecord } from "../../src/lib/admin/whatsapp-templates/authoring/compiler";
import { templateHash } from "../../src/lib/admin/whatsapp-templates/authoring/identifiers";
import { verifyFrozenTemplateProjection } from "../../src/lib/admin/whatsapp-templates/authoring/frozen-projection";
import type { ImmutableAuthoringRecord } from "../../src/lib/admin/whatsapp-templates/authoring/types";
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
  function assertCopy(row: (typeof rows)[number], role?: string) {
    const [locale] = row.locales as Array<{
      localeAst: ImmutableAuthoringRecord;
      contentHash: string;
    }>;
    const { authoring, prepared } = locale.localeAst;
    assert.equal(authoring.family, "META_RECOVERY");
    assert.equal(prepared.family, "META_RECOVERY");
    assert.equal(prepared.parameterBindings.headerMediaRole, role);
    assert.equal(
      prepared.parameterBindings.body.filter(
        ({ variable }) => variable === "shop.name",
      ).length,
      role ? 0 : 1,
    );
    const body = prepared.components.find(
      (component) => component.type === "BODY",
    )?.text;
    assert.ok(typeof body === "string");
    if (role) {
      assert.match(body, /^(Your checkout|A reminder)/);
      assert.doesNotMatch(body, /Custom shop divider/);
      for (const link of ["shop.websiteUrl", "checkout.url"])
        assert.equal(
          prepared.parameterBindings.body.filter(
            ({ variable }) => variable === link,
          ).length,
          1,
        );
    } else {
      assert.match(body, /^Welcome to /);
    }
    return locale;
  }
  for (const row of rows) assertCopy(row, "OUTREACH_COMPOSITE");
  const repeated = await initializeRecoveryComposites(
    { ...input, mode: "APPLY" },
    db,
  );
  assert.ok(repeated.results.every(({ action }) => action === "REUSE"));
  assert.equal(rows.length, 6);

  const imageLocale = assertCopy(rows[0], "OUTREACH_COMPOSITE");
  const revised = imageLocale.localeAst.authoring;
  assert.equal(revised.family, "META_RECOVERY");
  imageLocale.localeAst = makeImmutableAuthoringRecord({
    ...revised,
    shopIdentityInImage: undefined,
  });
  imageLocale.contentHash = templateHash(imageLocale.localeAst.prepared);
  assert.equal(
    verifyFrozenTemplateProjection(
      imageLocale.localeAst,
      imageLocale.contentHash,
    ),
    imageLocale.localeAst.prepared,
  );
  const replacement = await initializeRecoveryComposites(
    { ...input, scenario: "INITIAL_NO_OFFER" },
    db,
  );
  assert.equal(replacement.results[0].action, "WOULD_CREATE");
  assert.equal(replacement.results[0].versions[0].reusable, false);

  const textInput = {
    ...input,
    mode: "APPLY" as const,
    format: "TEXT" as const,
  };
  const text = await initializeRecoveryComposites(textInput, db);
  assert.ok(text.results.every(({ action }) => action === "CREATED"));
  assert.equal(rows.length, 12);
  for (const row of rows.slice(6)) assertCopy(row);
  const repeatedText = await initializeRecoveryComposites(textInput, db);
  assert.ok(repeatedText.results.every(({ action }) => action === "REUSE"));
  assert.equal(rows.length, 12);
});
