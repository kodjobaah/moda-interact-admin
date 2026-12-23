#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const PRODUCTION_DATABASE = "moda_interact_postgres_production";
const TEST_DATABASE = "moda_interact_postgres_test";
const TRANSACTION_TIMEOUT = { maxWait: 10_000, timeout: 120_000 };

const HELP = `Copy Moda-authored WhatsApp templates and saved translations from Production to Test.

Usage:
  node scripts/migrate-whatsapp-templates-prod-to-test.mjs --actor-admin-email EMAIL [--apply]

Set MODA_TEMPLATE_PROD_DATABASE_URL and MODA_TEMPLATE_TEST_DATABASE_URL in the
environment before running. Use a read-only Production database account where
available. EMAIL must identify an active Super Admin in Test.

The default run previews the import. Add --apply to commit it to Test.
Existing matching Test records are reused. Content conflicts stop the import.
Provider approvals, WABA configuration, active assignments, and translation jobs
are environment-specific and are outside this catalogue import.
`;

class MigrationError extends Error {}

const definitionContent = {
  kind: true,
  purpose: true,
  offerType: true,
  audience: true,
  providerTemplateName: true,
  category: true,
  sourceLanguageTag: true,
  astSchemaVersion: true,
  sourceHash: true,
  clonedFromDefinitionId: true,
};
const localeContent = {
  languageTag: true,
  providerLanguageCode: true,
  localeAst: true,
  contentHash: true,
};
const project = (record, fields) =>
  Object.fromEntries(Object.keys(fields).map((key) => [key, record[key]]));

function databaseUrl(env, key, expectedDatabase) {
  let url;
  try {
    url = new URL(env[key]);
  } catch {
    throw new MigrationError(`Set ${key} to a PostgreSQL connection URL.`);
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.pathname !== `/${expectedDatabase}`
  ) {
    throw new MigrationError(`${key} must point to ${expectedDatabase}.`);
  }
  return url.toString();
}

async function requireDatabase(tx, expected) {
  const [row] = await tx.$queryRaw`SELECT current_database() AS name`;
  if (row?.name !== expected)
    throw new MigrationError(`Connected database must be ${expected}.`);
}

async function readProduction(db) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await requireDatabase(tx, PRODUCTION_DATABASE);
      const definitions = await tx.whatsAppTemplateDefinition.findMany({
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          ...definitionContent,
          status: true,
          retiredAt: true,
          createdAt: true,
          locales: {
            select: {
              id: true,
              ...localeContent,
              status: true,
              reviewedAt: true,
              reviewedByAdmin: { select: { email: true } },
              createdAt: true,
            },
          },
        },
      });
      const recoveryDefaultCount =
        await tx.whatsAppRecoveryTemplateDefault.count();
      const activeWrapperCount =
        await tx.whatsAppConversationWrapperActiveSlot.count();
      return { definitions, recoveryDefaultCount, activeWrapperCount };
    },
    { ...TRANSACTION_TIMEOUT, isolationLevel: "RepeatableRead" },
  );
}

function insertionBatches(definitions, presentIds) {
  let pending = definitions;
  const batches = [];
  while (pending.length > 0) {
    const batch = pending.filter(
      (definition) =>
        !definition.clonedFromDefinitionId ||
        presentIds.has(definition.clonedFromDefinitionId),
    );
    if (batch.length === 0)
      throw new MigrationError(
        "Could not resolve the imported template clone ancestry.",
      );
    batches.push(batch);
    for (const definition of batch) presentIds.add(definition.id);
    pending = pending.filter((definition) => !presentIds.has(definition.id));
  }
  return batches;
}

export function planCatalogueImport(
  source,
  existing,
  actorId,
  reviewers,
  dbNull,
) {
  const targets = new Map(existing.map((template) => [template.id, template]));
  const definitions = [];
  const locales = [];
  let unmatchedReviewerCount = 0;
  for (const template of source) {
    const target = targets.get(template.id);
    const content = project(template, definitionContent);
    if (target) {
      if (!isDeepStrictEqual(content, project(target, definitionContent)))
        throw new MigrationError(
          `Test has different content for template ${template.id}.`,
        );
    } else {
      const retired =
        template.status === "RETIRED" || Boolean(template.retiredAt);
      definitions.push({
        id: template.id,
        ...content,
        createdByAdminId: actorId,
        status: retired ? "RETIRED" : "SAVED",
        retiredAt: retired ? template.retiredAt : null,
        createdAt: template.createdAt,
      });
    }

    const targetLocales = new Map(
      target?.locales.map((locale) => [locale.languageTag, locale]),
    );
    for (const locale of template.locales) {
      const existingLocale = targetLocales.get(locale.languageTag);
      const saved = project(locale, localeContent);
      if (existingLocale) {
        if (!isDeepStrictEqual(saved, project(existingLocale, localeContent))) {
          throw new MigrationError(
            `Test has different content for ${template.id} / ${locale.languageTag}.`,
          );
        }
        continue;
      }
      const reviewerEmail = locale.reviewedByAdmin?.email.toLowerCase();
      const reviewedByAdminId = reviewers.get(reviewerEmail) ?? null;
      if (reviewerEmail && !reviewedByAdminId) unmatchedReviewerCount++;
      locales.push({
        id: locale.id,
        definitionId: template.id,
        ...saved,
        localeAst: saved.localeAst ?? dbNull,
        status: locale.status,
        reviewedAt: locale.reviewedAt,
        reviewedByAdminId,
        createdAt: locale.createdAt,
      });
    }
  }
  return {
    definitionBatches: insertionBatches(definitions, new Set(targets.keys())),
    locales,
    definitionCount: definitions.length,
    unmatchedReviewerCount,
  };
}

