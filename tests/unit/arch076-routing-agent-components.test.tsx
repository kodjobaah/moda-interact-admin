import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  RoutingAgentFields,
  RoutingPolicyPreview,
  routingDraft,
  routingDraftPayload,
  ROUTING_NUMERIC_FIELDS,
} from "../../src/components/admin/platform-configuration/routing-agent-fields";
import {
  validateRoutingAgentPolicy,
  type RoutingAgentPolicy,
} from "../../src/lib/admin/platform-configuration/routing-agent-contract";

test("every configurable budget/history/retry field is present without business defaults", () => {
  const html = renderToStaticMarkup(
    <RoutingAgentFields
      draft={routingDraft(null)}
      onChange={() => {}}
      errors={{ "budget.outputTokens": "Enter a token budget" }}
    />,
  );
  for (const [name] of ROUTING_NUMERIC_FIELDS)
    assert.ok(html.includes(`name="${name}"`), name);
  assert.match(html, /name="promptRevisionId"/);
  assert.match(html, /name="modelBinding.kind"/);
  assert.match(html, /Enter a token budget/);
  assert.match(html, /ROUTER — the independently published neutral template/);
  assert.doesNotMatch(html, /value="(?:80|240|10000)"/);
  assert.equal(
    validateRoutingAgentPolicy(routingDraftPayload(routingDraft(null))).ok,
    false,
  );
});

test("model selection controls and preview keep provider parameters in catalogue and make no model request", () => {
  const html = renderToStaticMarkup(
    <RoutingAgentFields
      draft={{ "modelBinding.kind": "FIXED_CATALOGUE" }}
      onChange={() => {}}
    />,
  );
  assert.match(html, /modelBinding.modelCatalogueEntryId/);
  assert.match(html, /commerce-models\/catalogue/);
  assert.match(html, /No credentials/);
  assert.doesNotMatch(html, /type="password"/);
  const preview = renderToStaticMarkup(
    <RoutingPolicyPreview
      policy={
        {
          enabled: false,
          confidenceThreshold: 90,
          modelBinding: { kind: "VERIFIED_SHOP_INHERIT" },
          budget: { outputTokens: 400, deadlineMs: 9000 },
          retry: { maxAttempts: 2 },
          input: { maxCandidates: 8 },
          decisionTTLms: 60000,
          retentionMs: 120000,
        } as RoutingAgentPolicy
      }
    />,
  );
  assert.match(preview, /disabled/);
  assert.match(preview, /does not invoke a model/);
});

test("reference selectors show readable names, preserve saved values and hide fixed model for inheritance", () => {
  const routingModels = [
    {
      id: "model-a",
      displayName: "Example model",
      provider: "deepseek",
      providerModelId: "deepseek-chat",
    },
  ];
  const routingPrompts = [
    {
      id: "prompt-a",
      revisionNumber: 12,
      publishedAt: "2026-12-01T12:00:00Z",
      contentHash: "hash",
      promptText: "Routing only",
    },
  ];
  const draft = {
    "modelBinding.kind": "FIXED_CATALOGUE",
    "modelBinding.modelCatalogueEntryId": "model-a",
    promptRevisionId: "prompt-a",
  };
  const render = (value: typeof draft) =>
    renderToStaticMarkup(
      <RoutingAgentFields
        draft={value}
        onChange={() => {}}
        routingModels={routingModels}
        routingPrompts={routingPrompts}
      />,
    );
  const html = render(draft);
  assert.match(html, /<select name="modelBinding.modelCatalogueEntryId"/);
  assert.match(html, /<select name="promptRevisionId"/);
  assert.match(html, /<option(?=[^>]*value="model-a")(?=[^>]*selected="")[^>]*>/);
  assert.match(html, /Example model · deepseek\/deepseek-chat/);
  assert.match(html, /<option(?=[^>]*value="prompt-a")(?=[^>]*selected="")[^>]*>/);
  assert.match(html, /Routing revision 12 · 2026-12-01/);
  const stale = render({ ...draft, promptRevisionId: "missing" });
  assert.match(stale, /Saved selection unavailable/);
  assert.match(stale, /<option(?=[^>]*value="missing")(?=[^>]*disabled="")(?=[^>]*selected="")[^>]*>/);
  const inheritedDraft = {
    ...draft,
    "modelBinding.kind": "VERIFIED_SHOP_INHERIT",
  };
  assert.doesNotMatch(
    render(inheritedDraft),
    /name="modelBinding.modelCatalogueEntryId"/,
  );
  const inherited = routingDraftPayload(inheritedDraft) as {
    modelBinding: object;
  };
  assert.equal("modelCatalogueEntryId" in inherited.modelBinding, false);
});
