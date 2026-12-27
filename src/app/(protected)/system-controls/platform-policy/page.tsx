import { AdminShell } from "@/components/admin/admin-shell";
import { PlatformPolicyControls } from "@/components/admin/billing-controls";
import { McpExecutionPolicyControls } from "@/components/admin/mcp-execution-policy/mcp-execution-policy-controls";
import {
  readMcpExecutionPolicy,
  type McpExecutionPolicyDocument,
} from "@/lib/admin/mcp-execution-policy";
import { LivePlatformPolicyControls } from "@/components/admin/commerce-model-policy/live-platform-policy";
import { getPlatformBillingPolicy } from "@/lib/admin/billing-controls";
import { getLivePlatformPolicyDashboard } from "@/lib/admin/commerce-model-platform-policy";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";
import { PlatformPolicyTabs } from "@/components/admin/platform-policy-tabs";
import { ConfigurationEditor } from "@/components/admin/platform-configuration/configuration-editor";
import { ConfigurationHistoryPanel } from "@/components/admin/platform-configuration/configuration-history";
import {
  PLATFORM_POLICY_REGISTRY,
  publicContracts,
} from "@/lib/admin/platform-configuration/contracts";
import { configurationPageData } from "@/lib/admin/platform-configuration/service";
import { RECOVERY_REPLY_LAYOUTS_KEY } from "@modainteract/moda-interact-shared/commerce";

export const dynamic = "force-dynamic";

export default async function PlatformPolicyPage({
  searchParams,
}: {
  searchParams: Promise<{ commerceHistoryPage?: string }>;
}) {
  const principal = await requirePlatformAdminPage();
  const rawPage = (await searchParams).commerceHistoryPage ?? "0";
  const page = /^\d{1,4}$/.test(rawPage) ? Math.min(Number(rawPage), 1000) : 0;
  const [
    policy,
    commercePolicy,
    recoveryExecution,
    recoveryReply,
    recoveryReplyLayouts,
    deliveryContinuity,
  ] = await Promise.all([
    getPlatformBillingPolicy(),
    principal.role === "SUPER_ADMIN"
      ? getLivePlatformPolicyDashboard(page)
      : null,
    principal.role === "SUPER_ADMIN"
      ? configurationPageData("commerce.recoveryExecution")
      : null,
    principal.role === "SUPER_ADMIN"
      ? configurationPageData("commerce.recoveryReply")
      : null,
    principal.role === "SUPER_ADMIN"
      ? configurationPageData(RECOVERY_REPLY_LAYOUTS_KEY)
      : null,
    principal.role === "SUPER_ADMIN"
      ? configurationPageData("recovery.deliveryContinuity")
      : null,
  ]);
  const recoveryReplyContract = publicContracts(PLATFORM_POLICY_REGISTRY).find(
    (contract) => contract.key === "commerce.recoveryReply",
  );
  const recoveryReplyLayoutsContract = publicContracts(PLATFORM_POLICY_REGISTRY).find(
    (contract) => contract.key === RECOVERY_REPLY_LAYOUTS_KEY,
  );
  const recoveryExecutionContract = publicContracts(
    PLATFORM_POLICY_REGISTRY,
  ).find((contract) => contract.key === "commerce.recoveryExecution");

  const deliveryContinuityContract = publicContracts(
    PLATFORM_POLICY_REGISTRY,
  ).find((contract) => contract.key === "recovery.deliveryContinuity");

  let mcpDocument: McpExecutionPolicyDocument | null = null;
  let mcpError: string | null = null;
  if (principal.role === "SUPER_ADMIN" && policy) {
    try {
      mcpDocument = readMcpExecutionPolicy(policy.mcpExecutionPolicy);
    } catch {
      mcpError =
        "Stored MCP policy has an unsupported or invalid JSON structure. Editing is disabled until corrected.";
    }
  }

  return (
    <AdminShell active="platform-policy">
      <div className="flex-1 overflow-auto p-4 sm:p-8">
        <PlatformPolicyTabs
          billing={<PlatformPolicyControls policy={policy} />}
          deliveryContinuity={
            deliveryContinuity && deliveryContinuityContract ? (
              <div className="space-y-6">
                <ConfigurationEditor
                  key={`recovery.deliveryContinuity:${deliveryContinuity.snapshot.version}`}
                  contract={deliveryContinuityContract}
                  snapshot={deliveryContinuity.snapshot}
                />
                <ConfigurationHistoryPanel
                  history={deliveryContinuity.history}
                  keyName="recovery.deliveryContinuity"
                  secret={false}
                />
              </div>
            ) : null
          }
          mcp={
            principal.role === "SUPER_ADMIN" ? (
              <McpExecutionPolicyControls
                key={policy?.version ?? "missing"}
                version={policy?.version ?? null}
                document={mcpDocument}
                error={mcpError}
              />
            ) : (
              <p>SUPER_ADMIN access is required.</p>
            )
          }
          commerce={
            <div className="space-y-6">
              {recoveryExecution && recoveryExecutionContract && (
                <>
                  <ConfigurationEditor
                    key={`${recoveryExecution.snapshot.version}`}
                    contract={recoveryExecutionContract}
                    snapshot={recoveryExecution.snapshot}
                  />
                  <ConfigurationHistoryPanel
                    history={recoveryExecution.history}
                    keyName="commerce.recoveryExecution"
                    secret={false}
                  />
                </>
              )}
              {recoveryReply && recoveryReplyContract && (
                <ConfigurationEditor
                  key={`commerce.recoveryReply:${recoveryReply.snapshot.version}`}
                  contract={recoveryReplyContract}
                  snapshot={recoveryReply.snapshot}
                />
              )}
              {recoveryReplyLayouts && recoveryReplyLayoutsContract && (
                <>
                  <ConfigurationEditor
                    key={`${RECOVERY_REPLY_LAYOUTS_KEY}:${recoveryReplyLayouts.snapshot.version}`}
                    contract={recoveryReplyLayoutsContract}
                    snapshot={recoveryReplyLayouts.snapshot}
                  />
                  <ConfigurationHistoryPanel
                    history={recoveryReplyLayouts.history}
                    keyName={RECOVERY_REPLY_LAYOUTS_KEY}
                    secret={false}
                  />
                </>
              )}
              {commercePolicy && (
                <LivePlatformPolicyControls
                  key={
                    commercePolicy.policy
                      ? `${commercePolicy.policy.id}:${commercePolicy.policy.editVersion}`
                      : "missing"
                  }
                  policy={commercePolicy.policy}
                  history={commercePolicy.history}
                  page={page}
                  hasMore={commercePolicy.hasMore}
                  canEdit={principal.role === "SUPER_ADMIN"}
                />
              )}
            </div>
          }
        />
      </div>
    </AdminShell>
  );
}
