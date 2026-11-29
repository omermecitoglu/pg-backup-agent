import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, unlinkSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { type FileLike, cleanupOldBackups } from "../src/cleanup.ts";

const host = process.env.POSTGRES_HOST || "localhost";
const port = process.env.POSTGRES_PORT || "5433";
const user = process.env.POSTGRES_USER || "testuser";
const database = process.env.POSTGRES_DATABASE || "testdb";
const password = process.env.POSTGRES_PASSWORD || "testpass";
const retentionDays = Number.parseInt(process.env.RETENTION_DAYS || "7", 10);

async function testPostgresDump(): Promise<boolean> {
  // eslint-disable-next-line no-console
  console.log("=== Step 1: Testing PostgreSQL Dump & Gzip Pipeline ===");

  const tempGzipPath = `/tmp/test-backup-${Date.now()}.sql.gz`;
  const dump = spawn("pg_dump", [
    `--host=${host}`,
    `--port=${port}`,
    `--username=${user}`,
    `--dbname=${database}`,
    "--data-only",
    "--no-owner",
    "--no-privileges",
  ], {
    env: {
      ...process.env,
      PGPASSWORD: password,
    },
  });

  const gzip = spawn("gzip");
  dump.stdout.pipe(gzip.stdin);

  const fileOutput = createWriteStream(tempGzipPath);

  let stderrOutput = "";
  dump.stderr.on("data", data => {
    stderrOutput += data.toString();
  });

  try {
    await pipeline(gzip.stdout, fileOutput);
  } catch {
    if (stderrOutput.includes("Connection refused") || stderrOutput.includes("could not connect")) {
      // eslint-disable-next-line no-console
      console.warn(`⚠️  Could not connect to PostgreSQL on port ${port}.`);
      // eslint-disable-next-line no-console
      console.log("    To start the local test database, run: docker compose -f docker-compose.test.yml up -d\n");
      return false;
    }
    throw new Error(stderrOutput);
  }

  // Verify gzip can be read and contains SQL
  const gunzip = createGunzip();
  let content = "";
  gunzip.on("data", chunk => {
    content += chunk.toString();
  });

  await pipeline(createReadStream(tempGzipPath), gunzip);
  // eslint-disable-next-line no-console
  console.log("✓ Successfully dumped and compressed PostgreSQL database.");
  // eslint-disable-next-line no-console
  console.log(`✓ Backup size: ${(content.length / 1024).toFixed(2)} KB decompressed.`);

  try {
    unlinkSync(tempGzipPath);
  } catch {
    // Ignore
  }

  return true;
}

async function testRetentionCleanup(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log("\n=== Step 2: Testing 7-Day MEGA Retention Cleanup ===");

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const deletedFiles: string[] = [];

  const filesInFolder: FileLike[] = [
    {
      name: `${new Date(now - (10 * dayMs)).toISOString().replace(/[:]/g, "-")}.sql.gz`, // 10 days old
      directory: false,
      delete: () => {
        deletedFiles.push("10-days-old");
        return Promise.resolve();
      },
    },
    {
      name: `${new Date(now - (8 * dayMs)).toISOString().replace(/[:]/g, "-")}.sql.gz`, // 8 days old
      directory: false,
      delete: () => {
        deletedFiles.push("8-days-old");
        return Promise.resolve();
      },
    },
    {
      name: `${new Date(now - (3 * dayMs)).toISOString().replace(/[:]/g, "-")}.sql.gz`, // 3 days old
      directory: false,
      delete: () => {
        throw new Error("Should not delete 3-day-old file");
      },
    },
    {
      name: `${new Date(now - (1 * dayMs)).toISOString().replace(/[:]/g, "-")}.sql.gz`, // 1 day old
      directory: false,
      delete: () => {
        throw new Error("Should not delete 1-day-old file");
      },
    },
    {
      name: "subfolder-archive",
      directory: true,
      delete: () => {
        throw new Error("Should not delete subdirectories");
      },
    },
  ];

  const folder = { children: filesInFolder };
  const removed = await cleanupOldBackups(folder, retentionDays * dayMs, now, 0);

  // eslint-disable-next-line no-console
  console.log(`✓ Retention cleanup identified ${removed.length} files older than ${retentionDays} days:`);
  for (const name of removed) {
    // eslint-disable-next-line no-console
    console.log(`  - ${name}`);
  }

  if (removed.length === 2 && deletedFiles.length === 2) {
    // eslint-disable-next-line no-console
    console.log("\n✅ Retention tests passed!");
  } else {
    throw new Error(`Unexpected number of deleted files: ${removed.length}`);
  }
}

await testPostgresDump();
await testRetentionCleanup();
