import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
const read = async (path) => readFile(new URL(path, import.meta.url), "utf8");
const [editor, fields, navigation, page, serverAction, service, repo] =
  await Promise.all([
    read(
      "../../src/components/admin/platform-configuration/configuration-editor.tsx",
    ),
    read(
      "../../src/components/admin/platform-configuration/configuration-field.tsx",
    ),
    read(
      "../../src/components/admin/platform-configuration/configuration-navigation.tsx",
    ),
    read(
      "../../src/app/(protected)/system-controls/platform-configuration/page.tsx",
    ),
    read("../../src/app/actions/platform-configuration.ts"),
    read("../../src/lib/admin/platform-configuration/service.ts"),
    read("../../src/lib/admin/platform-configuration/repository.ts"),
  ]);
test("registry drives navigation and dispatches policy and secret editors", () => {
  assert.match(
    page,
    /publicContracts\(PLATFORM_CONFIGURATION_REGISTRY, true\)/,
  );
  assert.match(
    page,
    /contracts\.find\(\(contract\) => contract\.key === key\)/,
  );
  assert.match(page, /<ConfigurationNavigation contracts=\{navigation\}/);
  assert.match(page, /SHOP_REMOVAL_KEY, title: tAdmin\("shopRemoval\.title"\)/);
  assert.match(page, /<ConfigurationEditor\s+key=/);
  assert.match(page, /<SecretConfigurationEditor\s+key=/);
  assert.match(page, /const isSecret = selected\.kind === "secret"/);
  // Dev SUPER_ADMIN is able to use the same editor; the service still guards mutations.
  assert.doesNotMatch(
    page,
    /development authentication bypass|Verified SUPER_ADMIN sign-in required/,
  );
  assert.match(page, /isSecret\s*\?\s*secretConfigurationPageData\(/);
  assert.match(editor, /contract\.fields\.map/);
  assert.match(navigation, /contracts\.map/);
  assert.match(fields, /field\.kind === "integer"/);
  assert.match(fields, /field\.kind === "boolean"/);
  assert.match(fields, /field\.kind === "enum"/);
  assert.match(fields, /field\.kind === "secret"/);
  assert.match(fields, /secretVisible \? "text" : "password"/);
});
test("Woo billing environment appears under billing credentials and keeps its audit links", () => {
  assert.match(
    page,
    /contracts\.filter\(\s*\(contract\) => contract\.key !== WOO_BILLING_ENVIRONMENT_KEY/,
  );
  assert.match(
    page,
    /isBillingEnvironmentHistory\s*\? WOO_BILLING_CREDENTIALS_KEY/,
  );
  assert.match(
    page,
    /billingEnvironmentContract && billingEnvironment && \(\s*<ConfigurationEditor/,
  );
  assert.match(
    page,
    /billingEnvironmentContract\.key,\s*isBillingEnvironmentHistory \? params\.cursor : undefined/,
  );
  assert.match(page, /keyName=\{WOO_BILLING_ENVIRONMENT_KEY\}/);
});
test("safe Save/Reset/Refresh, reason, conflicts, duplicate prevention and accessibility", () => {
  assert.match(editor, /processing\.current/);
  assert.match(editor, /window\.confirm/);
  assert.match(editor, /type="button"\s+onClick=\{refresh\}/);
  assert.match(editor, /contract\.canReset/);
  assert.match(editor, /snapshot\.version/);
  assert.match(editor, /result\.code === "CONFLICT"/);
  assert.match(fields, /aria-describedby/);
  assert.match(fields, /aria-invalid/);
  assert.match(page, /ConfigurationHistoryPanel/);
});
test("one authenticated action, no caller-controlled environment, transactionally audited", () => {
  assert.match(serverAction, /updatePlatformConfiguration\(input\)/);
  assert.match(serverAction, /resetPlatformConfiguration\(input\)/);
  assert.match(service, /requirePlatformAdminMutation\(\)/);
  assert.match(service, /getConfigurationEnvironment\(\)/);
  assert.match(repo, /TransactionIsolationLevel\.Serializable/);
  assert.match(repo, /platformConfiguration\.updateMany/);
  assert.match(repo, /platformConfigurationAudit\.create/);
  assert.doesNotMatch(editor, /setInterval|useEffect/);
});
