import { requireConfigurationSuperAdmin } from "./configuration-authorization";
import { readRoutingModelOptions } from "./routing-agent-model-options";
import {
  readRoutingPromptOptions,
  publishRoutingPromptWithDependencies,
} from "./routing-agent-prompts";
import { prisma } from "@/lib/prisma";
import {
  requirePlatformAdminMutation,
  requirePlatformAdminRead,
  type PlatformAdminPrincipal,
} from "@/lib/auth/platform-admin";
import { getConfigurationEnvironment } from "./environment";
import {
  PLATFORM_POLICY_REGISTRY,
  publicContracts,
  type Registry,
} from "./contracts";
import { ConfigurationError } from "./errors";
import { readConfiguration, readConfigurationHistory } from "./repository";
import { mutateConfigurationWithDependencies } from "./mutate";
import {
  SHOP_REMOVAL_KEY,
  readShopRemovalPolicy,
  readShopRemovalStatus,
  writeShopRemovalPolicy,
} from "./shop-removal";

export { getConfigurationEnvironment };

export { requireConfigurationSuperAdmin } from "./configuration-authorization";

function policy(key: unknown, registry: Registry) {
  if (typeof key !== "string")
    throw new ConfigurationError("INVALID_INPUT", "Unsupported policy key.");
  const contract = registry.get(key);
  if (
    !contract ||
    contract.kind !== "policy" ||
    contract.requiredRole !== "SUPER_ADMIN"
  ) {
    throw new ConfigurationError("INVALID_INPUT", "Unsupported policy key.");
  }
  return contract;
}
/** Only a real persisted active SUPER_ADMIN may be recorded in the audit. */
async function authorId(principal: PlatformAdminPrincipal): Promise<string> {
  if (!principal.developmentBypass) return principal.id;
  const admin = await prisma.platformAdmin.findFirst({
    where: { role: "SUPER_ADMIN", active: true },
    select: { id: true },
  });
  if (!admin)
    throw new ConfigurationError(
      "FORBIDDEN",
      "Provision an active SUPER_ADMIN account before editing policies.",
    );
  return admin.id;
}

export async function configurationPageData(key: unknown, cursor?: string) {
  const principal = await requirePlatformAdminRead();
  requireConfigurationSuperAdmin(principal);
  const env = getConfigurationEnvironment();
  const selected = policy(key, PLATFORM_POLICY_REGISTRY);
  const snapshot = await readConfiguration(
    prisma,
    env,
    selected.key,
    PLATFORM_POLICY_REGISTRY,
  );
  const history = await readConfigurationHistory(
    prisma,
    env,
    selected.key,
    cursor,
  );
  return {
    contracts: publicContracts(),
    snapshot,
    history,
    environment: env,
    ...(selected.key === "recovery.routingAgent"
      ? {
          routingPrompts: await readRoutingPromptOptions(prisma),
          routingModels: await readRoutingModelOptions(prisma),
        }
      : {}),
  };
}
export async function readPlatformConfiguration(key: unknown) {
  const principal = await requirePlatformAdminRead();
  requireConfigurationSuperAdmin(principal);
  const env = getConfigurationEnvironment();
  return readConfiguration(
    prisma,
    env,
    policy(key, PLATFORM_POLICY_REGISTRY).key,
    PLATFORM_POLICY_REGISTRY,
  );
}
export async function listPlatformConfigurationAudit(
  key: unknown,
  cursor?: string,
) {
  const principal = await requirePlatformAdminRead();
  requireConfigurationSuperAdmin(principal);
  const env = getConfigurationEnvironment();
  return readConfigurationHistory(
    prisma,
    env,
    policy(key, PLATFORM_POLICY_REGISTRY).key,
    cursor,
  );
}

export async function updatePlatformConfiguration(input: unknown) {
  return authorizedMutation(input, "save");
}
export async function resetPlatformConfiguration(input: unknown) {
  return authorizedMutation(input, "reset");
}
async function authorizedMutation(input: unknown, operation: "save" | "reset") {
  const principal = await requirePlatformAdminMutation();
  requireConfigurationSuperAdmin(principal);
  const environment = getConfigurationEnvironment();
  const actorId = await authorId(principal);
  return mutateConfigurationWithDependencies(input, operation, {
    principal,
    environment,
    actorId,
    db: prisma,
    registry: PLATFORM_POLICY_REGISTRY,
  });
}

export async function publishRoutingPrompt(input: unknown) {
  const principal = await requirePlatformAdminMutation();
  requireConfigurationSuperAdmin(principal);
  return publishRoutingPromptWithDependencies(input, {
    principal,
    actorId: await authorId(principal),
    environment: getConfigurationEnvironment(),
    db: prisma,
  });
}

export async function shopRemovalConfigurationPageData(
  auditCursor?: string,
  statusCursor?: string,
) {
  const principal = await requirePlatformAdminRead();
  requireConfigurationSuperAdmin(principal);
  const environment = getConfigurationEnvironment();
  const [snapshot, history, status] = await Promise.all([
    prisma.$transaction(readShopRemovalPolicy, {
      isolationLevel: "RepeatableRead",
    }),
    readConfigurationHistory(
      prisma,
      environment,
      SHOP_REMOVAL_KEY,
      auditCursor,
    ),
    readShopRemovalStatus(prisma, statusCursor),
  ]);
  return { environment, snapshot, history, status };
}

export async function updateShopRemovalConfiguration(
  input: Record<string, unknown>,
) {
  const principal = await requirePlatformAdminMutation();
  requireConfigurationSuperAdmin(principal);
  return writeShopRemovalPolicy(prisma, input, {
    role: principal.role,
    id: await authorId(principal),
    environment: getConfigurationEnvironment(),
  });
}
