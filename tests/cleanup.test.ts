import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RETENTION_MS,
  type FileLike,
  cleanupOldBackups,
  getBackupFileTimestamp,
} from "../src/cleanup.ts";

test("getBackupFileTimestamp parses ISO formatted filenames", () => {
  const file: FileLike = {
    name: "2026-11-20T10-30-00.000Z.sql.gz",
  };
  const parsed = getBackupFileTimestamp(file);
  assert.equal(parsed, Date.parse("2026-11-20T10:30:00.000Z"));
});

test("getBackupFileTimestamp falls back to createdAt or timestamp", () => {
  const fileWithCreatedAt: FileLike = {
    name: "custom_backup.sql.gz",
    createdAt: 1700000000000,
  };
  assert.equal(getBackupFileTimestamp(fileWithCreatedAt), 1700000000000);

  const fileWithTimestamp: FileLike = {
    name: "custom_backup_2.sql.gz",
    timestamp: 1700000000,
  };
  assert.equal(getBackupFileTimestamp(fileWithTimestamp), 1700000000000);

  const fileWithNoTime: FileLike = {
    name: "unknown.txt",
  };
  assert.equal(getBackupFileTimestamp(fileWithNoTime), null);
});

test("cleanupOldBackups deletes files older than 1 week and preserves newer ones", async () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  const deletedPermanentArgs: boolean[] = [];

  const oldFile: FileLike = {
    name: "2026-11-20T12-00-00.000Z.sql.gz", // 9 days ago
    directory: false,
    delete: (permanent?: boolean) => {
      deletedPermanentArgs.push(Boolean(permanent));
      return Promise.resolve();
    },
  };

  const recentFile: FileLike = {
    name: "2026-11-28T12-00-00.000Z.sql.gz", // 1 day ago
    directory: false,
    delete: () => {
      assert.fail("Recent file should not be deleted");
    },
  };

  const directoryItem: FileLike = {
    name: "subfolder",
    directory: true,
    delete: () => {
      assert.fail("Directory should not be deleted");
    },
  };

  const nonBackupFile: FileLike = {
    name: "2026-11-10T12-00-00.000Z.txt", // Old but not .sql.gz
    directory: false,
    delete: () => {
      assert.fail("Non-backup file should not be deleted");
    },
  };

  const folder = {
    children: [oldFile, recentFile, directoryItem, nonBackupFile],
  };

  const deleted = await cleanupOldBackups(folder, DEFAULT_RETENTION_MS, now, 0);

  assert.deepEqual(deleted, ["2026-11-20T12-00-00.000Z.sql.gz"]);
  assert.deepEqual(deletedPermanentArgs, [true], "Expected permanent deletion");
});

test("cleanupOldBackups handles empty children gracefully", async () => {
  const emptyFolder = { children: [] };
  const deletedEmpty = await cleanupOldBackups(emptyFolder, DEFAULT_RETENTION_MS, Date.now(), 0);
  assert.deepEqual(deletedEmpty, []);

  const nullFolder = {};
  const deletedNull = await cleanupOldBackups(nullFolder, DEFAULT_RETENTION_MS, Date.now(), 0);
  assert.deepEqual(deletedNull, []);
});

test("cleanupOldBackups respects custom retention periods", async () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
  const deletedFiles: string[] = [];

  const threeDaysAgo: FileLike = {
    name: "2026-11-26T12-00-00.000Z.sql.gz",
    directory: false,
    delete: () => {
      deletedFiles.push("2026-11-26T12-00-00.000Z.sql.gz");
      return Promise.resolve();
    },
  };

  const oneDayAgo: FileLike = {
    name: "2026-11-28T12-00-00.000Z.sql.gz",
    directory: false,
    delete: () => {
      deletedFiles.push("2026-11-28T12-00-00.000Z.sql.gz");
      return Promise.resolve();
    },
  };

  const folder = {
    children: [threeDaysAgo, oneDayAgo],
  };

  await cleanupOldBackups(folder, twoDaysMs, now, 0);

  assert.deepEqual(deletedFiles, ["2026-11-26T12-00-00.000Z.sql.gz"]);
});

test("cleanupOldBackups catches errors on individual file deletion and continues", async () => {
  const now = Date.parse("2026-11-29T12:00:00.000Z");
  const failedFile: FileLike = {
    name: "2026-11-15T12-00-00.000Z.sql.gz",
    directory: false,
    delete: () => Promise.reject(new Error("EAGAIN: temporary congestion")),
  };

  const successfulFile: FileLike = {
    name: "2026-11-16T12-00-00.000Z.sql.gz",
    directory: false,
    delete: () => Promise.resolve(),
  };

  const folder = {
    children: [failedFile, successfulFile],
  };

  const deleted = await cleanupOldBackups(folder, DEFAULT_RETENTION_MS, now, 0);

  assert.deepEqual(deleted, ["2026-11-16T12-00-00.000Z.sql.gz"]);
});
