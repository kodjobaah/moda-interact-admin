import sharp from "sharp";
import { createHash } from "node:crypto";
import {
  stableJson,
  assertRecoveryCompositeOutputIdentityV2,
  digestRecoveryCompositeRenderIdentityV2,
} from "@modainteract/moda-interact-shared/commerce/presentation";
import {
  createRecoveryCompositeImageRendererV2,
  verifyEncodedBrandImage,
  createBrandR2S3Transport,
  putGuardedImmutableR2Object,
} from "@modainteract/moda-interact-shared/commerce/presentation/node";
import { validateR2Endpoint } from "./template-sample-r2.mjs";

export const sha = (b) => createHash("sha256").update(b).digest("hex");
export const digest = (v) => sha(stableJson(v));
export function check(ok, message) {
  if (!ok) throw new Error(message);
}
export const origin = "https://shop-brands.modainteract.com";
const keyFor = (shopId, { productId, variantId, contentSha256 }) =>
  `conversation-products/v1/${sha(shopId)}/${digest({ productId, variantId })}/${contentSha256}.jpg`;

async function readImage(key, hash) {
  const response = await fetch(origin + "/" + key, {
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
  check(
    response.ok,
    "Product media HTTP " + response.status + " for " + key.slice(-12),
  );
  const bytes = Buffer.from(await response.arrayBuffer());
  check(sha(bytes) === hash, "Image hash mismatch");
  return bytes;
}

export async function makeMedia(
  shop,
  sourceId,
  assets,
  cache,
  read = readImage,
) {
  const {
    id: shopId,
    domain,
    name,
    initials,
    logo,
    platform = "SHOPIFY",
  } = shop;
  const brandDomain =
    platform === "WOOCOMMERCE" && URL.canParse(domain)
      ? new URL(domain).hostname
      : domain;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1125" height="600"><rect width="1125" height="600" rx="64" fill="${initials === "NS" ? "#173341" : "#315648"}"/><text x="562" y="425" text-anchor="middle" font-family="Georgia,serif" font-size="360" fill="white">${initials}</text></svg>`;
  const logoBytes = await sharp(logo || Buffer.from(svg))
    .resize(1125, 600, { fit: "contain", background: "#fff" })
    .flatten({ background: "#fff" })
    .png()
    .toBuffer();
  const logoHash = sha(logoBytes),
    tenantSha256 = sha(shopId);
  const prepared = new Map();
  return async function imageFor({ kind, image }) {
    check(
      image?.publicUrl === origin + "/" + image?.objectKey,
      "Unexpected source media origin or path. Check shopBrand.publicMedia.",
    );
    const p = image.provenance;
    if (kind === "COMPOSITE_IMAGE") {
      check(p?.shopId === sourceId, "Wrong composite owner");
      assertRecoveryCompositeOutputIdentityV2(image, sha);
    } else
      check(
        kind === "IMAGE" &&
          image.shopId === sourceId &&
          image.objectKey === keyFor(sourceId, image),
        "Wrong image binding",
      );
    if (prepared.has(image.objectKey)) return prepared.get(image.objectKey);
    const src = kind === "IMAGE" ? image : p.product;
    let product = null,
      productBytes = null,
      output;
    if (src) {
      check(
        src.shopId === sourceId && /^[a-f0-9]{64}$/.test(src.contentSha256),
        "Wrong source product",
      );
      const key = keyFor(sourceId, src);
      if (!cache.has(key))
        cache.set(
          key,
          await verifyEncodedBrandImage(
            await read(key, src.contentSha256),
            "image/jpeg",
          ),
        );
      const file = cache.get(key);
      productBytes = file.bytes;
      product = {
        platform,
        shopId,
        productId: "demo-" + sha(shopId + src.productId).slice(0, 16),
        variantId:
          src.variantId == null
            ? null
            : "demo-" + sha(shopId + src.variantId).slice(0, 16),
        contentSha256: src.contentSha256,
      };
      const objectKey = keyFor(shopId, product);
      assets.set(objectKey, file);
      const { platform: _platform, ...pair } = product;
      output = {
        schemaVersion: 1,
        ...pair,
        objectKey,
        publicUrl: origin + "/" + objectKey,
        contentType: "image/jpeg",
        byteLength: file.sizeBytes,
        width: file.width,
        height: file.height,
      };
    }
    if (kind === "COMPOSITE_IMAGE") {
      const { profile, profileSha256 } = p;
      const renderer = createRecoveryCompositeImageRendererV2({
        profile,
        profileSha256,
      });
      const { fontResourceSha256, runtimeSha256 } = renderer.identity;
      const provenance = {
        schemaVersion: 2,
        shopId,
        profile,
        profileSha256,
        product,
        headerText: name,
        displayName: name,
        layoutVersion: "RECOVERY_COMPOSITE_V2",
        rendererVersion: "RECOVERY_COMPOSITE_V2",
        fontResourceSha256,
        runtimeSha256,
        commonReferenceHash: digest({ shopId, name, logoHash }),
        logo: {
          contentSha256: logoHash,
          origin: {
            kind: "SHOP_BRAND",
            shopId,
            shopDomain: brandDomain,
            role: "LOGO",
            sourceGeneration: 1,
            sourceFingerprint: "sha256:" + logoHash,
          },
        },
      };
      const { image: file } = await renderer.render({
        provenance,
        logoBytes,
        productBytes,
      });
      const renderIdentitySha256 = digestRecoveryCompositeRenderIdentityV2(
        provenance,
        sha,
      );
      const objectKey = `conversation-composites/v2/${tenantSha256}/${renderIdentitySha256}/${file.contentSha256}.jpg`;
      assets.set(objectKey, file);
      output = {
        schemaVersion: 2,
        provenance,
        tenantSha256,
        renderIdentitySha256,
        publicOrigin: origin,
        publicUrl: origin + "/" + objectKey,
        objectKey,
        contentSha256: file.contentSha256,
        contentType: "image/jpeg",
        byteLength: file.sizeBytes,
        width: file.width,
        height: file.height,
      };
      assertRecoveryCompositeOutputIdentityV2(output, sha);
    }
    prepared.set(image.objectKey, output);
    return output;
  };
}

export async function publish(assets, shops) {
  const env = process.env;
  const credentials = {
    endpoint: env.MERCHANT_KNOWLEDGE_R2_ENDPOINT,
    accessKeyId: env.MERCHANT_KNOWLEDGE_R2_ACCESS_KEY_ID,
    secretAccessKey: env.MERCHANT_KNOWLEDGE_R2_SECRET_ACCESS_KEY,
  };
  check(
    credentials.accessKeyId && credentials.secretAccessKey,
    "Load MERCHANT_KNOWLEDGE_R2_ENDPOINT, MERCHANT_KNOWLEDGE_R2_ACCESS_KEY_ID and MERCHANT_KNOWLEDGE_R2_SECRET_ACCESS_KEY with demo media bucket access.",
  );
  validateR2Endpoint(credentials.endpoint);
  const transport = createBrandR2S3Transport(credentials);
  try {
    for (const [objectKey, image] of assets) {
      console.log("Checking demo media", objectKey.slice(-14));
      await putGuardedImmutableR2Object({
        transportOrFactory: transport,
        bucket: "moda-interact-shop-brands",
        objectKey,
        image,
        expectedDimensions: { width: image.width, height: image.height },
        signal: AbortSignal.timeout(30000),
        acceptsKey: (key) =>
          shops.some((s) =>
            new RegExp(
              "^conversation-(products/v1|composites/v2)/" +
                sha(s.id) +
                "/[a-f0-9]{64}/" +
                image.contentSha256 +
                "[.]jpg$",
            ).test(key),
          ),
      });
      await readImage(objectKey, image.contentSha256);
    }
  } finally {
    transport.close();
  }
}
