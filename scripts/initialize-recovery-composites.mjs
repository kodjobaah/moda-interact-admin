#!/usr/bin/env node
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArguments } from "./initialize-conversation-wrapper.mjs";

async function main() {
  const args = process.argv.slice(2);
  const scenarioArgs = args.filter((arg) => arg.startsWith("--scenario="));
  const formatArgs = args.filter((arg) => arg.startsWith("--format="));
  if (scenarioArgs.length > 1 || scenarioArgs.includes("--scenario="))
    throw new Error("INVALID_SCENARIO");
  const format = formatArgs[0]?.slice("--format=".length) ?? "IMAGE";
  if (formatArgs.length > 1 || !["IMAGE", "TEXT"].includes(format))
    throw new Error("INVALID_ARGUMENT");
  const input = parseArguments(
    args.filter(
      (arg) => !arg.startsWith("--scenario=") && !arg.startsWith("--format="),
    ),
  );
  const scenario = scenarioArgs[0]?.slice("--scenario=".length);
  const { build } = await import("esbuild");
  const temp = await mkdtemp(path.join(tmpdir(), "moda-recovery-composites-"));
  let db;
  try {
    const output = path.join(temp, "initialize.mjs");
    await build({
      absWorkingDir: fileURLToPath(new URL("..", import.meta.url)),
      entryPoints: [
        "./src/lib/admin/whatsapp-templates/workflow/initialize-composites.ts",
      ],
      outfile: output,
      bundle: true,
      packages: "external",
      platform: "node",
      format: "esm",
      target: "node22",
      logLevel: "silent",
      plugins: [
        {
          name: "installed-public-dependencies",
          setup(api) {
            api.onResolve({ filter: /^[^./]/ }, (args) => {
              if (args.path.startsWith("@/")) return;
              return { path: import.meta.resolve(args.path), external: true };
            });
          },
        },
      ],
    });
    const [{ initializeRecoveryComposites }, { PrismaClient }] =
      await Promise.all([
        import(pathToFileURL(output).href),
        import("@prisma/client"),
      ]);
    db = new PrismaClient();
    const result = await initializeRecoveryComposites(
      { ...input, scenario, format },
      db,
    );
    console.log(JSON.stringify(result, null, 2));
    if (
      input.mode === "APPLY" &&
      result.results.some((row) => row.action === "BLOCKED")
    )
      process.exitCode = 1;
  } finally {
    try {
      await db?.$disconnect();
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  const safeMessages = [
    "INVALID_ARGUMENT",
    "INVALID_SCENARIO",
    "ENVIRONMENT_MISMATCH",
    "ACTOR_DENIED",
    "ACTIVE_LAYOUT_CHANGED",
  ];
  const message = error instanceof Error ? error.message : "";
  const prismaCode = error?.code ?? error?.errorCode;
  console.error(
    JSON.stringify({
      status: "FAILED",
      code: safeMessages.includes(message) ? message : "INITIALIZATION_FAILED",
      ...(typeof prismaCode === "string" && /^P\d{4}$/.test(prismaCode)
        ? { databaseCode: prismaCode }
        : {}),
    }),
  );
  process.exitCode = 1;
});
