import Link from "next/link";
import { RECOVERY_SCENARIOS } from "@/lib/admin/whatsapp-templates/authoring/scenarios";
import type { RecoveryDefaultFormat } from "@/lib/admin/whatsapp-templates/recovery-defaults/contracts";
import {
  imageHeaderLabel,
  layoutLabel,
  stageHint,
  workflowHref,
  WORKFLOW_ROOT,
  type RecoveryWorkflowFacts,
  type WorkflowOverview,
} from "@/lib/admin/whatsapp-templates/workflow/contracts";

const linkClass = "text-blue-800 underline";

export function RecoveryScenariosDashboard({
  overview,
}: {
  overview: WorkflowOverview;
}) {
  return (
    <section
      className="mx-auto max-w-7xl space-y-5"
      aria-label="Recovery scenarios"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold">Recovery templates</h2>
          <p className="mt-1 text-sm text-slate-600">
            Configure a text fallback for each scenario. The worker can use the
            image version when verified media is available.
          </p>
          {!overview.wabaId && (
            <p className="mt-2 text-sm text-amber-800">
              Sender configuration unavailable.
            </p>
          )}
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            Template settings
          </summary>
          <div className="mt-2 flex flex-wrap gap-3">
            <Link className={linkClass} href={`${WORKFLOW_ROOT}?history=1`}>
              All template versions
            </Link>
            <Link className={linkClass} href={`${WORKFLOW_ROOT}/wrappers`}>
              Conversation layouts
            </Link>
            <Link
              className={linkClass}
              href={`${WORKFLOW_ROOT}/common-activation`}
            >
              Coordinated activation
            </Link>
            <Link className={linkClass} href={`${WORKFLOW_ROOT}/defaults`}>
              Recovery defaults
            </Link>
          </div>
          <p className="mt-2 text-xs text-slate-600">
            {overview.activeLayout
              ? `Active common layout · ${overview.activeLayout.createdAt}`
              : "No common layout is active."}
            {overview.wabaId && ` · WABA ${overview.wabaId}`}
          </p>
        </details>
      </header>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <thead className="bg-slate-50 text-slate-700">
            <tr>
              <th scope="col" className="px-4 py-3">
                Scenario
              </th>
              <th scope="col" className="px-4 py-3">
                Image header
              </th>
              <th scope="col" className="px-4 py-3">
                Text fallback
              </th>
              <th scope="col" className="px-4 py-3">
                Existing shops
              </th>
            </tr>
          </thead>
          <tbody>
            {RECOVERY_SCENARIOS.map((scenario) => {
              const rows = overview.facts.filter(
                (row) => row.purpose === scenario.id,
              );
              const image =
                rows.find(
                  (row) =>
                    row.format === "IMAGE" &&
                    row.definitionId === row.defaultDefinitionId,
                ) ??
                rows.find(
                  (row) => row.format === "IMAGE" && row.latestCandidate,
                );
              return (
                <tr
                  key={scenario.id}
                  className="border-t border-slate-200 align-top"
                >
                  <th
                    scope="row"
                    className="px-4 py-4 font-semibold text-slate-900"
                  >
                    {scenario.label}
                  </th>
                  <TemplateCell
                    rows={rows}
                    format="IMAGE"
                    scenario={scenario.id}
                    senderAvailable={Boolean(overview.wabaId)}
                  />
                  <TemplateCell
                    rows={rows}
                    format="TEXT"
                    scenario={scenario.id}
                    senderAvailable={Boolean(overview.wabaId)}
                    cloneText={
                      image &&
                      `${WORKFLOW_ROOT}?clone=${encodeURIComponent(image.definitionId)}&format=TEXT`
                    }
                  />
                  <td className="space-y-2 px-4 py-4">
                    <Link
                      className={`block ${linkClass}`}
                      href={`${WORKFLOW_ROOT}/assignments?scenario=${scenario.id}`}
                    >
                      View shop assignments
                    </Link>
                    <Link
                      className={`block ${linkClass}`}
                      href={`${WORKFLOW_ROOT}?history=1&scenario=${scenario.id}`}
                    >
                      Version history
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function TemplateCell({
  rows,
  format,
  scenario,
  senderAvailable,
  cloneText,
}: {
  rows: RecoveryWorkflowFacts[];
  format: RecoveryDefaultFormat;
  scenario: string;
  senderAvailable: boolean;
  cloneText?: string;
}) {
  const current = rows.find(
    (row) =>
      row.format === format && row.definitionId === row.defaultDefinitionId,
  );
  const latest = rows.find(
    (row) => row.format === format && row.latestCandidate,
  );
  const work = latest ?? current;
  const hasReplacement =
    work && current && work.definitionId !== current.definitionId;
  const create = `${WORKFLOW_ROOT}?create=1&scenario=${scenario}&format=${format}`;
  const choice = current ?? work;
  return (
    <td className="min-w-48 space-y-1.5 px-4 py-4">
      <p className="font-medium">
        {format === "IMAGE" && choice
          ? imageHeaderLabel(choice.headerMediaRole)
          : current
            ? "Configured"
            : format === "TEXT"
              ? "Required"
              : "Optional"}
      </p>
      <p className="text-xs text-slate-600">
        {current
          ? "Default for future shops"
          : senderAvailable
            ? "No default for future shops"
            : "Default unknown"}
      </p>
      {hasReplacement && (
        <p className="text-xs text-slate-600">
          Newer version
          {format === "IMAGE" && ` · ${imageHeaderLabel(work.headerMediaRole)}`}
        </p>
      )}
      <Link
        className={`inline-block font-medium ${linkClass}`}
        href={work ? workflowHref(work.definitionId) : (cloneText ?? create)}
      >
        {work
          ? stageHint(work)
          : format === "IMAGE"
            ? "Create image version"
            : "Create text fallback"}
      </Link>
      {work && (
        <details>
          <summary className="cursor-pointer text-xs text-slate-600">
            Version details and actions
          </summary>
          <div className="mt-2 space-y-2 text-xs">
            {hasReplacement && (
              <p className="break-all">
                Current default{" "}
                <Link
                  className={linkClass}
                  href={workflowHref(current.definitionId)}
                >
                  {current.providerTemplateName ?? current.definitionId}
                </Link>
              </p>
            )}
            <p className="break-all font-medium">
              {work.providerTemplateName ?? work.definitionId}
            </p>
            <p>
              {work.status} · {layoutLabel(work)}
            </p>
            <p>
              Translations {work.translatedCount}/19 · Reviewed{" "}
              {work.reviewedCount}/20 · Meta observations {work.approvedCount}
              /20
            </p>
            {senderAvailable && (
              <p>
                Linked shops {work.assignedShops} · Shops with other versions{" "}
                {work.otherAssignedShops}
              </p>
            )}
            {work.publicationStatus && (
              <p>Publication {work.publicationStatus}</p>
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {!work.retired &&
                work.sourceMatchesActive &&
                work.approvedCount === 20 && (
                  <>
                    <Link
                      className={linkClass}
                      href={workflowHref(
                        work.definitionId,
                        "publish",
                        false,
                        "future",
                      )}
                    >
                      Set or replace default
                    </Link>
                    <Link
                      className={linkClass}
                      href={workflowHref(
                        work.definitionId,
                        "publish",
                        false,
                        "one",
                      )}
                    >
                      Assign to specific shops
                    </Link>
                  </>
                )}
              {hasReplacement && !current.retired && (
                <Link
                  className={linkClass}
                  href={workflowHref(
                    current.definitionId,
                    "publish",
                    false,
                    "one",
                  )}
                >
                  Assign current default to shops
                </Link>
              )}
              {cloneText && (
                <Link className={linkClass} href={cloneText}>
                  Clone image as text
                </Link>
              )}
              <Link
                className={linkClass}
                href={`${WORKFLOW_ROOT}?clone=${encodeURIComponent(work.definitionId)}&format=${format}`}
              >
                Clone as new
              </Link>
            </div>
          </div>
        </details>
      )}
    </td>
  );
}
