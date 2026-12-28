import { ConfigurationEditor } from "./configuration-editor";
import { ConfigurationHistoryPanel } from "./configuration-history";
import {
  PLATFORM_POLICY_REGISTRY,
  publicContracts,
} from "@/lib/admin/platform-configuration/contracts";
import { configurationPageData } from "@/lib/admin/platform-configuration/service";
import { platformPolicyHref } from "@/lib/admin/platform-configuration/platform-policy-navigation";

export async function readPlatformPolicyEditor(
  policyKey: string,
  cursor?: string,
) {
  const contract = publicContracts(PLATFORM_POLICY_REGISTRY).find(
    ({ key }) => key === policyKey,
  );
  if (!contract) return null;
  const { snapshot, history } = await configurationPageData(policyKey, cursor);

  return (
    <div className="space-y-6">
      <ConfigurationEditor
        key={`${policyKey}:${snapshot.version}`}
        contract={contract}
        snapshot={snapshot}
      />
      <ConfigurationHistoryPanel
        history={history}
        keyName={policyKey}
        pageHref={platformPolicyHref(policyKey)}
      />
    </div>
  );
}