async function importTest(db, source, options, dbNull) {
  return db.$transaction(
    async (tx) => {
      if (!options.apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await requireDatabase(tx, TEST_DATABASE);
      const actor = await tx.platformAdmin.findFirst({
        where: {
          email: { equals: options.email, mode: "insensitive" },
          active: true,
          role: "SUPER_ADMIN",
        },
        select: { id: true },
      });
      if (!actor)
        throw new MigrationError(
          "The specified Test Super Admin was not found.",
        );

      const emails = [
        ...new Set(
          source.definitions.flatMap((template) =>
            template.locales.flatMap((locale) =>
              locale.reviewedByAdmin ? [locale.reviewedByAdmin.email] : [],
            ),
          ),
        ),
      ];
      const reviewers = await tx.platformAdmin.findMany({
        where: { email: { in: emails, mode: "insensitive" } },
        select: { id: true, email: true },
      });
      const existing = await tx.whatsAppTemplateDefinition.findMany({
        where: {
          id: { in: source.definitions.map((template) => template.id) },
        },
        select: {
          id: true,
          ...definitionContent,
          locales: { select: localeContent },
        },
      });
      const plan = planCatalogueImport(
        source.definitions,
        existing,
        actor.id,
        new Map(reviewers.map(({ email, id }) => [email.toLowerCase(), id])),
        dbNull,
      );
      const counts = {
        sourceDefinitions: source.definitions.length,
        sourceLocales: source.definitions.reduce(
          (count, row) => count + row.locales.length,
          0,
        ),
        newDefinitions: plan.definitionCount,
        newLocales: plan.locales.length,
        localeReviewersWithoutTestAccount: plan.unmatchedReviewerCount,
        productionRecoveryDefaultSlots: source.recoveryDefaultCount,
        productionActiveWrapperSlots: source.activeWrapperCount,
      };
      if (options.apply && (counts.newDefinitions || counts.newLocales)) {
        for (const data of plan.definitionBatches)
          await tx.whatsAppTemplateDefinition.createMany({ data });
        for (let start = 0; start < plan.locales.length; start += 500) {
          await tx.whatsAppTemplateLocale.createMany({
            data: plan.locales.slice(start, start + 500),
          });
        }
        await tx.commerceAuditEvent.create({
          data: {
            actorType: "PLATFORM_ADMIN",
            actorAdminId: actor.id,
            action: "CREATE_WHATSAPP_TEMPLATE_DEFINITION",
            environment: "TEST",
            operationId: `whatsapp-template-import:${randomUUID()}`,
            reason:
              "Imported the Production WhatsApp template catalogue into Test",
            metadata: counts,
          },
          select: { id: true },
        });
      }
      return counts;
    },
    { ...TRANSACTION_TIMEOUT, isolationLevel: "Serializable" },
  );
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        help: { type: "boolean", short: "h" },
        apply: { type: "boolean" },
        "actor-admin-email": { type: "string" },
      },
    }));
  } catch {
    throw new MigrationError("Invalid arguments. Run with --help.");
  }
  if (values.help) {
    console.log(HELP);
    return;
  }
  const email = values["actor-admin-email"]?.trim();
  if (!email) throw new MigrationError("--actor-admin-email is required.");
  const prodUrl = databaseUrl(
    process.env,
    "MODA_TEMPLATE_PROD_DATABASE_URL",
    PRODUCTION_DATABASE,
  );
  const testUrl = databaseUrl(
    process.env,
    "MODA_TEMPLATE_TEST_DATABASE_URL",
    TEST_DATABASE,
  );
  const {
    default: { Prisma, PrismaClient },
  } = await import("@prisma/client");
  const prod = new PrismaClient({ datasourceUrl: prodUrl });
  const test = new PrismaClient({ datasourceUrl: testUrl });
  try {
    const source = await readProduction(prod);
    const counts = await importTest(
      test,
      source,
      { apply: values.apply, email },
      Prisma.DbNull,
    );
    console.log(
      JSON.stringify(
        { mode: values.apply ? "applied" : "dry-run", ...counts },
        null,
        2,
      ),
    );
  } finally {
    await Promise.allSettled([prod.$disconnect(), test.$disconnect()]);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error) => {
    const code = String(error.code ?? error.errorCode ?? "");
    console.error(
      error instanceof MigrationError
        ? error.message
        : `Migration failed${/^[A-Z][A-Z0-9_]+$/.test(code) ? ` (${code})` : ""}. Check database connectivity, permissions, and the generated Prisma client.`,
    );
    process.exitCode = 1;
  });
}
