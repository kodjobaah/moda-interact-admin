import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RecoveryConversationTab } from "../../src/components/admin/recovery-conversation-tab.tsx";
import { readConversationTemplatePreviews } from "../../src/lib/admin/conversation-template-preview.ts";
import type { RecoveryDetail } from "../../src/lib/admin/types.ts";

const shopId = "shop";
const tenantHash = createHash("sha256").update(shopId).digest("hex");
const identity = "a".repeat(64);
const contentHash = "b".repeat(64);
const origin = "https://media.example.com";
const receipt = {
  contract: "moda.whatsapp.automated-template-parameters.v1",
  templateName: "recovery",
  languageCode: "en",
  templateContentHash: "c".repeat(64),
  bodyParameters: ["Snowboard"],
  imageHeader: "READY_DERIVATIVE",
  outreachCompositeIdentity: identity,
  outreachCompositeContent: contentHash,
};
const db = {
  whatsAppTemplateMetaRegistration: {
    findMany: async () => [
      {
        wabaId: "waba",
        providerTemplateName: "recovery",
        providerLanguageCode: "en",
        submittedContentHash: receipt.templateContentHash,
        componentsSnapshot: [
          { type: "HEADER", format: "IMAGE" },
          { type: "BODY", text: "Your {{1}} is waiting." },
        ],
      },
    ],
  },
} as never;

function readPreview(parameters: object, owner = shopId) {
  return readConversationTemplatePreviews(
    db,
    [
      {
        id: "message",
        direction: "OUTBOUND",
        dispatchProviderAccountId: "waba",
        content: JSON.stringify(parameters),
      },
    ],
    owner,
  );
}

for (const platform of ["shopify", "woocommerce"]) {
  test(`Admin displays the sent ${platform} composite inside the conversation`, async () => {
    const objectKey = `outreach-composites/v1/${platform}/store.example.com/2026/12/07/attempt/${tenantHash}/${identity}/${contentHash}.jpg`;
    const parameters = {
      ...receipt,
      outreachCompositeMedia: { origin, objectKey },
    };
    const preview = (await readPreview(parameters)).get("message");
    assert.deepEqual(preview, {
      text: "Your Snowboard is waiting.",
      imageUrl: `${origin}/${objectKey}`,
    });
    const recovery = {
      messages: {
        items: [
          {
            id: "message",
            direction: "OUTBOUND",
            senderType: "AUTOMATION",
            status: "DELIVERED",
            content: preview!.text,
            templateImageUrl: preview!.imageUrl,
            createdAt: new Date("2026-12-07T12:00:00Z"),
            sentAt: null,
            deliveredAt: null,
            readAt: null,
          },
        ],
        page: 1,
        pageSize: 20,
        totalPages: 1,
        totalItems: 1,
      },
    } as RecoveryDetail;
    const html = renderToStaticMarkup(
      <RecoveryConversationTab recovery={recovery} params={{}} />,
    );
    assert.ok(html.includes(`src="${preview!.imageUrl}"`));
    assert.match(html, /Your Snowboard is waiting/);
    assert.match(html, /referrerPolicy="no-referrer"/i);

    const foreign = (await readPreview(parameters, "another-shop")).get(
      "message",
    );
    assert.deepEqual(foreign, { text: preview!.text, imageUrl: null });
    const unsafeMedia = { origin: "http://media.example.com", objectKey };
    assert.equal(
      (
        await readPreview({ ...receipt, outreachCompositeMedia: unsafeMedia })
      ).get("message")?.imageUrl,
      null,
    );
  });
}

test("older receipts still render their text without a saved composite", async () => {
  assert.deepEqual((await readPreview(receipt)).get("message"), {
    text: "Your Snowboard is waiting.",
    imageUrl: null,
  });
});
