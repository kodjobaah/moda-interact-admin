import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const container = `moda-admin-retry-resolutions-${randomUUID()}`;
const databaseName = "admin_retry_resolutions_fixture";
const migrations = new URL("../database/prisma/migrations/", import.meta.url);
let started = false;
let mappedPort;
const docker = (args, options) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...options,
  });

try {
  assert.ok(
    !process.env.MODA_ADMIN_RETRY_RESOLUTIONS_ALLOW_EXTERNAL_DATABASE,
    "External database test mode is not supported.",
  );
  const migrationDirectory = readdirSync(migrations)
    .filter((name) => /^\d{14}_/.test(name))
    .sort();
  assert.ok(
    migrationDirectory.includes(
      "20261128203000_recovery_retry_automatic_repair_evidence",
    ),
    "Patch 4c.2c database migration missing.",
  );
  docker([
    "run",
    "--detach",
    "--name",
    container,
    "--publish",
    "127.0.0.1::5432",
    "--env",
    "POSTGRES_PASSWORD=fixture-only",
    "--env",
    `POSTGRES_DB=${databaseName}`,
    "pgvector/pgvector:pg17",
  ]);
  started = true;

  for (let attempt = 0; attempt < 240; attempt += 1) {
    try {
      docker([
        "exec",
        container,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-p",
        "5432",
        "-U",
        "postgres",
        "-d",
        databaseName,
      ]);
      break;
    } catch {
      if (attempt === 239) throw new Error("PostgreSQL startup timeout");
      await delay(500);
    }
  }

  for (const migration of migrationDirectory) {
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
          new URL(`${migration}/migration.sql`, migrations),
          "utf8",
        ),
      },
    );
  }

  mappedPort = docker(["port", container, "5432/tcp"])
    .trim()
    .match(/:(\d+)$/)?.[1];
  assert.ok(mappedPort, "Could not resolve the disposable PostgreSQL port.");
  execFileSync(
    process.execPath,
    [
      "--conditions=import",
      "--import",
      "tsx",
      "--test",
      "tests/integration/recovery-retry-resolutions.postgres.test.ts",
    ],
    {
      env: {
        ...process.env,
        DATABASE_URL: `postgresql://postgres:fixture-only@127.0.0.1:${mappedPort}/${databaseName}?schema=public`,
        MODA_ADMIN_RETRY_RESOLUTIONS_DISPOSABLE: "1",
        DEPLOYMENT_ENVIRONMENT_NAME: "test",
      },
      stdio: "inherit",
    },
  );
  console.log(
    "PASS Admin delivery retry resolution disposable PostgreSQL tests",
  );
} catch (error) {
  if (started) {
    try {
      console.error(docker(["logs", "--tail", "100", container]));
    } catch (logError) {
      console.error("Disposable PostgreSQL diagnostics failed", logError);
    }
  }
  throw error;
} finally {
  if (started) {
    try {
      docker(["rm", "--force", container]);
    } catch (error) {
      console.error("Disposable PostgreSQL cleanup failed", container, error);
      process.exitCode = 1;
    }
  }
}
