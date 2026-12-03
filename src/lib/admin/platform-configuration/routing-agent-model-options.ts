import type { PrismaClient } from "@prisma/client";
import { hasValidRoutingModelConfiguration } from "./routing-agent-references";

export type RoutingModelOption = {
  id: string;
  displayName: string;
  provider: string;
  providerModelId: string;
};

/** Only eligible public model metadata crosses the server/client boundary. */
export async function readRoutingModelOptions(
  db: Pick<PrismaClient, "commerceModelCatalogueEntry">,
): Promise<RoutingModelOption[]> {
  const rows = await db.commerceModelCatalogueEntry.findMany({
    where: {
      enabled: true,
      editVersion: { gte: 1 },
      availability: {
        scope: "PLATFORM",
        shopId: null,
        enabled: true,
        editVersion: { gte: 1 },
      },
    },
    orderBy: [
      { displayName: "asc" },
      { providerModelId: "asc" },
      { id: "asc" },
    ],
    select: {
      id: true,
      displayName: true,
      provider: true,
      providerModelId: true,
      configurationSchemaVersion: true,
      configuration: true,
    },
  });
  return rows
    .filter(hasValidRoutingModelConfiguration)
    .map(({ id, displayName, provider, providerModelId }) => ({
      id,
      displayName,
      provider,
      providerModelId,
    }));
}
