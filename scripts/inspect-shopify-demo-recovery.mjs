import { PrismaClient } from "@prisma/client";

const source = "demo-strore-plus-scale.myshopify.com";
const targets = [
  "product-demo-plus.myshopify.com",
  "product-demo-non-plus-z5z2onyk.myshopify.com",
];
const recoveryId = "cmxgnopoo003fqb168tdofvpm";
const db = new PrismaClient();
const kinds = new Set([
  "IMAGE",
  "BRAND_IMAGE",
  "COMPOSITE_IMAGE",
  "TEXT",
  "RECOVERY_AGENT_REPLY",
  "RECOVERY_BRAND_MEDIA",
  "MULTIPART",
]);
function kind(value) {
  return kinds.has(value?.kind) ? value.kind : "other";
}
function counts(keys) {
  const result = {};
  for (const key of keys) result[key] = (result[key] ?? 0) + 1;
  return result;
}

async function inspect(tx) {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const stores = await tx.shop.findMany({
    where: { domain: { in: [source, ...targets] }, platform: "SHOPIFY" },
    select: {
      domain: true,
      status: true,
      brand: {
        select: { brandName: true, logoUrl: true, squareLogoUrl: true },
      },
      _count: { select: { recoveries: true } },
    },
  });
  console.table(
    stores.map((s) => ({
      domain: s.domain,
      status: s.status,
      brand: !!s.brand?.brandName,
      logo: !!(s.brand?.logoUrl || s.brand?.squareLogoUrl),
      recoveries: s._count.recoveries,
    })),
  );
  const recovery = await tx.checkoutRecovery.findFirst({
    where: { id: recoveryId, shop: { domain: source, platform: "SHOPIFY" } },
    select: {
      status: true,
      lineItems: true,
      _count: { select: { outreachAttempts: true } },
      conversation: {
        select: {
          messages: {
            select: {
              content: true,
              outboundPresentation: true,
              deliveryParts: { select: { payload: true, state: true } },
            },
          },
        },
      },
    },
  });
  if (!recovery?.conversation)
    throw new Error(
      "Source recovery or conversation missing. Check the database selection.",
    );
  const messages = recovery.conversation.messages;
  const parts = messages.flatMap((m) => m.deliveryParts);
  console.log(
    JSON.stringify(
      {
        status: recovery.status,
        basketItems: Array.isArray(recovery.lineItems)
          ? recovery.lineItems.length
          : null,
        outreachAttempts: recovery._count.outreachAttempts,
        messages: messages.length,
        templates: messages.filter((m) =>
          m.content.includes("moda.whatsapp.automated-template-parameters.v1"),
        ).length,
        presentations: counts(
          messages
            .filter((m) => m.outboundPresentation)
            .map((m) => kind(m.outboundPresentation)),
        ),
        deliveryParts: counts(parts.map((p) => kind(p.payload))),
        states: counts(parts.map((p) => p.state)),
        partsWithImageReference: parts.filter(
          (p) => p.payload?.image?.objectKey,
        ).length,
        messagesWithLinks: messages.filter((m) =>
          /https?:\/\//i.test(m.content),
        ).length,
      },
      null,
      2,
    ),
  );
  if (stores.length !== 3)
    throw new Error(
      "One or more Shopify demo stores missing from this database.",
    );
}

try {
  await db.$transaction(inspect, { timeout: 30000 });
} catch (error) {
  console.error(
    error.constructor === Error
      ? error.message
      : "Read-only inspection failed. Check DATABASE_URL, connectivity and generated Prisma client. Code " +
          (error.code ?? error.name),
  );
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
