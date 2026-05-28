import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface CachedSession {
  email: string;
  session: string | null;
  refreshToken: string | null;
  accountId: number | null;
  savedAt: string;
}

const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 10_000;

function cacheDir(): string {
  return (
    process.env.NEVIWEB_SESSION_CACHE_DIR ??
    path.join(os.homedir(), ".cache", "neviweb-mcp")
  );
}

function sessionPath(email: string): string {
  const hash = createHash("sha256").update(email).digest("hex").slice(0, 16);
  return path.join(cacheDir(), `session-${hash}.json`);
}

function lockPath(): string {
  return path.join(cacheDir(), ".auth.lock");
}

async function withAuthLock<T>(fn: () => Promise<T>): Promise<T> {
  const lockFile = lockPath();
  await fs.mkdir(cacheDir(), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOCK_WAIT_MS;

  while (Date.now() < deadline) {
    try {
      const handle = await fs.open(lockFile, "wx");
      await handle.writeFile(String(process.pid));
      try {
        return await fn();
      } finally {
        await handle.close();
        await fs.unlink(lockFile).catch(() => undefined);
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") throw err;

      try {
        const stat = await fs.stat(lockFile);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.unlink(lockFile).catch(() => undefined);
          continue;
        }
      } catch {
        continue;
      }

      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  throw new Error("Timed out waiting for Neviweb auth lock");
}

export async function loadCachedSession(
  email: string,
): Promise<CachedSession | null> {
  if (!email) return null;

  try {
    const raw = await fs.readFile(sessionPath(email), "utf8");
    const data = JSON.parse(raw) as CachedSession;
    if (data.email !== email) return null;
    return data;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    throw err;
  }
}

export async function saveCachedSession(
  session: Omit<CachedSession, "savedAt">,
): Promise<void> {
  if (!session.email) return;

  await fs.mkdir(cacheDir(), { recursive: true, mode: 0o700 });
  const payload: CachedSession = {
    ...session,
    savedAt: new Date().toISOString(),
  };
  const file = sessionPath(session.email);
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(payload, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

export async function clearCachedSession(email: string): Promise<void> {
  if (!email) return;
  await fs.unlink(sessionPath(email)).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}

export async function withCachedAuthLock<T>(
  fn: () => Promise<T>,
): Promise<T> {
  return withAuthLock(fn);
}
