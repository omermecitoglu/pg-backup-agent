import type { MutableFile } from "megajs";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_RETENTION_DAYS = 7;
export const DEFAULT_RETENTION_MS = DEFAULT_RETENTION_DAYS * ONE_DAY_MS;
export const DEFAULT_DELETE_DELAY_MS = 500;

export interface FileLike {
  name?: string | null,
  directory?: boolean,
  createdAt?: number,
  timestamp?: number,
  delete?: (permanent?: boolean) => Promise<void>,
}

export interface FolderLike {
  children?: (MutableFile | FileLike)[],
}

export function getBackupFileTimestamp(file: FileLike): number | null {
  if (file.name) {
    const dateMatch = file.name.match(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2}(?:\.\d+)?Z?)\.sql\.gz$/);
    if (dateMatch) {
      const iso = `${dateMatch[1]}:${dateMatch[2]}:${dateMatch[3]}`;
      const time = Date.parse(iso);
      if (!Number.isNaN(time)) {
        return time;
      }
    }
  }

  if (typeof file.createdAt === "number" && !Number.isNaN(file.createdAt) && file.createdAt > 0) {
    return file.createdAt;
  }

  if (typeof file.timestamp === "number" && !Number.isNaN(file.timestamp) && file.timestamp > 0) {
    return file.timestamp * 1000;
  }

  return null;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function cleanupOldBackups(
  folder: FolderLike,
  retentionMs = DEFAULT_RETENTION_MS,
  now = Date.now(),
  delayMs = DEFAULT_DELETE_DELAY_MS,
): Promise<string[]> {
  const deletedFiles: string[] = [];
  const cutoffTime = now - retentionMs;

  for (const file of folder.children ?? []) {
    if (file.directory) {
      continue;
    }

    if (!file.name?.endsWith(".sql.gz")) {
      continue;
    }

    const fileTime = getBackupFileTimestamp(file);
    if (fileTime !== null && fileTime < cutoffTime) {
      // eslint-disable-next-line no-console
      console.log(`Deleting old backup: ${file.name}`);
      try {
        if (typeof file.delete === "function") {
          await file.delete(true);
        }
        deletedFiles.push(file.name);
        if (delayMs > 0) {
          await sleep(delayMs);
        }
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error(`Failed to delete old backup ${file.name}:`, error);
      }
    }
  }

  return deletedFiles;
}
