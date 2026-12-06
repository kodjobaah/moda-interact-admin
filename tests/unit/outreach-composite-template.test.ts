import assert from "node:assert/strict";
import { test } from "node:test";
import { commonRef, templateHash } from "../fixtures/arch075-common-layout.ts";
import { RECOVERY_SCENARIOS } from "../../src/lib/admin/whatsapp-templates/authoring/scenarios.ts";
import { draftWithRecoveryFormat } from "../../src/lib/admin/whatsapp-templates/authoring/draft-operations.ts";
import { makeImmutableAuthoringRecord } from "../../src/lib/admin/whatsapp-templates/authoring/compiler.ts";
import { verifyFrozenTemplateProjection } from "../../src/lib/admin/whatsapp-templates/authoring/frozen-projection.ts";
import { validateTemplateAst } from "../../src/lib/admin/whatsapp-templates/authoring/validation.ts";
import { makeTranslationSourceSnapshot } from "../../src/lib/admin/whatsapp-templates/translations/source-snapshot.ts";
import { reconstructAndCompile } from "../../src/lib/admin/whatsapp-templates/compilation/reconstruction.ts";
import {
  REVIEW_LANGUAGES,
  providerLanguageCode,
} from "../../src/lib/admin/whatsapp-templates/compilation/language-codes.ts";
import {
  imageHeaderRegistrationBindings,
  makeMetaSubmissionPlan,
  type LocaleForMeta,
} from "../../src/lib/admin/whatsapp-templates/meta/snapshot.ts";
import {
  parseBindings,
  parseComponents,
} from "../../src/lib/admin/whatsapp-templates/publishing/validation.ts";
import { makeExamplePreview } from "../../src/lib/admin/whatsapp-templates/authoring/preview.ts";
import { hasOutreachCompositeBindings } from "@modainteract/moda-interact-shared/recovery-template-bindings";
import type { MetaTemplateAst } from "../../src/lib/admin/whatsapp-templates/authoring/types.ts";

const id = `wtdef_${"b".repeat(64)}`;
const draftFor = (scenario = RECOVERY_SCENARIOS[0]) =>
  draftWithRecoveryFormat(
    { ...structuredClone(scenario.draft), commonLayout: commonRef() },
    "IMAGE",
  );

for (const scenario of RECOVERY_SCENARIOS) {
  test(`${scenario.id}: 20 localized composite and TEXT projections retain visible links, basket and immutable role`, () => {
    assert.equal(REVIEW_LANGUAGES.length, 20);
    const image = draftFor(scenario);
    const original = templateHash(image);
    assert.equal(image.shopBrandMediaRole, "OUTREACH_COMPOSITE");
    const english = makeImmutableAuthoringRecord(image);
    const source = makeTranslationSourceSnapshot({
      definitionId: id,
      sourceLanguageTag: "en",
      sourceHash: original,
      englishLocaleAst: english,
      englishContentHash: templateHash(english.prepared),
    });
    const locales: LocaleForMeta[] = [];
    for (const tag of REVIEW_LANGUAGES) {
      const record =
        tag === "en"
          ? english
          : reconstructAndCompile({
              definitionId: id,
              definitionSourceHash: original,
              runSourceHash: original,
              languageTag: tag,
              english: image,
              commonLayout: commonRef(tag),
              snapshot: source,
              // Fixture-only reconstruction of protected markers, not reviewed translations.
              translated: {
                schemaVersion: 1,
                segments: source.segments.map(({ key, text }) => ({
                  key,
                  text,
                })),
              },
            }).record;
      assert.equal(record.authoring.family, "META_RECOVERY");
      assert.equal(record.prepared.family, "META_RECOVERY");
      if (
        record.authoring.family !== "META_RECOVERY" ||
        record.prepared.family !== "META_RECOVERY"
      )
        throw Error("Expected Meta template");
      const { prepared } = record;
      assert.equal(
        validateTemplateAst(record.authoring, {
          requireInitialReply: true,
          requireFollowUpBasket: true,
          contentLanguageTag: tag,
        }).ok,
        true,
        tag,
      );
      assert.deepEqual(
        verifyFrozenTemplateProjection(record, templateHash(prepared)),
        prepared,
      );
      assert.ok(hasOutreachCompositeBindings(prepared.parameterBindings), tag);
      assert.equal(
        imageHeaderRegistrationBindings(prepared).headerMediaRole,
        "OUTREACH_COMPOSITE",
      );
      assert.deepEqual(prepared.components[0], {
        type: "HEADER",
        format: "IMAGE",
      });
      assert.equal(
        parseBindings(prepared.parameterBindings).headerMediaRole,
        "OUTREACH_COMPOSITE",
      );
      assert.equal(parseComponents(prepared.components).headerFormat, "IMAGE");
      const preview = makeExamplePreview(
        prepared,
        record.authoring.commonLayout,
      );
      assert.ok(preview.body.includes("https://www.example.com"));
      assert.ok(preview.body.includes("https://www.example.com/checkout/demo"));
      assert.ok(preview.body.includes("Reply STOP to opt out."));
      const fallbackDraft = draftWithRecoveryFormat(record.authoring, "TEXT");
      const fallback = makeImmutableAuthoringRecord(fallbackDraft).prepared;
      assert.equal(fallback.family, "META_RECOVERY");
      if (fallback.family !== "META_RECOVERY")
        throw Error("Expected Meta TEXT");
      assert.deepEqual(
        fallback.components,
        prepared.components.filter((c) => c.type !== "HEADER"),
      );
      assert.deepEqual(
        fallback.parameterBindings.body,
        prepared.parameterBindings.body,
      );
      assert.equal(fallback.parameterBindings.headerMediaRole, undefined);
      locales.push({
        id: `locale-${tag}`,
        definitionId: id,
        languageTag: tag,
        providerLanguageCode: providerLanguageCode(tag, "META_RECOVERY"),
        localeAst: record,
        contentHash: templateHash(prepared),
        status: tag === "en" ? "SOURCE_SAVED" : "REVIEWED",
        reviewedAt: new Date("2026-01-01T00:00:00.000Z"),
        reviewedByAdminId: "admin-fixture",
      });
    }
    const definition = {
      id,
      kind: "META_RECOVERY",
      purpose: image.stage,
      offerType: image.offerType,
      providerTemplateName: `moda_fixture_${scenario.id.toLowerCase()}`,
      category: "MARKETING",
      sourceHash: original,
      sourceLanguageTag: "en",
      status: "READY_FOR_REVIEW",
    };
    const plan = makeMetaSubmissionPlan({
      definition,
      locales,
      trustedWabaId: "1234567890",
    });
    assert.equal(plan.locales.length, 20);
    assert.ok(
      plan.locales.every(
        (locale) => locale.bindings.headerMediaRole === "OUTREACH_COMPOSITE",
      ),
    );
    assert.throws(() =>
      makeMetaSubmissionPlan({
        definition,
        locales: locales.slice(0, -1),
        trustedWabaId: "1234567890",
      }),
    );
    assert.equal(templateHash(image), original);
  });
}

