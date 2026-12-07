import type { PrismaClient } from "@prisma/client";
import type { CommonRecoveryLayoutReference } from "@modainteract/moda-interact-shared/commerce/presentation";
import { resolveDeploymentEnvironmentName } from "../../../auth/environment";
import {
  readSavedCommonLayout,
  SavedCommonLayoutError,
} from "../authoring/common-layout-repository";
import { makeImmutableAuthoringRecord } from "../authoring/compiler";
import { draftWithRecoveryFormat } from "../authoring/draft-operations";
import { verifyFrozenTemplateProjection } from "../authoring/frozen-projection";
import { providerTemplateName, templateHash } from "../authoring/identifiers";
import { insertTemplateRecordInTransaction } from "../authoring/repository";
import { DEFAULT_RECOVERY_OPT_OUT } from "../authoring/recovery-opt-out";
import {
  RECOVERY_SCENARIOS,
  scenarioBodyWithCommonLayout,
} from "../authoring/scenarios";
import type { ImmutableAuthoringRecord } from "../authoring/types";
import { validateTemplateAst } from "../authoring/validation";
import type { InitializeWrapperInput } from "../wrappers/initialize";
import type { RecoveryDefaultFormat } from "../recovery-defaults/contracts";
import { workflowHref } from "./contracts";

const COMPOSITE_ROLE = "OUTREACH_COMPOSITE";
const frozenRolePath = ["prepared", "parameterBindings", "headerMediaRole"];

