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

import { CommerceExecutionPolicyNavigation } from "@/components/admin/commerce-model-policy/commerce-execution-policy-navigation";
import { readPlatformPolicyEditor } from "@/components/admin/platform-configuration/platform-policy-editor-panel";
import { commercePolicySections } from "@/lib/admin/platform-configuration/platform-policy-navigation";
import { DELIVERY_CONTINUITY_KEY } from "@/lib/admin/platform-configuration/delivery-continuity-contract";

export const dynamic = "force-dynamic";

export default async function PlatformPolicyPage({
  searchParams,
}: {
  searchParams: Promise<{
    section?: string;
    commerce?: string;
    commerceHistoryPage?: string;
    cursor?: string;
  }>;
}) {
  const principal = await requirePlatformAdminPage();
  const params = await searchParams;
  const rawPage = params.commerceHistoryPage ?? "0";
  const page = /^\d{1,4}$/.test(rawPage) ? Math.min(Number(rawPage), 1000) : 0;
  const canEdit = principal.role === "SUPER_ADMIN";
  const initialTab =
    canEdit && params.section === "deliveryContinuity"
      ? "deliveryContinuity"
      : canEdit && (params.section === "commerce" || params.commerceHistoryPage)
        ? "commerce"
        : params.section === "mcp"
          ? "mcp"
          : "billing";
  const section =
    commercePolicySections.find(({ id }) => id === params.commerce) ??
    (params.commerceHistoryPage
      ? commercePolicySections[3]
      : commercePolicySections[0]);
  const [policy, commercePolicy, commerceEditor, deliveryEditor] =
    await Promise.all([
      getPlatformBillingPolicy(),
      canEdit && section.key === null
        ? getLivePlatformPolicyDashboard(page)
        : null,
      canEdit && section.key !== null
        ? readPlatformPolicyEditor(
            section.key,
            initialTab === "commerce" ? params.cursor : undefined,
          )
        : null,
      canEdit
        ? readPlatformPolicyEditor(
            DELIVERY_CONTINUITY_KEY,
            initialTab === "deliveryContinuity" ? params.cursor : undefined,
          )
        : null,
    ]);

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
          key={initialTab}
          initialTab={initialTab}
          deliveryContinuity={deliveryEditor}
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
            canEdit ? (
              <CommerceExecutionPolicyNavigation selected={section.id}>
                {commerceEditor}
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
                    canEdit
                  />
                )}
              </CommerceExecutionPolicyNavigation>
            ) : (
              <p>SUPER_ADMIN access is required.</p>
            )
          }
        />
      </div>
    </AdminShell>
  );
}