test("a completed composite translation that dropped STOP can be reviewed again", () => {
  const scenario = RECOVERY_SCENARIOS.find(
    (row) => row.id === "FOLLOW_UP_AUTOMATIC_OFFER",
  );
  const english = draftFor(scenario);
  const sourceHash = templateHash(english);
  const record = makeImmutableAuthoringRecord(english);
  const snapshot = makeTranslationSourceSnapshot({
    definitionId: id,
    sourceLanguageTag: "en",
    sourceHash,
    englishLocaleAst: record,
    englishContentHash: templateHash(record.prepared),
  });
  const expected: Record<string, string> = {
    nb: "Svar STOP for å melde deg av.",
    "pt-BR": "Responda STOP para parar de receber mensagens.",
    sv: "Svara STOP för att avsluta prenumerationen.",
  };
  const segments = snapshot.segments.map(({ key, text }) => ({
    key,
    text: text.replaceAll("STOP", "STOPP"),
  }));
  const translated = { schemaVersion: 1, segments };
  for (const languageTag of REVIEW_LANGUAGES.filter((tag) => tag !== "en")) {
    const candidate = reconstructAndCompile({
      english,
      definitionId: id,
      definitionSourceHash: sourceHash,
      runSourceHash: sourceHash,
      languageTag,
      commonLayout: commonRef(languageTag),
      snapshot,
      translated,
      outputContentHash: templateHash(translated),
    });
    const footer = candidate.record.authoring.footer[0];
    assert.ok(footer.type === "text");
    assert.match(footer.value, /\bSTOP\b/);
    if (expected[languageTag])
      assert.equal(footer.value, expected[languageTag]);
    assert.ok(candidate.preview.body.includes(footer.value));
    assert.deepEqual(
      verifyFrozenTemplateProjection(candidate.record, candidate.contentHash),
      candidate.record.prepared,
    );
  }
  assert.equal(templateHash(english), sourceHash);
});

test("composite rejects missing layout, basket, opt-out, and hidden or duplicate links; legacy LOGO stays distinct", () => {
  const image = draftFor();
  const invalid: MetaTemplateAst[] = [
    { ...image, commonLayout: undefined },
    { ...image, footer: [{ type: "text", value: "Thank you." }] },
    { ...image, promotionTarget: "ALTERNATIVE_PRODUCT" },
    {
      ...image,
      body: image.body.filter(
        (n) => n.type !== "variable" || n.name !== "checkout.itemsSummary",
      ),
    },
    ...(
      [
        "checkout.url",
        "shop.websiteUrl",
        "checkout.itemsSummary",
        "shopBrand.brandName",
      ] as const
    ).map((name): MetaTemplateAst => ({
      ...image,
      body: [{ type: "variable", name }, ...image.body],
    })),
  ];
  for (const draft of invalid)
    assert.equal(validateTemplateAst(draft).ok, false, JSON.stringify(draft));
  const prepared = makeImmutableAuthoringRecord(image).prepared;
  if (prepared.family !== "META_RECOVERY") throw Error("Expected Meta");
  const bindings = prepared.parameterBindings;
  for (const name of [
    "checkout.url",
    "shop.websiteUrl",
    "checkout.itemsSummary",
  ]) {
    assert.throws(() =>
      parseBindings({
        ...bindings,
        body: bindings.body
          .filter((b) => b.variable !== name)
          .map((b, index) => ({ ...b, position: index + 1 })),
      }),
    );
  }
  const logo = makeImmutableAuthoringRecord({
    ...image,
    shopBrandMediaRole: "LOGO",
  }).prepared;
  assert.equal(
    logo.family === "META_RECOVERY" && logo.parameterBindings.headerMediaRole,
    "LOGO",
  );
  assert.notEqual(templateHash(logo), templateHash(prepared));
});