export async function initializeRecoveryComposites(
  input: InitializeWrapperInput & {
    scenario?: string;
    format?: RecoveryDefaultFormat;
  },
  db: Pick<PrismaClient, "$transaction">,
) {
  if (resolveDeploymentEnvironmentName() !== input.environment)
    throw new Error("ENVIRONMENT_MISMATCH");
  const format = input.format ?? "IMAGE";
  const scenarios = RECOVERY_SCENARIOS.filter(
    (scenario) => !input.scenario || input.scenario === scenario.id,
  );
  if (!scenarios.length) throw new Error("INVALID_SCENARIO");

  return db.$transaction(
    async (tx) => {
      const apply = input.mode === "APPLY";
      if (apply) {
        // Serialize initializers before reading the inventory. The layout lock
        // prevents activating a different revision while these drafts are saved.
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended('moda:initialize-recovery-composites', 0))`;
      }
      const actor = await tx.platformAdmin.findUnique({
        where: { email: input.actorAdminEmail },
        select: { id: true, role: true, active: true },
      });
      if (!actor?.active || actor.role !== "SUPER_ADMIN")
        throw new Error("ACTOR_DENIED");

      const slot = await tx.whatsAppConversationWrapperActiveSlot.findUnique({
        where: { audience: "SHARED" },
        select: { definitionId: true },
      });
      if (apply && slot) {
        // Common layout activation locks definitions before the active slot.
        await tx.$queryRaw`SELECT id FROM whatsapp."WhatsAppTemplateDefinition" WHERE id=${slot.definitionId} FOR SHARE`;
        const [locked] = await tx.$queryRaw<Array<{ definitionId: string }>>`
        SELECT "definitionId" FROM whatsapp."WhatsAppConversationWrapperActiveSlot" WHERE "audience"='SHARED' FOR SHARE
      `;
        if (locked?.definitionId !== slot.definitionId)
          throw new Error("ACTIVE_LAYOUT_CHANGED");
      }
      let layout: CommonRecoveryLayoutReference | undefined;
      let blockedReason: string | undefined;
      if (slot) {
        try {
          layout = await readSavedCommonLayout(tx, slot.definitionId, "en");
          if (format === "IMAGE" && !layout.prepared.compositeProfile)
            blockedReason =
              "The active SHARED layout needs a reviewed composite profile.";
        } catch (error) {
          if (!(error instanceof SavedCommonLayoutError)) throw error;
          blockedReason = error.message;
        }
      } else {
        blockedReason =
          format === "IMAGE"
            ? "Activate a reviewed SHARED layout with a composite profile."
            : "Activate a reviewed SHARED layout.";
      }

      const inventory = await tx.whatsAppTemplateDefinition.findMany({
        where: {
          kind: "META_RECOVERY",
          OR: scenarios.map(({ draft }) => ({
            purpose: draft.stage,
            offerType: draft.offerType,
          })),
          locales: {
            some: {
              languageTag: "en",
              ...(format === "IMAGE"
                ? {
                    localeAst: { path: frozenRolePath, equals: COMPOSITE_ROLE },
                  }
                : {}),
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          purpose: true,
          offerType: true,
          providerTemplateName: true,
          status: true,
          retiredAt: true,
          locales: {
            where: { languageTag: "en" },
            select: { localeAst: true, contentHash: true },
          },
        },
      });

      const results = [];
      for (const scenario of scenarios) {
        const body = scenarioBodyWithCommonLayout(scenario.draft);
        const versions = inventory
          .filter((row) => `${row.purpose}_${row.offerType}` === scenario.id)
          .filter((row) => {
            const ast = row.locales[0]
              ?.localeAst as ImmutableAuthoringRecord | null;
            const prepared = ast?.prepared;
            if (prepared?.family !== "META_RECOVERY") return false;
            const role = prepared.parameterBindings?.headerMediaRole;
            return format === "IMAGE"
              ? role === COMPOSITE_ROLE
              : !role &&
                  !prepared.components?.some(
                    (component) =>
                      component.type === "HEADER" &&
                      component.format === "IMAGE",
                  );
          })
          .map((row) => {
            const locale = row.locales[0];
            const ast = locale?.localeAst as ImmutableAuthoringRecord | null;
            const commonLayout =
              ast?.authoring?.family === "META_RECOVERY" &&
              ast.authoring.commonLayout;
            const matchesActiveLayout = Boolean(
              layout &&
              commonLayout &&
              templateHash(commonLayout) === templateHash(layout),
            );
            let reusable = false;
            if (
              !blockedReason &&
              matchesActiveLayout &&
              ast?.authoring?.family === "META_RECOVERY" &&
              Boolean(ast.authoring.shopIdentityInImage) ===
                (format === "IMAGE") &&
              templateHash(ast.authoring.body) === templateHash(body)
            ) {
              try {
                const prepared = verifyFrozenTemplateProjection(
                  ast,
                  locale.contentHash,
                );
                reusable =
                  prepared.family === "META_RECOVERY" &&
                  (format === "IMAGE"
                    ? prepared.parameterBindings.headerMediaRole ===
                      COMPOSITE_ROLE
                    : !prepared.parameterBindings.headerMediaRole);
              } catch {
                // Keep invalid saved versions visible in the inventory.
              }
            }
            return {
              definitionId: row.id,
              providerTemplateName: row.providerTemplateName,
              status: row.status,
              retired: Boolean(row.retiredAt) || row.status === "RETIRED",
              matchesActiveLayout,
              reusable,
              workflowPath: workflowHref(row.id),
            };
          });
        const reusable = versions.filter(
          (version) => version.reusable && !version.retired,
        );
        const existing =
          reusable.find((version) => version.status === "PUBLISHED") ??
          reusable[0];
        if (existing) {
          results.push({
            scenario: scenario.id,
            action: "REUSE",
            version: existing,
            versions,
          });
          continue;
        }
        if (!layout || blockedReason) {
          results.push({ scenario: scenario.id, action: "BLOCKED", versions });
          continue;
        }
        const checked = validateTemplateAst(
          draftWithRecoveryFormat(
            {
              ...scenario.draft,
              body,
              commonLayout: layout,
              footer: [{ type: "text", value: DEFAULT_RECOVERY_OPT_OUT }],
            },
            format,
          ),
          {
            requireInitialReply: true,
            requireFollowUpBasket: true,
            contentLanguageTag: "en",
          },
        );
        if (!checked.ok)
          throw new Error(
            `${scenario.id}: ${checked.issues.map((issue) => issue.message).join(" ")}`,
          );
        const draft = checked.value;
        const record = makeImmutableAuthoringRecord(draft);
        const sourceHash = templateHash(draft);
        // Identity is independent of the operator. A retired generated version
        // keeps its immutable identity, so a replacement uses a distinct revision.
        const retiredIds = versions
          .filter((version) => version.retired)
          .map((version) => version.definitionId)
          .sort();
        const id = `wtdef_${templateHash({ initializer: "recovery-composites", sourceHash, retiredIds })}`;
        const providerName = providerTemplateName(draft, id);
        if (apply) {
          await insertTemplateRecordInTransaction(tx, {
            id,
            actorAdminId: actor.id,
            sourceHash,
            contentHash: templateHash(record.prepared),
            providerName,
            clonedFromDefinitionId: null,
            draft,
            record,
            auditReason: input.reason,
            auditMetadata: { script: "initialize-recovery-composites" },
          });
        }
        results.push({
          scenario: scenario.id,
          action: apply ? "CREATED" : "WOULD_CREATE",
          version: {
            definitionId: id,
            providerTemplateName: providerName,
            status: apply ? "SAVED" : null,
            workflowPath: workflowHref(id, "translate"),
          },
          versions,
        });
      }
      return {
        environment: input.environment,
        format,
        mode: apply ? "APPLY" : "DRY_RUN",
        activeLayoutId: slot?.definitionId ?? null,
        blockedReason,
        results,
      };
    },
    { timeout: 30_000 },
  );
}
