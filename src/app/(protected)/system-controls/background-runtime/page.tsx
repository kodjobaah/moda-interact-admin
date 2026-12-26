import { getBackgroundRuntimeConfig } from "@/app/actions/background-runtime-controls";
import { AdminShell } from "@/components/admin/admin-shell";
import { BackgroundRuntimeControls } from "@/components/admin/background-runtime-controls";
import { ConfigurationEditor } from "@/components/admin/platform-configuration/configuration-editor";
import { RECOVERY_WHATSAPP_DELIVERY_KEY } from "@/lib/admin/platform-configuration/contracts";
import { configurationPageData } from "@/lib/admin/platform-configuration/service";
import { requirePlatformAdminPage } from "@/lib/auth/platform-admin";

export const dynamic = "force-dynamic";

export default async function BackgroundRuntimePage() {
  await requirePlatformAdminPage();
  const config = await getBackgroundRuntimeConfig();
  const delivery = config.canMutate
    ? await configurationPageData(RECOVERY_WHATSAPP_DELIVERY_KEY)
    : null;
  const deliveryContract = delivery?.contracts.find(
    ({ key }) => key === RECOVERY_WHATSAPP_DELIVERY_KEY,
  );

  return (
    <AdminShell active="background-runtime">
      <div className="flex-1 overflow-auto p-4 sm:p-8">
        {delivery && deliveryContract ? (
          <div className="mb-6 mx-auto max-w-7xl">
            <ConfigurationEditor
              key={delivery.snapshot.version}
              contract={deliveryContract}
              snapshot={delivery.snapshot}
            />
          </div>
        ) : null}
        <BackgroundRuntimeControls config={config} />
      </div>
    </AdminShell>
  );
}
