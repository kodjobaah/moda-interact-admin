"use server";

import { revalidatePath } from "next/cache";
import { requirePlatformAdminMutation } from "@/lib/auth/platform-admin";
import {
  releaseVerifiedRecoveryRetryRepair,
  recordVerifiedRecoveryRetryReview,
} from "@/lib/admin/recovery-retry-repair-release";
import { executeRetryResolutionBatch } from "@/lib/admin/recovery-retry-resolution-batch";
import {
  parseRetryResolutionForm,
  type RetryResolutionActionState,
} from "@/lib/admin/recovery-retry-resolution-form";

export async function recordRecoveryRetryResolutionAction(
  _previous: RetryResolutionActionState,
  form: FormData,
): Promise<RetryResolutionActionState> {
  const principal = await requirePlatformAdminMutation();
  if (
    principal.developmentBypass ||
    !["ADMIN", "SUPER_ADMIN"].includes(principal.role)
  ) {
    return { code: "FORBIDDEN", results: [] };
  }
  const request = parseRetryResolutionForm(form);
  if (!request) return { code: "INVALID", results: [] };
  // Each authenticated adapter rechecks the persisted administrator and
  // intent identity inside its serializable transaction.
  const results = await executeRetryResolutionBatch(request, {
    repair: releaseVerifiedRecoveryRetryRepair,
    review: recordVerifiedRecoveryRetryReview,
  });
  revalidatePath("/system-controls/recovery-retry-resolutions");
  return { code: "RESULTS", results };
}
