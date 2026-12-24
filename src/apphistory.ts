import { execFile } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export interface AppSession {
  session_id: string;
  title: string;
  updated_at: string;
}

export interface AppTranscriptTurn {
  query: string;
  response: string;
}

function run(
  cliPath: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeout: number
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cliPath,
      args,
      { env, timeout, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(String(stderr || err.message || err)));
          return;
        }
        resolve({ stdout: String(stdout), stderr: String(stderr ?? "") });
      }
    );
  });
}

/** Read the account-level conversation list (same list as the Doubao app). */
export async function listAppSessions(
  cliPath: string,
  env: NodeJS.ProcessEnv
): Promise<AppSession[]> {
  const { stdout } = await run(cliPath, ["--list", "--all", "--json"], env, 90000);
  const lines = stdout.split("\n");
  const line = lines.find((l) => l.includes('"type":"result"'));
  if (!line) throw new Error("无法解析豆包历史列表");
  const parsed = JSON.parse(line);
  const sessions = parsed?.result?.sessions;
  return Array.isArray(sessions) ? (sessions as AppSession[]) : [];
}

/** Export one app conversation's full transcript (read-only). */
export async function exportAppSession(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  sessionId: string
): Promise<AppTranscriptTurn[]> {
  const { stdout } = await run(cliPath, ["--export", sessionId], env, 90000);
  const text = stdout.trim();
  const start = text.indexOf("[");
  if (start < 0) throw new Error("无法解析对话内容");
  const data = JSON.parse(text.slice(start));
  return Array.isArray(data) ? (data as AppTranscriptTurn[]) : [];
}

/** Rename an ACP/CLI session (works for the Obsidian ACP conversations). */
export async function renameSession(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  sessionId: string,
  title: string,
  meta?: { title?: string; updatedAt?: string; cwd?: string }
): Promise<void> {
  const cliId = await resolveCliSessionId(cliPath, env, sessionId, meta);
  await run(cliPath, ["rename", cliId, title], env, 30000);
}

/** Delete an ACP/CLI session. The caller is responsible for user confirmation. */
export async function deleteSession(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  sessionId: string,
  meta?: { title?: string; updatedAt?: string; cwd?: string }
): Promise<void> {
  const cliId = await resolveCliSessionId(cliPath, env, sessionId, meta);
  await run(cliPath, ["delete", cliId, "--yes"], env, 30000);
}

interface CliSessionRow {
  session_id: string;
  title?: string;
  updated_at?: string;
  cwd?: string;
}

/**
 * `doubao rename/delete` only accepts the numeric CLI session id (as shown by
 * `doubao --list --all --json`), while ACP `session/list` exposes a UUID.
 * The CLI stores the mapping locally in its db_storage.json; use that first
 * (instant), then fall back to matching cwd/title/time against --list.
 */
async function resolveCliSessionId(
  cliPath: string,
  env: NodeJS.ProcessEnv,
  uuid: string,
  meta?: { title?: string; updatedAt?: string; cwd?: string }
): Promise<string> {
  const local = findCliSessionIdInLocalStorage(uuid);
  if (local) return local;

  const { stdout } = await run(cliPath, ["--list", "--all", "--json"], env, 90000);
  const line = stdout.split("\n").find((l) => l.includes('"type":"result"'));
  if (line) {
    try {
      const parsed = JSON.parse(line);
      const sessions: CliSessionRow[] = Array.isArray(parsed?.result?.sessions)
        ? parsed.result.sessions
        : [];
      const candidates = sessions.filter((s) => s.session_id && (!meta?.cwd || !s.cwd || s.cwd === meta.cwd));
      const targetTime = meta?.updatedAt ? new Date(meta.updatedAt).getTime() : NaN;
      const exact = candidates.find((s) => {
        if (meta?.title && s.title !== meta.title) return false;
        if (Number.isNaN(targetTime) || !s.updated_at) return false;
        return new Date(s.updated_at).getTime() === targetTime;
      });
      if (exact) return String(exact.session_id);
      if (!Number.isNaN(targetTime)) {
        let best: { id: string; diff: number } | null = null;
        for (const s of candidates) {
          if (!s.updated_at) continue;
          const diff = Math.abs(new Date(s.updated_at).getTime() - targetTime);
          if (diff <= 5000 && (!best || diff < best.diff)) {
            best = { id: String(s.session_id), diff };
          }
        }
        if (best) return best.id;
      }
    } catch {
      /* fall through */
    }
  }
  throw new Error("未能在豆包 CLI 中找到该对话对应的会话 ID");
}

function findCliSessionIdInLocalStorage(uuid: string): string | null {
  const home = os.homedir();
  const roots = [
    path.join(home, "Library", "Application Support", "doubao_cli"),
    process.env.APPDATA ? path.join(process.env.APPDATA, "doubao_cli") : "",
    path.join(home, ".config", "doubao_cli"),
    path.join(home, ".local", "share", "doubao_cli"),
  ].filter(Boolean);
  for (const root of roots) {
    for (const file of findDbStorageFiles(root, 3)) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, "utf8"));
        const values = raw?.values;
        if (!values || typeof values !== "object") continue;
        for (const [key, value] of Object.entries(values)) {
          if (!key.startsWith("acp:conversation:") || typeof value !== "string") continue;
          let inner: unknown = value;
          try {
            inner = JSON.parse(value);
          } catch {
            /* value may be a raw uuid */
          }
          if (inner === uuid || value === uuid) {
            return key.slice("acp:conversation:".length);
          }
        }
      } catch {
        /* ignore unreadable storage */
      }
    }
  }
  return null;
}

function findDbStorageFiles(dir: string, depth: number): string[] {
  const out: string[] = [];
  if (depth < 0) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === "db_storage.json") out.push(full);
    else if (entry.isDirectory()) out.push(...findDbStorageFiles(full, depth - 1));
  }
  return out;
}