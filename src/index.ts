import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Storage } from "megajs";
import cron from "node-cron";
import { DEFAULT_RETENTION_DAYS, cleanupOldBackups } from "./cleanup.ts";
import type { EventEmitter } from "node:events";
import type { Writable } from "node:stream";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const STORAGE_DOMAIN_NAME = requireEnv("STORAGE_DOMAIN_NAME");
const POSTGRES_HOST = requireEnv("POSTGRES_HOST");
const POSTGRES_PORT = requireEnv("POSTGRES_PORT");
const POSTGRES_USER = requireEnv("POSTGRES_USER");
const POSTGRES_DATABASE = requireEnv("POSTGRES_DATABASE");
const POSTGRES_PASSWORD = requireEnv("POSTGRES_PASSWORD");
const MEGA_EMAIL = requireEnv("MEGA_EMAIL");
const MEGA_PASSWORD = requireEnv("MEGA_PASSWORD");

const retentionDays = process.env.RETENTION_DAYS
  ? Number.parseInt(process.env.RETENTION_DAYS, 10)
  : DEFAULT_RETENTION_DAYS;
const RETENTION_MS = retentionDays * 24 * 60 * 60 * 1000;

const storage = new Storage({
  email: MEGA_EMAIL,
  password: MEGA_PASSWORD,
  keepalive: false,
});

(storage.api as unknown as EventEmitter).on("error", (error: unknown) => {
  // eslint-disable-next-line no-console
  console.warn("MEGA API warning:", error);
});

async function backup() {
  await storage.ready;

  const timestamp = new Date().toISOString().replace(/[:]/g, "-");

  const dump = spawn("pg_dump", [
    `--host=${POSTGRES_HOST}`,
    `--port=${POSTGRES_PORT}`,
    `--username=${POSTGRES_USER}`,
    `--dbname=${POSTGRES_DATABASE}`,
    "--data-only",
    "--no-owner",
    "--no-privileges",
    "--exclude-table=__drizzle_migrations",
  ], {
    env: {
      ...process.env,
      PGPASSWORD: POSTGRES_PASSWORD,
    },
  });

  const gzip = spawn("gzip");
  dump.stdout.pipe(gzip.stdin);

  const directory = `pg-backup-agent/${STORAGE_DOMAIN_NAME}/${POSTGRES_DATABASE}`;
  let currentDirectory = storage.root;

  for (const folderName of directory.split("/")) {
    const existingFolder = currentDirectory.children?.find(child => child.name === folderName);
    currentDirectory = existingFolder ?? await currentDirectory.mkdir(folderName);
  }

  const uploadStream = currentDirectory.upload({
    name: `${timestamp}.sql.gz`,
    // @ts-expect-error why mega why?
    allowUploadBuffering: true,
  });

  await pipeline(gzip.stdout, uploadStream as unknown as Writable);

  await uploadStream.complete;

  // Reload the file tree so we only see files that actually exist on MEGA
  await storage.reload(true);

  // Re-navigate to the backup directory after reload
  currentDirectory = storage.root;
  for (const folderName of directory.split("/")) {
    const existingFolder = currentDirectory.children?.find(child => child.name === folderName);
    if (!existingFolder) break;
    currentDirectory = existingFolder;
  }

  const deletedFiles = await cleanupOldBackups(currentDirectory, RETENTION_MS);
  if (deletedFiles.length > 0) {
    // eslint-disable-next-line no-console
    console.log(`Cleaned up ${deletedFiles.length} old backup(s)`);
  }

  // eslint-disable-next-line no-console
  console.log("Backup complete");
}

if (process.env.RUN_ONCE === "true") {
  await backup();
} else {
  cron.schedule("0 * * * *", async () => {
    try {
      await backup();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Backup failed:", error);
    }
  });
}
