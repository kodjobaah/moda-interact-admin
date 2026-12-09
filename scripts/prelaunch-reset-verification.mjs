import { createHash } from "node:crypto";
import {
  createReadStream,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute } from "node:path";

export const REHEARSAL_DB = "moda_reset_rehearsal_test";
const PRODUCTION_DB = "moda_interact_postgres_production";

export async function assertIsolatedRehearsal(db, options, env) {
  const url = new URL(env.DATABASE_URL);
  if (
    options.prelaunchProductionReset ||
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.pathname !== `/${REHEARSAL_DB}` ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Rehearsal must use the dedicated loopback-only disposable database.",
    );
  }
  const rows = await db.$queryRaw`SELECT current_database() AS name`;
  if (rows.length !== 1 || rows[0].name !== REHEARSAL_DB)
    throw new Error("Rehearsal database identity mismatch.");
}

async function backupHash(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

// Local operator evidence, not a cryptographic attestation of the rehearsal.
// It prevents an accidental direct production CLI invocation without a matching
// backup and recorded successful full-scope clone deletion.
export async function writeRehearsalManifest(
  backup,
  shops,
  purgeTestMarketingHistory = false,
  customersOnly = false,
  keepNoContactCustomers = false,
) {
  if (
    !isAbsolute(backup) ||
    !Array.isArray(shops) ||
    !shops.length ||
    shops.some((s) => !s.id || !s.domain) ||
    new Set(shops.map((s) => s.id)).size !== shops.length ||
    typeof purgeTestMarketingHistory !== "boolean" ||
    typeof customersOnly !== "boolean" ||
    typeof keepNoContactCustomers !== "boolean" ||
    (keepNoContactCustomers && !customersOnly) ||
    ((purgeTestMarketingHistory || customersOnly) && shops.length !== 1)
  ) {
    throw new Error("Invalid rehearsal manifest scope.");
  }
  const manifest = {
    version: 2,
    database: PRODUCTION_DB,
    backupSha256: await backupHash(backup),
    shops,
    purgeTestMarketingHistory,
    ...(customersOnly ? { customersOnly: true } : {}),
    ...(keepNoContactCustomers ? { keepNoContactCustomers: true } : {}),
  };
  writeFileSync(
    `${backup}.rehearsal.json`,
    JSON.stringify(manifest, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
}

export async function verifyRehearsalManifest(
  backup,
  shop,
  purgeTestMarketingHistory = false,
  customersOnly = false,
  keepNoContactCustomers = false,
) {
  let manifest;
  try {
    const path = `${backup}.rehearsal.json`;
    if (!statSync(path).isFile() || (statSync(path).mode & 0o077) !== 0)
      throw new Error("Manifest permissions");
    manifest = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new Error(
      "Production reset requires a successful deletion rehearsal manifest.",
    );
  }
  if (
    manifest.version !== 2 ||
    manifest.database !== PRODUCTION_DB ||
    manifest.purgeTestMarketingHistory !== purgeTestMarketingHistory ||
    (manifest.customersOnly ?? false) !== customersOnly ||
    (manifest.keepNoContactCustomers ?? false) !== keepNoContactCustomers ||
    ((purgeTestMarketingHistory || customersOnly) &&
      manifest.shops?.length !== 1) ||
    !Array.isArray(manifest.shops) ||
    !manifest.shops.some((s) => s.id === shop.id && s.domain === shop.domain) ||
    manifest.backupSha256 !== (await backupHash(backup))
  ) {
    throw new Error(
      "Rehearsal manifest does not match this merchant and backup.",
    );
  }
}

// No actual row values (including credentials) leave PostgreSQL. Compare a
// fixed set of shared config and other-merchant records inside the same tx.
const shared = {
  otherShops: ['commerce."Shop"', "id<>$1"],
  otherCustomers: ['commerce."Customer"', '"shopId"<>$1'],
  otherRecoveries: ['commerce."CheckoutRecovery"', '"shopId"<>$1'],
  otherReservations: ['billing."UsageReservation"', '"shopId"<>$1'],
  otherUsage: ['billing."UsageEvent"', '"shopId"<>$1'],
  otherAllowances: ['billing."ConversationAllowanceBlock"', '"shopId"<>$1'],
  otherReachability: [
    'whatsapp."WhatsAppRecipientReachability"',
    '"shopId"<>$1',
  ],
  senderPool: ['whatsapp."WhatsAppPoolSender"', "TRUE"],
  templates: ['whatsapp."WhatsAppTemplateDefinition"', "TRUE"],
  pricingPlans: ['billing."MerchantPricingPlan"', "TRUE"],
  billingPolicy: ['billing."PlatformBillingPolicy"', "TRUE"],
  runtime: ['public."BackgroundRuntimeConfig"', "TRUE"],
  configuration: ['public."PlatformConfiguration"', "TRUE"],
  administrators: ['public."PlatformAdmin"', "TRUE"],
};

export async function snapshotProtectedResetRows(db, shopId) {
  const sql = Object.entries(shared)
    .map(
      ([name, [table, where]]) =>
        `SELECT '${name}' AS name, count(*)::int AS count, md5(coalesce(string_agg(digest,'' ORDER BY digest),'')) AS digest FROM (SELECT md5(to_jsonb(t)::text) AS digest FROM ${table} t WHERE ${where}) protected_rows`,
    )
    .join(" UNION ALL ");
  const rows = await db.$queryRawUnsafe(sql, shopId);
  if (
    rows.length !== Object.keys(shared).length ||
    new Set(rows.map((row) => row.name)).size !== rows.length ||
    rows.some(
      (row) =>
        !Object.hasOwn(shared, row.name) ||
        !Number.isSafeInteger(row.count) ||
        row.count < 0 ||
        !/^[a-f0-9]{32}$/.test(row.digest),
    )
  ) {
    throw new Error("Invalid protected reset inventory");
  }
  return Object.fromEntries(
    rows.map((row) => [row.name, `${row.count}:${row.digest}`]),
  );
}

export function assertProtectedResetRows(before, after) {
  const changed = Object.keys(shared).filter(
    (name) =>
      typeof before[name] !== "string" ||
      typeof after[name] !== "string" ||
      before[name] !== after[name],
  );
  if (changed.length)
    throw new Error(
      `Protected rows changed during merchant reset: ${changed.join(", ")}`,
    );
}

export function assertLegacyInventoryGone(inventory) {
  const remaining = Object.entries(inventory)
    .filter(([, count]) => count !== 0)
    .map(([name]) => name);
  if (remaining.length)
    throw new Error(
      `Merchant rows remain after deletion: ${remaining.join(", ")}`,
    );
}
