import {
  RetryRepairReleaseConflict,
  type RepairReleaseInput,
} from "./recovery-retry-repair-resolution.ts";
import type { RetryReviewInput } from "./recovery-retry-review-resolution.ts";
import {
  resolutionInput,
  type RetryResolutionRequest,
  type RetryResolutionResult,
} from "./recovery-retry-resolution-form.ts";

/** One transaction and one durable audit per intent. No broad updateMany by
 * error code or merchant. The authenticated adapter logs original failures;
 * only bounded status codes are returned to the browser. */
export async function executeRetryResolutionBatch(
  request: RetryResolutionRequest,
  adapters: {
    repair: (
      input: RepairReleaseInput,
    ) => Promise<{ kind: "released" | "existing" }>;
    review: (
      input: RetryReviewInput,
    ) => Promise<{ kind: "recorded" | "existing" }>;
  },
): Promise<RetryResolutionResult[]> {
  const results: RetryResolutionResult[] = [];
  for (const target of request.targets) {
    const input = resolutionInput(request, target);
    try {
      const result =
        request.operation === "REPAIR_VERIFIED"
          ? await adapters.repair(input)
          : await adapters.review({ ...input, disposition: request.operation });
      results.push({
        intentId: target.intentId,
        code: result.kind === "existing" ? "EXISTING" : "RECORDED",
      });
    } catch (error) {
      results.push({
        intentId: target.intentId,
        code: error instanceof RetryRepairReleaseConflict ? "STALE" : "ERROR",
      });
    }
  }
  return results;
}
