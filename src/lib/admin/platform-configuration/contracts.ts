/** ARCH-043 Admin-owned configuration registry. */
import { COMMERCE_PREVIEW_CONTRACTS } from "./commerce-preview-contracts";
import type {
  ConfigurationContract,
  PublicContract,
  Registry,
} from "./contract-types";
import { DELIVERY_CONTINUITY_CONTRACT } from "./delivery-continuity-contract";
import {
  PLATFORM_SERVICE_POLICY_CONTRACTS,
  SPEECH_TRANSCRIPTION_CONTRACT,
} from "./platform-service-policy-contracts";
import { RECOVERY_POLICY_CONTRACTS } from "./recovery-policy-contracts";
import { ROUTING_AGENT_CONTRACT } from "./routing-agent-contract";
import { PLATFORM_SECRET_CONTRACTS } from "./secrets-contracts";
import { WOOCOMMERCE_POLICY_CONTRACTS } from "./woocommerce-policy-contracts";

export type {
  ConfigurationContract,
  FieldContract,
  PublicContract,
  Registry,
  ValidationResult,
} from "./contract-types";
export { APPROVED_PREVIEW_SLOT_MS } from "./commerce-preview-contracts";
export { isSafeHttpsUrl, validateConfiguration } from "./contract-validation";
export { RECOVERY_WHATSAPP_DELIVERY_KEY } from "./recovery-policy-contracts";

export const PLATFORM_POLICY_CONTRACTS: readonly ConfigurationContract[] =
  Object.freeze([
    ...RECOVERY_POLICY_CONTRACTS,
    ...WOOCOMMERCE_POLICY_CONTRACTS,
    SPEECH_TRANSCRIPTION_CONTRACT,
    ...COMMERCE_PREVIEW_CONTRACTS,
    ...PLATFORM_SERVICE_POLICY_CONTRACTS,
    ROUTING_AGENT_CONTRACT,
    DELIVERY_CONTINUITY_CONTRACT,
  ]);

/** Dependency injection here is for isolated tests only; production callers use the closed registry. */
export function createConfigurationRegistry(
  definitions: readonly ConfigurationContract[],
): Registry {
  const registry = new Map<string, ConfigurationContract>();
  for (const definition of definitions) {
    if (
      !/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z][a-zA-Z0-9]*)+$/.test(definition.key) ||
      registry.has(definition.key)
    ) {
      throw new Error("Invalid or duplicate server-owned configuration key");
    }
    if (definition.canReset && !definition.defaults)
      throw new Error("Reset requires reviewed defaults");
    if (definition.defaultsOnRead && !definition.defaults)
      throw new Error("Read defaults require reviewed defaults");
    if (definition.kind === "secret" && definition.defaults)
      throw new Error("Secret defaults are forbidden");
    if (
      new Set(definition.fields.map((field) => field.name)).size !==
      definition.fields.length
    ) {
      throw new Error("Duplicate configuration field");
    }
    registry.set(definition.key, definition);
  }
  return registry;
}
export const PLATFORM_POLICY_REGISTRY = createConfigurationRegistry(
  PLATFORM_POLICY_CONTRACTS,
);
// ADMIN-002 reuses the same registry architecture; the non-secret entrypoint remains policy-only.
export const PLATFORM_CONFIGURATION_REGISTRY = createConfigurationRegistry([
  ...PLATFORM_POLICY_CONTRACTS,
  ...PLATFORM_SECRET_CONTRACTS,
]);

export function publicContracts(
  registry: Registry = PLATFORM_POLICY_REGISTRY,
  includeSecrets = false,
): PublicContract[] {
  return [...registry.values()]
    .filter((contract) => includeSecrets || contract.kind === "policy")
    .map((contract) => ({
      key: contract.key,
      title: contract.title,
      description: contract.description,
      kind: contract.kind,
      fields: contract.fields.map((field) => ({ ...field })),
      defaults: contract.defaults ? { ...contract.defaults } : undefined,
      canReset: contract.canReset,
      requiredRole: contract.requiredRole,
      ...(contract.editor ? { editor: contract.editor } : {}),
    }));
}
