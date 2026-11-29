import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canBulkRelease,
  MAX_REPAIR_RELEASE_BATCH,
  parseRetryResolutionForm,
  resolutionInput,
  type RetryResolutionTarget,
} from "../../src/lib/admin/recovery-retry-resolution-form.ts";
import { executeRetryResolutionBatch } from "../../src/lib/admin/recovery-retry-resolution-batch.ts";
import { RetryRepairReleaseConflict } from "../../src/lib/admin/recovery-retry-repair-resolution.ts";

const row = (
  id: string,
  overrides: Partial<RetryResolutionTarget> = {},
): RetryResolutionTarget => ({
  intentId: `intent-${id}`,
  recoveryId: `recovery-${id}`,
  expectedProviderFailureCode: "190",
  expectedIntentUpdatedAt: "2026-11-28T10:00:00.000Z",
  providerAccountId: "101",
  providerPhoneNumberId: "202",
  ...overrides,
});
function form(
  targets: RetryResolutionTarget[] = [row("1")],
  operation = "REPAIR_VERIFIED",
) {
  const result = new FormData();
  result.set("operation", operation);
  result.set("evidenceReference", " incident-1 ");
  result.set("reason", " verified repair ");
  result.set("verified", "yes");
  targets.forEach((target) => result.append("target", JSON.stringify(target)));
  return result;
}

test("individual repair records exact target and trimmed attestation without a bulk scope", () => {
  const request = parseRetryResolutionForm(form())!;
  assert.equal(request.evidenceReference, "incident-1");
  assert.equal(request.reason, "verified repair");
  assert.deepEqual(resolutionInput(request, request.targets[0]!), {
    intentId: "intent-1",
    recoveryId: "recovery-1",
    expectedProviderFailureCode: "190",
    expectedIntentUpdatedAt: "2026-11-28T10:00:00.000Z",
    evidenceReference: "incident-1",
    reason: "verified repair",
  });
});
test("explicit attestation, evidence, reason, valid action and exact version are mandatory", () => {
  for (const [field, value] of [
    ["verified", "no"],
    ["evidenceReference", " "],
    ["reason", ""],
    ["reason", "x".repeat(1001)],
    ["operation", "SEND_NOW"],
  ]) {
    const data = form();
    data.set(field!, value!);
    assert.equal(parseRetryResolutionForm(data), null);
  }
  assert.equal(
    parseRetryResolutionForm(
      form([row("1", { expectedIntentUpdatedAt: "invalid" })]),
    ),
    null,
  );
  const duplicate = form();
  duplicate.append("operation", "REVIEW_TEMPORARY");
  assert.equal(parseRetryResolutionForm(duplicate), null);
  const malformed = form([]);
  malformed.append("target", "{");
  assert.equal(parseRetryResolutionForm(malformed), null);
  const missing = form([]);
  missing.append("target", JSON.stringify({ intentId: "intent" }));
  assert.equal(parseRetryResolutionForm(missing), null);
  const badFile = form([]);
  badFile.append("target", new Blob(["test"]));
  assert.equal(parseRetryResolutionForm(badFile), null);
});
test("rejects duplicate, over-limit, mixed-code, missing and mixed-sender bulk requests before executing", () => {
  for (const targets of [
    [],
    [row("1"), row("1")],
    Array.from({ length: MAX_REPAIR_RELEASE_BATCH + 1 }, (_, i) =>
      row(String(i)),
    ),
    [row("1"), row("2", { expectedProviderFailureCode: "132001" })],
    [row("1"), row("2", { providerAccountId: "303" })],
    [row("1"), row("2", { providerPhoneNumberId: "303" })],
    [row("1"), row("2", { providerPhoneNumberId: null })],
  ]) {
    assert.equal(parseRetryResolutionForm(form(targets)), null);
  }
  assert.equal(
    parseRetryResolutionForm(form([row("1"), row("2")], "REVIEW_TEMPORARY")),
    null,
  );
  assert.equal(
    parseRetryResolutionForm(form([row("1"), row("2")], "REVIEW_TERMINAL")),
    null,
  );
});
test("bounded credential repair may span shops, but all selected dispatch identities must match", () => {
  const targets = Array.from({ length: MAX_REPAIR_RELEASE_BATCH }, (_, i) =>
    row(String(i)),
  );
  assert.equal(canBulkRelease(targets), true);
  const request = parseRetryResolutionForm(form(targets))!;
  assert.equal(request.targets.length, MAX_REPAIR_RELEASE_BATCH);
  assert.deepEqual(resolutionInput(request, request.targets[0]!).bulkScope, {
    providerAccountId: "101",
    providerPhoneNumberId: "202",
  });
});
test("unknown-error terminal and temporary decisions are individual, explicit operations", () => {
  for (const operation of ["REVIEW_TEMPORARY", "REVIEW_TERMINAL"]) {
    const request = parseRetryResolutionForm(
      form(
        [
          row("1", {
            expectedProviderFailureCode: "unknown-123",
            providerAccountId: null,
            providerPhoneNumberId: null,
          }),
        ],
        operation,
      ),
    )!;
    assert.equal(request.operation, operation);
    assert.equal(request.targets.length, 1);
    assert.equal(
      resolutionInput(request, request.targets[0]!).bulkScope,
      undefined,
    );
  }
});
test("bulk action processes explicit targets sequentially, returns individual outcomes and never leaks errors", async () => {
  const request = parseRetryResolutionForm(
    form(["1", "2", "3", "4"].map((id) => row(id))),
  )!;
  const calls: string[] = [];
  let active = 0;
  const results = await executeRetryResolutionBatch(request, {
    repair: async (input) => {
      assert.equal(++active, 1);
      calls.push(input.intentId);
      assert.deepEqual(input.bulkScope, {
        providerAccountId: "101",
        providerPhoneNumberId: "202",
      });
      await Promise.resolve();
      active--;
      if (input.intentId === "intent-2")
        throw new RetryRepairReleaseConflict("private scope detail");
      if (input.intentId === "intent-3")
        throw new Error("private database/provider details");
      return { kind: input.intentId === "intent-4" ? "existing" : "released" };
    },
    review: async () => {
      throw new Error("Unexpected review");
    },
  });
  assert.deepEqual(calls, ["intent-1", "intent-2", "intent-3", "intent-4"]);
  assert.deepEqual(results, [
    { intentId: "intent-1", code: "RECORDED" },
    { intentId: "intent-2", code: "STALE" },
    { intentId: "intent-3", code: "ERROR" },
    { intentId: "intent-4", code: "EXISTING" },
  ]);
  assert.doesNotMatch(JSON.stringify(results), /private/);
});
test("single review dispatches only the review adapter with the selected disposition", async () => {
  const request = parseRetryResolutionForm(
    form(
      [row("1", { expectedProviderFailureCode: "999999" })],
      "REVIEW_TERMINAL",
    ),
  )!;
  let reviewed = false;
  assert.deepEqual(
    await executeRetryResolutionBatch(request, {
      repair: async () => {
        throw new Error("Unexpected repair");
      },
      review: async (input) => {
        reviewed = true;
        assert.equal(input.disposition, "REVIEW_TERMINAL");
        return { kind: "recorded" };
      },
    }),
    [{ intentId: "intent-1", code: "RECORDED" }],
  );
  assert.equal(reviewed, true);
});
