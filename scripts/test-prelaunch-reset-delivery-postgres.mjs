// Synthetic fixtures only. Never use a supplied DATABASE_URL or remote DB.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const migrations = new URL(
  "../../moda-interact-database/prisma/migrations/",
  import.meta.url,
);
const databaseName = "moda_reset_rehearsal_test";
const container = `moda-reset-test-${randomUUID()}`;
const password = randomBytes(32).toString("hex");
const docker = (args, options = {}) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  });
const names = readdirSync(migrations)
  .filter((name) => /^\d{14}_/.test(name))
  .sort();
assert.ok(
  names.includes("20261129023000_recipient_marketing_restriction_clearance"),
  "Latest Database migration required.",
);
let started = false;
try {
  docker([
    "run",
    "--detach",
    "--rm",
    "--name",
    container,
    "--publish",
    "127.0.0.1::5432",
    "--env",
    `POSTGRES_PASSWORD=${password}`,
    "--env",
    `POSTGRES_DB=${databaseName}`,
    "pgvector/pgvector:pg17",
  ]);
  started = true;
  for (let i = 0; i < 240; i++) {
    try {
      docker([
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
        "-d",
        databaseName,
      ]);
      break;
    } catch {
      if (i === 239) throw new Error("Disposable PostgreSQL startup timeout");
      await delay(500);
    }
  }
  for (const name of names) {
    docker(
      [
        "exec",
        "-i",
        container,
        "psql",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        databaseName,
      ],
      {
        input: readFileSync(
          new URL(`${name}/migration.sql`, migrations),
          "utf8",
        ),
      },
    );
  }
  const port = docker(["port", container, "5432/tcp"])
    .trim()
    .match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  assert.ok(port, "Disposable PostgreSQL must be published only on loopback.");
  execFileSync(
    process.execPath,
    ["--test", "tests/integration/prelaunch-reset-delivery.postgres.test.mjs"],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/${databaseName}`,
        MODA_RESET_DELIVERY_DISPOSABLE: "1",
        NODE_ENV: "test",
        MODA_ENVIRONMENT: "",
        DEPLOYMENT_ENVIRONMENT_NAME: "test",
        DEPLOYMENT_ENVIRONMENT: "",
        RENDER_ENV: "",
        MODA_PRELAUNCH_RESET_AUTHORIZATION: "",
        MODA_PRELAUNCH_REQUIRE_SAFE: "0",
      },
    },
  );
} catch (error) {
  if (started) {
    try {
      console.error(docker(["logs", "--tail", "100", container]));
    } catch (logError) {
      console.error(
        "Disposable PostgreSQL diagnostics failed",
        logError.message,
      );
    }
  }
  throw error;
} finally {
  if (started) docker(["rm", "--force", container]);
}
