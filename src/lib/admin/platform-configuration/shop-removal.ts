import { Prisma, type PrismaClient } from "@prisma/client";
import { requireConfigurationSuperAdmin } from "./configuration-authorization";
import { ConfigurationError } from "./errors";

export const SHOP_REMOVAL_KEY = "shop.removal";
const PAGE_SIZE = 20;

export const SHOP_REMOVAL_FIELDS = [
  {
    name: "removalDelaySeconds",
    min: 0,
    max: 2_505_600,
    defaultValue: 2_505_600,
  },
  { name: "schedulerIntervalMinutes", min: 1, max: 1_440, defaultValue: 60 },
] as const;

export type ShopRemovalPolicyValues = Record<
  (typeof SHOP_REMOVAL_FIELDS)[number]["name"],
  number
>;
const DEFAULT_POLICY: ShopRemovalPolicyValues = {
  removalDelaySeconds: SHOP_REMOVAL_FIELDS[0].defaultValue,
  schedulerIntervalMinutes: SHOP_REMOVAL_FIELDS[1].defaultValue,
};

type Database = Pick<
  PrismaClient,
  | "$transaction"
  | "$queryRaw"
  | "shopRemovalPolicy"
  | "shopRemoval"
  | "platformConfigurationAudit"
>;

export type ShopRemovalStatusRow = {
  id: string;
  shopDomain: string;
  status: string;
  installationGeneration: number;
  removalDueAt: Date | null;
  removalDeadlineAt: Date | null;
  lastRemovalCompletedAt: Date | null;
  lastAttempt: string | null;
  lastFailureCode: string | null;
};

function integer(value: unknown, min: number, max: number): number | undefined {
  const parsed =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof parsed === "number" &&
    Number.isSafeInteger(parsed) &&
    parsed >= min &&
    parsed <= max
    ? parsed
    : undefined;
}

export function parseShopRemovalPolicy(input: Record<string, unknown>): {
  values: ShopRemovalPolicyValues;
  expectedVersion: number;
} {
  const delay = integer(
    input.removalDelaySeconds,
    SHOP_REMOVAL_FIELDS[0].min,
    SHOP_REMOVAL_FIELDS[0].max,
  );
  const interval = integer(
    input.schedulerIntervalMinutes,
    SHOP_REMOVAL_FIELDS[1].min,
    SHOP_REMOVAL_FIELDS[1].max,
  );
  const expectedVersion = integer(input.expectedVersion, 0, 2_147_483_646);
  if (
    delay === undefined ||
    interval === undefined ||
    expectedVersion === undefined
  ) {
    throw new ConfigurationError(
      "INVALID_INPUT",
      "Enter whole numbers within the displayed ranges.",
    );
  }
  return {
    values: { removalDelaySeconds: delay, schedulerIntervalMinutes: interval },
    expectedVersion,
  };
}

export async function readShopRemovalPolicy(
  db: Pick<Database, "shopRemovalPolicy" | "platformConfigurationAudit">,
) {
  const values = await db.shopRemovalPolicy.findUnique({
    where: { id: "default" },
    select: { removalDelaySeconds: true, schedulerIntervalMinutes: true },
  });
  const latest = await db.platformConfigurationAudit.findFirst({
    where: { key: SHOP_REMOVAL_KEY },
    orderBy: { resultingVersion: "desc" },
    select: { resultingVersion: true },
  });
  return {
    values: values ?? DEFAULT_POLICY,
    version: latest?.resultingVersion ?? 0,
  };
}

export async function writeShopRemovalPolicy(
  db: Pick<Database, "$transaction">,
  input: Record<string, unknown>,
  actor: {
    id: string;
    environment: string;
    role: Parameters<typeof requireConfigurationSuperAdmin>[0]["role"];
  },
): Promise<{ version: number }> {
  requireConfigurationSuperAdmin(actor);
  const { values, expectedVersion } = parseShopRemovalPolicy(input);
  return db.$transaction(async (tx) => {
    // The singleton policy is shared by all workers in this database.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('platform-configuration:shop-removal', 0)) IS NULL`;
    const previous = await readShopRemovalPolicy(tx);
    if (previous.version !== expectedVersion) {
      throw new ConfigurationError(
        "CONFLICT",
        "Policy changed. Refresh before saving.",
      );
    }
    if (
      previous.values.removalDelaySeconds === values.removalDelaySeconds &&
      previous.values.schedulerIntervalMinutes ===
        values.schedulerIntervalMinutes
    )
      return { version: expectedVersion };

    const version = expectedVersion + 1;
    await tx.shopRemovalPolicy.upsert({
      where: { id: "default" },
      create: { id: "default", ...values },
      update: values,
    });
    await tx.platformConfigurationAudit.create({
      data: {
        environment: actor.environment,
        key: SHOP_REMOVAL_KEY,
        expectedVersion,
        resultingVersion: version,
        beforeValue: previous.values,
        afterValue: values,
        actorId: actor.id,
      },
    });
    return { version };
  });
}

export async function readShopRemovalStatus(
  db: Pick<Database, "$queryRaw" | "shopRemoval">,
  cursor?: string,
) {
  if (
    cursor !== undefined &&
    (typeof cursor !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(cursor))
  ) {
    throw new ConfigurationError("INVALID_INPUT", "Invalid status cursor.");
  }
  const previous = cursor
    ? await db.shopRemoval.findUnique({
        where: { id: cursor },
        select: { id: true, createdAt: true },
      })
    : null;
  if (cursor && !previous)
    throw new ConfigurationError("INVALID_INPUT", "Invalid status cursor.");

  const rows = await db.$queryRaw<ShopRemovalStatusRow[]>(Prisma.sql`
    SELECT r."id", r."shopDomain", r."status"::text AS "status",
           r."installationGeneration", r."removalDueAt", r."removalDeadlineAt",
           r."lastRemovalCompletedAt", attempt."type"::text AS "lastAttempt",
           failure."failureCode" AS "lastFailureCode"
    FROM commerce."ShopRemoval" AS r
    LEFT JOIN LATERAL (
      SELECT e."type"
      FROM commerce."ShopRemovalEvent" AS e
      WHERE e."shopRemovalId" = r."id"
        AND e."installationGeneration" = r."installationGeneration"
        AND e."type" IN ('REMOVAL_STARTED', 'REMOVAL_FAILED', 'REMOVAL_COMPLETED')
      ORDER BY e."occurredAt" DESC, e."id" DESC
      LIMIT 1
    ) AS attempt ON true
    LEFT JOIN LATERAL (
      SELECT e."failureCode"
      FROM commerce."ShopRemovalEvent" AS e
      WHERE e."shopRemovalId" = r."id"
        AND e."installationGeneration" = r."installationGeneration"
        AND e."type" = 'REMOVAL_FAILED'
      ORDER BY e."occurredAt" DESC, e."id" DESC
      LIMIT 1
    ) AS failure ON true
    ${previous ? Prisma.sql`WHERE (r."createdAt", r."id") < (${previous.createdAt}, ${previous.id})` : Prisma.empty}
    ORDER BY r."createdAt" DESC, r."id" DESC
    LIMIT ${PAGE_SIZE + 1}
  `);
  return {
    entries: rows.slice(0, PAGE_SIZE),
    nextCursor: rows.length > PAGE_SIZE ? rows[PAGE_SIZE - 1].id : null,
  };
}
