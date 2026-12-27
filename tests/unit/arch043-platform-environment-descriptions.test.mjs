import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function checkFieldEnvironment(source, fieldExpression, ...names) {
  const tree = ts.createSourceFile(
    "contracts.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const matchingCalls = [];
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(tree) === "withEnvironmentReference" &&
      node.arguments[0]?.getText(tree).startsWith(fieldExpression)
    )
      matchingCalls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  assert.equal(
    matchingCalls.length,
    1,
    `Expected one environment binding for ${fieldExpression}`,
  );
  const variables = matchingCalls[0].arguments
    .slice(1)
    .map((arg) => (ts.isStringLiteral(arg) ? arg.text : null));
  for (const name of names)
    assert.ok(
      variables.includes(name),
      `Missing ${name} for ${fieldExpression}`,
    );
}

test("Shopify, R2, WooCommerce and Meta inputs disclose their environment references", () => {
  const source = read(
    "src/lib/admin/platform-configuration/secrets-contracts.ts",
  );
  checkFieldEnvironment(
    source,
    'secret("apiKey", "API key")',
    "SHOPIFY_API_KEY",
  );
  checkFieldEnvironment(
    source,
    'secret("apiSecret", "API secret")',
    "SHOPIFY_API_SECRET",
  );
  checkFieldEnvironment(
    source,
    'secret("accessKeyId", "R2 access key ID")',
    "MERCHANT_KNOWLEDGE_R2_ACCESS_KEY_ID",
  );
  checkFieldEnvironment(
    source,
    'secret("consumerKey", "Consumer key")',
    "WOOCOMMERCE_CUSTOMER_KEY",
  );
  checkFieldEnvironment(
    source,
    'secret("consumerSecret", "Consumer secret")',
    "WOOCOMMERCE_CUSTOMER_SECRET",
  );
  checkFieldEnvironment(
    source,
    'secret("verifyToken", "Verify token")',
    "WHATSAPP_VERIFY_TOKEN",
  );
  checkFieldEnvironment(
    source,
    'secret("accessToken", "Partner access token")',
    "SHOPIFY_PARTNER_ACCESS_TOKEN",
    "SHOPIFY_PARTNER_API_TOKEN",
  );
  checkFieldEnvironment(
    source,
    'secret("openAiApiKey", "OpenAI API key", true)',
    "OPENAI_API_KEY",
    "WHATSAPP_OPENAI_API_KEY",
  );
});

test("Policy inputs disclose known environment references without changing configuration semantics", () => {
  const source = [
    "contract-fields.ts",
    "platform-service-policy-contracts.ts",
    "woocommerce-policy-contracts.ts",
  ]
    .map((name) => read(`src/lib/admin/platform-configuration/${name}`))
    .join("\n");
  checkFieldEnvironment(
    source,
    'integer("workerConcurrency", "Worker concurrency"',
    "WOO_COUPON_SYNC_WORKER_CONCURRENCY",
  );
  checkFieldEnvironment(
    source,
    'model("groqModelId", "Groq model ID")',
    "GROQ_TRANSCRIPTION_MODEL",
  );
  checkFieldEnvironment(
    source,
    'grafana("baseUrl", "Grafana base URL")',
    "GRAFANA_BASE_URL",
  );
  assert.doesNotMatch(source, /process\.env\./);
});

test("Environment references are displayed through the existing field-description renderer", () => {
  const field = read(
    "src/components/admin/platform-configuration/configuration-field.tsx",
  );
  assert.match(field, />\s*\{field\.description\}\s*<\/p>/);
});
