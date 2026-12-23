import assert from "node:assert/strict";
import test from "node:test";

import {
  parsePromotionCampaignForm,
  validatePromotionCampaignReopen,
  validatePromotionTarget,
} from "../../src/lib/admin/promotions/validation.ts";

function form(values: Record<string, string>): FormData {
  const result = new FormData();
  for (const [key, value] of Object.entries(values)) result.set(key, value);
  return result;
}

const common = {
  intent: "create",
  name: "Spring recovery offer",
  merchantTitle: "Recover more",
  merchantDescription: "Recover more conversations.",
  quantity: "10",
  startsAt: "2026-10-01T09:00",
  expiresAt: "2026-10-31T09:00",
};

test("GLOBAL campaigns reject target ids", () => {
  assert.throws(
    () => validatePromotionTarget("GLOBAL", "plan-1", null),
    /target does not match/i,
  );
  assert.doesNotThrow(() =>
    parsePromotionCampaignForm(form({ ...common, scope: "GLOBAL" })),
  );
});

test("PLAN and SHOP campaigns require exactly one durable target", () => {
  assert.throws(
    () => parsePromotionCampaignForm(form({ ...common, scope: "PLAN" })),
    /target does not match/i,
  );
  assert.throws(
    () =>
      parsePromotionCampaignForm(
        form({
          ...common,
          scope: "SHOP",
          targetPlanId: "plan-1",
          targetShopId: "shop-1",
        }),
      ),
    /target does not match/i,
  );
  assert.doesNotThrow(() =>
    parsePromotionCampaignForm(
      form({ ...common, scope: "SHOP", targetShopId: "shop-1" }),
    ),
  );
});

test("quantity and campaign window are validated server-side", () => {
  assert.throws(
    () =>
      parsePromotionCampaignForm(
        form({ ...common, scope: "GLOBAL", quantity: "0" }),
      ),
    /positive integer/i,
  );
  assert.throws(
    () =>
      parsePromotionCampaignForm(
        form({ ...common, scope: "GLOBAL", expiresAt: "2026-09-01T09:00" }),
      ),
    /after the start/i,
  );
});

test("persisted campaign terms use the same quantity, window, and target validation", async () => {
  const { validatePromotionCampaignTerms } =
    await import("../../src/lib/admin/promotions/validation.ts");
  assert.throws(
    () =>
      validatePromotionCampaignTerms({
        name: "Campaign",
        merchantTitle: "Campaign title",
        merchantDescription: null,
        scope: "GLOBAL",
        quantity: 0,
        targetPlanId: null,
        targetShopId: null,
        startsAt: new Date("2026-10-01T09:00:00Z"),
        expiresAt: new Date("2026-10-31T09:00:00Z"),
      }),
    /positive integer/i,
  );
});

test("reopen requires an expiry after the start and in the future", () => {
  const startsAt = new Date("2026-10-01T09:00:00Z");
  const now = new Date("2026-10-15T09:00:00Z");
  assert.throws(
    () =>
      validatePromotionCampaignReopen(
        startsAt,
        new Date("2026-10-01T09:00:00Z"),
        now,
      ),
    /after the start/i,
  );
  assert.throws(
    () =>
      validatePromotionCampaignReopen(
        startsAt,
        new Date("2026-10-14T09:00:00Z"),
        now,
      ),
    /future/i,
  );
  assert.doesNotThrow(() =>
    validatePromotionCampaignReopen(
      startsAt,
      new Date("2026-10-31T09:00:00Z"),
      now,
    ),
  );
});

test("first paid billing cycle is a promotion type independently of the selected plan", () => {
  const eligibilityType = "FIRST_PAID_BILLING_CYCLE";
  for (const targetPlanId of ["starter-id", "growth-id"]) {
    assert.equal(
      parsePromotionCampaignForm(
        form({
          ...common,
          scope: "PLAN",
          targetPlanId,
          eligibilityType,
        }),
      ).targetPlanId,
      targetPlanId,
    );
  }
  assert.throws(
    () =>
      parsePromotionCampaignForm(
        form({
          ...common,
          scope: "GLOBAL",
          eligibilityType,
        }),
      ),
    /must target a paid plan/i,
  );
  assert.throws(
    () =>
      parsePromotionCampaignForm(
        form({
          ...common,
          scope: "PLAN",
          targetPlanId: "starter-id",
          eligibilityType: "UNSUPPORTED",
        }),
      ),
    /invalid promotion type/i,
  );
  assert.equal(
    parsePromotionCampaignForm(form({ ...common, scope: "GLOBAL" }))
      .eligibilityType,
    "STANDARD",
  );
});
